// HYK-395-overstop-core-1 (S1 판정 코어) -- 시험.
//
// 규율(coder-task.md §1 «시험 단언 규율»):
// - 기대값은 이 파일 안에서 손으로 정한 값이다(같은 함수로 기대값을 만들지
//   않는다). 시각은 전부 UTC 고정 문자열 · 시간 `H`(1시간 ms) 배수 손계산.
// - 프로덕션 export 를 직접 구동한다. 원장은 «요약»이 아니라 합성 원장 JSON
//   텍스트를 넣어 코어가 직접 센다.
// - 출력 전체 문자열 동등 단언은 로그 조각 표본 1개에만 쓴다.
// - 실제 .harness · 관제실 · 실제 원장 · 실제 watch 파일을 읽지 않는다.
//   (이 파일이 읽는 것 = 모듈 소스 한 개 -- 정적 가드용.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

import * as core from "./idle-overstop-core.mjs";

const { judgeIdleOverstop, formatOverstopLogFields } = core;

const H = 3_600_000;
// 2026-12-01T00:00:00.000Z -- 손으로 쓴 UTC 순간.
const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

// 시험 전용 값(모듈은 기본값을 갖지 않는다 -- 이 값들은 인자로만 들어간다).
const N = 4 * H;
const CAPS = Object.freeze({
  RULE_LIMIT: 24 * H,
  PHYSICAL: 12 * H,
  HARDSTOP_OR_HANYONG: 168 * H,
});

function entry(over = {}) {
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

function ledgerOf(reservations) {
  return JSON.stringify({
    schema_version: "admission-ledger/v1",
    epoch: "2026-08-11T00:00:00.000Z",
    reservations,
  });
}

// 활성 0 · 마지막 완료 = now - lastCompletedAgoMs.
function idleLedger(lastCompletedAgoMs = 5 * H) {
  return ledgerOf({
    "r-old": entry({
      admitted_at: iso(NOW - lastCompletedAgoMs - H),
      completed_at: iso(NOW - lastCompletedAgoMs),
    }),
  });
}

function args(over = {}) {
  return {
    ledgerText: idleLedger(),
    reasonsText: null,
    memoryGateStateText: null,
    nowMs: NOW,
    thresholdMs: N,
    recheckCapMs: CAPS,
    ...over,
  };
}

function reason(over = {}) {
  return {
    id: "r1",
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

const reasonsOf = (...list) => JSON.stringify({ reasons: list });
const stateOf = (over = {}) =>
  JSON.stringify({
    schema: "memory-gate-state/v1",
    status: "open",
    verdict: "OPEN_SEAT_LAUNCHED",
    dry_run: false,
    ...over,
  });

function zeroReasons() {
  return {
    valid: 0,
    expired: 0,
    legacy: 0,
    scope_other: 0,
    bad_kind: 0,
    cap_exceeded: 0,
    not_yet_open: 0,
    closed: 0,
    bad_time: 0,
  };
}

const withCounts = (over) => ({ ...zeroReasons(), ...over });

// ─── 0. 모양 · 기본값 없음 ────────────────────────────────────────────────

test("계약: export 이름 · 판정 결과 키 집합이 고정이고 기본값 상수 export 가 없다", () => {
  assert.equal(typeof judgeIdleOverstop, "function");
  assert.equal(typeof formatOverstopLogFields, "function");
  for (const k of Object.keys(core)) {
    assert.equal(/default/i.test(k), false, `기본값 상수 export 금지: ${k}`);
  }
  const r = judgeIdleOverstop(args());
  assert.deepEqual(Object.keys(r).sort(), [
    "activeCount",
    "lane0Ms",
    "lane0StartMs",
    "machineStop",
    "reason",
    "reasons",
    "reasonsStatus",
    "status",
    "verdict",
  ]);
  assert.deepEqual(
    Object.keys(r.reasons).sort(),
    Object.keys(zeroReasons()).sort(),
  );
  assert.deepEqual(Object.keys(r.machineStop).sort(), [
    "memoryClosed",
    "wkFold",
  ]);
});

// ─── 1. 과잉 3 → OVERSTOP ─────────────────────────────────────────────────

test("OVERSTOP: 활성 0 · 마지막 완료 now-5h · 정지 사유 없음(파일 없음) · N=4h", () => {
  const r = judgeIdleOverstop(args());
  assert.equal(r.status, "JUDGED");
  assert.equal(r.verdict, "OVERSTOP");
  assert.equal(r.reason, "NO_VALID_REASON");
  assert.equal(r.activeCount, 0);
  assert.equal(r.lane0StartMs, Date.parse("2026-11-30T19:00:00.000Z"));
  assert.equal(r.lane0Ms, 5 * H);
  assert.equal(r.reasonsStatus, "ABSENT");
  assert.deepEqual(r.reasons, zeroReasons());
  assert.deepEqual(r.machineStop, { memoryClosed: false, wkFold: false });
});

test("OVERSTOP: 옛 형식 사유(kind 없음 · ORCH126-handoff-337merge-wait 모양) 는 막지 못한다 -> legacy", () => {
  const legacy = {
    id: "ORCH126-handoff-337merge-wait",
    openedAt: iso(NOW - 30 * H),
    closedAt: null,
    worktrees: "*",
    note: "synthetic legacy shape",
  };
  const r = judgeIdleOverstop(args({ reasonsText: reasonsOf(legacy) }));
  assert.equal(r.verdict, "OVERSTOP");
  assert.equal(r.reasonsStatus, "PRESENT");
  assert.deepEqual(r.reasons, withCounts({ legacy: 1 }));
});

test("OVERSTOP: 기한이 지난 사유(recheckBy <= now) 는 막지 못한다 -> expired", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ openedAt: iso(NOW - 10 * H), recheckBy: iso(NOW - H) }),
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ expired: 1 }));
});

test("OVERSTOP: 기한이 정확히 now 인 사유는 만료(recheckBy > now 가 열린 조건)", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ openedAt: iso(NOW - 2 * H), recheckBy: iso(NOW) }),
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ expired: 1 }));
  const ok = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ openedAt: iso(NOW - 2 * H), recheckBy: iso(NOW + 1) }),
      ),
    }),
  );
  assert.equal(ok.verdict, "IDLE_JUSTIFIED");
  assert.deepEqual(ok.reasons, withCounts({ valid: 1 }));
});

test("OVERSTOP: 상한 초과 기한(PHYSICAL 12h 초과) 은 무효 -> cap_exceeded · 정확히 상한이면 유효", () => {
  const over = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({
          openedAt: iso(NOW - H),
          recheckBy: iso(NOW - H + 12 * H + 1),
        }),
      ),
    }),
  );
  assert.equal(over.verdict, "OVERSTOP");
  assert.deepEqual(over.reasons, withCounts({ cap_exceeded: 1 }));
  const exact = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ openedAt: iso(NOW - H), recheckBy: iso(NOW - H + 12 * H) }),
      ),
    }),
  );
  assert.equal(exact.verdict, "IDLE_JUSTIFIED");
  assert.deepEqual(exact.reasons, withCounts({ valid: 1 }));
});

test("상한은 종류별로 따로 본다: RULE_LIMIT 24h 는 PHYSICAL 이었다면 초과인 기한도 유효 · 24h+1ms 는 초과", () => {
  const ok = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({
          kind: "RULE_LIMIT",
          openedAt: iso(NOW - H),
          recheckBy: iso(NOW - H + 24 * H),
        }),
      ),
    }),
  );
  assert.equal(ok.verdict, "IDLE_JUSTIFIED");
  const over = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({
          kind: "RULE_LIMIT",
          openedAt: iso(NOW - H),
          recheckBy: iso(NOW - H + 24 * H + 1),
        }),
      ),
    }),
  );
  assert.equal(over.verdict, "OVERSTOP");
  assert.deepEqual(over.reasons, withCounts({ cap_exceeded: 1 }));
});

test("범위 editor 사유는 하네스 레인 0 을 덮지 않는다 -> scope_other(열림) · scope 없음도 같다", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ id: "a", scope: "editor" }),
        reason({ id: "b", scope: undefined }),
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ scope_other: 2 }));
});

test("kind 가 닫힌 목록 밖이면 무효 -> bad_kind (대소문자 다른 값 · 빈 문자열 · 숫자 · 객체가 아닌 항목)", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ id: "a", kind: "physical" }),
        reason({ id: "b", kind: "" }),
        reason({ id: "c", kind: 7 }),
        "not-an-object",
        null,
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ bad_kind: 5 }));
});

test("아직 열리지 않은 사유(openedAt > now) · 닫힌 사유(closedAt <= now) 는 무효 · 경계 now 는 유효/닫힘", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({
          id: "future",
          openedAt: iso(NOW + 1),
          recheckBy: iso(NOW + 5 * H),
        }),
        reason({ id: "closed", closedAt: iso(NOW) }),
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ not_yet_open: 1, closed: 1 }));
  const edge = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(reason({ id: "opens-now", openedAt: iso(NOW) })),
    }),
  );
  assert.equal(edge.verdict, "IDLE_JUSTIFIED");
  const stillOpen = judgeIdleOverstop(
    args({ reasonsText: reasonsOf(reason({ closedAt: iso(NOW + 1) })) }),
  );
  assert.equal(stillOpen.verdict, "IDLE_JUSTIFIED");
});

test("시각 칸이 읽히지 않으면(ISO 아님 · 시간대 표기 없음 · recheckBy 없음) 무효 -> bad_time (별도 칸)", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(
        reason({ id: "a", openedAt: "yesterday" }),
        reason({ id: "b", recheckBy: "2026-12-01T05:00:00" }),
        reason({ id: "c", recheckBy: undefined }),
        reason({ id: "d", closedAt: "not-a-time" }),
      ),
    }),
  );
  assert.equal(r.verdict, "OVERSTOP");
  assert.deepEqual(r.reasons, withCounts({ bad_time: 4 }));
});

test("탈락 우선순위: 한 사유는 한 칸에만 센다(legacy > bad_kind > bad_time > scope_other > not_yet_open > closed > expired > cap_exceeded)", () => {
  // 모든 탈락 조건을 동시에 가진 항목에서 한 조건씩 풀어 가며 다음 칸이 되는지 본다.
  const worst = {
    id: "w",
    kind: "PHYSICAL",
    openedAt: iso(NOW + 10 * H), // not_yet_open
    closedAt: iso(NOW - H), // closed
    recheckBy: iso(NOW - 2 * H), // expired
    scope: "editor", // scope_other
  };
  const bucket = (e) =>
    Object.entries(
      judgeIdleOverstop(args({ reasonsText: reasonsOf(e) })).reasons,
    ).filter(([, v]) => v > 0);
  assert.deepEqual(bucket({ ...worst, kind: undefined }), [["legacy", 1]]);
  assert.deepEqual(bucket({ ...worst, kind: "NOPE" }), [["bad_kind", 1]]);
  assert.deepEqual(bucket({ ...worst, openedAt: "x" }), [["bad_time", 1]]);
  assert.deepEqual(bucket(worst), [["scope_other", 1]]);
  assert.deepEqual(bucket({ ...worst, scope: "harness" }), [
    ["not_yet_open", 1],
  ]);
  assert.deepEqual(
    bucket({ ...worst, scope: "harness", openedAt: iso(NOW - 20 * H) }),
    [["closed", 1]],
  );
  assert.deepEqual(
    bucket({
      ...worst,
      scope: "harness",
      openedAt: iso(NOW - 20 * H),
      closedAt: null,
    }),
    [["expired", 1]],
  );
  assert.deepEqual(
    bucket({
      ...worst,
      scope: "harness",
      openedAt: iso(NOW - 20 * H),
      closedAt: null,
      recheckBy: iso(NOW + H),
    }),
    [["cap_exceeded", 1]],
  );
});

// ─── 2. 정당 정지 → IDLE_JUSTIFIED ────────────────────────────────────────

test("IDLE_JUSTIFIED: 표지 4(HARDSTOP · HANYONG scope * · PHYSICAL · RULE_LIMIT) 각각", () => {
  const cases = [
    { kind: "HARDSTOP_OR_HANYONG", scope: "harness", span: 7 * 24 },
    { kind: "HARDSTOP_OR_HANYONG", scope: "*", span: 48 },
    { kind: "PHYSICAL", scope: "harness", span: 12 },
    { kind: "RULE_LIMIT", scope: "*", span: 24 },
  ];
  for (const c of cases) {
    const r = judgeIdleOverstop(
      args({
        reasonsText: reasonsOf(
          reason({
            kind: c.kind,
            scope: c.scope,
            openedAt: iso(NOW - H),
            recheckBy: iso(NOW - H + c.span * H),
          }),
        ),
      }),
    );
    assert.equal(r.verdict, "IDLE_JUSTIFIED", `${c.kind}/${c.scope}`);
    assert.equal(r.reason, "VALID_REASON");
    assert.deepEqual(r.reasons, withCounts({ valid: 1 }));
  }
});

test("IDLE_JUSTIFIED: 기계 정지 2(메모리 닫힘 · wk 접기) 는 사유 파일 기입 없이 유효", () => {
  const closed = judgeIdleOverstop(
    args({
      memoryGateStateText: stateOf({
        status: "closed",
        verdict: "CLOSED_BELOW_THRESHOLD",
      }),
    }),
  );
  assert.equal(closed.verdict, "IDLE_JUSTIFIED");
  assert.equal(closed.reason, "MACHINE_STOP");
  assert.equal(closed.reasonsStatus, "ABSENT");
  assert.deepEqual(closed.machineStop, { memoryClosed: true, wkFold: false });

  const fold = judgeIdleOverstop(
    args({
      memoryGateStateText: stateOf({
        status: "closed",
        verdict: "CLOSED_WK_FOLD",
      }),
    }),
  );
  assert.equal(fold.verdict, "IDLE_JUSTIFIED");
  assert.deepEqual(fold.machineStop, { memoryClosed: true, wkFold: true });

  // wk 접기 판정 이름만 있고 status 가 다른 모양도 기계 정지로 읽는다(둘 중 하나면 유효).
  const verdictOnly = judgeIdleOverstop(
    args({
      memoryGateStateText: stateOf({
        status: "open",
        verdict: "CLOSED_WK_FOLD",
      }),
    }),
  );
  assert.equal(verdictOnly.verdict, "IDLE_JUSTIFIED");
  assert.deepEqual(verdictOnly.machineStop, {
    memoryClosed: false,
    wkFold: true,
  });
});

test("기계 정지 + 유효 사유가 같이 있으면 사유 토큰이 둘 다를 말한다", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: reasonsOf(reason()),
      memoryGateStateText: stateOf({ status: "closed" }),
    }),
  );
  assert.equal(r.verdict, "IDLE_JUSTIFIED");
  assert.equal(r.reason, "VALID_REASON_AND_MACHINE_STOP");
});

test("메모리 상태가 열림 · deferred · dry_run 닫힘이면 기계 정지가 아니다(열리는 쪽)", () => {
  for (const text of [
    stateOf({ status: "open" }),
    stateOf({ status: "deferred", verdict: "DEFERRED_RUNNER_ON_OTHER_SEAT" }),
    stateOf({
      status: "closed",
      verdict: "CLOSED_BELOW_THRESHOLD",
      dry_run: true,
    }),
  ]) {
    const r = judgeIdleOverstop(args({ memoryGateStateText: text }));
    assert.equal(r.verdict, "OVERSTOP", text);
    assert.deepEqual(r.machineStop, { memoryClosed: false, wkFold: false });
  }
});

test("상태 파일이 깨졌으면 기계 정지가 아니다 -> OVERSTOP (JSON 아님 · 객체 아님 · 빈 문자열)", () => {
  for (const text of ["{not json", "[]", "null", "42", ""]) {
    const r = judgeIdleOverstop(args({ memoryGateStateText: text }));
    assert.equal(r.verdict, "OVERSTOP", JSON.stringify(text));
    assert.deepEqual(r.machineStop, { memoryClosed: false, wkFold: false });
  }
});

// ─── 3. 사유 파일이 깨졌을 때 ─────────────────────────────────────────────

test("사유 파일이 깨졌으면 사유 0 으로 치고 READ_FAILED · OVERSTOP (경보를 끄는 쪽으로 접지 않는다)", () => {
  const corrupt = [
    "{not json",
    "[]",
    "null",
    "{}",
    '{"reasons":"nope"}',
    '{"reasons":{}}',
    "",
  ];
  for (const text of corrupt) {
    const r = judgeIdleOverstop(args({ reasonsText: text }));
    assert.equal(r.verdict, "OVERSTOP", JSON.stringify(text));
    assert.equal(r.reasonsStatus, "READ_FAILED", JSON.stringify(text));
    assert.equal(r.reason, "REASONS_READ_FAILED");
    assert.deepEqual(r.reasons, zeroReasons());
  }
});

test("사유 파일이 깨졌어도 기계 정지가 있으면 그 기계 정지로 정당(둘은 독립)", () => {
  const r = judgeIdleOverstop(
    args({
      reasonsText: "{not json",
      memoryGateStateText: stateOf({ status: "closed" }),
    }),
  );
  assert.equal(r.verdict, "IDLE_JUSTIFIED");
  assert.equal(r.reasonsStatus, "READ_FAILED");
  assert.equal(r.reason, "MACHINE_STOP");
});

test("빈 사유 배열은 PRESENT 이고 사유 0 -> OVERSTOP", () => {
  const r = judgeIdleOverstop(args({ reasonsText: reasonsOf() }));
  assert.equal(r.reasonsStatus, "PRESENT");
  assert.equal(r.verdict, "OVERSTOP");
});

// ─── 4. 레인 · 경계 ───────────────────────────────────────────────────────

test("경계: 경과 N-1ms = IDLE_WITHIN · 정확히 N = 열림(OVERSTOP) · N+1ms = OVERSTOP", () => {
  const within = judgeIdleOverstop(args({ ledgerText: idleLedger(N - 1) }));
  assert.equal(within.verdict, "IDLE_WITHIN");
  assert.equal(within.reason, "BELOW_THRESHOLD");
  assert.equal(within.lane0Ms, N - 1);
  const exact = judgeIdleOverstop(args({ ledgerText: idleLedger(N) }));
  assert.equal(exact.verdict, "OVERSTOP");
  assert.equal(exact.lane0Ms, N);
  const over = judgeIdleOverstop(args({ ledgerText: idleLedger(N + 1) }));
  assert.equal(over.verdict, "OVERSTOP");
  assert.equal(over.lane0Ms, N + 1);
});

test("경계 + 유효 사유: 정확히 N 에서 이미 IDLE_JUSTIFIED · N-1ms 는 사유가 있어도 IDLE_WITHIN", () => {
  const r = reasonsOf(reason());
  assert.equal(
    judgeIdleOverstop(args({ ledgerText: idleLedger(N), reasonsText: r }))
      .verdict,
    "IDLE_JUSTIFIED",
  );
  assert.equal(
    judgeIdleOverstop(args({ ledgerText: idleLedger(N - 1), reasonsText: r }))
      .verdict,
    "IDLE_WITHIN",
  );
});

test("활성 1 이상이면 NOT_IDLE (오래된 시각 · 정지 사유 없음이어도)", () => {
  const text = ledgerOf({
    a: entry({
      status: "ACTIVE",
      admitted_at: iso(NOW - 100 * H),
      completed_at: null,
    }),
    b: entry({
      completed_at: iso(NOW - 99 * H),
      admitted_at: iso(NOW - 100 * H),
    }),
  });
  const r = judgeIdleOverstop(args({ ledgerText: text }));
  assert.equal(r.verdict, "NOT_IDLE");
  assert.equal(r.reason, "ACTIVE_RESERVATION");
  assert.equal(r.activeCount, 1);
  assert.equal(r.lane0Ms, null);
  assert.equal(r.lane0StartMs, null);
});

test("SUSPECT 는 레인 점유로 세지 않는다(기존 countActive = ACTIVE 만) · suspect_at 은 레인 0 시작 계산에서 제외", () => {
  const text = ledgerOf({
    s: entry({
      status: "SUSPECT",
      admitted_at: iso(NOW - 5 * H),
      completed_at: null,
      suspect_at: iso(NOW - H),
    }),
  });
  const r = judgeIdleOverstop(args({ ledgerText: text }));
  assert.equal(r.activeCount, 0);
  assert.equal(r.verdict, "OVERSTOP");
  assert.equal(r.lane0StartMs, NOW - 5 * H);
  assert.equal(r.lane0Ms, 5 * H);
});

test("레인 0 시작 = 모든 예약의 admitted_at · completed_at 중 최댓값 (최솟값 · now 가 아니다)", () => {
  const text = ledgerOf({
    old: entry({
      admitted_at: iso(NOW - 12 * H),
      completed_at: iso(NOW - 9 * H),
    }),
    newer: entry({
      admitted_at: iso(NOW - 7 * H),
      completed_at: iso(NOW - 6 * H),
    }),
    // admitted_at 이 더 늦은 완료 예약(완료 시각보다 입장이 최댓값을 이룬다).
    admittedLatest: entry({
      admitted_at: iso(NOW - 5 * H),
      completed_at: iso(NOW - 5 * H),
    }),
  });
  const r = judgeIdleOverstop(args({ ledgerText: text }));
  assert.equal(r.lane0StartMs, NOW - 5 * H);
  assert.equal(r.lane0Ms, 5 * H);
  assert.equal(r.verdict, "OVERSTOP");
  // 활성 아님 예약 둘의 completed_at 이 admitted_at 보다 늦은 모양에서도 completed_at 이 최댓값.
  const text2 = ledgerOf({
    a: entry({ admitted_at: iso(NOW - 8 * H), completed_at: iso(NOW - 2 * H) }),
    b: entry({ admitted_at: iso(NOW - 7 * H), completed_at: iso(NOW - 6 * H) }),
  });
  const r2 = judgeIdleOverstop(args({ ledgerText: text2 }));
  assert.equal(r2.lane0Ms, 2 * H);
  assert.equal(r2.verdict, "IDLE_WITHIN");
});

// ─── 5. UNDECIDABLE ──────────────────────────────────────────────────────

test("원장 손상 -> UNDECIDABLE (OVERSTOP 도 NOT_IDLE 도 아니다) · 사유 토큰", () => {
  const cases = [
    ["{not json", "LEDGER_UNREADABLE"],
    ["null", "LEDGER_UNREADABLE"],
    ["[]", "LEDGER_UNREADABLE"],
    ["", "LEDGER_UNREADABLE"],
    [
      JSON.stringify({ schema_version: "admission-ledger/v1" }),
      "LEDGER_NO_RESERVATIONS",
    ],
    [
      JSON.stringify({
        schema_version: "admission-ledger/v1",
        epoch: "2026-08-11T00:00:00.000Z",
        reservations: [],
      }),
      "LEDGER_NO_RESERVATIONS",
    ],
    [ledgerOf({ x: { status: "WEIRD" } }), "LEDGER_MALFORMED"],
    [ledgerOf({ x: entry({ admitted_at: "nope" }) }), "LEDGER_MALFORMED"],
    [
      ledgerOf({ x: entry({ completed_at: "2026-12-01T00:00:00" }) }),
      "LEDGER_MALFORMED",
    ],
    [ledgerOf({}), "LEDGER_NO_EVENTS"],
    [
      ledgerOf({ x: entry({ admitted_at: iso(NOW + 1), completed_at: null }) }),
      "LEDGER_TIME_IN_FUTURE",
    ],
  ];
  for (const [text, token] of cases) {
    const r = judgeIdleOverstop(args({ ledgerText: text }));
    assert.equal(r.status, "UNDECIDABLE", `${text} ${token}`);
    assert.equal(r.verdict, "UNDECIDABLE", `${text} ${token}`);
    assert.equal(r.reason, token, text);
    assert.equal(r.lane0Ms, null);
    assert.equal(r.lane0StartMs, null);
  }
  // 원장이 깨졌으면 사유 · 기계 정지가 있어도 정당으로 접히지 않는다.
  const r = judgeIdleOverstop(
    args({
      ledgerText: "{not json",
      reasonsText: reasonsOf(reason()),
      memoryGateStateText: stateOf({ status: "closed" }),
    }),
  );
  assert.equal(r.verdict, "UNDECIDABLE");
});

test("문턱 누락 3종(thresholdMs · recheckCapMs 통째 · 종류별 상한 하나) -> UNDECIDABLE + THRESHOLD_NOT_RULED · 던지지 않는다", () => {
  const missing = [
    { thresholdMs: undefined },
    { recheckCapMs: undefined },
    { recheckCapMs: { RULE_LIMIT: 24 * H, PHYSICAL: 12 * H } },
  ];
  for (const over of missing) {
    // 사유 · 기계 정지가 있어도 문턱이 없으면 판정하지 않는다.
    const r = judgeIdleOverstop(
      args({
        ...over,
        reasonsText: reasonsOf(reason()),
        memoryGateStateText: stateOf({ status: "closed" }),
      }),
    );
    assert.equal(r.status, "UNDECIDABLE", JSON.stringify(over));
    assert.equal(r.verdict, "UNDECIDABLE");
    assert.equal(r.reason, "THRESHOLD_NOT_RULED");
  }
});

test("문턱 값이 양의 유한수가 아니면 같은 UNDECIDABLE (0 · 음수 · NaN · Infinity · 문자열 · null)", () => {
  const bad = [0, -1, NaN, Infinity, "4h", null, true];
  for (const v of bad) {
    const t = judgeIdleOverstop(args({ thresholdMs: v }));
    assert.equal(t.verdict, "UNDECIDABLE", `thresholdMs=${String(v)}`);
    assert.equal(t.reason, "THRESHOLD_NOT_RULED");
    const c = judgeIdleOverstop(
      args({ recheckCapMs: { ...CAPS, HARDSTOP_OR_HANYONG: v } }),
    );
    assert.equal(c.verdict, "UNDECIDABLE", `cap=${String(v)}`);
    assert.equal(c.reason, "THRESHOLD_NOT_RULED");
  }
});

test("인자 자체가 비정상이어도 던지지 않는다 (undefined · null · 빈 객체 · 배열)", () => {
  for (const a of [undefined, null, {}, [], 7, "x"]) {
    const r = judgeIdleOverstop(a);
    assert.equal(r.verdict, "UNDECIDABLE");
    assert.equal(r.reason, "THRESHOLD_NOT_RULED");
  }
});

test("nowMs 가 유한수가 아니면 UNDECIDABLE NOW_INVALID", () => {
  for (const v of [undefined, NaN, "2026-12-01T00:00:00Z", Infinity, null]) {
    const r = judgeIdleOverstop(args({ nowMs: v }));
    assert.equal(r.verdict, "UNDECIDABLE", String(v));
    assert.equal(r.reason, "NOW_INVALID");
  }
});

test("입력 동결: 동결된 인자를 받아도 던지지 않고 인자를 바꾸지 않는다 · 결과 reasons 는 호출마다 새 객체", () => {
  const frozen = Object.freeze({
    ...args({ reasonsText: reasonsOf(reason()) }),
    recheckCapMs: CAPS,
  });
  const a = judgeIdleOverstop(frozen);
  const b = judgeIdleOverstop(frozen);
  assert.equal(a.verdict, "IDLE_JUSTIFIED");
  assert.notEqual(a.reasons, b.reasons);
  a.reasons.valid = 99;
  assert.equal(judgeIdleOverstop(frozen).reasons.valid, 1);
  assert.deepEqual(CAPS, {
    RULE_LIMIT: 24 * H,
    PHYSICAL: 12 * H,
    HARDSTOP_OR_HANYONG: 168 * H,
  });
});

// ─── 6. 로그 조각 ────────────────────────────────────────────────────────

test("로그 조각 표본 1(전체 문자열): OVERSTOP · 레인 0 5.0h · 임계 4h · 옛 사유 1", () => {
  const legacy = {
    id: "ORCH126-handoff-337merge-wait",
    openedAt: iso(NOW - 30 * H),
    closedAt: null,
    worktrees: "*",
    note: "synthetic legacy shape",
  };
  const a = args({ reasonsText: reasonsOf(legacy) });
  const line = formatOverstopLogFields(judgeIdleOverstop(a), {
    thresholdMs: a.thresholdMs,
  });
  assert.equal(
    line,
    "overstop_status=JUDGED overstop_verdict=OVERSTOP overstop_lane0_h=5.0 overstop_threshold_h=4 overstop_reason=NO_VALID_REASON overstop_reasons=valid:0,expired:0,legacy:1,scope_other:0,bad_kind:0,cap_exceeded:0",
  );
});

test("로그 조각: IDLE_JUSTIFIED · UNDECIDABLE(THRESHOLD_NOT_RULED) 칸 값 · 공백 구분 6칸 · 값에 공백 0", () => {
  const ok = args({ reasonsText: reasonsOf(reason()) });
  const okLine = formatOverstopLogFields(judgeIdleOverstop(ok), {
    thresholdMs: ok.thresholdMs,
  });
  const f = Object.fromEntries(okLine.split(" ").map((p) => p.split("=")));
  assert.equal(okLine.split(" ").length, 6);
  assert.equal(f.overstop_status, "JUDGED");
  assert.equal(f.overstop_verdict, "IDLE_JUSTIFIED");
  assert.equal(f.overstop_reason, "VALID_REASON");
  assert.equal(
    f.overstop_reasons,
    "valid:1,expired:0,legacy:0,scope_other:0,bad_kind:0,cap_exceeded:0",
  );

  const un = judgeIdleOverstop(args({ thresholdMs: undefined }));
  const unLine = formatOverstopLogFields(un, {});
  const g = Object.fromEntries(unLine.split(" ").map((p) => p.split("=")));
  assert.equal(unLine.split(" ").length, 6);
  assert.equal(g.overstop_status, "UNDECIDABLE");
  assert.equal(g.overstop_verdict, "UNDECIDABLE");
  assert.equal(g.overstop_lane0_h, "none");
  assert.equal(g.overstop_threshold_h, "none");
  assert.equal(g.overstop_reason, "THRESHOLD_NOT_RULED");
});

test("로그 조각: 소수 임계(2.5h) · 163.5h 레인 0 · 쓸 수 없는 결과는 던지지 않고 UNDECIDABLE 줄", () => {
  const long = formatOverstopLogFields(
    judgeIdleOverstop(args({ ledgerText: idleLedger(163.5 * H) })),
    { thresholdMs: 2.5 * H },
  );
  assert.match(long, /overstop_lane0_h=163\.5 /);
  assert.match(long, /overstop_threshold_h=2\.5 /);
  for (const bad of [undefined, null, 7, {}]) {
    const line = formatOverstopLogFields(bad);
    assert.match(
      line,
      /^overstop_status=UNDECIDABLE overstop_verdict=UNDECIDABLE /,
    );
    assert.equal(line.split(" ").length, 6);
  }
});

// ─── 7. 정적 가드 · TZ=UTC ───────────────────────────────────────────────

test("정적 가드: 모듈 소스에 파일 · 시계 · 환경 변수 · 네트워크 · 자식 프로세스 접근이 없다 · import 는 admission-ledger-core 하나", () => {
  const src = readFileSync(
    new URL("./idle-overstop-core.mjs", import.meta.url),
    "utf8",
  );
  // 주석을 걷어낸 코드 본문만 본다.
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const banned = [
    /\bfs\b/,
    /node:/,
    /\bDate\.now\b/,
    /new\s+Date\s*\(\s*\)/,
    /\bperformance\b/,
    /\bprocess\b/,
    /\bchild_process\b/,
    /\bfetch\b/,
    /\brequire\s*\(/,
    /\bimport\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bsetTimeout\b/,
    /\bMath\.random\b/,
    /\bhttps?:\/\//,
  ];
  for (const re of banned) {
    assert.equal(re.test(code), false, `금지 패턴: ${re}`);
  }
  const imports = [
    ...code.matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, ["./admission-ledger-core.mjs"]);
});

test("TZ=UTC 자식 프로세스 1회: 같은 입력 · nowMs 인자 고정 · 자식은 시계를 읽지 않고 같은 판정을 낸다", () => {
  const input = args({ reasonsText: reasonsOf(reason()) });
  const moduleUrl = new URL("./idle-overstop-core.mjs", import.meta.url).href;
  const child = [
    `import(${JSON.stringify(moduleUrl)}).then((m) => {`,
    "  const chunks = [];",
    '  process.stdin.on("data", (c) => chunks.push(c));',
    '  process.stdin.on("end", () => {',
    '    const a = JSON.parse(Buffer.concat(chunks).toString("utf8"));',
    "    process.stdout.write(JSON.stringify(m.judgeIdleOverstop(a)));",
    "  });",
    "});",
  ].join("\n");
  const env = { TZ: "UTC" };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const out = spawnSync(process.execPath, ["-e", child], {
    input: JSON.stringify(input),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.verdict, "IDLE_JUSTIFIED");
  assert.equal(r.reason, "VALID_REASON");
  assert.equal(r.lane0StartMs, Date.parse("2026-11-30T19:00:00.000Z"));
  assert.equal(r.lane0Ms, 5 * H);
  assert.deepEqual(r.reasons, withCounts({ valid: 1 }));
});
