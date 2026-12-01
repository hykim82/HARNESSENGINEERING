// HYK-395-overstop-wire-1 (S2 결선) -- 시험.
//
// 규율(coder-task.md §1 «시험 단언 규율»):
// - 기대값은 이 파일 안에서 손으로 정한 값이다(같은 함수로 기대값을 만들지 않는다).
//   시각은 UTC 고정 문자열 · 시간 `H` 배수 손계산.
// - 프로덕션 진입점을 직접 구동한다: watch-run 의 회차 함수(runWatchOnce) 를 mkdtemp 루트
//   (관제실 루트 흉내) 아래 watchDir + 그 «부모»에 합성 원장 · 합성 정지 사유 · 합성 메모리
//   게이트 상태 · 합성 받는함을 두고 돌린다. 원장 «요약»을 손으로 넣지 않고 합성 원장 파일을
//   코어가 직접 읽는다.
// - 실제 관제실 · 실제 원장 · 실제 stop-reasons.json · 실제 watch 폴더 · 실제 받는함 ·
//   실제 .harness 를 읽거나 쓰지 않는다. repoRoot 도 mkdtemp(빈 합성 루트) -- 이 시험이
//   읽는 저장소 파일은 추적되는 소스 4개뿐(설정 파일 · 동시 실행 상한 파일 · memory-gate
//   고정 사본 · 패치 문서).
// - orca 호출 0: 좌석 escalation · 메모리 재개 전송 execFn 은 호출 횟수를 세는 가짜이며
//   0 이어야 한다. 메모리 재개의 free 표본 · 대기도 가짜다(실측 · 실제 대기 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { runWatchOnce, buildLogLine } from "./watch-run.mjs";
import {
  loadIdleOverstopConfig,
  runIdleOverstopOnce,
  defaultIdleOverstopConfigPath,
} from "./idle-overstop-wire.mjs";
import {
  AXES,
  parseLogLine,
  parseWatchLog,
  formatMorningReport,
} from "./reach-report-core.mjs";
import { OVERSTOP_OPEN_CAUSE_LABEL } from "./idle-overstop-core.mjs";

const H = 3_600_000;
const MIN = 60_000;
// 2026-12-01T00:00:00.000Z -- 손으로 쓴 UTC 순간(이 시험의 «지금»).
const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

const SUP = fileURLToPath(new URL(".", import.meta.url));
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const CONFIG_PATH = defaultIdleOverstopConfigPath();
const CAP_PATH = join(SUP, "concurrency-cap.json");
const GATE_FIXTURE = join(
  REPO,
  "scripts/check/fixtures/control-room-memory-gate-2026-11-13-hyk501-registry-consume-applied.ps1.txt",
);
const WK_PATCH_DOC = join(
  REPO,
  "docs/control-room-patches/HYK-406-memory-gate-wk.md",
);

const ALLOWED_9 = [
  "CLOSED_BELOW_THRESHOLD",
  "CLOSED_UNSTABLE",
  "CLOSED_VMMEM_RESIDENT",
  "CLOSED_STEP2_BELOW_LINE",
  "CLOSED_STEP2_VMMEM_RESIDENT",
  "CLOSED_STEP4B_BELOW_LINE",
  "CLOSED_STEP4B_VMMEM_RESIDENT",
  "CLOSED_WK_FOLD",
  "CLOSED_GAME_MODE_RUNNER_AXIS",
];

// ── 합성 관제실 ─────────────────────────────────────────────────────────

function makeEnv() {
  const root = fs.mkdtempSync(join(tmpdir(), "hyk395-wire-"));
  const env = {
    root,
    watchDir: join(root, "watch"),
    notifyDir: join(root, "받는함"),
    repoRoot: join(root, "repo"),
    harnessDir: join(root, "harness-empty"),
    calls: { seatExec: 0, reopenExec: 0, detectorExec: 0, sample: 0 },
  };
  fs.mkdirSync(env.watchDir, { recursive: true });
  fs.mkdirSync(env.repoRoot, { recursive: true });
  fs.mkdirSync(env.harnessDir, { recursive: true });
  return env;
}

const cleanup = (env) => fs.rmSync(env.root, { recursive: true, force: true });

function ledgerEntry(over = {}) {
  return {
    status: "COMPLETED",
    role: null,
    seat_key: null,
    admitted_at: iso(NOW - 6 * H),
    completed_at: iso(NOW - 5 * H),
    suspect_at: null,
    ...over,
  };
}

// 활성 0 · 마지막 완료 = NOW - agoMs.
function writeIdleLedger(env, agoMs) {
  const reservations = {
    "r-old": ledgerEntry({
      admitted_at: iso(NOW - agoMs - H),
      completed_at: iso(NOW - agoMs),
    }),
  };
  writeLedger(env, reservations);
}

function writeLedger(env, reservations) {
  fs.writeFileSync(
    join(env.root, "admission-ledger.json"),
    JSON.stringify({
      schema_version: "admission-ledger/v1",
      epoch: "2026-08-11T00:00:00.000Z",
      reservations,
    }),
  );
}

function writeActiveLedger(env) {
  writeLedger(env, {
    "r-live": ledgerEntry({
      status: "ACTIVE",
      admitted_at: iso(NOW - H),
      completed_at: null,
    }),
  });
}

function reasonRecord(over = {}) {
  return {
    id: "synthetic",
    kind: "PHYSICAL",
    openedAt: iso(NOW - H),
    closedAt: null,
    recheckBy: iso(NOW + 5 * H),
    scope: "harness",
    worktrees: "*",
    note: "synthetic",
    ...over,
  };
}

const writeReasons = (env, ...list) =>
  fs.writeFileSync(
    join(env.root, "stop-reasons.json"),
    JSON.stringify({ reasons: list }),
  );

function writeGateState(env, over = {}) {
  fs.writeFileSync(
    join(env.watchDir, "memory-gate-state.json"),
    JSON.stringify({
      schema: "memory-gate-state/v1",
      status: "closed",
      verdict: "CLOSED_STEP2_BELOW_LINE",
      round: "1",
      at: iso(NOW - MIN),
      closed_at: iso(NOW - 2 * MIN),
      threshold_mb: 3000,
      pending_cmd: "",
      dry_run: false,
      ...over,
    }),
  );
}

// ── 회차 구동 ───────────────────────────────────────────────────────────

const DETECTOR_STDOUT = JSON.stringify({
  verdict: "PROGRESSING",
  reasonCode: "OK",
});

function round(env, nowMs, extra = {}) {
  return runWatchOnce({
    repoRoot: env.repoRoot,
    watchDir: env.watchDir,
    now: nowMs,
    notifyDir: env.notifyDir,
    capPath: CAP_PATH,
    blockedTerminationScan: { harnessDir: env.harnessDir },
    execFn: () => {
      env.calls.detectorExec += 1;
      return DETECTOR_STDOUT;
    },
    seatEscalationExecFn: () => {
      env.calls.seatExec += 1;
      return { ok: true };
    },
    memoryReopenExecFn: () => {
      env.calls.reopenExec += 1;
      return { ok: true };
    },
    memoryReopenSampleFn: () => {
      env.calls.sample += 1;
      return 100;
    },
    memoryReopenSleepFn: () => {},
    ...extra,
  });
}

function fragmentOf(line) {
  return line
    .split(" ")
    .filter((t) => t.startsWith("overstop_"))
    .join(" ");
}

function notices(env) {
  if (!fs.existsSync(env.notifyDir)) return [];
  return fs
    .readdirSync(env.notifyDir)
    .filter((n) => n.startsWith("reach-notify-"))
    .sort();
}

const noticeText = (env, name) =>
  fs.readFileSync(join(env.notifyDir, name), "utf8");

const FRAGMENT_OVERSTOP_5H =
  "overstop_status=JUDGED overstop_verdict=OVERSTOP overstop_lane0_h=5.0 overstop_threshold_h=4 overstop_reason=NO_VALID_REASON overstop_reasons=valid:0,expired:0,legacy:0,scope_other:0,bad_kind:0,cap_exceeded:0 overstop_open=NO_REASON_RECORDED overstop_long=0 overstop_config=OK";

// ── 1. 설정 파일(문턱이 사는 한 곳) ─────────────────────────────────────

test("설정 칸 1/4 정상: 저장소 설정 파일의 값 = 판정 0540b · 0817 (가) 손 값 · 낡음 상한은 PHYSICAL 칸 그대로", () => {
  const r = loadIdleOverstopConfig({ configPath: CONFIG_PATH });
  assert.equal(r.ok, true);
  assert.equal(r.config.thresholdMs, 4 * H);
  assert.deepEqual(r.config.recheckCapMs, {
    RULE_LIMIT: 24 * H,
    PHYSICAL: 12 * H,
    HARDSTOP_OR_HANYONG: 168 * H,
  });
  assert.equal(r.config.longJustifiedMs, 72 * H);
  assert.equal(r.config.machineStopMaxAgeMs, 12 * H);
  assert.deepEqual(r.config.machineStopVerdicts, ALLOWED_9);
  assert.deepEqual(r.config.machineStopDenied, [
    "CLOSED_ENGINE_PROFILE_UNRESOLVED",
  ]);
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  assert.equal(
    Object.hasOwn(raw, "machineStopMaxAgeHours"),
    false,
    "별도 낡음 칸을 두지 않는다(두 값이 어긋날 수 없게)",
  );
});

function withConfigFile(text, fn) {
  const dir = fs.mkdtempSync(join(tmpdir(), "hyk395-cfg-"));
  try {
    const p = join(dir, "idle-overstop-config.json");
    if (text !== null) fs.writeFileSync(p, text);
    return fn(p);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function validConfigObject() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
}

test("설정 칸 2/4 파일 없음 · 깨진 JSON · 객체 아님 -> ok:false + 토큰 (기본값으로 메우지 않는다)", () => {
  assert.deepEqual(
    withConfigFile(null, (p) => loadIdleOverstopConfig({ configPath: p })),
    { ok: false, token: "CONFIG_FILE_MISSING" },
  );
  assert.deepEqual(
    withConfigFile("{not json", (p) =>
      loadIdleOverstopConfig({ configPath: p }),
    ),
    { ok: false, token: "CONFIG_JSON_INVALID" },
  );
  assert.deepEqual(
    withConfigFile("[]", (p) => loadIdleOverstopConfig({ configPath: p })),
    { ok: false, token: "CONFIG_INVALID:root" },
  );
});

test("설정 칸 3/4 키 누락(5키 각각) -> CONFIG_INVALID:<키> · 캡 3종 중 하나 누락도 같다", () => {
  const keys = [
    "thresholdHours",
    "recheckCapHours",
    "longJustifiedHours",
    "machineStopVerdicts",
    "machineStopDenied",
  ];
  for (const key of keys) {
    const obj = validConfigObject();
    delete obj[key];
    const r = withConfigFile(JSON.stringify(obj), (p) =>
      loadIdleOverstopConfig({ configPath: p }),
    );
    assert.deepEqual(r, { ok: false, token: `CONFIG_INVALID:${key}` }, key);
  }
  const obj = validConfigObject();
  delete obj.recheckCapHours.PHYSICAL;
  const r = withConfigFile(JSON.stringify(obj), (p) =>
    loadIdleOverstopConfig({ configPath: p }),
  );
  assert.deepEqual(r, { ok: false, token: "CONFIG_INVALID:recheckCapHours" });
});

test("설정 칸 4/4 값이 양의 유한수 아님(음수 · 0 · 문자열 · null) -> UNDECIDABLE 쪽 · 목록 모양 · 허용/비허용 겹침도 무효", () => {
  const bad = [-4, 0, "4", null, true];
  for (const v of bad) {
    const obj = validConfigObject();
    obj.thresholdHours = v;
    const r = withConfigFile(JSON.stringify(obj), (p) =>
      loadIdleOverstopConfig({ configPath: p }),
    );
    assert.deepEqual(
      r,
      { ok: false, token: "CONFIG_INVALID:thresholdHours" },
      String(v),
    );
  }
  const overlap = validConfigObject();
  overlap.machineStopDenied = ["CLOSED_WK_FOLD"];
  assert.deepEqual(
    withConfigFile(JSON.stringify(overlap), (p) =>
      loadIdleOverstopConfig({ configPath: p }),
    ),
    { ok: false, token: "CONFIG_INVALID:machineStopLists_overlap" },
  );
  const emptyAllowed = validConfigObject();
  emptyAllowed.machineStopVerdicts = [];
  assert.deepEqual(
    withConfigFile(JSON.stringify(emptyAllowed), (p) =>
      loadIdleOverstopConfig({ configPath: p }),
    ),
    { ok: false, token: "CONFIG_INVALID:machineStopVerdicts" },
  );
});

test("설정이 없거나 키가 빠지면 감시 회차의 판정은 UNDECIDABLE(기본값 4h 로 메우지 않는다) -- 다른 파일은 읽지도 않는다", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H); // 기본값 4h 가 있었다면 OVERSTOP 으로 보일 원장
    const obj = validConfigObject();
    delete obj.thresholdHours;
    const reads = [];
    const out = withConfigFile(JSON.stringify(obj), (p) =>
      runIdleOverstopOnce({
        watchDir: env.watchDir,
        now: NOW,
        configPath: p,
        readFn: (path, enc) => {
          reads.push(path);
          return fs.readFileSync(path, enc);
        },
      }),
    );
    assert.equal(out.result.verdict, "UNDECIDABLE");
    assert.equal(out.result.reason, "THRESHOLD_NOT_RULED");
    assert.equal(out.configToken, "CONFIG_INVALID:thresholdHours");
    assert.equal(reads.length, 1, "설정 파일 하나만 읽었다");
    assert.match(
      out.segment,
      /^overstop_status=UNDECIDABLE overstop_verdict=UNDECIDABLE overstop_lane0_h=none overstop_threshold_h=none overstop_reason=THRESHOLD_NOT_RULED .* overstop_config=CONFIG_INVALID:thresholdHours$/,
    );
    const missing = runIdleOverstopOnce({
      watchDir: env.watchDir,
      now: NOW,
      configPath: join(env.root, "no-such-config.json"),
    });
    assert.equal(missing.result.reason, "THRESHOLD_NOT_RULED");
    assert.equal(missing.configToken, "CONFIG_FILE_MISSING");
  } finally {
    cleanup(env);
  }
});

// ── 2. memory-gate 닫힘 이름 전수 ↔ 설정 분류 대조(판정 0817 답 5) ───────

function closedNames(text) {
  return new Set(text.match(/CLOSED_[A-Z0-9_]+/g) ?? []);
}

test("대조: memory-gate 가 내는 닫힘 이름 전수 = 설정 파일의 분류(허용 ∪ 명시 비허용) -- 새 이름이 생기면 RED", () => {
  // 저장소 안에서 읽을 수 있는 «이름 전수» 원천 둘: 관제실 memory-gate.ps1 고정 사본(11-13 판 · 닫힘 이름 9개 중
  // WK 접기 제외 8 + 엔진 프로필 1) · HYK-406 패치 문서(CLOSED_WK_FOLD). 둘 다 추적되는 파일이다.
  const fromGate = closedNames(fs.readFileSync(GATE_FIXTURE, "utf8"));
  const fromPatch = closedNames(fs.readFileSync(WK_PATCH_DOC, "utf8"));
  assert.deepEqual([...fromPatch], ["CLOSED_WK_FOLD"]);
  const gateNames = new Set([...fromGate, ...fromPatch]);
  const cfg = validConfigObject();
  const classified = new Set([
    ...cfg.machineStopVerdicts,
    ...cfg.machineStopDenied,
  ]);
  assert.deepEqual(
    [...gateNames].sort(),
    [...classified].sort(),
    "memory-gate 이름 전수와 설정 분류가 어긋났다 -- 책임자 판정으로 분류를 정하라",
  );
  assert.equal(gateNames.size, 10);
  assert.equal(cfg.machineStopVerdicts.length, 9);
  assert.equal(cfg.machineStopDenied.length, 1);
  assert.equal(
    cfg.machineStopVerdicts.some((n) => cfg.machineStopDenied.includes(n)),
    false,
  );
});

test("대조 시험은 «이 판의 사본» 만 본다 -- 정직 한계: 관제실 실물 memory-gate.ps1 의 오늘 판과 어긋나도 이 시험은 모른다", () => {
  const text = fs.readFileSync(GATE_FIXTURE, "utf8");
  // 사본이 11-13 판임을 파일 이름과 내용 둘로 확인한다(사본이 갱신되면 이 단언이 깨져 한계 문면을 다시 쓰게 한다).
  assert.match(GATE_FIXTURE, /2026-11-13/);
  assert.equal(/CLOSED_WK_FOLD/.test(text), false);
});

// ── 3. 회차: 로그 조각 · 판정 ──────────────────────────────────────────

test("회차 조각: OVERSTOP 이어도 아니어도 회차마다 watch.log 줄에 overstop_* 한 벌 -- OVERSTOP 표본 전체 문자열 · NOT_IDLE 표본", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    const over = round(env, NOW);
    assert.equal(fragmentOf(over.line), FRAGMENT_OVERSTOP_5H);
    assert.equal(over.idleOverstop.result.verdict, "OVERSTOP");
    assert.equal(over.line.startsWith(`${iso(NOW)} exit=`), true);
    const logLine = fs
      .readFileSync(join(env.watchDir, "watch.log"), "utf8")
      .trim();
    assert.equal(fragmentOf(logLine), FRAGMENT_OVERSTOP_5H);

    writeActiveLedger(env);
    const active = round(env, NOW + 15 * MIN);
    assert.equal(
      fragmentOf(active.line),
      "overstop_status=JUDGED overstop_verdict=NOT_IDLE overstop_lane0_h=none overstop_threshold_h=4 overstop_reason=ACTIVE_RESERVATION overstop_reasons=valid:0,expired:0,legacy:0,scope_other:0,bad_kind:0,cap_exceeded:0 overstop_open=NONE overstop_long=0 overstop_config=OK",
    );
    writeIdleLedger(env, 2 * H);
    const within = round(env, NOW + 30 * MIN);
    assert.match(
      fragmentOf(within.line),
      /overstop_verdict=IDLE_WITHIN overstop_lane0_h=2\.5 /,
    );
  } finally {
    cleanup(env);
  }
});

test("관측 전용 호출만 있다: 회차 3개 동안 좌석 escalation · 메모리 재개 전송 execFn 호출 0 · 감지기 execFn 은 회차당 1", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    writeGateState(env, { verdict: "CLOSED_BELOW_THRESHOLD" });
    for (let i = 0; i < 3; i += 1) round(env, NOW + i * 15 * MIN);
    assert.equal(env.calls.seatExec, 0);
    assert.equal(env.calls.reopenExec, 0);
    assert.equal(env.calls.detectorExec, 3);
  } finally {
    cleanup(env);
  }
});

test("종료 코드 무변: OVERSTOP 회차와 NOT_IDLE 회차의 감지기 결과(exitCode · runnerFailure · verdict)가 같고 줄 머리도 같다", () => {
  const envA = makeEnv();
  const envB = makeEnv();
  try {
    writeIdleLedger(envA, 5 * H);
    writeActiveLedger(envB);
    const a = round(envA, NOW);
    const b = round(envB, NOW);
    assert.equal(a.idleOverstop.result.verdict, "OVERSTOP");
    assert.equal(b.idleOverstop.result.verdict, "NOT_IDLE");
    assert.deepEqual(a.detectorResult, b.detectorResult);
    assert.equal(a.detectorResult.runnerFailure, false);
    assert.equal(a.detectorResult.exitCode, 0);
    const head = (line) => line.split(" ").slice(0, 4).join(" ");
    assert.equal(head(a.line), head(b.line));
    assert.equal(
      head(a.line),
      `${iso(NOW)} exit=0 verdict=PROGRESSING reason=OK`,
    );
  } finally {
    cleanup(envA);
    cleanup(envB);
  }
});

test("단계 호출이 없는 buildLogLine 직접 호출자는 줄이 한 글자도 달라지지 않는다(회귀 0)", () => {
  const base = {
    nowIso: iso(NOW),
    detectorResult: { exitCode: 0, verdict: "PROGRESSING", reasonCode: "OK" },
  };
  const without = buildLogLine(base);
  assert.equal(without.includes("overstop_"), false);
  const withStep = buildLogLine({
    ...base,
    idleOverstop: { notRun: false, segment: "overstop_status=JUDGED" },
  });
  assert.equal(withStep, `${without} overstop_status=JUDGED`);
});

// ── 4. 통지 전이 ────────────────────────────────────────────────────────

test("전이 1/4 첫 열림 통지 1장 · 같은 열림이 이어지면 0장 -- 3회차 동안 받는함 파일 1장, 문면에 열린 이유 한 줄", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    round(env, NOW);
    assert.equal(notices(env).length, 1, "첫 OVERSTOP 회차에 1장");
    round(env, NOW + 15 * MIN);
    round(env, NOW + 30 * MIN);
    assert.equal(
      notices(env).length,
      1,
      "반복 억제(같은 열림은 다시 오지 않는다)",
    );
    const text = noticeText(env, notices(env)[0]);
    assert.match(text, /유휴 정지 과잉\(레인 0 · 유효 사유 없음\)/);
    assert.match(text, /\(OVERSTOP\)/);
    assert.match(text, /열린 이유: 정지 사유 없음/);
    assert.match(text, /2026-12-01T00:00:00\.000Z부터/);
  } finally {
    cleanup(env);
  }
});

test("전이 2/4 닫힘(유효 사유 기입) -> 통지 0 · 3/4 사유 만료 뒤 다시 열림 -> 통지 1장 더 · 문면 사유 = 사유 기한 만료", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    round(env, NOW);
    round(env, NOW + 15 * MIN);
    assert.equal(notices(env).length, 1);
    // 닫힘: 유효 사유(PHYSICAL · 열림 NOW+15m · 기한 NOW+2h15m = 2h 창).
    writeReasons(
      env,
      reasonRecord({
        openedAt: iso(NOW + 15 * MIN),
        recheckBy: iso(NOW + 15 * MIN + 2 * H),
      }),
    );
    const justified = round(env, NOW + 30 * MIN);
    assert.equal(justified.idleOverstop.result.verdict, "IDLE_JUSTIFIED");
    assert.equal(notices(env).length, 1, "정당 유휴로 닫히면 통지 0");
    // 만료: 기한 NOW+2h15m 이후 -> 다시 OVERSTOP.
    const reopened = round(env, NOW + 3 * H);
    assert.equal(reopened.idleOverstop.result.verdict, "OVERSTOP");
    assert.deepEqual(reopened.idleOverstop.result.openCauses, [
      "REASON_EXPIRED",
    ]);
    const all = notices(env);
    assert.equal(all.length, 2, "만료 뒤 재열림 = 새 전이 1장");
    assert.match(noticeText(env, all[1]), /열린 이유: 사유 기한 만료/);
    round(env, NOW + 3 * H + 15 * MIN);
    assert.equal(notices(env).length, 2, "재열림도 반복 억제");
  } finally {
    cleanup(env);
  }
});

test("전이 4/4 레인이 시작되면(활성 예약) 닫히고 상태가 초기화된다 -> 다시 유휴 과잉이 되면 새 통지", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    round(env, NOW);
    writeActiveLedger(env);
    const live = round(env, NOW + 15 * MIN);
    assert.equal(live.idleOverstop.result.verdict, "NOT_IDLE");
    assert.equal(notices(env).length, 1);
    writeLedger(env, {
      "r-live": ledgerEntry({
        admitted_at: iso(NOW - H),
        completed_at: iso(NOW + 15 * MIN),
      }),
    });
    const again = round(env, NOW + 15 * MIN + 5 * H);
    assert.equal(again.idleOverstop.result.verdict, "OVERSTOP");
    assert.equal(notices(env).length, 2);
  } finally {
    cleanup(env);
  }
});

test("감시 공백 뒤 첫 회차는 원장 기준 경과로 바로 열린다(감시 시각 기준이 아니다) -- 로그가 비어 있어도 · 이틀 공백 뒤에도", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 10 * H);
    const first = round(env, NOW);
    assert.equal(first.idleOverstop.result.verdict, "OVERSTOP");
    assert.match(fragmentOf(first.line), /overstop_lane0_h=10\.0 /);
    assert.equal(notices(env).length, 1, "첫 회차에 바로 통지");
    // 공백: 마지막 로그 뒤 이틀 -- 원장은 그대로 그 사이 아무 일도 없었다.
    const resumed = round(env, NOW + 48 * H);
    assert.match(fragmentOf(resumed.line), /overstop_lane0_h=58\.0 /);
    assert.equal(resumed.idleOverstop.result.verdict, "OVERSTOP");
  } finally {
    cleanup(env);
  }
});

// ── 5. «길다» 표지 · 측정 불가 ─────────────────────────────────────────

test("정당 유휴 72h 이상 -> 아침 보고에 «길다» 줄 · 통지 0 · 열린 이상 아님 (정확히 72h 가 경계)", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 80 * H);
    writeReasons(
      env,
      reasonRecord({
        kind: "HARDSTOP_OR_HANYONG",
        openedAt: iso(NOW - 2 * H),
        recheckBy: iso(NOW + 100 * H),
      }),
    );
    const r = round(env, NOW);
    assert.equal(r.idleOverstop.result.verdict, "IDLE_JUSTIFIED");
    assert.match(
      fragmentOf(r.line),
      /overstop_lane0_h=80\.0 .* overstop_long=1 /,
    );
    assert.equal(notices(env).length, 0, "길다 표지는 통지를 내지 않는다");
    const report = fs.readFileSync(
      join(env.watchDir, "morning-report.md"),
      "utf8",
    );
    assert.match(report, /## 길게 이어진 정당 유휴\(표지 · 이상 아님\)/);
    assert.match(report, /80시간째 정당한 유휴/);
    assert.match(report, /## 지금 열려 있는 이상\n없음/);
    // 경계(회차 시각 기준): NOW+15m 회차에서 레인 0 = 71h54m -> 표지 없음 ·
    // NOW+30m 회차에서 레인 0 = 정확히 72h -> 표지 있음.
    writeIdleLedger(env, 71 * H + 39 * MIN);
    const below = round(env, NOW + 15 * MIN);
    assert.match(
      fragmentOf(below.line),
      /overstop_lane0_h=71\.9 .* overstop_long=0 /,
    );
    writeIdleLedger(env, 71 * H + 30 * MIN);
    const exact = round(env, NOW + 30 * MIN);
    assert.match(
      fragmentOf(exact.line),
      /overstop_lane0_h=72\.0 .* overstop_long=1 /,
    );
  } finally {
    cleanup(env);
  }
});

test("길다 표지가 없는 회차의 아침 보고는 «길다» 절이 없다 · AXES 의 overstop 항은 IDLE_JUSTIFIED 를 이상으로 세지 않는다", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    round(env, NOW);
    const report = fs.readFileSync(
      join(env.watchDir, "morning-report.md"),
      "utf8",
    );
    assert.equal(report.includes("길게 이어진 정당 유휴"), false);
    const axis = AXES.find((a) => a.key === "overstop");
    assert.deepEqual([...axis.badVerdicts], ["OVERSTOP"]);
    assert.deepEqual([...axis.badStatuses], ["UNDECIDABLE"]);
    assert.equal(axis.badVerdicts.includes("IDLE_JUSTIFIED"), false);
  } finally {
    cleanup(env);
  }
});

test("원장 읽기 실패(파일 없음) -> UNDECIDABLE 조각 + «측정 불가» 절 통지 · OVERSTOP 으로 접지 않는다", () => {
  const env = makeEnv();
  try {
    const r = round(env, NOW);
    assert.equal(r.idleOverstop.result.verdict, "UNDECIDABLE");
    assert.equal(r.idleOverstop.result.reason, "LEDGER_UNREADABLE");
    assert.match(
      fragmentOf(r.line),
      /^overstop_status=UNDECIDABLE overstop_verdict=UNDECIDABLE overstop_lane0_h=none overstop_threshold_h=4 overstop_reason=LEDGER_UNREADABLE .* overstop_config=OK$/,
    );
    const all = notices(env);
    assert.equal(all.length, 1);
    const text = noticeText(env, all[0]);
    assert.match(text, /새로 측정 불가/);
    assert.match(text, /유휴 정지 과잉\(레인 0 · 유효 사유 없음\)/);
    assert.match(text, /사유: LEDGER_UNREADABLE/);
    assert.equal(text.includes("(OVERSTOP)"), false);
  } finally {
    cleanup(env);
  }
});

test("단계 자신이 던져도 회차는 살아 있다 -> UNDECIDABLE 조각(STEP_EXCEPTION) · 감지기 결과 무변", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    const out = runIdleOverstopOnce({
      watchDir: env.watchDir,
      now: NOW,
      configPath: CONFIG_PATH,
      readFn: () => {
        throw new TypeError("boom");
      },
    });
    assert.equal(
      out.failed,
      false,
      "읽기 실패는 던짐이 아니라 UNDECIDABLE 로 접힌다",
    );
    assert.equal(out.result.verdict, "UNDECIDABLE");
    const hostile = runIdleOverstopOnce({
      watchDir: null,
      now: NOW,
      configPath: CONFIG_PATH,
    });
    assert.equal(hostile.failed, true);
    assert.match(
      hostile.segment,
      /overstop_reason=STEP_EXCEPTION .* overstop_config=UNKNOWN$/,
    );
  } finally {
    cleanup(env);
  }
});

test("회차 함수의 설정 경로 재정의(시험 전용 인자)가 결선까지 닿는다 -> 없는 설정이면 조각이 CONFIG_FILE_MISSING · 측정 불가 통지 사유에도 실린다", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    const r = round(env, NOW, {
      idleOverstopConfigPath: join(env.root, "no-such-config.json"),
    });
    assert.equal(r.idleOverstop.result.reason, "THRESHOLD_NOT_RULED");
    assert.match(
      fragmentOf(r.line),
      /^overstop_status=UNDECIDABLE overstop_verdict=UNDECIDABLE overstop_lane0_h=none overstop_threshold_h=none overstop_reason=THRESHOLD_NOT_RULED .* overstop_config=CONFIG_FILE_MISSING$/,
    );
    assert.equal(notices(env).length, 1);
    assert.match(
      noticeText(env, notices(env)[0]),
      /사유: THRESHOLD_NOT_RULED\(CONFIG_FILE_MISSING\)/,
    );
  } finally {
    cleanup(env);
  }
});

// ── 6. 정지 사유 · 기계 정지(회차 단위 · 열린 이유 문면) ────────────────

test("정지 사유 파일이 깨졌으면 정당으로 접히지 않는다 -> OVERSTOP · 열린 이유 = 사유 파일을 읽지 못함", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    fs.writeFileSync(join(env.root, "stop-reasons.json"), "{not json");
    const r = round(env, NOW);
    assert.equal(r.idleOverstop.result.verdict, "OVERSTOP");
    assert.equal(r.idleOverstop.result.reason, "REASONS_READ_FAILED");
    assert.match(fragmentOf(r.line), / overstop_open=REASONS_READ_FAILED /);
    assert.match(
      noticeText(env, notices(env)[0]),
      /열린 이유: 정지 사유 파일을 읽지 못함/,
    );
  } finally {
    cleanup(env);
  }
});

test("기계 정지 9종 각각: 신선한 닫힘 상태 + 허용 목록 이름이면 사유 파일 없이 정당 · 통지 0 (회차 단위)", () => {
  assert.equal(ALLOWED_9.length, 9);
  for (const name of ALLOWED_9) {
    const env = makeEnv();
    try {
      writeIdleLedger(env, 5 * H);
      writeGateState(env, { verdict: name });
      const r = round(env, NOW);
      assert.equal(r.idleOverstop.result.verdict, "IDLE_JUSTIFIED", name);
      assert.equal(r.idleOverstop.result.reason, "MACHINE_STOP", name);
      assert.equal(notices(env).length, 0, name);
    } finally {
      cleanup(env);
    }
  }
});

test("기계 정지가 아닌 닫힘 4: 엔진 프로필 미해결 · 목록 밖 새 이름 · 12h 넘게 낡은 at · at 없음 -> 모두 OVERSTOP · 통지 문면에 이유 한 줄", () => {
  const cases = [
    {
      over: { verdict: "CLOSED_ENGINE_PROFILE_UNRESOLVED" },
      cause: "CLOSED_NOT_ALLOWED",
      line: /열린 이유: 정지 사유 없음 · 허용 목록 밖 닫힘/,
    },
    {
      over: { verdict: "CLOSED_BRAND_NEW_NAME" },
      cause: "CLOSED_NOT_ALLOWED",
      line: /허용 목록 밖 닫힘/,
    },
    {
      over: { at: iso(NOW - 12 * H - 1) },
      cause: "STATE_STALE",
      line: /열린 이유: 정지 사유 없음 · 낡은 상태 파일/,
    },
    {
      over: { at: undefined },
      cause: "STATE_AT_MISSING",
      line: /메모리 상태 파일에 시각\(at\) 없음/,
    },
  ];
  for (const c of cases) {
    const env = makeEnv();
    try {
      writeIdleLedger(env, 5 * H);
      writeGateState(env, c.over);
      const r = round(env, NOW);
      assert.equal(r.idleOverstop.result.verdict, "OVERSTOP", c.cause);
      assert.equal(r.idleOverstop.result.machineStop.notStopCause, c.cause);
      assert.equal(notices(env).length, 1, c.cause);
      assert.match(noticeText(env, notices(env)[0]), c.line);
    } finally {
      cleanup(env);
    }
  }
});

test("12h 경계(회차): at 이 정확히 12h 전이면 정당 · 1ms 더 낡으면 열림", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    writeGateState(env, { at: iso(NOW - 12 * H) });
    assert.equal(round(env, NOW).idleOverstop.result.verdict, "IDLE_JUSTIFIED");
    writeGateState(env, { at: iso(NOW + 15 * MIN - 12 * H - 1) });
    assert.equal(
      round(env, NOW + 15 * MIN).idleOverstop.result.verdict,
      "OVERSTOP",
    );
  } finally {
    cleanup(env);
  }
});

// ── 7. 열린 이유 문면 · 로그 파싱 ───────────────────────────────────────

test("열린 이유 토큰은 닫힌 집합이고 모두 문면이 있다 -- 코어가 내는 토큰 전부 + 로그 파서가 같은 말을 쓴다", () => {
  const tokens = Object.keys(OVERSTOP_OPEN_CAUSE_LABEL).sort();
  assert.deepEqual(tokens, [
    "CLOSED_NOT_ALLOWED",
    "NO_REASON_RECORDED",
    "NO_VALID_REASON",
    "REASONS_READ_FAILED",
    "REASON_CAP_EXCEEDED",
    "REASON_EXPIRED",
    "REASON_INVALID",
    "STATE_AT_FUTURE",
    "STATE_AT_MISSING",
    "STATE_AT_UNREADABLE",
    "STATE_DRY_RUN",
    "STATE_STALE",
    "STATE_UNREADABLE",
  ]);
  const parsed = parseLogLine(
    `${iso(NOW)} exit=0 verdict=PROGRESSING reason=OK ${FRAGMENT_OVERSTOP_5H}`,
  );
  assert.equal(parsed.axes.overstop.verdict, "OVERSTOP");
  assert.equal(parsed.axes.overstop.status, "JUDGED");
  assert.equal(parsed.axes.overstop.identity, "열린 이유: 정지 사유 없음");
  assert.equal(parsed.axes.overstop.lane0Hours, 5);
  assert.equal(parsed.axes.overstop.longJustified, false);
  assert.equal(parsed.axes.seat.identity, null, "다른 축 표시는 무변");
});

test("아침 보고 «열린 이상» 줄 + «측정 불가» 줄: OVERSTOP 줄은 이유가 붙고 시작 시각 · 지속 시간이 맞다", () => {
  const lines = [0, 15, 30].map(
    (m) =>
      `${iso(NOW + m * MIN)} exit=0 verdict=PROGRESSING reason=OK ${FRAGMENT_OVERSTOP_5H}`,
  );
  const { entries, skipped } = parseWatchLog(lines.join("\n"));
  assert.equal(skipped, 0);
  const report = formatMorningReport({ entries, nowMs: NOW + 30 * MIN });
  assert.match(
    report,
    /- \*\*유휴 정지 과잉\(레인 0 · 유효 사유 없음\)\*\* \(OVERSTOP\) -- 2026-12-01T00:00:00\.000Z부터, 30분째 -- 열린 이유: 정지 사유 없음/,
  );
});

// ── 8. 정적 가드 · TZ=UTC ───────────────────────────────────────────────

test("정적 가드: 결선 모듈은 쓰기 · 자식 프로세스 · 시계 · 환경 변수 · 네트워크 접근이 없다(읽기 전용 · 알림만)", () => {
  const src = fs.readFileSync(join(SUP, "idle-overstop-wire.mjs"), "utf8");
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const banned = [
    /writeFile/,
    /appendFile/,
    /\bmkdir/,
    /\brename/,
    /\bunlink/,
    /\brm(Sync)?\b/,
    /child_process/,
    /\bspawn/,
    /\bexec/,
    /\bDate\.now\b/,
    /new\s+Date\s*\(\s*\)/,
    /process\.(env|exit|argv)/,
    /\bfetch\b/,
    /\bsetTimeout\b/,
    /https?:\/\//,
  ];
  for (const re of banned) {
    assert.equal(re.test(code), false, `금지 패턴: ${re}`);
  }
  const wr = fs.readFileSync(join(SUP, "watch-run.mjs"), "utf8");
  assert.match(
    wr,
    /process\.exit\(result\.detectorResult\.runnerFailure \? 1 : 0\);/,
    "회차 종료 코드 식은 감지기 결과에서만 온다",
  );
});

test("읽는 파일은 정확히 4개(설정 · 원장 · 정지 사유 · 메모리 상태)이고 전부 합성 루트 안이다(설정만 저장소 추적 파일)", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    const reads = [];
    runIdleOverstopOnce({
      watchDir: env.watchDir,
      now: NOW,
      configPath: CONFIG_PATH,
      readFn: (path, enc) => {
        reads.push(path);
        return fs.readFileSync(path, enc);
      },
    });
    assert.deepEqual(reads, [
      CONFIG_PATH,
      join(env.root, "admission-ledger.json"),
      join(env.root, "stop-reasons.json"),
      join(env.watchDir, "memory-gate-state.json"),
    ]);
  } finally {
    cleanup(env);
  }
});

test("TZ=UTC 자식 프로세스 1회: now 인자 고정 · 자식 env 에 TZ(+SystemRoot)만 · 자식은 시계를 읽지 않고 같은 조각을 낸다", () => {
  const env = makeEnv();
  try {
    writeIdleLedger(env, 5 * H);
    const wireUrl = new URL("./idle-overstop-wire.mjs", import.meta.url).href;
    const child = [
      `import(${JSON.stringify(wireUrl)}).then((m) => {`,
      "  const out = m.runIdleOverstopOnce(JSON.parse(process.argv[1]));",
      "  process.stdout.write(out.segment);",
      "});",
    ].join("\n");
    const childEnv = { TZ: "UTC" };
    if (process.env.SystemRoot) childEnv.SystemRoot = process.env.SystemRoot;
    const out = spawnSync(
      process.execPath,
      [
        "-e",
        child,
        JSON.stringify({
          watchDir: env.watchDir,
          now: NOW,
          configPath: CONFIG_PATH,
        }),
      ],
      { env: childEnv, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, FRAGMENT_OVERSTOP_5H);
  } finally {
    cleanup(env);
  }
});
