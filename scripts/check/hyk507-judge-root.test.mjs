// HYK-507-judge-root-1 -- 판본 가드(judge-root-guard.mjs) 시험. 전부 합성.
//
// 두 층이다:
//   ⑴ 순수 판정 함수(judgeJudgeRootGuard · classifyJudgeRootMarker · judgeCliMissing)의 표 -- 기대값은 손으로 썼다.
//   ⑵ 얇은 CLI(check · check-cli)를 합성 git 저장소(판정 자리 = mkdtemp 본체 클론 모양 · 원격 = 같은 임시 폴더의 베어 저장소 · 네트워크 0)로 실제 구동.
// 실제 본체 클론 · 실제 관제실 · 실제 받는함 · 실제 `.harness` · 실제 원격을 읽거나 쓰는 칸은 없다.
//
// ⚠️정직 한계: 이 시험은 가드의 «판정과 기록»을 고정한다 -- 배달기가 그 종료코드를 실제로 읽어 멈추는지는 패치 효과 시험(hyk507-judge-root-patch.test.mjs)이 pwsh 부분 구동으로 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  JUDGE_ROOT_MODE,
  JUDGE_ROOT_MARKER_REASON,
  JUDGE_CLI_MISSING_CODE,
  classifyJudgeRootMarker,
  judgeJudgeRootGuard,
  judgeCliMissing,
} from "./judge-root-guard.mjs";

const GUARD_CLI = fileURLToPath(
  new URL("./judge-root-guard.mjs", import.meta.url),
);
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const baseInput = (over = {}) => ({
  headSha: SHA_A,
  remote: { ok: true, sha: SHA_A },
  scriptsPorcelainCount: 0,
  markerText: null,
  markerReadFailed: false,
  previousState: null,
  ...over,
});
const MARKER_ON = '{ "enabled": true }';

// ───────────── ⑴ 표지 값 칸 ─────────────
const MARKER_CELLS = [
  ["없음(null)", null, false, false, JUDGE_ROOT_MARKER_REASON.ABSENT],
  ["undefined", undefined, false, false, JUDGE_ROOT_MARKER_REASON.ABSENT],
  ["읽기 실패", null, true, false, JUDGE_ROOT_MARKER_REASON.UNREADABLE],
  ["빈 파일", "", false, false, JUDGE_ROOT_MARKER_REASON.EMPTY],
  ["공백뿐", "  \n ", false, false, JUDGE_ROOT_MARKER_REASON.EMPTY],
  [
    "깨진 JSON",
    "{ enabled: true",
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.NOT_JSON,
  ],
  ["배열", "[true]", false, false, JUDGE_ROOT_MARKER_REASON.NOT_OBJECT],
  ["문자열", '"true"', false, false, JUDGE_ROOT_MARKER_REASON.NOT_OBJECT],
  ["숫자 1", "1", false, false, JUDGE_ROOT_MARKER_REASON.NOT_OBJECT],
  ["null 최상위", "null", false, false, JUDGE_ROOT_MARKER_REASON.NOT_OBJECT],
  [
    "enabled 키 없음",
    "{}",
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.ENABLED_KEY_MISSING,
  ],
  [
    "enabled false",
    '{ "enabled": false }',
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.ENABLED_NOT_TRUE,
  ],
  [
    'enabled "true" 문자열',
    '{ "enabled": "true" }',
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.ENABLED_NOT_TRUE,
  ],
  [
    "enabled 1",
    '{ "enabled": 1 }',
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.ENABLED_NOT_TRUE,
  ],
  [
    "enabled null",
    '{ "enabled": null }',
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.ENABLED_NOT_TRUE,
  ],
  ["정확히 true", MARKER_ON, false, true, JUDGE_ROOT_MARKER_REASON.ENABLED],
  [
    "정확히 true + 다른 키",
    '{ "enabled": true, "why": "x" }',
    false,
    true,
    JUDGE_ROOT_MARKER_REASON.ENABLED,
  ],
  [
    "BOM 붙은 정확히 true",
    String.fromCharCode(0xfeff) + MARKER_ON,
    false,
    true,
    JUDGE_ROOT_MARKER_REASON.ENABLED,
  ],
  [
    "문자열이 아닌 입력(객체)",
    { enabled: true },
    false,
    false,
    JUDGE_ROOT_MARKER_REASON.UNREADABLE,
  ],
];
for (const [name, text, failed, on, token] of MARKER_CELLS) {
  test(`표지 값 칸: ${name} -> on=${on} · ${token}`, () => {
    const r = classifyJudgeRootMarker(text, failed);
    assert.equal(r.on, on);
    assert.equal(r.token, token);
    const g = judgeJudgeRootGuard(
      baseInput({ markerText: text, markerReadFailed: failed }),
    );
    assert.equal(
      g.mode,
      on ? JUDGE_ROOT_MODE.BLOCK : JUDGE_ROOT_MODE.RECORD,
      "켜짐은 정확히 true 하나뿐 -- 그 밖은 전부 기록만",
    );
  });
}

// ───────────── ⑴ 가드 표: state × mode → action · reason · stateChanged ─────────────
const STATE_INPUTS = {
  OK: () => baseInput(),
  BEHIND_OR_DIVERGED: () => baseInput({ headSha: SHA_B }),
  DIRTY: () => baseInput({ scriptsPorcelainCount: 3 }),
  REMOTE_UNREACHABLE: () =>
    baseInput({ remote: { ok: false, reason: "could not read from remote" } }),
};
const EXPECTED_ACTION = {
  OK: { RECORD: "PROCEED", BLOCK: "PROCEED" },
  BEHIND_OR_DIVERGED: { RECORD: "PROCEED_WITH_REASON", BLOCK: "REFUSE" },
  DIRTY: { RECORD: "PROCEED_WITH_REASON", BLOCK: "REFUSE" },
  REMOTE_UNREACHABLE: { RECORD: "PROCEED_WITH_REASON", BLOCK: "REFUSE" },
};
for (const state of Object.keys(STATE_INPUTS)) {
  for (const mode of ["RECORD", "BLOCK"]) {
    test(`가드 표: ${state} × ${mode} -> ${EXPECTED_ACTION[state][mode]}`, () => {
      const input = STATE_INPUTS[state]();
      if (mode === "BLOCK") input.markerText = MARKER_ON;
      const g = judgeJudgeRootGuard(input);
      assert.equal(g.state, state);
      assert.equal(g.mode, mode);
      assert.equal(g.action, EXPECTED_ACTION[state][mode]);
      if (state === "OK") {
        assert.equal(g.reason, "", "정상은 사유 줄이 없다");
      } else {
        assert.match(g.reason, new RegExp(`^JUDGE_ROOT_${state}: `));
        assert.ok(!g.reason.includes("\n"), "사유는 한 줄");
        assert.ok(g.reason.includes(`mode=${mode}`));
      }
      assert.ok(Object.isFrozen(g), "결과는 얼린 객체");
      assert.deepEqual(Object.keys(g).sort(), [
        "action",
        "mode",
        "reason",
        "state",
        "stateChanged",
      ]);
    });
  }
}

test("상태 우선순위: 원격 불가 > 뒤처짐 > 더러움 (셋이 겹치면 가장 앞의 것)", () => {
  const all = baseInput({
    headSha: SHA_B,
    scriptsPorcelainCount: 2,
    remote: { ok: false, reason: "x" },
  });
  assert.equal(judgeJudgeRootGuard(all).state, "REMOTE_UNREACHABLE");
  const two = baseInput({ headSha: SHA_B, scriptsPorcelainCount: 2 });
  assert.equal(judgeJudgeRootGuard(two).state, "BEHIND_OR_DIVERGED");
});

test("원격 확인 불가는 로컬 ref 로 대체하지 않는다 -- 로컬 쪽이 어떤 값이어도 OK 가 되지 않는다", () => {
  for (const remote of [
    { ok: false, reason: "network down" },
    { ok: false },
    null,
    undefined,
    "deadbeef",
    { ok: true },
    { ok: true, sha: "" },
    { ok: true, sha: "not-a-sha" },
    { ok: "true", sha: SHA_A },
  ]) {
    const g = judgeJudgeRootGuard(baseInput({ remote }));
    assert.equal(g.state, "REMOTE_UNREACHABLE", JSON.stringify(remote));
    assert.notEqual(g.state, "OK");
    // 기록만이면 사유 줄 후 진행 · 막기면 거부
    assert.equal(g.action, "PROCEED_WITH_REASON");
    const b = judgeJudgeRootGuard(baseInput({ remote, markerText: MARKER_ON }));
    assert.equal(b.action, "REFUSE");
  }
  const g = judgeJudgeRootGuard(
    baseInput({ remote: { ok: false, reason: "could not read\nfrom remote" } }),
  );
  assert.ok(!g.reason.includes("\n"));
  assert.ok(g.reason.includes("could not read from remote"));
});

test("본체 HEAD 를 못 읽거나 porcelain 을 못 세면 사유 토큰과 함께 이상으로 본다", () => {
  for (const headSha of [null, undefined, "", "xyz", 12345]) {
    const g = judgeJudgeRootGuard(baseInput({ headSha }));
    assert.equal(g.state, "BEHIND_OR_DIVERGED");
    assert.ok(g.reason.includes("HEAD_UNREADABLE"));
  }
  for (const n of [null, undefined, -1, 1.5, "0", NaN]) {
    const g = judgeJudgeRootGuard(baseInput({ scriptsPorcelainCount: n }));
    assert.equal(g.state, "DIRTY");
    assert.ok(g.reason.includes("PORCELAIN_UNREADABLE"));
  }
});

test("SHA 비교는 대소문자와 앞뒤 공백을 무시한다", () => {
  const g = judgeJudgeRootGuard(
    baseInput({
      headSha: ` ${SHA_A.toUpperCase()}\n`,
      remote: { ok: true, sha: SHA_A },
    }),
  );
  assert.equal(g.state, "OK");
});

test("입력이 객체가 아니어도 던지지 않는다 -- 정해진 값 하나", () => {
  for (const bad of [null, undefined, 1, "x", []]) {
    const g = judgeJudgeRootGuard(bad);
    assert.equal(g.state, "REMOTE_UNREACHABLE");
    assert.equal(g.mode, "RECORD");
  }
});

test("입력 객체를 바꾸지 않는다", () => {
  const input = baseInput({ markerText: MARKER_ON, headSha: SHA_B });
  const snapshot = JSON.stringify(input);
  judgeJudgeRootGuard(input);
  assert.equal(JSON.stringify(input), snapshot);
});

// ───────────── ⑴ stateChanged ─────────────
test("stateChanged: 직전 상태와 달라질 때만 참 -- 같은 상태 두 번째 회차는 거짓(받는함 범람 0)", () => {
  const first = judgeJudgeRootGuard(baseInput({ headSha: SHA_B }));
  assert.equal(first.stateChanged, true, "OK(가정) -> 이상 = 바뀜");
  const second = judgeJudgeRootGuard(
    baseInput({ headSha: SHA_B, previousState: first.state }),
  );
  assert.equal(second.stateChanged, false, "같은 이상 상태가 이어지면 거짓");
  const third = judgeJudgeRootGuard(
    baseInput({ headSha: SHA_B, previousState: second.state }),
  );
  assert.equal(third.stateChanged, false, "몇 번째든 거짓");
});

test("stateChanged: 이상 -> 정상 복구도 바뀜 · 처음(직전 없음)의 정상은 바뀜 아님", () => {
  assert.equal(
    judgeJudgeRootGuard(baseInput({ previousState: "DIRTY" })).stateChanged,
    true,
  );
  assert.equal(judgeJudgeRootGuard(baseInput()).stateChanged, false);
  assert.equal(
    judgeJudgeRootGuard(baseInput({ previousState: "garbage" })).stateChanged,
    false,
    "깨진 직전 값은 «정상 가정» -- 정상이면 조용하다",
  );
  assert.equal(
    judgeJudgeRootGuard(baseInput({ previousState: "garbage", headSha: SHA_B }))
      .stateChanged,
    true,
    "깨진 직전 값 + 이상 = 알린다(안전 방향)",
  );
  // 이상 -> 다른 이상
  assert.equal(
    judgeJudgeRootGuard(baseInput({ previousState: "DIRTY", headSha: SHA_B }))
      .stateChanged,
    true,
  );
});

test("stateChanged 는 방식(기록만/막기)과 무관하다", () => {
  for (const markerText of [null, MARKER_ON]) {
    const g = judgeJudgeRootGuard(
      baseInput({
        markerText,
        headSha: SHA_B,
        previousState: "BEHIND_OR_DIVERGED",
      }),
    );
    assert.equal(g.stateChanged, false);
  }
});

// ───────────── ⑴ JUDGE_CLI_MISSING_IN_MASTER (이름 붙은 시험) ─────────────
test("JUDGE_CLI_MISSING_IN_MASTER: 판정 자리에 판정 파일이 없으면 방식과 무관하게 거부 + 사유(기록만 · 막기 둘 다)", () => {
  assert.equal(JUDGE_CLI_MISSING_CODE, "JUDGE_CLI_MISSING_IN_MASTER");
  for (const mode of ["RECORD", "BLOCK", undefined, "garbage", null]) {
    const r = judgeCliMissing({
      relPath: "scripts/check/dispatch-gate-decision.mjs",
      mode,
    });
    assert.equal(r.action, "REFUSE", `mode=${mode}`);
    assert.equal(r.code, "JUDGE_CLI_MISSING_IN_MASTER");
    assert.match(r.reason, /^JUDGE_CLI_MISSING_IN_MASTER: /);
    assert.ok(r.reason.includes("scripts/check/dispatch-gate-decision.mjs"));
    assert.ok(!r.reason.includes("\n"));
    assert.ok(Object.isFrozen(r));
  }
});

// ───────────── ⑵ CLI: 합성 git 저장소 ─────────────
function git(cwd, args) {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=syn",
      "-c",
      "user.email=syn@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

// 합성 «본체 클론»: 베어 저장소(원격) + 클론. 둘 다 임시 폴더 -- 네트워크 0.
function makeMainClone() {
  const dir = mkdtempSync(join(tmpdir(), "hyk507-guard-"));
  const origin = join(dir, "origin.git");
  const seed = join(dir, "seed");
  const root = join(dir, "main");
  mkdirSync(origin);
  git(origin, ["init", "-q", "--bare", "--initial-branch=master"]);
  mkdirSync(join(seed, "scripts", "check"), { recursive: true });
  git(seed, ["init", "-q", "--initial-branch=master"]);
  writeFileSync(
    join(seed, "scripts", "check", "judge.mjs"),
    "process.exit(1);\n",
  );
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "c1"]);
  git(seed, ["remote", "add", "origin", origin]);
  git(seed, ["push", "-q", "origin", "master"]);
  git(dir, ["clone", "-q", origin, root]);
  const inbox = join(dir, "inbox");
  return {
    dir,
    origin,
    seed,
    root,
    inbox,
    marker: join(dir, "judge-root-enforce.json"),
    state: join(dir, "watch", "judge-root-guard-state.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function runGuard(m, extra = []) {
  const r = spawnSync(
    process.execPath,
    [
      GUARD_CLI,
      "check",
      "--judge-root",
      m.root,
      "--marker-path",
      m.marker,
      "--state-path",
      m.state,
      "--inbox-dir",
      m.inbox,
      ...extra,
    ],
    { encoding: "utf8", env: { ...process.env, TZ: "UTC" } },
  );
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const inboxFiles = (m) => (existsSync(m.inbox) ? readdirSync(m.inbox) : []);

test("CLI: 정상 본체(HEAD = origin master · scripts 깨끗) -> exit 0 · 사유 줄 0 · 받는함 0", () => {
  const m = makeMainClone();
  try {
    const r = runGuard(m);
    assert.equal(r.status, 0, r.err + r.out);
    assert.equal(r.out.trim(), "");
    assert.deepEqual(inboxFiles(m), []);
    assert.equal(JSON.parse(readFileSync(m.state, "utf8")).state, "OK");
  } finally {
    m.cleanup();
  }
});

test("CLI 기록만(기본): 본체가 origin master 보다 뒤처지면 사유 줄 1 + exit 0 · 받는함 1줄은 «바뀌는 순간»에만", () => {
  const m = makeMainClone();
  try {
    writeFileSync(
      join(m.seed, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    git(m.seed, ["commit", "-qam", "c2"]);
    git(m.seed, ["push", "-q", "origin", "master"]);
    const r1 = runGuard(m);
    assert.equal(r1.status, 0, "기록만 = 배달은 계속");
    const lines = r1.out.trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1, "사유 줄 1");
    assert.match(lines[0], /^JUDGE_ROOT_BEHIND_OR_DIVERGED: /);
    assert.equal(inboxFiles(m).length, 1, "처음 바뀐 회차 = 받는함 1줄");
    const mail = readFileSync(join(m.inbox, inboxFiles(m)[0]), "utf8");
    assert.ok(mail.includes("BEHIND_OR_DIVERGED"));
    assert.equal(mail.trim().split("\n").length, 1, "받는함은 한 줄");
    // 같은 상태가 이어지는 두 번째 회차 -- 사유 줄은 또 나오지만 받는함은 늘지 않는다
    const r2 = runGuard(m);
    assert.equal(r2.status, 0);
    assert.equal(r2.out.trim().split("\n").length, 1);
    assert.equal(inboxFiles(m).length, 1, "같은 상태 반복 = 받는함 범람 0");
  } finally {
    m.cleanup();
  }
});

test("CLI 기록만: 본체가 더러우면(scripts 쪽 수정) 사유 줄 + exit 0 · 복구되면 받는함 1줄 더", () => {
  const m = makeMainClone();
  try {
    writeFileSync(
      join(m.root, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    const r1 = runGuard(m);
    assert.equal(r1.status, 0);
    assert.match(r1.out, /^JUDGE_ROOT_DIRTY: /);
    assert.equal(inboxFiles(m).length, 1);
    git(m.root, ["checkout", "--", "scripts"]);
    const r2 = runGuard(m);
    assert.equal(r2.status, 0);
    assert.equal(r2.out.trim(), "");
    assert.equal(inboxFiles(m).length, 2, "이상 -> 정상 복구도 바뀜 = 1줄 더");
  } finally {
    m.cleanup();
  }
});

test("CLI: scripts 밖의 더러움(루트 파일 · 추적 안 된 문서)은 본체 scripts porcelain 에 세지 않는다", () => {
  const m = makeMainClone();
  try {
    writeFileSync(join(m.root, "NOTES.txt"), "x");
    const r = runGuard(m);
    assert.equal(r.status, 0);
    assert.equal(r.out.trim(), "");
  } finally {
    m.cleanup();
  }
});

test("CLI 막기(표지 정확히 true): 같은 뒤처짐 · 더러움에서 exit 1 + 사유 줄", () => {
  const m = makeMainClone();
  try {
    writeFileSync(m.marker, MARKER_ON);
    writeFileSync(
      join(m.root, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    const dirty = runGuard(m);
    assert.equal(dirty.status, 1);
    assert.match(dirty.out, /^JUDGE_ROOT_DIRTY: .*mode=BLOCK/);
    git(m.root, ["checkout", "--", "scripts"]);
    writeFileSync(
      join(m.seed, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    git(m.seed, ["commit", "-qam", "c2"]);
    git(m.seed, ["push", "-q", "origin", "master"]);
    const behind = runGuard(m);
    assert.equal(behind.status, 1);
    assert.match(behind.out, /^JUDGE_ROOT_BEHIND_OR_DIVERGED: /);
  } finally {
    m.cleanup();
  }
});

test("CLI 표지가 «정확히 true» 가 아니면(문자열 · 1 · 깨진 JSON) 막기는 켜지지 않는다 -- 같은 이상에서 exit 0", () => {
  const m = makeMainClone();
  try {
    writeFileSync(
      join(m.root, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    for (const text of [
      '{ "enabled": "true" }',
      '{ "enabled": 1 }',
      "{ broken",
    ]) {
      writeFileSync(m.marker, text);
      assert.equal(runGuard(m).status, 0, text);
    }
  } finally {
    m.cleanup();
  }
});

test("CLI 원격 확인 불가: 기록만 = 사유 줄 후 exit 0 · 막기 = exit 1 · 로컬 origin/master ref 가 맞아도 대체하지 않는다", () => {
  const m = makeMainClone();
  try {
    // 로컬 ref origin/master 는 HEAD 와 같다(클론 직후) -- 대체하면 OK 로 보일 자리
    assert.equal(
      git(m.root, ["rev-parse", "HEAD"]),
      git(m.root, ["rev-parse", "refs/remotes/origin/master"]),
    );
    git(m.root, [
      "remote",
      "set-url",
      "origin",
      join(m.dir, "does-not-exist.git"),
    ]);
    const rec = runGuard(m);
    assert.equal(rec.status, 0);
    assert.match(rec.out, /^JUDGE_ROOT_REMOTE_UNREACHABLE: /);
    assert.equal(inboxFiles(m).length, 1);
    writeFileSync(m.marker, MARKER_ON);
    const blk = runGuard(m);
    assert.equal(blk.status, 1);
    assert.match(blk.out, /^JUDGE_ROOT_REMOTE_UNREACHABLE: .*mode=BLOCK/);
  } finally {
    m.cleanup();
  }
});

test("CLI 인자 오류 · 본체 경로가 git 저장소가 아님 -> 던지지 않고 exit 2/1 + 사유", () => {
  const noArgs = spawnSync(process.execPath, [GUARD_CLI, "check"], {
    encoding: "utf8",
  });
  assert.equal(noArgs.status, 2);
  assert.ok(noArgs.stderr.includes("usage"));
  const dir = mkdtempSync(join(tmpdir(), "hyk507-notrepo-"));
  try {
    const r = spawnSync(
      process.execPath,
      [GUARD_CLI, "check", "--judge-root", dir],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0, "기록만 기본: 저장소가 아니어도 사유 줄 후 진행");
    assert.match(
      r.stdout,
      /^JUDGE_ROOT_(REMOTE_UNREACHABLE|BEHIND_OR_DIVERGED): /,
    );
    assert.ok(!r.stderr.includes("at "), "스택 트레이스 0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI 받는함 쓰기 실패(폴더 자리에 파일)는 배달을 막지 않는다", () => {
  const m = makeMainClone();
  try {
    writeFileSync(m.inbox, "i am a file, not a dir");
    writeFileSync(
      join(m.root, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    const r = runGuard(m);
    assert.equal(r.status, 0);
    assert.match(r.out, /^JUDGE_ROOT_DIRTY: /m);
  } finally {
    m.cleanup();
  }
});

test("JUDGE_CLI_MISSING_IN_MASTER (CLI): 판정 자리에 파일이 없으면 기록만 · 막기 둘 다 exit 1 + 사유", () => {
  const m = makeMainClone();
  try {
    for (const markerText of [null, MARKER_ON]) {
      if (markerText) writeFileSync(m.marker, markerText);
      const missing = spawnSync(
        process.execPath,
        [
          GUARD_CLI,
          "check-cli",
          "--judge-root",
          m.root,
          "--rel",
          "scripts/check/nope.mjs",
          "--marker-path",
          m.marker,
        ],
        { encoding: "utf8" },
      );
      assert.equal(missing.status, 1, `marker=${markerText}`);
      assert.match(missing.stdout, /^JUDGE_CLI_MISSING_IN_MASTER: /);
      const present = spawnSync(
        process.execPath,
        [
          GUARD_CLI,
          "check-cli",
          "--judge-root",
          m.root,
          "--rel",
          "scripts/check/judge.mjs",
          "--marker-path",
          m.marker,
        ],
        { encoding: "utf8" },
      );
      assert.equal(present.status, 0, present.stdout + present.stderr);
    }
  } finally {
    m.cleanup();
  }
});

test("TZ=UTC 자식 1회: 같은 합성 표본이 시계 설정과 무관하게 같은 결과(자식 env 에 TZ 를 심었다)", () => {
  const m = makeMainClone();
  try {
    writeFileSync(
      join(m.root, "scripts", "check", "judge.mjs"),
      "process.exit(0);\n",
    );
    const r = spawnSync(
      process.execPath,
      [
        GUARD_CLI,
        "check",
        "--judge-root",
        m.root,
        "--marker-path",
        m.marker,
        "--state-path",
        m.state,
      ],
      { encoding: "utf8", env: { ...process.env, TZ: "UTC" } },
    );
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^JUDGE_ROOT_DIRTY: /);
    const st = JSON.parse(readFileSync(m.state, "utf8"));
    assert.match(st.at, /Z$/, "상태 시각은 UTC ISO");
  } finally {
    m.cleanup();
  }
});
