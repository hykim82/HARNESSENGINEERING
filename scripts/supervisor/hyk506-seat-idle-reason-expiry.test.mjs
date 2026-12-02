// HYK-506-reason-expiry-1 (coder-task.md) -- 좌석 유휴 축의 «열린 정지 사유» 판정이
// HYK-395 사유 형식(kind · recheckBy · 종류별 상한)을 따르는지 고정하는 시험.
//
// 다루는 것: orch-stall-detect.mjs 의 isReasonOpen(비공개)이 idle-overstop-core.mjs 의
// classifyReason 을 «그대로» 불러, VALID 만 열림으로 치는 경로를 «프로덕션 진입점»
// (judgeSeatIdleAcrossWorktrees · runOrchStallDetect 를 거친 runWatchOnce)으로 구동한다.
// 기대값은 전부 이 파일 안에서 손으로 정했다 -- classifyReason 으로 만들지 않는다.
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 여기 사유 · 설정 · 워크트리는 전부 mkdtemp 합성이다 -- 실제 관제실 stop-reasons.json ·
//    실제 .harness · 실제 orca 를 읽거나 부르지 않는다. 실물 사유 파일의 모양은 «10-31
//    실물 모양(id · openedAt · worktrees · note 만)» 합성 표본 1개로만 모사한다.
// 2. 설정 읽기(loadIdleOverstopConfig) 자체의 규칙은 idle-overstop-wire.test.mjs 몫이다.
//    이 파일은 «좌석 유휴 축이 그 읽기 결과를 따르는가» 만 본다.
// 3. 감지기는 예약 작업에서 자식 프로세스로 돈다 -- 시험은 runOrchStallDetect 를 같은
//    프로세스에서 구동한다(자식 프로세스 경계는 이 시험이 재현하지 않는다).
// 4. 표본 수 -- 각 test 이름에 시나리오를 명시한다, 전칭 주장 금지.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  judgeSeatIdleAcrossWorktrees,
  runOrchStallDetect,
  SEAT_IDLE_WIRE_STATUS,
  SEAT_IDLE_STOP_REASONS_STATUS,
} from "./orch-stall-detect.mjs";
import { SEAT_IDLE_VERDICT } from "./seat-idle-core.mjs";
import { runWatchOnce } from "./watch-run.mjs";

const HOUR = 3_600_000;
// 모든 시각은 이 상수에서 손으로 파생한다(시험이 시계를 읽지 않는다).
const NOW = Date.parse("2026-12-01T12:00:00Z");
const NOW_ISO = "2026-12-01T12:00:00Z";
const IS_TZ_CHILD = process.env.HYK506_TZ_CHILD === "1";

function iso(ms) {
  return new Date(ms).toISOString();
}
function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
function initPlainGitRepo(dir) {
  git(dir, ["init", "--quiet", "-b", "main"]);
  git(dir, [
    "-c",
    "user.email=t@t",
    "-c",
    "user.name=t",
    "commit",
    "--allow-empty",
    "-m",
    "base",
    "--quiet",
  ]);
}
function listWorktreePaths(dir) {
  const out = execFileSync("git", ["worktree", "list", "--porcelain"], {
    cwd: dir,
    encoding: "utf8",
  });
  return [...out.matchAll(/^worktree\s+(.+)$/gm)].map((m) => m[1].trim());
}
function fakeOrcaExecFn({ terminals = [], showsByHandle = {} } = {}) {
  return function execFn(argv) {
    if (argv[0] === "terminal" && argv[1] === "list") {
      return { ok: true, result: { terminals } };
    }
    if (argv[0] === "terminal" && argv[1] === "show") {
      const handle = argv[argv.indexOf("--terminal") + 1];
      const stub = showsByHandle[handle];
      if (!stub) throw new Error(`fakeOrcaExecFn: no show-stub for ${handle}`);
      return stub;
    }
    throw new Error(`fakeOrcaExecFn: unexpected argv ${JSON.stringify(argv)}`);
  };
}

// 합성 저장소 1개 + 연결 워크트리 1개(방치형 · 13.75h 유휴) + 정상 본체 1개.
const roots = [];
function mkRoot(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}
function buildFixture() {
  const mainDir = mkRoot("hyk506-main-");
  initPlainGitRepo(mainDir);
  const linkedDir = mkRoot("hyk506-linked-");
  rmSync(linkedDir, { recursive: true, force: true });
  git(mainDir, [
    "worktree",
    "add",
    "-b",
    `wt-hyk506-${process.pid}`,
    linkedDir,
  ]);
  const [mainPath, abandonedPath] = listWorktreePaths(mainDir);
  const execFn = fakeOrcaExecFn({
    terminals: [
      { handle: "term_main", worktreePath: mainPath },
      { handle: "term_b", worktreePath: abandonedPath },
    ],
    showsByHandle: {
      term_main: {
        ok: true,
        result: { terminal: { lastOutputAt: NOW - 60_000, title: "main" } },
      },
      term_b: {
        ok: true,
        result: {
          terminal: { lastOutputAt: NOW - 13.75 * HOUR, title: "leftover" },
        },
      },
    },
  });
  return { mainDir, linkedDir, mainPath, abandonedPath, execFn };
}

// HYK-395 결선이 읽는 설정 파일과 같은 모양(합성 값 · 저장소의 실제 설정 파일을 읽지 않는다).
const CONFIG_BODY = {
  thresholdHours: 4,
  recheckCapHours: { RULE_LIMIT: 24, PHYSICAL: 12, HARDSTOP_OR_HANYONG: 168 },
  longJustifiedHours: 72,
  machineStopVerdicts: ["CLOSED_BELOW_THRESHOLD"],
  machineStopDenied: [],
};
function writeConfig(dir, body = CONFIG_BODY) {
  const p = join(dir, "idle-overstop-config.json");
  writeFileSync(p, JSON.stringify(body), "utf8");
  return p;
}
function writeReasons(dir, reasons) {
  const p = join(dir, "stop-reasons.json");
  writeFileSync(p, JSON.stringify({ reasons }), "utf8");
  return p;
}

const fx = buildFixture();
const cfgDir = mkRoot("hyk506-cfg-");
const configPath = writeConfig(cfgDir);

// 사유 표본(전부 합성). 기본 = 기한 안 유효 사유.
function validReason(over = {}) {
  return {
    id: "synthetic-valid-1",
    kind: "RULE_LIMIT",
    scope: "harness",
    openedAt: iso(NOW - 2 * HOUR),
    recheckBy: iso(NOW + 10 * HOUR),
    closedAt: null,
    worktrees: [fx.abandonedPath],
    note: "synthetic",
    ...over,
  };
}

function judge(reasons, extraOpts = {}) {
  const stopReasonsPath = writeReasons(fx.mainDir, reasons);
  return judgeSeatIdleAcrossWorktrees(
    { repoRoot: fx.mainDir, now: NOW },
    {
      execFn: fx.execFn,
      stopReasonsPath,
      idleOverstopConfigPath: configPath,
      ...extraOpts,
    },
  );
}

function assertAbandoned(r) {
  assert.equal(r.status, SEAT_IDLE_WIRE_STATUS.JUDGED);
  assert.equal(r.verdict, SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED);
  assert.equal(r.parkedCount, 0);
  assert.deepEqual(r.worstWorktreePaths, [fx.abandonedPath]);
  assert.deepEqual(r.parkedReasonIds, []);
  assert.equal(r.stopReasonsStatus, SEAT_IDLE_STOP_REASONS_STATUS.PRESENT);
  assert.equal(r.stopReasonsDetail, null);
}

test("기한 지난 사유(recheckBy < now · closedAt 없음 · 상한 안) -- PARKED 아님: 좌석 유휴 판정을 받는다(SUSPECTED_ABANDONED)", () => {
  const r = judge([
    validReason({
      id: "synthetic-expired-1",
      openedAt: iso(NOW - 30 * HOUR),
      recheckBy: iso(NOW - 6 * HOUR),
    }),
  ]);
  assertAbandoned(r);
});

test("옛 형식 사유 1건(10-31 실물 모양 = id · openedAt · worktrees · note 만, kind 없음) -- PARKED 아님", () => {
  const r = judge([
    {
      id: "synthetic-legacy-shape-1",
      openedAt: "2026-10-31T09:00:00+09:00",
      worktrees: [fx.abandonedPath],
      note: "synthetic legacy-shape sample",
    },
  ]);
  assertAbandoned(r);
});

test("기한 안 유효 사유(+09:00 표기 · 상한 안) -- 지금처럼 PARKED(회귀 0): parkedCount 1 · 사유 id · worst 비어 있음", () => {
  const r = judge([
    validReason({
      // 2026-12-01T09:00Z ~ 2026-12-01T18:00Z (now 12:00Z 는 그 안 · 창 9h <= 24h)
      openedAt: "2026-12-01T18:00:00+09:00",
      recheckBy: "2026-12-02T03:00:00+09:00",
    }),
  ]);
  assert.equal(r.status, SEAT_IDLE_WIRE_STATUS.JUDGED);
  assert.notEqual(r.verdict, SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED);
  assert.equal(r.parkedCount, 1);
  assert.deepEqual(r.parkedWorktreePaths, [fx.abandonedPath]);
  assert.deepEqual(r.parkedReasonIds, ["synthetic-valid-1"]);
  assert.deepEqual(r.worstWorktreePaths, []);
  assert.equal(r.stopReasonsDetail, null);
});

test("상한 넘는 사유(RULE_LIMIT 창 32h > 상한 24h) -- PARKED 아님", () => {
  const r = judge([
    validReason({
      id: "synthetic-overcap-1",
      openedAt: iso(NOW - 2 * HOUR),
      recheckBy: iso(NOW + 30 * HOUR),
    }),
  ]);
  assertAbandoned(r);
});

test("종류별 상한 -- 같은 창 14h 가 PHYSICAL(상한 12h)이면 PARKED 아님 · HARDSTOP_OR_HANYONG(상한 168h)이면 PARKED", () => {
  const window = {
    openedAt: iso(NOW - 1 * HOUR),
    recheckBy: iso(NOW + 13 * HOUR),
  };
  assertAbandoned(judge([validReason({ kind: "PHYSICAL", ...window })]));
  const parked = judge([
    validReason({ kind: "HARDSTOP_OR_HANYONG", ...window }),
  ]);
  assert.equal(parked.parkedCount, 1);
  assert.deepEqual(parked.worstWorktreePaths, []);
});

test("열림 아님 표본 표(손으로 정한 기대) -- BAD_KIND · BAD_TIME 둘 · SCOPE_OTHER · CLOSED · NOT_YET_OPEN 은 PARKED 아님", () => {
  const cases = [
    ["BAD_KIND(목록 밖 kind)", { kind: "WHATEVER" }],
    ["BAD_TIME(recheckBy 없음)", { recheckBy: undefined }],
    // 시간대 표기 없는 openedAt -- TZ 에 따라 값이 달라지므로 «읽히지 않음» 으로 친다.
    [
      "BAD_TIME(시간대 표기 없는 openedAt)",
      { openedAt: "2026-12-01T10:00:00" },
    ],
    ["SCOPE_OTHER(scope 가 다른 저장소)", { scope: "editor" }],
    ["CLOSED(closedAt 이 과거)", { closedAt: iso(NOW - 1 * HOUR) }],
    [
      "NOT_YET_OPEN(openedAt 이 미래)",
      { openedAt: iso(NOW + 1 * HOUR), recheckBy: iso(NOW + 5 * HOUR) },
    ],
  ];
  for (const [name, over] of cases) {
    const r = judge([validReason(over)]);
    assert.equal(r.parkedCount, 0, name);
    assert.equal(r.verdict, SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED, name);
    assert.deepEqual(r.worstWorktreePaths, [fx.abandonedPath], name);
  }
});

test("closedAt 이 미래인 유효 사유 -- 아직 닫히지 않았으므로 PARKED(옛 규칙과 같은 결과)", () => {
  const r = judge([validReason({ closedAt: iso(NOW + 5 * HOUR) })]);
  assert.equal(r.parkedCount, 1);
});

test("여러 사유 -- 기한 지난 사유와 기한 안 사유가 한 워크트리를 덮으면 PARKED(사유 id = 기한 안 쪽)", () => {
  const r = judge([
    validReason({
      id: "synthetic-expired-2",
      openedAt: iso(NOW - 30 * HOUR),
      recheckBy: iso(NOW - 6 * HOUR),
    }),
    validReason({ id: "synthetic-valid-2" }),
  ]);
  assert.equal(r.parkedCount, 1);
  assert.deepEqual(r.parkedReasonIds, ["synthetic-valid-2"]);
});

test("caps 못 읽음(설정 파일 없음) -- 지금 동작(closedAt 만): 옛 형식 사유도 PARKED · 로그용 사유 토큰 1개(REASON_CAPS_UNREADABLE:CONFIG_FILE_MISSING)", () => {
  const r = judge(
    [
      {
        id: "synthetic-legacy-shape-2",
        openedAt: "2026-10-31T09:00:00+09:00",
        worktrees: [fx.abandonedPath],
      },
    ],
    { idleOverstopConfigPath: join(cfgDir, "no-such-config.json") },
  );
  assert.equal(r.parkedCount, 1);
  assert.deepEqual(r.parkedReasonIds, ["synthetic-legacy-shape-2"]);
  assert.equal(
    r.stopReasonsDetail,
    "REASON_CAPS_UNREADABLE:CONFIG_FILE_MISSING",
  );
  assert.equal(r.stopReasonsStatus, SEAT_IDLE_STOP_REASONS_STATUS.PRESENT);
});

test("caps 못 읽음(설정이 깨짐) -- 지금 동작 + 토큰 1개(CONFIG_JSON_INVALID · CONFIG_INVALID:recheckCapHours)", () => {
  const brokenPath = join(cfgDir, "broken.json");
  writeFileSync(brokenPath, "{ not json", "utf8");
  const badCapsPath = join(cfgDir, "bad-caps.json");
  writeFileSync(
    badCapsPath,
    JSON.stringify({ ...CONFIG_BODY, recheckCapHours: { RULE_LIMIT: 24 } }),
    "utf8",
  );
  const legacy = [
    {
      id: "synthetic-legacy-shape-3",
      openedAt: "2026-10-31T09:00:00+09:00",
      worktrees: [fx.abandonedPath],
    },
  ];
  const a = judge(legacy, { idleOverstopConfigPath: brokenPath });
  assert.equal(a.parkedCount, 1);
  assert.equal(
    a.stopReasonsDetail,
    "REASON_CAPS_UNREADABLE:CONFIG_JSON_INVALID",
  );
  const b = judge(legacy, { idleOverstopConfigPath: badCapsPath });
  assert.equal(b.parkedCount, 1);
  assert.equal(
    b.stopReasonsDetail,
    "REASON_CAPS_UNREADABLE:CONFIG_INVALID:recheckCapHours",
  );
});

test("사유 0 회차 -- 설정 파일을 읽지 않는다(읽기 0회) · 토큰 없음", () => {
  let reads = 0;
  const r = judge([], {
    idleOverstopReadFn: () => {
      reads += 1;
      throw new Error("must not be called");
    },
  });
  assert.equal(reads, 0);
  assert.equal(r.stopReasonsDetail, null);
  assert.equal(r.verdict, SEAT_IDLE_VERDICT.SUSPECTED_ABANDONED);
});

// runWatchOnce 로 로그 줄의 좌석 유휴 칸이 바뀌는지 -- 감지기는 같은 프로세스에서 구동하고
// (--now 를 같은 NOW 로 맞춘다) 정지 사유 경로는 watchDir 의 부모에서 유도되는 그대로 쓴다.
function runOnce(controlDir, reasons) {
  const watchDir = join(controlDir, "watch");
  mkdirSync(watchDir, { recursive: true });
  writeReasons(controlDir, reasons);
  const detectorExec = (_node, args) => {
    const { result } = runOrchStallDetect(
      [...args.slice(1), "--now", NOW_ISO],
      {
        execFn: fx.execFn,
        idleOverstopConfigPath: configPath,
      },
    );
    return JSON.stringify(result);
  };
  const out = runWatchOnce({
    repoRoot: fx.mainDir,
    watchDir,
    now: NOW,
    execFn: detectorExec,
    idleOverstopConfigPath: configPath,
    seatEscalationExecFn: () => {
      throw new Error("no live orca");
    },
    memoryReopenExecFn: () => {
      throw new Error("no live orca");
    },
  });
  return readFileSync(out.logPath, "utf8");
}

test("runWatchOnce 로그 줄 -- 기한 지난 사유면 idle_worst_worktrees 가 붙고 idle_parked 는 없다 · 기한 안 사유면 idle_parked=1 이 붙고 worst 는 없다", () => {
  const expiredDir = mkRoot("hyk506-ctl-expired-");
  const expiredLog = runOnce(expiredDir, [
    validReason({
      id: "synthetic-expired-3",
      openedAt: iso(NOW - 30 * HOUR),
      recheckBy: iso(NOW - 6 * HOUR),
    }),
  ]);
  assert.match(expiredLog, /idle_verdict=SUSPECTED_ABANDONED/);
  assert.match(expiredLog, /idle_worst_worktrees=1 /);
  assert.equal(expiredLog.includes("idle_parked="), false);
  assert.match(
    expiredLog,
    /idle_stop_reasons_status=SEAT_IDLE_STOP_REASONS_PRESENT/,
  );

  const validDir = mkRoot("hyk506-ctl-valid-");
  const validLog = runOnce(validDir, [
    validReason({ id: "synthetic-valid-3" }),
  ]);
  assert.equal(validLog.includes("idle_verdict=SUSPECTED_ABANDONED"), false);
  assert.match(
    validLog,
    /idle_parked=1 idle_parked_detail=[^ ]*:synthetic-valid-3/,
  );
  assert.equal(validLog.includes("idle_worst_worktrees="), false);
});

test("runWatchOnce 로그 줄 -- caps 못 읽음이면 옛 규칙으로 돌고 로그에 사유 토큰 1개가 실린다(조용히 바꾸지 않는다)", () => {
  const ctlDir = mkRoot("hyk506-ctl-nocaps-");
  const watchDir = join(ctlDir, "watch");
  mkdirSync(watchDir, { recursive: true });
  writeReasons(ctlDir, [
    {
      id: "synthetic-legacy-shape-4",
      openedAt: "2026-10-31T09:00:00+09:00",
      worktrees: [fx.abandonedPath],
    },
  ]);
  const missing = join(cfgDir, "no-such-config.json");
  const out = runWatchOnce({
    repoRoot: fx.mainDir,
    watchDir,
    now: NOW,
    execFn: (_node, args) =>
      JSON.stringify(
        runOrchStallDetect([...args.slice(1), "--now", NOW_ISO], {
          execFn: fx.execFn,
          idleOverstopConfigPath: missing,
        }).result,
      ),
    idleOverstopConfigPath: configPath,
    seatEscalationExecFn: () => {
      throw new Error("no live orca");
    },
    memoryReopenExecFn: () => {
      throw new Error("no live orca");
    },
  });
  const log = readFileSync(out.logPath, "utf8");
  assert.match(
    log,
    /idle_stop_reasons_detail=REASON_CAPS_UNREADABLE:CONFIG_FILE_MISSING/,
  );
  assert.match(log, /idle_parked=1 /);
});

// TZ=UTC 로 이 파일 전체를 자식 프로세스에서 한 번 더 돌린다. 이 파일은 시계를 읽지 않고
// 모든 시각을 NOW 상수에서 파생하므로(자식의 시계도 같은 NOW) 날짜가 지나도 결과가 같다.
test(
  "TZ=UTC 자식 프로세스 1회 -- 같은 시험 파일이 TZ=UTC 에서도 fail 0(자식은 이 칸을 건너뛴다)",
  { skip: IS_TZ_CHILD },
  () => {
    const self = fileURLToPath(import.meta.url);
    // 부모가 `node --test` 안에서 돌면 NODE_TEST_CONTEXT 가 상속돼 자식이 «하위 시험 일꾼» 으로
    // 굴며 TAP 을 내지 않는다 -- 자식 env 에서 뺀다.
    const childEnv = { ...process.env, TZ: "UTC", HYK506_TZ_CHILD: "1" };
    delete childEnv.NODE_TEST_CONTEXT;
    const stdout = execFileSync(
      process.execPath,
      ["--test", "--test-reporter=tap", self],
      { encoding: "utf8", env: childEnv },
    );
    assert.match(stdout, /^# fail 0$/m);
    assert.match(stdout, /^# pass \d+$/m);
  },
);

after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
