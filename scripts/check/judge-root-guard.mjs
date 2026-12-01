// HYK-507-judge-root-1 -- 판정 자리(본체 클론) 판본 가드.
//
// 배경: 관제실 배달기 · 런처 · 메모리 게이트는 지금 «배달받는 작업자 워크트리»의 판정 코드(scripts/…)를 불러
// 배달 여부를 정한다. 작업자가 자기 가지에서 판정 파일을 «항상 통과» 로 고치면 그 가지의 다음 배달 판정이
// 조용히 바뀐다. 패치(docs/control-room-patches/HYK-507-judge-root-*.md)는 그 18곳을 «판정 자리 = 본체 클론
// 판본» 으로 돌린다. 이 모듈은 그 판정 자리 자체가 믿을 만한지(본체 HEAD == origin master ∧ 본체 scripts/ 깨끗)
// 를 본다.
//
// 두 방식:
//   기본 = 기록만(RECORD): 이상이면 사유 줄 1 + 배달은 계속. 상태가 «바뀌는 순간» 에만 받는함 한 줄(stateChanged).
//   막기(BLOCK)         : 관제실 표지 파일 하나가 «JSON 객체 ∧ enabled 정확히 true» 일 때만. 이상이면 거부.
//                         표지 파일은 이 코드가 만들지도 지우지도 않는다(켜기 = 책임자 명시 예 뒤 ORCH).
// 원격 확인 불가(ls-remote 실패 · 타임아웃)는 «로컬 origin/master ref» 로 대체하지 않는다 -- 로컬 ref 는 아무도
// 갱신하지 않아 낡았다. 기록만이면 사유 줄 후 진행 · 막기면 거부.
// JUDGE_CLI_MISSING_IN_MASTER: 판정 자리에 판정 파일이 아예 없으면 방식과 무관하게 거부(돌릴 파일이 없는데
// 조용히 통과할 수는 없다). 패치의 PowerShell 도우미 Get-JudgeCli 가 같은 규칙을 호출 직전에 건다.
//
// 구성: 순수 판정 함수(입력 주입 · 던지지 않음 · 얼린 결과) + 얇은 CLI(git · 파일 I/O 만).
// ⚠️정직 한계(한 줄씩): 본체 클론도 같은 계정이 쓸 수 있다 · 기록만인 동안은 본체가 뒤처지거나 더러워도 배달이 나간다
// (드러날 뿐) · 표지는 ORCH 도 쓸 수 있는 파일이다 · 이 가드는 «본체가 origin master 와 같다» 까지만 보증하고
// origin master 자체가 옳은지는 보지 않는다(검토 · 병합 축의 몫).

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

export const JUDGE_ROOT_STATE = Object.freeze({
  OK: "OK",
  BEHIND_OR_DIVERGED: "BEHIND_OR_DIVERGED",
  DIRTY: "DIRTY",
  REMOTE_UNREACHABLE: "REMOTE_UNREACHABLE",
});

export const JUDGE_ROOT_MODE = Object.freeze({
  RECORD: "RECORD",
  BLOCK: "BLOCK",
});

export const JUDGE_ROOT_ACTION = Object.freeze({
  PROCEED: "PROCEED",
  PROCEED_WITH_REASON: "PROCEED_WITH_REASON",
  REFUSE: "REFUSE",
});

export const JUDGE_ROOT_MARKER_REASON = Object.freeze({
  ENABLED: "JUDGE_ROOT_MARKER_ENABLED",
  ABSENT: "JUDGE_ROOT_MARKER_ABSENT",
  UNREADABLE: "JUDGE_ROOT_MARKER_UNREADABLE",
  EMPTY: "JUDGE_ROOT_MARKER_EMPTY",
  NOT_JSON: "JUDGE_ROOT_MARKER_NOT_JSON",
  NOT_OBJECT: "JUDGE_ROOT_MARKER_NOT_OBJECT",
  ENABLED_KEY_MISSING: "JUDGE_ROOT_MARKER_ENABLED_KEY_MISSING",
  ENABLED_NOT_TRUE: "JUDGE_ROOT_MARKER_ENABLED_NOT_TRUE",
});

export const JUDGE_CLI_MISSING_CODE = "JUDGE_CLI_MISSING_IN_MASTER";

const SHA_RE = /^[0-9a-f]{40,64}$/;
const STATE_VALUES = new Set(Object.values(JUDGE_ROOT_STATE));

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneLine(value, max = 160) {
  const s = typeof value === "string" ? value : "";
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

function normSha(value) {
  const s = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SHA_RE.test(s) ? s : "";
}

// 표지 판정 -> { on, token }. 켜짐은 «JSON 객체 ∧ enabled 정확히 불리언 true» 하나뿐.
// (watch-run.mjs 의 classifyLinearBindingFlagValue 와 같은 꼴 · 복제 · 공용으로 뽑지 않는다.)
export function classifyJudgeRootMarker(markerText, markerReadFailed = false) {
  const R = JUDGE_ROOT_MARKER_REASON;
  const off = (token) => Object.freeze({ on: false, token });
  if (markerReadFailed === true) return off(R.UNREADABLE);
  if (markerText === null || markerText === undefined) return off(R.ABSENT);
  if (typeof markerText !== "string") return off(R.UNREADABLE);
  const body =
    markerText.charCodeAt(0) === 0xfeff ? markerText.slice(1) : markerText;
  if (body.trim() === "") return off(R.EMPTY);
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return off(R.NOT_JSON);
  }
  if (!isObject(parsed)) return off(R.NOT_OBJECT);
  if (!Object.prototype.hasOwnProperty.call(parsed, "enabled"))
    return off(R.ENABLED_KEY_MISSING);
  if (parsed.enabled !== true) return off(R.ENABLED_NOT_TRUE);
  return Object.freeze({ on: true, token: R.ENABLED });
}

// 판정 자리의 «사실» -> { state, detail }. 우선순위 = 원격 불가 > 뒤처짐 > 더러움 > 정상.
function judgeFacts(input) {
  const S = JUDGE_ROOT_STATE;
  const remote = input.remote;
  const remoteSha =
    isObject(remote) && remote.ok === true ? normSha(remote.sha) : "";
  if (remoteSha === "") {
    const why =
      isObject(remote) && remote.ok === false ? oneLine(remote.reason) : "";
    return {
      state: S.REMOTE_UNREACHABLE,
      detail: `ORIGIN_MASTER_UNCHECKABLE ${why || "REMOTE_RESULT_INVALID"} (로컬 ref 로 대체하지 않는다)`,
    };
  }
  const head = normSha(input.headSha);
  if (head === "") {
    return {
      state: S.BEHIND_OR_DIVERGED,
      detail: "HEAD_UNREADABLE (본체 HEAD 를 읽지 못했다)",
    };
  }
  if (head !== remoteSha) {
    return {
      state: S.BEHIND_OR_DIVERGED,
      detail: `head=${head.slice(0, 7)} origin_master=${remoteSha.slice(0, 7)} (본체가 origin master 와 다르다 -- 고칠 일 = ORCH 가 본체 ff)`,
    };
  }
  const n = input.scriptsPorcelainCount;
  if (!Number.isInteger(n) || n < 0) {
    return {
      state: S.DIRTY,
      detail: "PORCELAIN_UNREADABLE (본체 scripts/ 상태를 세지 못했다)",
    };
  }
  if (n > 0) {
    return {
      state: S.DIRTY,
      detail: `scripts_dirty=${n} (본체 scripts/ 에 커밋 안 된 변경)`,
    };
  }
  return { state: S.OK, detail: "" };
}

function decideAction(state, mode) {
  const A = JUDGE_ROOT_ACTION;
  if (state === JUDGE_ROOT_STATE.OK) return A.PROCEED;
  return mode === JUDGE_ROOT_MODE.BLOCK ? A.REFUSE : A.PROCEED_WITH_REASON;
}

// 가드 판정(순수). 입력 = { headSha, remote: {ok, sha|reason}, scriptsPorcelainCount, markerText, markerReadFailed, previousState }.
// 출력 = 얼린 { state, mode, action, reason, stateChanged }. 던지지 않는다 · 입력을 바꾸지 않는다.
export function judgeJudgeRootGuard(rawInput) {
  const input = isObject(rawInput) ? rawInput : {};
  const marker = classifyJudgeRootMarker(
    input.markerText,
    input.markerReadFailed,
  );
  const mode = marker.on ? JUDGE_ROOT_MODE.BLOCK : JUDGE_ROOT_MODE.RECORD;
  const facts = judgeFacts(input);
  const action = decideAction(facts.state, mode);
  const previous = STATE_VALUES.has(input.previousState)
    ? input.previousState
    : JUDGE_ROOT_STATE.OK;
  const reason =
    facts.state === JUDGE_ROOT_STATE.OK
      ? ""
      : `JUDGE_ROOT_${facts.state}: ${facts.detail} · mode=${mode}(${marker.token}) action=${action}`;
  return Object.freeze({
    state: facts.state,
    mode,
    action,
    reason,
    stateChanged: previous !== facts.state,
  });
}

// 판정 자리에 판정 파일이 없을 때(순수). 방식과 무관하게 항상 거부 -- mode 는 사유 줄 표시용일 뿐이다.
export function judgeCliMissing({ relPath, mode } = {}) {
  const shownMode =
    mode === JUDGE_ROOT_MODE.BLOCK
      ? JUDGE_ROOT_MODE.BLOCK
      : JUDGE_ROOT_MODE.RECORD;
  const rel =
    oneLine(typeof relPath === "string" ? relPath : "", 200) || "(unknown)";
  return Object.freeze({
    code: JUDGE_CLI_MISSING_CODE,
    action: JUDGE_ROOT_ACTION.REFUSE,
    reason: `${JUDGE_CLI_MISSING_CODE}: ${rel} -- 판정 자리(본체 클론)에 이 판정 파일이 없다 · 방식과 무관한 거부(mode=${shownMode}) · 조용한 통과 0 · 고칠 일 = 그 파일을 넣은 PR 병합 + 본체 ff`,
  });
}

// ───────────── 얇은 CLI (git · 파일 I/O 만) ─────────────
const GIT_TIMEOUT_MS = 20000;

function runGit(root, args, timeoutMs) {
  try {
    const r = spawnSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      timeout: timeoutMs,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (r.error) return { ok: false, reason: oneLine(r.error.message) };
    if (r.status !== 0) {
      return { ok: false, reason: oneLine(r.stderr) || `git exit ${r.status}` };
    }
    return { ok: true, out: r.stdout };
  } catch (err) {
    return { ok: false, reason: oneLine(String(err && err.message)) };
  }
}

function readHead(root, timeoutMs) {
  const r = runGit(root, ["rev-parse", "HEAD"], timeoutMs);
  return r.ok ? r.out.trim() : null;
}

// origin master 는 «원격에 물어서만» 안다 -- 로컬 refs/remotes/origin/master 는 읽지 않는다.
function readRemoteMaster(root, timeoutMs) {
  const r = runGit(
    root,
    ["ls-remote", "origin", "refs/heads/master"],
    timeoutMs,
  );
  if (!r.ok) return { ok: false, reason: r.reason };
  const line = r.out
    .split("\n")
    .find((l) => /\trefs\/heads\/master\s*$/.test(l));
  if (!line) return { ok: false, reason: "ORIGIN_MASTER_NOT_FOUND" };
  return { ok: true, sha: line.split("\t")[0].trim() };
}

function countScriptsPorcelain(root, timeoutMs) {
  const r = runGit(root, ["status", "--porcelain", "--", "scripts"], timeoutMs);
  if (!r.ok) return null;
  return r.out.split("\n").filter((l) => l.trim() !== "").length;
}

function readMarker(markerPath) {
  if (!markerPath) return { markerText: null, markerReadFailed: false };
  try {
    if (!existsSync(markerPath))
      return { markerText: null, markerReadFailed: false };
    return {
      markerText: readFileSync(markerPath, "utf8"),
      markerReadFailed: false,
    };
  } catch {
    return { markerText: null, markerReadFailed: true };
  }
}

function readPreviousState(statePath) {
  if (!statePath) return null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    return isObject(parsed) && typeof parsed.state === "string"
      ? parsed.state
      : null;
  } catch {
    return null;
  }
}

function writeState(statePath, state, nowIso) {
  if (!statePath) return;
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({ state, at: nowIso }) + "\n",
      "utf8",
    );
  } catch {
    // 상태 기록 실패는 배달을 막지 않는다 -- 다음 회차는 «직전 없음»(정상 가정)으로 시작한다.
  }
}

function writeInboxLine(inboxDir, verdict, previous, nowIso) {
  if (!inboxDir) return;
  try {
    mkdirSync(inboxDir, { recursive: true });
    const stamp = nowIso.replace(/[:.]/g, "-");
    const line = `- [${nowIso}] JUDGE_ROOT_GUARD 상태 바뀜 ${previous ?? "OK(가정)"} -> ${verdict.state} (mode=${verdict.mode}) ${verdict.reason}\n`;
    writeFileSync(
      join(inboxDir, `judge-root-guard-${stamp}-${verdict.state}.md`),
      line,
      "utf8",
    );
  } catch {
    // 받는함 쓰기 실패는 배달을 막지 않는다.
  }
}

function parseCliArgs(argv) {
  const out = { command: argv[0] ?? null, opts: {} };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (typeof a === "string" && a.startsWith("--"))
      out.opts[a.slice(2)] = argv[++i];
  }
  return out;
}

const USAGE =
  "usage: node judge-root-guard.mjs check --judge-root <path> [--marker-path <p>] [--state-path <p>] [--inbox-dir <d>] [--git-timeout-ms <n>]\n" +
  "       node judge-root-guard.mjs check-cli --judge-root <path> --rel <repo-relative path> [--marker-path <p>]";

function timeoutFrom(opts) {
  const n = Number(opts["git-timeout-ms"]);
  return Number.isInteger(n) && n > 0 ? n : GIT_TIMEOUT_MS;
}

function runCheck(opts) {
  const root = opts["judge-root"];
  const timeoutMs = timeoutFrom(opts);
  const verdict = judgeJudgeRootGuard({
    headSha: readHead(root, timeoutMs),
    remote: readRemoteMaster(root, timeoutMs),
    scriptsPorcelainCount: countScriptsPorcelain(root, timeoutMs),
    ...readMarker(opts["marker-path"]),
    previousState: readPreviousState(opts["state-path"]),
  });
  const nowIso = new Date().toISOString();
  if (verdict.stateChanged) {
    writeInboxLine(
      opts["inbox-dir"],
      verdict,
      readPreviousState(opts["state-path"]),
      nowIso,
    );
  }
  writeState(opts["state-path"], verdict.state, nowIso);
  if (verdict.reason) console.log(verdict.reason);
  return verdict.action === JUDGE_ROOT_ACTION.REFUSE ? 1 : 0;
}

function runCheckCli(opts) {
  const marker = classifyJudgeRootMarker(
    readMarker(opts["marker-path"]).markerText,
    readMarker(opts["marker-path"]).markerReadFailed,
  );
  const mode = marker.on ? JUDGE_ROOT_MODE.BLOCK : JUDGE_ROOT_MODE.RECORD;
  if (existsSync(join(opts["judge-root"], opts.rel))) return 0;
  console.log(judgeCliMissing({ relPath: opts.rel, mode }).reason);
  return 1;
}

export function runJudgeRootGuardCli(argv) {
  const { command, opts } = parseCliArgs(argv);
  const need =
    command === "check"
      ? ["judge-root"]
      : command === "check-cli"
        ? ["judge-root", "rel"]
        : null;
  if (need === null || need.some((k) => !opts[k])) {
    console.error(USAGE);
    return 2;
  }
  try {
    return command === "check" ? runCheck(opts) : runCheckCli(opts);
  } catch (err) {
    console.error(
      `JUDGE_ROOT_GUARD_INTERNAL_ERROR: ${oneLine(String(err && err.message))}`,
    );
    return 3;
  }
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/check/judge-root-guard.mjs");
if (invokedDirectly) {
  process.exit(runJudgeRootGuardCli(process.argv.slice(2)));
}
