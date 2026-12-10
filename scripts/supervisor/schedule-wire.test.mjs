// HYK-185 gap#69 (coder-task.md §7, §3) -- schedule-wire.mjs CLI 계약
// 시험.
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 이 스위트가 100% 통과해도 "실제 스케줄러가 등록됐다"를 증명하지
//    않는다 -- `exec`를 항상 주입해 실제 `schtasks.exe`를 호출하지
//    않는다(coder-task.md §2-1, 시험도 실제 스케줄러를 건드리면 안 됨).
// 2. 표본 수와 조건 -- 각 test 이름/설명에 분모를 명시한다.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runScheduleWire, EXIT_CODE } from "./schedule-wire.mjs";

function repoRoot() {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
}
const ROOT = repoRoot();
const preStatus = execFileSync("git", ["status", "--porcelain"], {
  cwd: ROOT,
  encoding: "utf8",
});
const NOW_ISO = "2026-08-03T18:00:00+09:00";
const NOW_MS = Date.parse(NOW_ISO);
const EXPIRES_IN_7D = new Date(NOW_MS + 7 * 24 * 3600_000).toISOString();

function commonArgs(extra = []) {
  return [
    "--repo-root",
    ROOT,
    "--node-path",
    "C:\\Program Files\\nodejs\\node.exe",
    "--watch-dir",
    "D:\\문서관리\\하네스-관제실\\watch",
    "--interval-minutes",
    "10",
    "--expires-at",
    EXPIRES_IN_7D,
    "--run-as-user",
    "HOST\\hykim",
    "--now",
    NOW_ISO,
    ...extra,
  ];
}

function neverCalledExec() {
  throw new Error(
    "exec must not be called without --confirm (RED signal precondition)",
  );
}

test("plan: dry-run always, never calls exec, prints §3-c fields (1/1)", () => {
  const { output, exitCode } = runScheduleWire(["plan", ...commonArgs()], {
    exec: neverCalledExec,
  });
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.match(output, /작업 이름:/);
  assert.match(output, /해제 방법:/);
});

test("register: without --confirm, exec is never called and exit code signals NOT_EXECUTED (1/1)", () => {
  const { output, exitCode } = runScheduleWire(["register", ...commonArgs()], {
    exec: neverCalledExec,
  });
  assert.equal(exitCode, EXIT_CODE.NOT_EXECUTED);
  assert.match(output, /DRY_RUN\(register\)/);
  assert.match(output, /schtasks \/Create/);
});

test("unregister: without --confirm, exec is never called and exit code signals NOT_EXECUTED (1/1)", () => {
  const { output, exitCode } = runScheduleWire(
    ["unregister", ...commonArgs()],
    { exec: neverCalledExec },
  );
  assert.equal(exitCode, EXIT_CODE.NOT_EXECUTED);
  assert.match(output, /DRY_RUN\(unregister\)/);
  assert.match(output, /schtasks \/Delete/);
});

test("register: with --confirm (mock exec only -- real schtasks never invoked), exec is called with the exact planned args (1/1)", () => {
  const calls = [];
  const { exitCode } = runScheduleWire(
    ["register", ...commonArgs(["--confirm"])],
    {
      exec: (cmd, args) => {
        // HYK-372: register 는 등록 전에 라이브 정의를 읽는다 -- 이 칸은 «라이브
        // 없음»을 주입해 기존 기대(등록 호출 1건)를 그대로 잰다(단언 무변경).
        if (args[0] === "/Query") {
          if (args.includes("/XML")) throw new Error("ERROR: not found");
          return '"\\Other\\Task","N/A","Ready"\r\n';
        }
        calls.push([cmd, args]);
        return "SUCCESS: registered.";
      },
    },
  );
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "schtasks");
  assert.deepEqual(calls[0][1].slice(0, 2), ["/Create", "/SC"]);
});

test("register: rejected plan (e.g. missing expiresAt) never reaches exec, even with --confirm (1/1)", () => {
  const args = [
    "--repo-root",
    ROOT,
    "--node-path",
    "C:\\Program Files\\nodejs\\node.exe",
    "--watch-dir",
    "D:\\문서관리\\하네스-관제실\\watch",
    "--interval-minutes",
    "10",
    "--run-as-user",
    "HOST\\hykim",
    "--now",
    NOW_ISO,
    "--confirm",
  ]; // --expires-at 생략(고의 -- 계획 거부를 유도).
  const { exitCode } = runScheduleWire(["register", ...args], {
    exec: neverCalledExec,
  });
  assert.equal(exitCode, EXIT_CODE.PLAN_REJECTED);
});

test("status: missing/malformed alive record -> UNKNOWN, never ALIVE (2/2: ENOENT, malformed JSON)", () => {
  const missing = runScheduleWire(
    [
      "status",
      "--watch-dir",
      "C:\\nonexistent-watch-dir-xyz",
      "--now",
      NOW_ISO,
    ],
    {
      readFn: () => {
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
    },
  );
  assert.match(missing.output, /UNKNOWN/);
  const malformed = runScheduleWire(
    ["status", "--watch-dir", "C:\\whatever", "--now", NOW_ISO],
    {
      readFn: () => "not json",
    },
  );
  assert.match(malformed.output, /UNKNOWN/);
});

test("status: fresh record -> ALIVE (1/1)", () => {
  const result = runScheduleWire(
    [
      "status",
      "--watch-dir",
      "C:\\whatever",
      "--now",
      NOW_ISO,
      "--stale-after-s",
      "900",
    ],
    {
      readFn: () => JSON.stringify({ recordedAtMs: NOW_MS - 60_000 }),
    },
  );
  assert.match(result.output, /^ALIVE/);
  assert.equal(result.exitCode, EXIT_CODE.OK);
});

// ---------------------------------------------------------------------------
// HYK-369 3R P2-1(2R 검토 반려) -- `--conhost-path`로 존재하지 않는
// 경로를 명시 오버라이드하면, 등록 실행까지 가지 않고 `plan`/`register`
// 드라이런 단계에서 바로 잡힌다(검토자 재현: 이전엔 `MISSING_CONHOST_
// PLAN_EXIT=0`로 조용히 통과했다). `schedule-plan-core.mjs`는 "I/O 0"
// 순수 함수 계약이 있어 존재 확인을 할 수 없으므로, 이미 fs를 다루는
// 이 결선 계층(`schedule-wire.mjs`)에 검증을 뒀다 -- injected `existsFn`
// 으로 실제 파일시스템을 건드리지 않고 both 방향(있음/없음)을 잰다.
// ---------------------------------------------------------------------------
test("plan: --conhost-path가 존재하지 않으면 PLAN_REJECTED(CONHOST_NOT_FOUND)로 즉시 거부한다(1/1)", () => {
  const { output, exitCode } = runScheduleWire(
    [
      "plan",
      ...commonArgs(["--conhost-path", "Z:\\not-installed\\conhost.exe"]),
    ],
    { exec: neverCalledExec, existsFn: () => false },
  );
  assert.equal(exitCode, EXIT_CODE.PLAN_REJECTED);
  assert.match(output, /CONHOST_NOT_FOUND/);
  assert.match(output, /Z:\\not-installed\\conhost\.exe/);
});

test("register: --conhost-path가 존재하지 않으면 --confirm과 무관하게 exec에 닿지 못한다(1/1)", () => {
  const { exitCode } = runScheduleWire(
    [
      "register",
      ...commonArgs([
        "--conhost-path",
        "Z:\\not-installed\\conhost.exe",
        "--confirm",
      ]),
    ],
    { exec: neverCalledExec, existsFn: () => false },
  );
  assert.equal(exitCode, EXIT_CODE.PLAN_REJECTED);
});

test("plan: --conhost-path를 안 주면(기본값) existsFn이 참을 반환하는 한 그대로 통과한다(1/1)", () => {
  const { exitCode } = runScheduleWire(["plan", ...commonArgs()], {
    exec: neverCalledExec,
    existsFn: () => true,
  });
  assert.equal(exitCode, EXIT_CODE.OK);
});

test("unknown subcommand -> INVALID_ARGUMENTS, exec never called (1/1)", () => {
  const { exitCode } = runScheduleWire(["bogus"], { exec: neverCalledExec });
  assert.equal(exitCode, EXIT_CODE.INVALID_ARGUMENTS);
});

// ---------------------------------------------------------------------------
// HYK-372 -- register 는 등록 «전에» 라이브 예약 작업 정의를 먼저 읽는다.
// 계획에 없는 라이브 토큰이 있으면 기본 거부 · --preserve-live-args 일 때만
// 보존 · 라이브를 못 읽으면 거부. 전부 가짜 exec(실제 schtasks 0) -- 기대값
// (빠질 토큰 목록 · 덧붙인 순서 · /TR 원문)은 아래에 손으로 적은 값이다.
//
// 이 칸들이 보장하지 않는 것: 실제 schtasks.exe 의 출력 모양 · 콘솔 코드페이지 ·
// 로캘별 오류 문구(실제 schtasks 호출 0이라 못 쟀다). 가짜 exec 가 흉내 낸
// 모양(관제실 백업 XML 의 Command/Arguments 구조)에 대해서만 말한다.
// ---------------------------------------------------------------------------
const LV = {
  conhost: "C:\\Windows\\System32\\conhost.exe",
  node: "C:\\Program Files\\nodejs\\node.exe",
  repo: "C:\\work\\repo",
  watch: "D:\\watch",
  user: "HOST\\hykim",
};
// 계획이 만들 /TR 원문(손으로 적은 기대값).
const PLAN_TR =
  '"C:\\Windows\\System32\\conhost.exe" --headless -- "C:\\Program Files\\nodejs\\node.exe" "C:\\work\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "C:\\work\\repo" --watch-dir "D:\\watch"';
// 라이브 Arguments 의 «계획과 같은 부분»(실제 라이브처럼 경로는 / 로 적었다).
const LIVE_BASE =
  '--headless -- "C:/Program Files/nodejs/node.exe" "C:\\work\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "C:/work/repo" --watch-dir "D:/watch"';
// 손으로 덧붙인 라이브 인자(각성 3종 + outbox-dir) -- 값에 공백이 든 묶음 포함.
const LIVE_EXTRA =
  '--wake --admission-sweep-ledger "D:/ledger dir/admission-ledger.json" --wake-live --outbox-dir "D:/x"';
const LIVE_EXTRA_LIST = [
  "--wake",
  '--admission-sweep-ledger "D:/ledger dir/admission-ledger.json"',
  "--wake-live",
  '--outbox-dir "D:/x"',
];
const TASK_LISTED = '"\\HARNESS\\OrchStallWatch","N/A","Ready"\r\n';
const OTHER_LISTED = '"\\Other\\Task","N/A","Ready"\r\n';

function liveXml(argumentsText, command = LV.conhost) {
  return `<?xml version="1.0" encoding="UTF-16"?>\r\n<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">\r\n  <Actions Context="Author">\r\n    <Exec>\r\n      <Command>${command}</Command>\r\n      <Arguments>${argumentsText}</Arguments>\r\n    </Exec>\r\n  </Actions>\r\n</Task>`;
}

function liveCliArgs(extra = []) {
  return [
    "--repo-root",
    LV.repo,
    "--node-path",
    LV.node,
    "--watch-dir",
    LV.watch,
    "--conhost-path",
    LV.conhost,
    "--interval-minutes",
    "10",
    "--expires-at",
    EXPIRES_IN_7D,
    "--run-as-user",
    LV.user,
    "--now",
    NOW_ISO,
    ...extra,
  ];
}

// {xml, xmlThrows, list, listThrows} -> {exec, calls}. 모든 호출의 인자를 기록한다.
function fakeSchtasks({ xml, xmlThrows, list = "", listThrows } = {}) {
  const calls = [];
  const exec = (cmd, args) => {
    assert.equal(cmd, "schtasks");
    calls.push(args);
    if (args[0] === "/Query" && args.includes("/XML")) {
      if (xmlThrows) throw new Error(xmlThrows);
      return xml;
    }
    if (args[0] === "/Query") {
      if (listThrows) throw new Error(listThrows);
      return list;
    }
    if (args[0] === "/Create") return "SUCCESS: registered.";
    throw new Error(`unexpected schtasks call: ${args.join(" ")}`);
  };
  return { exec, calls };
}

function registerWith(fake, extra = []) {
  return runScheduleWire(
    ["register", ...liveCliArgs(["--confirm", ...extra])],
    {
      exec: fake.exec,
      existsFn: () => true,
    },
  );
}

const creates = (calls) => calls.filter((a) => a[0] === "/Create");
const trOf = (createArgs) => createArgs[createArgs.indexOf("/TR") + 1];

test("register(HYK-372) 라이브 없음: /XML 조회 실패 + 작업 목록에 이름 없음 -> 기존 거동 그대로 등록, /TR = 계획 원문 (1/1)", () => {
  const fake = fakeSchtasks({
    xmlThrows: "ERROR: not found",
    list: OTHER_LISTED,
  });
  const { exitCode } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.deepEqual(
    fake.calls.map((a) => a[0]),
    ["/Query", "/Query", "/Create"],
  );
  assert.equal(creates(fake.calls).length, 1);
  assert.equal(trOf(creates(fake.calls)[0]), PLAN_TR);
});

test("register(HYK-372) 라이브 = 계획과 같음(경로 구분자만 다름): 등록하고 /TR = 계획 원문 (1/1)", () => {
  const fake = fakeSchtasks({ xml: liveXml(LIVE_BASE) });
  const { exitCode } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.deepEqual(
    fake.calls.map((a) => a[0]),
    ["/Query", "/Create"],
  );
  assert.equal(trOf(creates(fake.calls)[0]), PLAN_TR);
});

test("register(HYK-372) 라이브에 계획 밖 토큰 있음(기본): 등록 호출 0 · 거부 · 빠질 토큰을 라이브 원문 순서로 나열 (1/1)", () => {
  const fake = fakeSchtasks({ xml: liveXml(`${LIVE_BASE} ${LIVE_EXTRA}`) });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_ARGS_REFUSED);
  assert.match(output, /^LIVE_ARGS_WOULD_BE_DROPPED/);
  assert.equal(creates(fake.calls).length, 0);
  const listed = output.split("\n").filter((l) => l.startsWith("  "));
  assert.deepEqual(
    listed,
    LIVE_EXTRA_LIST.map((t) => `  ${t}`),
  );
  assert.match(output, /--preserve-live-args/);
});

test("register(HYK-372) 같은 경우 + --preserve-live-args: 계획 인자 뒤에 라이브 원문 순서로 덧붙여 등록(값을 가진 플래그는 값과 한 묶음) (1/1)", () => {
  const fake = fakeSchtasks({ xml: liveXml(`${LIVE_BASE} ${LIVE_EXTRA}`) });
  const { exitCode, output } = registerWith(fake, ["--preserve-live-args"]);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(creates(fake.calls).length, 1);
  assert.equal(
    trOf(creates(fake.calls)[0]),
    `${PLAN_TR} ${LIVE_EXTRA_LIST.join(" ")}`,
  );
  assert.match(output, /4묶음을 보존/);
});

test("register(HYK-372) 라이브 조회 실패: 등록 호출 0 · LIVE_READ_FAILED, --preserve-live-args 로도 못 넘는다 (3/3: 목록도 실패, 목록에는 있음, 보존 인자)", () => {
  const cases = [
    { xmlThrows: "ERROR: Access is denied.", listThrows: "ERROR: boom" },
    { xmlThrows: "ERROR: Access is denied.", list: TASK_LISTED },
  ];
  for (const c of cases) {
    const fake = fakeSchtasks(c);
    const { exitCode, output } = registerWith(fake);
    assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED, JSON.stringify(c));
    assert.match(output, /^LIVE_READ_FAILED/);
    assert.equal(creates(fake.calls).length, 0);
  }
  const fake = fakeSchtasks({ xmlThrows: "ERROR: denied", list: TASK_LISTED });
  const { exitCode } = registerWith(fake, ["--preserve-live-args"]);
  assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED);
  assert.equal(creates(fake.calls).length, 0);
});

test("register(HYK-372) 라이브 XML 깨짐/모르는 모양: 등록 호출 0 · LIVE_READ_FAILED (8/8)", () => {
  const twoExec = liveXml(LIVE_BASE).replace(
    "</Actions>",
    "<Exec><Command>x.exe</Command></Exec></Actions>",
  );
  const broken = [
    ["빈 출력", ""],
    ["XML 아님", "not xml at all"],
    ["Exec 없음", "<Task></Task>"],
    ["Exec 2개", twoExec],
    ["큰따옴표 안 닫힘", liveXml(`${LIVE_BASE} --outbox-dir "D:/x`)],
    ["해독 실패 문자", liveXml(`${LIVE_BASE} --outbox-dir "D:/\uFFFD\uFFFD"`)],
    ["Command 비어 있음", liveXml(LIVE_BASE, "")],
    [
      "실행기 없음",
      liveXml('--headless -- "C:/Program Files/nodejs/node.exe" --wake'),
    ],
  ];
  for (const [name, xml] of broken) {
    const fake = fakeSchtasks({ xml });
    const { exitCode, output } = registerWith(fake);
    assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED, name);
    assert.match(output, /^LIVE_READ_FAILED/, name);
    assert.equal(creates(fake.calls).length, 0, name);
  }
});

test("register(HYK-372) 실행기 앞 옵션(node 옵션)이 계획에 없으면 덧붙여 보존할 수 없어 --preserve-live-args 로도 거부 (1/1)", () => {
  const xml = liveXml(
    '--headless -- "C:/Program Files/nodejs/node.exe" --max-old-space-size=4096 "C:\\work\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "C:/work/repo" --watch-dir "D:/watch"',
  );
  const fake = fakeSchtasks({ xml });
  const { exitCode, output } = registerWith(fake, ["--preserve-live-args"]);
  assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED);
  assert.match(output, /--max-old-space-size=4096/);
  assert.equal(creates(fake.calls).length, 0);
});

// HYK-372 2R P1-1 -- 실행기 앞부분의 «따옴표로 감싼 옵션» · «위치 토큰»도 계획
// 앞부분에 없으면 조용히 사라지지 않는다(재현 입력은 1R 검토 원문 그대로).
test('register(HYK-372 2R P1-1) 실행기 앞 «따옴표로 감싼» node 옵션 "--max-old-space-size=4096" 이 계획에 없으면 기본·보존 둘 다 LIVE_READ_FAILED 로 거부하고 토큰을 나열한다 (2/2: 기본, --preserve-live-args)', () => {
  const xml = liveXml(
    '--headless -- "C:/Program Files/nodejs/node.exe" "--max-old-space-size=4096" "C:\\work\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "C:/work/repo" --watch-dir "D:/watch"',
  );
  for (const extra of [[], ["--preserve-live-args"]]) {
    const fake = fakeSchtasks({ xml });
    const { exitCode, output } = registerWith(fake, extra);
    assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED, extra.join(" "));
    assert.match(output, /^LIVE_READ_FAILED/);
    assert.ok(
      output.includes('"--max-old-space-size=4096"'),
      `출력에 소실될 따옴표 옵션이 나열돼야 한다: ${output}`,
    );
    assert.equal(creates(fake.calls).length, 0, extra.join(" "));
  }
});

test('register(HYK-372 2R P1-1) 실행기 앞 위치 토큰 "C:/pre/loader.mjs" 가 계획에 없으면 기본·보존 둘 다 LIVE_READ_FAILED 로 거부하고 토큰을 나열한다 (2/2: 기본, --preserve-live-args)', () => {
  const xml = liveXml(
    '--headless -- "C:/Program Files/nodejs/node.exe" "C:/pre/loader.mjs" "C:\\work\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "C:/work/repo" --watch-dir "D:/watch"',
  );
  for (const extra of [[], ["--preserve-live-args"]]) {
    const fake = fakeSchtasks({ xml });
    const { exitCode, output } = registerWith(fake, extra);
    assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED, extra.join(" "));
    assert.match(output, /^LIVE_READ_FAILED/);
    assert.ok(
      output.includes('"C:/pre/loader.mjs"'),
      `출력에 소실될 위치 토큰이 나열돼야 한다: ${output}`,
    );
    assert.equal(creates(fake.calls).length, 0, extra.join(" "));
  }
});

// HYK-372 2R P2-1 -- 키 비교는 정확 일치(watch-run.mjs 인자 루프와 같다). 계획
// 플래그와 이름이 «비슷한» 토큰(`=` 형태 · 대소문자 변형)과 그 뒤 값 토큰이
// 계획 플래그로 오인돼 조용히 사라지지 않는다.
test("register(HYK-372 2R P2-1) 계획 플래그와 이름이 비슷한 --watch-dir=D:/z 는 계획 플래그로 오인되지 않아 뒤 토큰과 한 묶음으로 나열된다 (1/1)", () => {
  const fake = fakeSchtasks({
    xml: liveXml(`${LIVE_BASE} --watch-dir=D:/z extra`),
  });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_ARGS_REFUSED);
  assert.deepEqual(
    output.split("\n").filter((l) => l.startsWith("  ")),
    ["  --watch-dir=D:/z extra"],
  );
  assert.equal(creates(fake.calls).length, 0);
});

test('register(HYK-372 2R P2-1) 대소문자 변형 --Watch-Dir "D:/q" 는 계획 플래그로 오인되지 않아 값과 한 묶음으로 나열된다 (1/1)', () => {
  const fake = fakeSchtasks({
    xml: liveXml(`${LIVE_BASE} --Watch-Dir "D:/q"`),
  });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_ARGS_REFUSED);
  assert.deepEqual(
    output.split("\n").filter((l) => l.startsWith("  ")),
    ['  --Watch-Dir "D:/q"'],
  );
  assert.equal(creates(fake.calls).length, 0);
});

// HYK-372 2R P2-3 -- /XML 조회 실패 뒤 목록 조회가 «성공»이어도 해석된 행이 0 이면
// «없음»이 아니라 «조회 실패»다(목록을 읽지 못한 것을 라이브 없음으로 접지 않는다).
test("register(HYK-372 2R P2-3) /XML 실패 + 작업 목록이 빈 출력(해석된 행 0) -> 없음이 아니라 LIVE_READ_FAILED, 등록 호출 0 (1/1)", () => {
  const fake = fakeSchtasks({ xmlThrows: "ERROR: denied", list: "" });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED);
  assert.match(output, /^LIVE_READ_FAILED/);
  assert.equal(creates(fake.calls).length, 0);
});

test("register(HYK-372 2R P2-3) /XML 실패 + 작업 목록이 NUL 섞인 출력(UTF-16 을 UTF-8 로 읽은 모양 -- 해석된 행 0) -> LIVE_READ_FAILED, 등록 호출 0 (1/1)", () => {
  const nulMixed = [...TASK_LISTED].join("\u0000");
  const fake = fakeSchtasks({ xmlThrows: "ERROR: denied", list: nulMixed });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_READ_FAILED);
  assert.match(output, /^LIVE_READ_FAILED/);
  assert.equal(creates(fake.calls).length, 0);
});

test("register(HYK-372) 계획이 이미 가진 플래그는 값이 달라도 값과 함께 건너뛴다(계획의 값이 이긴다) -> 거부 없이 /TR = 계획 원문 (1/1)", () => {
  const xml = liveXml(
    '--headless -- "C:/Program Files/nodejs/node.exe" "C:\\other\\repo\\scripts\\supervisor\\watch-run.mjs" --repo-root "D:/other repo" --watch-dir "D:/other-watch"',
  );
  const fake = fakeSchtasks({ xml });
  const { exitCode } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(trOf(creates(fake.calls)[0]), PLAN_TR);
  // HYK-372 2R P2-2 -- 위 단언은 무변. 값이 바뀐 플래그마다 «라이브 값 → 계획 값»
  // 1줄이 출력에 남는다(추가 단언).
  const again = registerWith(fakeSchtasks({ xml }));
  assert.deepEqual(
    again.output.split("\n").filter((l) => l.startsWith("계획 값 적용:")),
    [
      '계획 값 적용: --repo-root 라이브 값 "D:/other repo" → 계획 값 "C:\\work\\repo"',
      '계획 값 적용: --watch-dir 라이브 값 "D:/other-watch" → 계획 값 "D:\\watch"',
    ],
  );
});

test('register(HYK-372 2R P2-2) 계획 플래그가 라이브에 중복(뒤에 한 번 더)돼 있으면 계획 값으로 등록하되 "라이브 값 → 계획 값" 1줄을 남긴다, 거부 없음 (1/1)', () => {
  const fake = fakeSchtasks({
    xml: liveXml(`${LIVE_BASE} --watch-dir "D:/override"`),
  });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(trOf(creates(fake.calls)[0]), PLAN_TR);
  assert.deepEqual(
    output.split("\n").filter((l) => l.startsWith("계획 값 적용:")),
    [
      '계획 값 적용: --watch-dir 라이브 값 "D:/watch", "D:/override" → 계획 값 "D:\\watch"',
    ],
  );
});

test("register(HYK-372 2R P2-2) 라이브 값이 계획 값과 같으면(경로 구분자만 다름) «라이브 값 → 계획 값» 줄은 0 (1/1)", () => {
  const fake = fakeSchtasks({ xml: liveXml(LIVE_BASE) });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(output.includes("계획 값 적용:"), false);
  assert.equal(output.includes("→"), false);
});

test("register(HYK-372) 플래그의 값이 계획의 다른 값과 같아도 값은 플래그와 한 묶음으로 보존된다 (1/1)", () => {
  const xml = liveXml(`${LIVE_BASE} --outbox-dir "D:/watch"`);
  const fake = fakeSchtasks({ xml });
  const { exitCode } = registerWith(fake, ["--preserve-live-args"]);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(
    trOf(creates(fake.calls)[0]),
    `${PLAN_TR} --outbox-dir "D:/watch"`,
  );
});

test("register(HYK-372) 계획이 이미 가진 토큰은 보존 때도 두 번 넣지 않는다 (1/1)", () => {
  const xml = liveXml(`${LIVE_BASE} ${LIVE_EXTRA}`);
  const fake = fakeSchtasks({ xml });
  registerWith(fake, ["--preserve-live-args"]);
  const tr = trOf(creates(fake.calls)[0]);
  assert.equal(tr.split("--repo-root").length - 1, 1);
  assert.equal(tr.split("--watch-dir").length - 1, 1);
  assert.equal(tr.split("--headless").length - 1, 1);
});

test('register(HYK-372) 값 없는 낱개 토큰("0" 등 -- HYK-369 반례)도 계획에 없으면 빠질 토큰으로 나열한다 (1/1)', () => {
  const fake = fakeSchtasks({ xml: liveXml(`${LIVE_BASE} 0`) });
  const { exitCode, output } = registerWith(fake);
  assert.equal(exitCode, EXIT_CODE.LIVE_ARGS_REFUSED);
  assert.deepEqual(
    output.split("\n").filter((l) => l.startsWith("  ")),
    ["  0"],
  );
  assert.equal(creates(fake.calls).length, 0);
});

test("register(HYK-372) 라이브 XML 의 엔티티(&quot; &amp;)는 풀어서 비교·보존한다 (1/1)", () => {
  const xml = liveXml(`${LIVE_BASE} --outbox-dir &quot;D:/a&amp;b&quot;`);
  const fake = fakeSchtasks({ xml });
  const { exitCode } = registerWith(fake, ["--preserve-live-args"]);
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(
    trOf(creates(fake.calls)[0]),
    `${PLAN_TR} --outbox-dir "D:/a&b"`,
  );
});

test("register(HYK-372) 드라이런(--confirm 없음)은 --preserve-live-args 가 있어도 exec 를 부르지 않고 라이브 대조 안내 줄을 낸다 (1/1)", () => {
  const { exitCode, output } = runScheduleWire(
    ["register", ...liveCliArgs(["--preserve-live-args"])],
    { exec: neverCalledExec, existsFn: () => true },
  );
  assert.equal(exitCode, EXIT_CODE.NOT_EXECUTED);
  assert.match(output, /^DRY_RUN\(register\)/);
  assert.match(output, /라이브 대조:/);
});

test("unregister(HYK-372) --confirm 은 라이브 정의를 읽지 않는다: exec 호출은 /Delete 1건뿐 (1/1)", () => {
  const calls = [];
  const { exitCode } = runScheduleWire(
    ["unregister", ...liveCliArgs(["--confirm"])],
    {
      exec: (cmd, args) => {
        calls.push(args);
        return "SUCCESS";
      },
      existsFn: () => true,
    },
  );
  assert.equal(exitCode, EXIT_CODE.OK);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/Delete");
});

// ---------------------------------------------------------------------------
// (g) 판별력 자동화 -- copy-and-mutate. 신규 파일이라 아직 HEAD에 없으면
// 명시적 사유로 skip한다.
// ---------------------------------------------------------------------------
let CORE_SRC = null;
try {
  CORE_SRC = execFileSync(
    "git",
    ["show", "HEAD:scripts/supervisor/schedule-wire.mjs"],
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  );
} catch {
  CORE_SRC = null;
}
const SRC_COMMITTED = CORE_SRC !== null;
const NOT_COMMITTED_SKIP_REASON =
  "schedule-wire.mjs가 신규 파일이라 아직 커밋되지 않아 git HEAD 추적본에 없다 -- 커밋 후 이 mutation은 자동으로 실행된다(no-op 아님, SRC_COMMITTED가 그때 true가 되어 이 skip이 해제됨).";

async function importMutatedCopy(mutate) {
  const dir = fs.mkdtempSync(join(tmpdir(), "nc-schedule-wire-mutant-"));
  const mutated = mutate(CORE_SRC);
  const filePath = join(dir, "schedule-wire.mutant.mjs");
  fs.writeFileSync(filePath, mutated, "utf8");
  fs.copyFileSync(
    join(ROOT, "scripts", "supervisor", "schedule-plan-core.mjs"),
    join(dir, "schedule-plan-core.mjs"),
  );
  fs.copyFileSync(
    join(ROOT, "scripts", "supervisor", "watch-freshness-core.mjs"),
    join(dir, "watch-freshness-core.mjs"),
  );
  try {
    return await import(`file://${filePath.replace(/\\/g, "/")}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test(
  "NC mutation/schedule-wire #1 (필수): --confirm 요구 제거 -> RED (확인 없이도 exec가 호출됨)",
  { skip: !SRC_COMMITTED && NOT_COMMITTED_SKIP_REASON },
  async () => {
    const mutant = await importMutatedCopy((src) =>
      src.replace(
        '  if (!cli.confirm) {\n    return {\n      output: `DRY_RUN(${kind}): --confirm 없이는 실행하지 않는다.\\nschtasks ${args.join(" ")}\\n\\n${built.plan.humanSummary}`,\n      exitCode: EXIT_CODE.NOT_EXECUTED,\n    };\n  }\n',
        "",
      ),
    );
    let called = false;
    mutant.runScheduleWire(["register", ...commonArgs()], {
      exec: () => {
        called = true;
        return "ok";
      },
    });
    assert.equal(
      called,
      true,
      "mutant must call exec without --confirm (RED signal; proves the --confirm gate is load-bearing)",
    );
  },
);

// ---------------------------------------------------------------------------
// 원상복구 단언(coder-task.md §2 비타협 #6·#7).
// ---------------------------------------------------------------------------
after(() => {
  const postStatus = execFileSync("git", ["status", "--porcelain"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(
    postStatus,
    preStatus,
    "schedule-wire.test.mjs must leave the real worktree exactly as it found it",
  );
});
