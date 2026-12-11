// HYK-185 gap#69 (coder-task.md §5-D) -- 주기 실행 결선 CLI.
//
// 서브명령 `plan` / `register` / `unregister` / `status`. 계획 계산은
// schedule-plan-core.mjs(순수 함수)에 전부 위임한다 -- 이 파일은 인자
// 파싱과 (register/unregister에 한해) `schtasks` 실행만 한다.
//
// S11 필수(coder-task.md §5-E, 문구 그대로):
// 1. **증명한다**: 등록되면 이 감지는 ORCH 세션·에이전트와 무관하게 OS가
//    부른다.
// 2. **증명하지 않는다**: 이 조각만으로는 아무것도 돌지 않는다 -- 실제
//    등록은 사람 손이며(아래 ★비타협), 등록됐는지 여부는 저장소 밖이라
//    우리 기계 검사가 볼 수 없다.
// 3. **오탐이 나면**: 로그에 한 줄이 남을 뿐이고 알림은 없다(watch-run.mjs
//    의 책임 -- 이 CLI는 등록/해제/조회만 한다).
// 4. **자기 생존을 알리지 못하는 감시자는 감시자가 아니다** -- 그래서
//    `status` 서브명령이 있다(사람이 "감시자가 죽었는가"를 확인하는
//    수단).
// 5. **로그온했을 때만 돈다**(비밀번호를 저장하지 않기 위한 선택) --
//    로그아웃 상태에서는 감시가 없다.
//
// ★비타협(coder-task.md §2-1, §2-2): `register`/`unregister`는 **`--confirm`
// 이 없으면 계획만 출력하고 종료**한다(exit code로 "실행하지 않았음"을
// 알린다, 아래 `EXIT_CODE.NOT_EXECUTED`). `--confirm`이 있을 때에만 실제
// `schtasks`를 실행한다. 이 저장소의 어떤 코드도 `--confirm`을 스스로
// 붙여 자신을 호출하지 않는다(grep으로 확인 가능 -- 이 파일 자신을
// 제외하고 `--confirm`을 조립하는 코드 0건).
//
// HYK-372 -- `register --confirm`은 `/F`로 같은 이름의 라이브 작업을 통째로
// 덮어쓴다. 그래서 사람이 라이브 정의에 손으로 덧붙인 인자(각성 3종 ·
// outbox-dir · residue-registry · relay-inbox 등)가 조용히 사라졌다. 이제
// `register --confirm`은 등록 «전에» 같은 이름의 라이브 정의를 주입된
// exec(`schtasks /Query /TN <이름> /XML ONE`)로 먼저 읽고, «라이브에 있는데
// 계획에 없는 토큰»이 하나라도 있으면 기본은 등록하지 않고 그 목록과 함께
// 거부한다(EXIT_CODE.LIVE_ARGS_REFUSED). `--preserve-live-args`를 명시했을
// 때만 그 토큰 묶음을 계획 인자 뒤에 원래 순서대로 덧붙여 등록한다. 라이브
// 정의를 읽지 못하면(조회 실패 · XML 깨짐 · 해독 불가) 등록하지 않는다
// (fail-closed, EXIT_CODE.LIVE_READ_FAILED). 인자의 «성질»을 검사하지 않는다
// (HYK-369의 교훈) -- 오직 «라이브에 있고 계획에 없는가»만 본다.
//
// Node 20 호환(ESM 표준 API만 사용).

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { buildSchedulePlan, ACCOUNT_MODE } from "./schedule-plan-core.mjs";
import {
  judgeWatchFreshness,
  WATCH_FRESHNESS_VERDICT,
} from "./watch-freshness-core.mjs";

const winPath = path.win32;

export const EXIT_CODE = Object.freeze({
  OK: 0,
  INVALID_ARGUMENTS: 2,
  PLAN_REJECTED: 3,
  EXEC_FAILED: 4,
  NOT_EXECUTED: 10,
  // HYK-372: 라이브에 계획 밖 인자가 있어 등록을 거부했다(기본 거동).
  LIVE_ARGS_REFUSED: 5,
  // HYK-372: 라이브 정의를 읽지 못해(또는 해독하지 못해) 등록을 거부했다.
  LIVE_READ_FAILED: 6,
});

export const DEFAULT_STALE_AFTER_SECONDS = 900; // 15분(등록 주기의 여러 배 -- 호출자가 --stale-after-s로 조정 가능).

const STRING_FLAGS = Object.freeze({
  "--repo-root": "repoRoot",
  "--node-path": "nodePath",
  "--watch-dir": "watchDir",
  // HYK-369 P2-1(검토 반려): conhost.exe 경로를 코드에 하드코딩하지
  // 않는다 -- 기본값은 실제 %SystemRoot%에서 유도하고(아래
  // defaultConhostPath), 시험/비표준 설치를 위해 오버라이드만 허용한다.
  "--conhost-path": "conhostPath",
  "--expires-at": "expiresAt",
  "--run-as-user": "runAsUser",
  "--account-mode": "accountMode",
  "--now": "now",
});
const NUMBER_FLAGS = Object.freeze({
  "--interval-minutes": "intervalMinutes",
  "--stale-after-s": "staleAfterSeconds",
});
const BOOLEAN_FLAGS = Object.freeze({
  "--json": "json",
  "--confirm": "confirm",
  "--preserve-live-args": "preserveLiveArgs",
});

// HYK-369 P2-1: schtasks 자체가 Windows 전용이라 이 파일도 실질적으로
// Windows에서만 동작하지만(schedule-plan-core.mjs와 달리 이 파일은 I/O
// 담당이라 플랫폼 순수성 비타협이 없다), `%SystemRoot%`가 없는(=
// 비Windows) 환경에서도 예외 없이 값 하나를 반환한다 -- 실제로 쓰이지
// 않을 뿐 호출 자체가 죽지는 않는다.
function defaultConhostPath() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  return winPath.join(systemRoot, "System32", "conhost.exe");
}

// HYK-369 6R(CI 반려 수리): `checkConhostExists`의 기본 `existsFn`을 그냥
// `existsSync`로 두면, 비Windows에서 실제로 존재할 수 없는 win32 형태의
// 기본 경로(`defaultConhostPath()`가 항상 만드는 문자열)를 실 파일시스템에
// 대고 검사하게 된다 -- `conhost.exe`는 개념 자체가 Windows 전용이라 이
// 검사는 비Windows에서 "그 경로가 실제로 있는가"를 재는 게 아니라
// "Windows 스타일 문자열이 우연히 이 파일시스템의 실재 경로와 겹치는가"
// (항상 아니오)를 재는 것이다 -- 그래서 `--conhost-path`를 아무도 손대지
// 않은 순수 dry-run(plan/register 도움말성 시험들)까지도 비Windows에서
// 무조건 PLAN_REJECTED(CONHOST_NOT_FOUND)로 떨어뜨린다(CI ubuntu-latest에서
// 재현: PR #216, `not ok 4844`~`4847`/`4855` — 로컬 Windows에선 기본 경로가
// 실재해 통과했었다). `--conhost-path`를 **명시로 오버라이드**했을 때는
// 여전히(어느 플랫폼이든) 주입된 `existsFn`을 그대로 쓴다 -- 그건 실
// 파일시스템과 무관한 순수 로직 시험(P2-1)이라 이 분기와 무관하다. Windows
// 기본 동작은 그대로(`existsSync`) 유지 -- 로컬 초록 회귀 0.
function defaultExistsFn() {
  return process.platform === "win32" ? existsSync : () => true;
}

function parseCommonArgs(argv) {
  const parsed = {
    repoRoot: null,
    nodePath: process.execPath,
    watchDir: null,
    conhostPath: defaultConhostPath(),
    intervalMinutes: null,
    expiresAt: null,
    runAsUser: null,
    accountMode: ACCOUNT_MODE.LOGON_ONLY,
    now: null,
    json: false,
    confirm: false,
    preserveLiveArgs: false,
    staleAfterSeconds: DEFAULT_STALE_AFTER_SECONDS,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a in BOOLEAN_FLAGS) {
      parsed[BOOLEAN_FLAGS[a]] = true;
    } else if (a in STRING_FLAGS) {
      parsed[STRING_FLAGS[a]] = argv[++i] ?? null;
    } else if (a in NUMBER_FLAGS) {
      parsed[NUMBER_FLAGS[a]] = Number(argv[++i]);
    }
  }
  return parsed;
}

function resolveNow(cli) {
  if (!cli.now) return Date.now();
  const ms = Date.parse(cli.now);
  return Number.isNaN(ms) ? NaN : ms;
}

function planFromCli(cli) {
  const now = resolveNow(cli);
  return buildSchedulePlan({
    repoRoot: cli.repoRoot,
    nodePath: cli.nodePath,
    watchDir: cli.watchDir,
    conhostPath: cli.conhostPath,
    intervalMinutes: cli.intervalMinutes,
    expiresAt: cli.expiresAt,
    accountMode: cli.accountMode,
    runAsUser: cli.runAsUser,
    now,
  });
}

function formatPlanOutput(built, cli) {
  if (!built.ok) {
    return {
      output: `PLAN_REJECTED (${built.reasonCode})`,
      exitCode: EXIT_CODE.PLAN_REJECTED,
    };
  }
  const output = cli.json
    ? JSON.stringify(built.plan)
    : built.plan.humanSummary;
  return { output, exitCode: EXIT_CODE.OK };
}

// HYK-369 P2-1(2R 검토 반려, 3R 처리) -- `schedule-plan-core.mjs`는 "I/O
// 0" 순수 함수 계약이 있어(파일 존재 확인은 fs 호출이라 그 계약을 깬다)
// `conhostPath`가 실제로 존재하는지 검증할 수 없다 -- 그래서 여기(이미
// fs/child_process를 다루는 결선 계층)에 둔다. 기본값(%SystemRoot%\
// System32\conhost.exe)은 거의 항상 존재하지만, `--conhost-path`로
// 명시 오버라이드했을 때(검토자 재현: 존재하지 않는 경로)는 계획 단계
// (사람이 dry-run으로 미리 보는 시점)에서 바로 잡아 준다 -- 예약 등록
// 뒤에야 조용히 실패하는 것보다 이쪽이 사람에게 더 이르고 시끄럽다.
function checkConhostExists(cli, existsFn) {
  if (existsFn(cli.conhostPath)) return null;
  return {
    output: `PLAN_REJECTED (CONHOST_NOT_FOUND: ${cli.conhostPath})`,
    exitCode: EXIT_CODE.PLAN_REJECTED,
  };
}

function runPlan(cli, existsFn) {
  const built = planFromCli(cli);
  if (built.ok) {
    const conhostRejection = checkConhostExists(cli, existsFn);
    if (conhostRejection) return conhostRejection;
  }
  return formatPlanOutput(built, cli);
}

// ---------------------------------------------------------------------------
// HYK-372 -- 라이브 정의 읽기 · 비교. 이 아래는 전부 «라이브에 있는데 계획에
// 없는 토큰»만 구하는 일이다(인자의 성질은 보지 않는다).
// ---------------------------------------------------------------------------

function firstLine(text) {
  const line = String(text ?? "")
    .split(/\r?\n/)
    .find((l) => l.trim() !== "");
  return line ? line.trim() : "";
}

// 공백으로 나누되 큰따옴표 안의 공백은 한 토큰으로 본다. raw = 원문 조각(보존할
// 때 그대로 다시 붙인다 -- 인용을 새로 조립하지 않는다), value = 따옴표를 벗긴
// 값(비교용). 따옴표가 닫히지 않으면 {ok:false}.
function tokenizeArguments(text) {
  const tokens = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;
    const start = i;
    let value = "";
    let inQuote = false;
    while (i < n && (inQuote || !/\s/.test(text[i]))) {
      if (text[i] === '"') inQuote = !inQuote;
      else value += text[i];
      i++;
    }
    if (inQuote) return { ok: false, tokens: [] };
    tokens.push({ raw: text.slice(start, i), value });
  }
  return { ok: true, tokens };
}

function decodeXmlText(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e) => {
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "amp") return "&";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const code =
      e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : m;
  });
}

// `schtasks /Query /XML ONE` 출력에서 Exec 동작 하나의 Command · Arguments 를
// 뽑는다. 예상 밖 모양(루트 없음 · Exec 0개 또는 2개 이상 · Command 비어 있음 ·
// 해독 실패 흔적 U+FFFD)은 전부 {ok:false} -- 모르는 모양은 비교하지 않고 멈춘다.
function parseLiveExec(xml) {
  if (xml.includes("\uFFFD")) {
    return {
      ok: false,
      detail:
        "라이브 정의 출력에 해독 실패 문자(U+FFFD)가 있다 -- 콘솔 코드페이지 때문에 경로가 깨졌을 수 있어 신뢰하지 않는다",
    };
  }
  if (!/<Task\b/.test(xml)) {
    return {
      ok: false,
      detail: "라이브 정의 출력이 작업 XML(<Task>)이 아니다",
    };
  }
  const execBlocks = xml.match(/<Exec\b[\s\S]*?<\/Exec>/g) ?? [];
  if (execBlocks.length !== 1) {
    return {
      ok: false,
      detail: `라이브 정의의 실행 동작(<Exec>)이 ${execBlocks.length}개다 -- 1개만 아는 모양이다`,
    };
  }
  const cmdMatch = /<Command>([\s\S]*?)<\/Command>/.exec(execBlocks[0]);
  const command = cmdMatch ? decodeXmlText(cmdMatch[1]).trim() : "";
  if (command === "") {
    return { ok: false, detail: "라이브 정의의 <Command>가 비어 있거나 없다" };
  }
  const argMatch = /<Arguments>([\s\S]*?)<\/Arguments>/.exec(execBlocks[0]);
  const argumentsText = argMatch ? decodeXmlText(argMatch[1]).trim() : "";
  return { ok: true, command, argumentsText };
}

// 판정은 따옴표를 벗긴 값(t.value) 기준이다 -- 따옴표로 감싼 `"--opt=1"` 도 실행
// 시에는 옵션으로 받아들여지므로 원문(t.raw)으로 보면 조용히 빠진다(HYK-372 2R P1-1).
function isFlagToken(t) {
  return /^--?[A-Za-z]/.test(t.value);
}

// 비교용 값 정규화 -- 이 도구는 Windows 전용이라 경로 구분자 · 대소문자를 접는다
// (라이브는 `C:/…`, 계획은 `C:\…`로 같은 경로를 다르게 적는다).
function normalizeValue(v) {
  return v.replace(/\\/g, "/").toLowerCase();
}

// 값을 가진 플래그(`--flag <값>`)는 값과 한 묶음, 나머지는 토큰 하나가 한 묶음.
// key 는 «계획에 이미 있는가» 비교용(플래그는 이름만 -- 값이 다른 것은 계획이
// 의도해 바꾸는 값이다). 이름 비교는 «정확 일치»다(watch-run.mjs 인자 루프와
// 같다) -- `--watch-dir=D:/z` · `--Watch-Dir` 는 `--watch-dir` 가 아니다
// (HYK-372 2R P2-1).
function groupBundles(tokens) {
  const bundles = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isFlagToken(t)) {
      const key = `flag:${t.value}`;
      const next = tokens[i + 1];
      if (next && !isFlagToken(next)) {
        bundles.push({ key, raws: [t.raw, next.raw], vals: [next.value] });
        i++;
      } else {
        bundles.push({ key, raws: [t.raw], vals: [] });
      }
    } else {
      bundles.push({
        key: `pos:${normalizeValue(t.value)}`,
        raws: [t.raw],
        vals: [],
      });
    }
  }
  return bundles;
}

// 실행기(watch-run.mjs) 토큰을 기준으로 앞(launcher)과 뒤(실행기 인자)로 가른다.
function splitAtRunner(tokens, runnerBase) {
  const idx = tokens.findIndex(
    (t) => winPath.basename(t.value).toLowerCase() === runnerBase,
  );
  if (idx < 0) return null;
  return { head: tokens.slice(0, idx), tail: tokens.slice(idx + 1) };
}

function normalizeTaskName(name) {
  return name.replace(/^\\+/, "").toLowerCase();
}

function hasControlChar(s) {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) < 0x20) return true;
  }
  return false;
}

// 라이브 정의 읽기. «라이브 없음»과 «조회 실패»는 오류 문구(로캘마다 다르다)로
// 가르지 않는다 -- /XML 조회가 실패하면 작업 목록(/FO CSV /NH)을 따로 읽어 이름이
// 목록에 없을 때만 «없음», 목록에 있거나 목록도 못 읽으면 «조회 실패»로 본다.
function readLiveXml(exec, taskName) {
  try {
    const out = exec("schtasks", ["/Query", "/TN", taskName, "/XML", "ONE"], {
      encoding: "utf8",
    });
    return { kind: "found", xml: String(out ?? "") };
  } catch (queryErr) {
    const queryDetail = firstLine(queryErr && queryErr.message);
    let listing;
    try {
      listing = String(
        exec("schtasks", ["/Query", "/FO", "CSV", "/NH"], {
          encoding: "utf8",
        }) ?? "",
      );
    } catch (listErr) {
      return {
        kind: "unreadable",
        detail: `/Query /XML 실패(${queryDetail}) · 작업 목록 조회도 실패(${firstLine(listErr && listErr.message)})`,
      };
    }
    // 제어 문자(NUL 등)가 든 행은 해석된 행으로 세지 않는다(인코딩이 어긋난 출력).
    const names = listing
      .split(/\r?\n/)
      .map((l) => /^"([^"]*)"/.exec(l.trim()))
      .filter((m) => m && !hasControlChar(m[1]))
      .map((m) => normalizeTaskName(m[1]));
    if (names.length === 0) {
      // 목록을 «읽었는데 한 행도 해석하지 못함» = 목록을 못 읽은 것이다 -- 없음으로
      // 접지 않는다(HYK-372 2R P2-3).
      return {
        kind: "unreadable",
        detail: `/Query /XML 실패(${queryDetail}) · 작업 목록에서 해석된 행이 0개다(빈 출력이거나 모양이 달라 목록을 읽지 못했다)`,
      };
    }
    if (names.includes(normalizeTaskName(taskName))) {
      return {
        kind: "unreadable",
        detail: `작업은 목록에 있으나 /Query /XML 이 실패했다(${queryDetail})`,
      };
    }
    return { kind: "absent" };
  }
}

function liveReadFailed(detail) {
  return {
    ok: false,
    output: `LIVE_READ_FAILED: 라이브 예약 작업 정의를 읽거나 해독하지 못해 등록하지 않았다(fail-closed, schtasks /Create 호출 0) -- ${detail}`,
    exitCode: EXIT_CODE.LIVE_READ_FAILED,
  };
}

// 실행기 «앞» 토큰(node 옵션 · 로더 등 -- 따옴표로 감싼 것과 위치 토큰 포함)은
// 뒤에 덧붙이는 방식으로 보존할 수 없다(실행 의미가 바뀐다). 계획 앞부분에
// 없는(개수까지 센) 라이브 앞부분 토큰을 돌려준다 -- 있으면 조용히 버리지 않고
// 거부한다(HYK-372 2R P1-1). liveHead[0] 은 Command(런처)라 Arguments 토큰이
// 아니므로 건너뛴다.
function findStrayHeadTokens(planHead, liveHead) {
  const planHeadLeft = new Map();
  for (const t of planHead) {
    const k = normalizeValue(t.value);
    planHeadLeft.set(k, (planHeadLeft.get(k) ?? 0) + 1);
  }
  const stray = [];
  for (const t of liveHead.slice(1)) {
    const k = normalizeValue(t.value);
    const left = planHeadLeft.get(k) ?? 0;
    if (left > 0) planHeadLeft.set(k, left - 1);
    else stray.push(t);
  }
  return stray;
}

// plan = buildSchedulePlan 의 plan. -> {ok:true, missing:[{key, raws}]} 또는
// {ok:false, output, exitCode}. missing = 라이브 실행기 인자 중 계획에 없는 묶음
// (라이브 원문 순서).
function compareLiveTask(plan, exec) {
  const live = readLiveXml(exec, plan.taskName);
  if (live.kind === "absent") {
    return { ok: true, missing: [], planOwnedNotes: [] };
  }
  if (live.kind === "unreadable") return liveReadFailed(live.detail);
  const parsed = parseLiveExec(live.xml);
  if (!parsed.ok) return liveReadFailed(parsed.detail);
  const liveArgs = tokenizeArguments(parsed.argumentsText);
  if (!liveArgs.ok) {
    return liveReadFailed("라이브 Arguments 의 큰따옴표가 짝이 맞지 않는다");
  }
  const planArgs = tokenizeArguments(plan.commandLine);
  const runnerBase = winPath.basename(plan.runnerPath).toLowerCase();
  const liveSplit = splitAtRunner(
    [{ raw: parsed.command, value: parsed.command }, ...liveArgs.tokens],
    runnerBase,
  );
  const planSplit = splitAtRunner(planArgs.tokens, runnerBase);
  if (!liveSplit || !planSplit) {
    return liveReadFailed(
      `라이브 정의에서 실행기(${runnerBase})를 찾지 못했다 -- 이 도구가 아는 모양이 아니라 비교할 수 없다`,
    );
  }
  const strayHead = findStrayHeadTokens(planSplit.head, liveSplit.head);
  if (strayHead.length > 0) {
    return liveReadFailed(
      `라이브 실행기 앞부분에 계획에 없는 토큰이 있어 덧붙이는 방식으로 보존할 수 없다: ${strayHead.map((t) => t.raw).join(" ")}`,
    );
  }
  const planBundles = groupBundles(planSplit.tail);
  const liveBundles = groupBundles(liveSplit.tail);
  const planKeys = new Set(planBundles.map((b) => b.key));
  const missing = liveBundles.filter((b) => !planKeys.has(b.key));
  return {
    ok: true,
    missing,
    planOwnedNotes: planOwnedValueNotes(planBundles, liveBundles),
  };
}

// 계획 소유 플래그(--repo-root · --watch-dir 등)의 라이브 값이 계획 값과 다르거나
// 라이브에 중복돼 있으면 등록은 계획 값으로 가되(거부 없음) «라이브 값 → 계획 값»
// 1줄을 플래그마다 남긴다(HYK-372 2R P2-2 · 책임자 판정 0220 §1-1 ⓑ). 같으면 줄 0.
function planOwnedValueNotes(planBundles, liveBundles) {
  const notes = [];
  for (const pb of planBundles) {
    if (!pb.key.startsWith("flag:")) continue;
    const liveSame = liveBundles.filter((b) => b.key === pb.key);
    if (liveSame.length === 0) continue;
    const planVal = normalizeValue(pb.vals[0] ?? "");
    const differs =
      liveSame.length > 1 ||
      liveSame.some((b) => normalizeValue(b.vals[0] ?? "") !== planVal);
    if (!differs) continue;
    const liveRaw = liveSame.map((b) => b.raws[1] ?? "(값 없음)").join(", ");
    notes.push(
      `계획 값 적용: ${pb.key.slice("flag:".length)} 라이브 값 ${liveRaw} → 계획 값 ${pb.raws[1] ?? "(값 없음)"}`,
    );
  }
  return notes;
}

// 계획의 `/TR` 값 뒤에 보존할 원문 토큰을 덧붙인 새 인자 배열. `/TR`이 없으면 null.
function appendToTrArgs(args, raws) {
  const idx = args.indexOf("/TR");
  if (idx < 0 || idx + 1 >= args.length) return null;
  const out = args.slice();
  out[idx + 1] = `${args[idx + 1]} ${raws.join(" ")}`;
  return out;
}

// register 가 실제로 부를 schtasks 인자를 정한다. 라이브를 읽고 -> 계획 밖 토큰이
// 없으면 계획 인자 그대로 · 있으면 기본 거부 / --preserve-live-args 면 덧붙임.
// -> {stop:{output,exitCode}} (등록하지 않는다) 또는 {stop:null, finalArgs, preservedNote}.
function resolveRegisterArgs(cli, plan, exec) {
  const live = compareLiveTask(plan, exec);
  if (!live.ok) {
    return { stop: { output: live.output, exitCode: live.exitCode } };
  }
  const ownedNote = live.planOwnedNotes.map((l) => `\n${l}`).join("");
  if (live.missing.length === 0) {
    return {
      stop: null,
      finalArgs: plan.registerArgs,
      preservedNote: ownedNote,
    };
  }
  const listed = live.missing.map((b) => b.raws.join(" "));
  const bullets = listed.map((l) => `  ${l}`).join("\n");
  if (!cli.preserveLiveArgs) {
    return {
      stop: {
        output: `LIVE_ARGS_WOULD_BE_DROPPED: 라이브 예약 작업 ${plan.taskName} 의 인자 중 계획에 없는 ${listed.length}묶음이 있다 -- 이대로 /F 로 덮어쓰면 조용히 사라진다. 등록하지 않았다(schtasks /Create 호출 0).\n빠질 토큰(라이브 원문 순서):\n${bullets}\n보존하려면 같은 명령에 --preserve-live-args 를 붙여라(계획 인자 뒤에 위 순서대로 덧붙여 등록한다).${ownedNote}`,
        exitCode: EXIT_CODE.LIVE_ARGS_REFUSED,
      },
    };
  }
  const preservedArgs = appendToTrArgs(
    plan.registerArgs,
    live.missing.flatMap((b) => b.raws),
  );
  if (!preservedArgs) {
    return {
      stop: {
        output: "PLAN_REJECTED (TR_ARG_MISSING)",
        exitCode: EXIT_CODE.PLAN_REJECTED,
      },
    };
  }
  return {
    stop: null,
    finalArgs: preservedArgs,
    preservedNote: `\n라이브 인자 ${listed.length}묶음을 보존해 등록했다(계획 인자 뒤, 라이브 원문 순서):\n${bullets}${ownedNote}`,
  };
}

const DRY_RUN_LIVE_NOTE =
  "라이브 대조: --confirm 없이는 라이브 정의를 읽지 않는다(드라이런은 schtasks 를 부르지 않는다). --confirm 으로 실행하면 등록 전에 라이브 정의를 먼저 읽고, 계획에 없는 라이브 인자가 있으면 등록하지 않고 거부한다(보존하려면 --preserve-live-args).";

// register/unregister 공용 -- `--confirm` 없으면 계획만 출력하고 종료
// (★mutation #1 표적: 아래 `if (!cli.confirm)` 가드가 이 파일의 핵심
// 안전 장치다).
function runRegisterOrUnregister(cli, kind, exec, existsFn) {
  const built = planFromCli(cli);
  if (!built.ok) {
    return {
      output: `PLAN_REJECTED (${built.reasonCode})`,
      exitCode: EXIT_CODE.PLAN_REJECTED,
    };
  }
  const conhostRejection = checkConhostExists(cli, existsFn);
  if (conhostRejection) return conhostRejection;
  const args =
    kind === "register" ? built.plan.registerArgs : built.plan.unregisterArgs;
  if (!cli.confirm) {
    return {
      output: `DRY_RUN(${kind}): --confirm 없이는 실행하지 않는다.\nschtasks ${args.join(" ")}\n\n${built.plan.humanSummary}`,
      exitCode: EXIT_CODE.NOT_EXECUTED,
    };
  }
  let finalArgs = args;
  let preservedNote = "";
  if (kind === "register") {
    // HYK-372: `/F` 로 덮어쓰기 «전에» 라이브 정의를 먼저 읽는다.
    const resolved = resolveRegisterArgs(cli, built.plan, exec);
    if (resolved.stop) return resolved.stop;
    finalArgs = resolved.finalArgs;
    preservedNote = resolved.preservedNote;
  }
  try {
    const stdout = exec("schtasks", finalArgs, { encoding: "utf8" });
    return { output: `${stdout}${preservedNote}`, exitCode: EXIT_CODE.OK };
  } catch (err) {
    return {
      output: `EXEC_FAILED: ${err && err.message ? err.message : String(err)}`,
      exitCode: EXIT_CODE.EXEC_FAILED,
    };
  }
}

function runStatus(cli, readFn) {
  const now = resolveNow(cli);
  if (Number.isNaN(now) || !cli.watchDir) {
    return {
      output: "INVALID_ARGUMENTS",
      exitCode: EXIT_CODE.INVALID_ARGUMENTS,
    };
  }
  const aliveRecordPath = path.join(cli.watchDir, "last-run.json");
  let lastRun;
  try {
    lastRun = JSON.parse(readFn(aliveRecordPath, "utf8"));
  } catch {
    lastRun = null; // 결손·형식위반 둘 다 judgeWatchFreshness가 UNKNOWN으로 접는다.
  }
  const result = judgeWatchFreshness({
    lastRun,
    now,
    staleAfterSeconds: cli.staleAfterSeconds,
  });
  const exitCode =
    result.verdict === WATCH_FRESHNESS_VERDICT.ALIVE
      ? EXIT_CODE.OK
      : EXIT_CODE.PLAN_REJECTED;
  const output = cli.json
    ? JSON.stringify(result)
    : `${result.verdict} (${result.reasonCode})`;
  return { output, exitCode };
}

// runScheduleWire(argv, deps) -> {output, exitCode} -- CLI 몸통. I/O는
// deps로 주입 가능(시험이 실제 schtasks/fs를 건드리지 않게).
export function runScheduleWire(argv, deps = {}) {
  const exec = deps.exec ?? execFileSync;
  const readFn = deps.readFn ?? readFileSync;
  const existsFn = deps.existsFn ?? defaultExistsFn();
  const [sub, ...rest] = argv;
  const cli = parseCommonArgs(rest);
  if (sub === "plan") return runPlan(cli, existsFn);
  if (sub === "register") {
    const result = runRegisterOrUnregister(cli, "register", exec, existsFn);
    return result.exitCode === EXIT_CODE.NOT_EXECUTED
      ? { ...result, output: `${result.output}\n\n${DRY_RUN_LIVE_NOTE}` }
      : result;
  }
  if (sub === "unregister")
    return runRegisterOrUnregister(cli, "unregister", exec, existsFn);
  if (sub === "status") return runStatus(cli, readFn);
  return {
    output: `UNKNOWN_SUBCOMMAND: ${sub}`,
    exitCode: EXIT_CODE.INVALID_ARGUMENTS,
  };
}

const invokedDirectly =
  process.argv[1] &&
  process.argv[1]
    .replace(/\\/g, "/")
    .endsWith("scripts/supervisor/schedule-wire.mjs");
if (invokedDirectly) {
  const { output, exitCode } = runScheduleWire(process.argv.slice(2));
  console.log(output);
  process.exit(exitCode);
}
