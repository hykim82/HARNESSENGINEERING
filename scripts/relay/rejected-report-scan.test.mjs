// HYK-458-reject-scan-1 (조각 1 · 거부 관측기) -- 시험.
//
// 규율(coder-task.md §1 «시험 단언 규율»):
// - 기대값은 이 파일 안에서 손으로 정한 값이다(같은 함수 · 흉내 도우미로 만들지
//   않는다). 시각은 전부 UTC 고정 문자열 · KST 표시는 +9시간 손계산 문자열.
// - 프로덕션 export 와 CLI 를 그대로 구동한다(시험 전용 복제 함수 없음).
// - 큐 · 원장 · 결과 파일은 전부 합성이다. 실제 `.harness` · 관제실 · 실제 큐 ·
//   실제 원장 · 실제 Orca 를 읽지 않는다(이 파일이 읽는 것 = 모듈 소스 한 개
//   -- 정적 가드용 -- 과 이 시험이 만든 임시 폴더).
// - 시계를 읽지 않는다: 모든 시각은 고정 문자열이고 판정 함수도 시계를 읽지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import * as scan from "./rejected-report-scan.mjs";

const {
  classifyRejectedReports,
  formatRejectedLine,
  runRejectedReportScan,
  REJECTION_REASON_KINDS,
} = scan;

const MODULE_PATH = fileURLToPath(
  new URL("./rejected-report-scan.mjs", import.meta.url),
);

// ─── 합성 입력 도우미(기대값을 만들지 않는다 · 입력만 만든다) ─────────────
const REJ_MISSING = {
  code: "dispatch_capability_invalid",
  reason: "The Dispatch capability is missing.",
};
const REJ_REVOKED = {
  code: "dispatch_capability_invalid",
  reason: "Dispatch ctx_aaaa000000a1 capability is revoked.",
};

function msg(over) {
  return {
    id: "msg_x",
    type: "worker_done",
    subject: "HYK-900-synth-1 done",
    body: "ok",
    created_at: "2026-12-01T01:00:00Z",
    sequence: 1,
    ...over,
  };
}

function payloadOf(dispatchId, extra = {}) {
  return {
    taskId: "task_synth0001",
    dispatchId,
    outcome: "succeeded",
    ...extra,
  };
}

// 거부된 보고: payload 문자열 꼴.
function rejectedStr(dispatchId, over = {}, rej = REJ_MISSING) {
  return msg({
    subject: "Rejected worker_done: HYK-900-synth-1 done",
    body: "Orca rejected this worker_done: x",
    payload: JSON.stringify(
      payloadOf(dispatchId, { _orcaLifecycleRejection: rej }),
    ),
    ...over,
  });
}

// 받아들여진 보고.
function acceptedStr(dispatchId, over = {}) {
  return msg({
    payload: JSON.stringify(payloadOf(dispatchId, { reportPath: "r.md" })),
    ...over,
  });
}

const LEDGER = [
  {
    recorded_at: "2026-12-01T00:30:00Z",
    dispatch_id: "ctx_aaaa000000a1",
    harness_task_label: "HYK-900-synth-1",
    role: "CODER",
  },
  {
    recorded_at: "2026-12-01T00:40:00Z",
    dispatch_id: "ctx_bbbb000000b2",
    harness_task_label: "HYK-901-synth-2",
    role: "REVIEW",
  },
];

const DONE_FILE =
  "task_id: HYK-900-synth-1\n>>> DONE: CODER @ 2026-12-01 10:00:00 KST\n";
const NO_DONE_FILE = "task_id: HYK-900-synth-1\n(작업 중)\n";
const TWO_DONE_FILE =
  ">>> DONE: CODER @ 2026-12-01 10:00:00 KST\n>>> DONE: CODER @ 2026-12-01 10:05:00 KST\n";

function run(over) {
  return classifyRejectedReports({
    messages: [],
    ledgerRecords: LEDGER,
    resultFile: undefined,
    ...over,
  });
}

function deepFreeze(v) {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

// ─── 1. 분류의 기본 칸 ────────────────────────────────────────────────────
test("거부된 worker_done(payload 문자열 꼴)은 그 라운드 라벨 · dispatch 에 묶여 한 건으로 나온다", () => {
  const out = run({
    messages: [rejectedStr("ctx_aaaa000000a1")],
    resultFile: DONE_FILE,
  });
  assert.equal(out.length, 1);
  assert.deepEqual(
    { ...out[0] },
    {
      messageId: "msg_x",
      at: "2026-12-01T01:00:00.000Z",
      atKst: "2026-12-01 10:00:00 KST",
      type: "worker_done",
      label: "HYK-900-synth-1",
      dispatch: "ctx_aaaa000000a1",
      taskId: "task_synth0001",
      code: "dispatch_capability_invalid",
      reason: "The Dispatch capability is missing.",
      reasonKind: "capability_missing",
      fileDone: "yes",
      reportPath: "-",
      subject: "Rejected worker_done: HYK-900-synth-1 done",
    },
  );
});

test("payload 가 객체 꼴이어도 문자열 꼴과 같은 결과다", () => {
  const asString = run({ messages: [rejectedStr("ctx_aaaa000000a1")] });
  const asObject = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", {
        payload: payloadOf("ctx_aaaa000000a1", {
          _orcaLifecycleRejection: REJ_MISSING,
        }),
      }),
    ],
  });
  assert.equal(asObject.length, 1);
  assert.deepEqual({ ...asObject[0] }, { ...asString[0] });
  assert.equal(asObject[0].label, "HYK-900-synth-1");
});

test("받아들여진 worker_done 은 거부로 나오지 않는다(수락을 거부로 바꾸지 않음 · 음성)", () => {
  const out = run({
    messages: [
      acceptedStr("ctx_aaaa000000a1"),
      acceptedStr("ctx_bbbb000000b2", {
        payload: payloadOf("ctx_bbbb000000b2"),
      }),
      // 거부 표시 칸이 null 이면 거부가 아니다.
      acceptedStr("ctx_aaaa000000a1", {
        payload: payloadOf("ctx_aaaa000000a1", {
          _orcaLifecycleRejection: null,
        }),
      }),
    ],
    resultFile: DONE_FILE,
  });
  assert.equal(out.length, 0);
  assert.ok(Array.isArray(out));
});

test("받아들여진 보고의 제목 · 본문이 «Rejected» 를 흉내 내도 거부 표시 칸이 없으면 거부로 세지 않는다", () => {
  const out = run({
    messages: [
      acceptedStr("ctx_aaaa000000a1", {
        subject: "Rejected worker_done: looks scary but accepted",
        body: "Orca rejected this worker_done: (워커가 쓴 글)",
      }),
    ],
  });
  assert.equal(out.length, 0);
});

test("같은 dispatch 에 거부 뒤 수락이 와도 거부 한 건은 그대로 남는다", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", { id: "msg_r", sequence: 1 }),
      acceptedStr("ctx_aaaa000000a1", {
        id: "msg_a",
        sequence: 2,
        created_at: "2026-12-01T02:00:00Z",
      }),
    ],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].messageId, "msg_r");
});

test("다른 dispatch 의 거부는 다른 라운드로 묶인다(라벨 · dispatch 가 섞이지 않는다)", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", { id: "msg_1", sequence: 1 }),
      rejectedStr(
        "ctx_bbbb000000b2",
        {
          id: "msg_2",
          sequence: 2,
          created_at: "2026-12-01T03:00:00Z",
        },
        REJ_REVOKED,
      ),
    ],
  });
  assert.equal(out.length, 2);
  assert.equal(out[0].label, "HYK-900-synth-1");
  assert.equal(out[0].dispatch, "ctx_aaaa000000a1");
  assert.equal(out[1].label, "HYK-901-synth-2");
  assert.equal(out[1].dispatch, "ctx_bbbb000000b2");
  assert.equal(out[1].reasonKind, "capability_revoked");
});

test("거부된 escalation 도 type 을 그대로 달고 나온다", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", {
        type: "escalation",
        subject: "Rejected escalation: Blocked: need input",
      }),
    ],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "escalation");
  assert.equal(out[0].label, "HYK-900-synth-1");
});

test("거부 사유 종류: missing · revoked · 그 밖(other)", () => {
  const kinds = [
    { code: "c", reason: "The Dispatch capability is missing." },
    { code: "c", reason: "Dispatch ctx_z capability is revoked." },
    { code: "c", reason: "something else entirely" },
    { code: "c" },
  ].map(
    (rej, i) =>
      run({
        messages: [rejectedStr("ctx_aaaa000000a1", { sequence: i }, rej)],
      })[0].reasonKind,
  );
  assert.deepEqual(kinds, [
    "capability_missing",
    "capability_revoked",
    "other",
    "other",
  ]);
});

test("거부 사유 종류 목록은 얼린 상수다", () => {
  assert.ok(Object.isFrozen(REJECTION_REASON_KINDS));
  assert.deepEqual(
    [...REJECTION_REASON_KINDS],
    ["capability_missing", "capability_revoked", "other"],
  );
});

// ─── 2. 결과 파일 3꼴(+표지 2개) ─────────────────────────────────────────
test("결과 파일: 완료 표지 있음 → yes · 없음 → no · 파일 없음 → no-file · 표지 2개 → multi", () => {
  const states = [
    DONE_FILE,
    NO_DONE_FILE,
    undefined,
    null,
    TWO_DONE_FILE,
    "",
    42,
  ].map(
    (resultFile) =>
      run({ messages: [rejectedStr("ctx_aaaa000000a1")], resultFile })[0]
        .fileDone,
  );
  assert.deepEqual(states, [
    "yes",
    "no",
    "no-file",
    "no-file",
    "multi",
    "no",
    "no-file",
  ]);
});

test("결과 파일: 열 0 이 아닌 표지(인용 · 들여쓰기)는 완료 표지로 세지 않는다", () => {
  const quoted = "> >>> DONE: CODER @ x\n   >>> DONE: CODER @ y\n";
  const out = run({
    messages: [rejectedStr("ctx_aaaa000000a1")],
    resultFile: quoted,
  });
  assert.equal(out[0].fileDone, "no");
});

// ─── 3. 설계에 없던 경계(ⓒ) ──────────────────────────────────────────────
test("경계: payload 가 깨진 JSON 문자열 · 본문이 거부 문구면 unparsed-payload 로 한 건 · 라벨 - · 본문이 평범하면 거부로 세지 않는다", () => {
  const broken = run({
    messages: [
      msg({
        id: "msg_b1",
        payload: "{not json",
        body: "Orca rejected this worker_done: The Dispatch capability is missing.",
      }),
      msg({ id: "msg_b2", payload: "{not json", body: "all fine" }),
    ],
  });
  assert.equal(broken.length, 1);
  assert.equal(broken[0].messageId, "msg_b1");
  assert.equal(broken[0].code, "unparsed-payload");
  assert.equal(broken[0].label, "-");
  assert.equal(broken[0].dispatch, "-");
  assert.equal(broken[0].reasonKind, "capability_missing");
});

test("경계: payload 없음(없음 · null · 숫자 · 배열)은 던지지 않고 본문이 거부 문구일 때만 한 건", () => {
  const out = run({
    messages: [
      msg({
        id: "m1",
        body: "Orca rejected this escalation: x",
        type: "escalation",
      }),
      msg({ id: "m2", payload: null, body: "fine" }),
      msg({ id: "m3", payload: 7, body: "fine" }),
      msg({ id: "m4", payload: [1], body: "fine" }),
    ],
  });
  assert.deepEqual(
    out.map((x) => x.messageId),
    ["m1"],
  );
  assert.equal(out[0].type, "escalation");
  assert.equal(out[0].code, "unparsed-payload");
});

test("경계: dispatch 가 원장에 없으면 라벨은 - 이고 dispatch 는 그대로 보인다", () => {
  const out = run({ messages: [rejectedStr("ctx_zzzz00000000")] });
  assert.equal(out[0].label, "-");
  assert.equal(out[0].dispatch, "ctx_zzzz00000000");
});

test("경계: 원장이 배열이 아니거나 깨진 줄(객체 아님)이 섞여도 던지지 않고 읽히는 줄만 쓴다", () => {
  const noLedger = run({
    messages: [rejectedStr("ctx_aaaa000000a1")],
    ledgerRecords: "garbage",
  });
  assert.equal(noLedger[0].label, "-");
  const mixed = run({
    messages: [rejectedStr("ctx_aaaa000000a1")],
    ledgerRecords: [null, 5, "x", { dispatch_id: 7 }, ...LEDGER],
  });
  assert.equal(mixed[0].label, "HYK-900-synth-1");
});

test("경계: 원장에 같은 dispatch 줄이 둘이면 뒤 줄(최신)의 라벨을 쓴다", () => {
  const out = run({
    messages: [rejectedStr("ctx_aaaa000000a1")],
    ledgerRecords: [
      { dispatch_id: "ctx_aaaa000000a1", harness_task_label: "HYK-OLD-1" },
      { dispatch_id: "ctx_aaaa000000a1", harness_task_label: "HYK-NEW-2" },
    ],
  });
  assert.equal(out[0].label, "HYK-NEW-2");
});

test("경계: 같은 dispatch 의 거부 2건은 합치지 않고 시각 순으로 2건 나온다", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", {
        id: "msg_late",
        created_at: "2026-12-01T05:00:00Z",
        sequence: 9,
      }),
      rejectedStr("ctx_aaaa000000a1", {
        id: "msg_early",
        created_at: "2026-12-01T04:00:00Z",
        sequence: 8,
      }),
    ],
  });
  assert.deepEqual(
    out.map((x) => x.messageId),
    ["msg_early", "msg_late"],
  );
  assert.equal(out[0].dispatch, out[1].dispatch);
});

test("경계: 시각 필드가 없거나 읽히지 않으면 atKst 는 - · at 은 null · 맨 뒤로 간다", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", { id: "msg_nt", created_at: undefined }),
      rejectedStr("ctx_aaaa000000a1", {
        id: "msg_bad",
        created_at: "not a time",
      }),
      rejectedStr("ctx_aaaa000000a1", { id: "msg_ok" }),
    ],
  });
  assert.deepEqual(
    out.map((x) => x.messageId),
    ["msg_ok", "msg_nt", "msg_bad"],
  );
  assert.equal(out[1].at, null);
  assert.equal(out[1].atKst, "-");
  assert.equal(out[2].atKst, "-");
});

test("경계: 시각이 같으면 sequence 순 · sequence 도 같으면 입력 순이다", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", { id: "s3", sequence: 3 }),
      rejectedStr("ctx_aaaa000000a1", { id: "s1", sequence: 1 }),
      rejectedStr("ctx_aaaa000000a1", { id: "t1", sequence: 2 }),
      rejectedStr("ctx_aaaa000000a1", { id: "t2", sequence: 2 }),
    ],
  });
  assert.deepEqual(
    out.map((x) => x.messageId),
    ["s1", "t1", "t2", "s3"],
  );
});

test("경계: messages 가 배열이 아니면 빈 얼린 배열", () => {
  for (const messages of [undefined, null, "x", 5, {}, { messages: [] }]) {
    const out = classifyRejectedReports({
      messages,
      ledgerRecords: LEDGER,
      resultFile: undefined,
    });
    assert.deepEqual([...out], []);
    assert.ok(Object.isFrozen(out));
  }
});

test("경계: KST 표시는 UTC 기준 +9시간 문자열이다(날짜 경계 포함)", () => {
  const cases = [
    ["2026-12-01T15:00:00Z", "2026-12-02 00:00:00 KST"],
    ["2026-12-01T14:59:59Z", "2026-12-01 23:59:59 KST"],
    ["2026-12-31T16:30:05Z", "2027-01-01 01:30:05 KST"],
    ["2026-12-01T01:00:00+09:00", "2026-12-01 01:00:00 KST"],
  ];
  for (const [created_at, expected] of cases) {
    const out = run({
      messages: [rejectedStr("ctx_aaaa000000a1", { created_at })],
    });
    assert.equal(out[0].atKst, expected, created_at);
  }
});

test("경계: 줄에 들어가는 글은 공백 · 따옴표 · 제어문자가 정리되고 제목은 앞 60자다", () => {
  const long = "A".repeat(80);
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", {
        subject: `line1\nline2\t"quoted" ${long}`,
        payload: JSON.stringify(
          payloadOf("ctx_aaaa000000a1", {
            reportPath: "C:\\a b\\r.md",
            _orcaLifecycleRejection: REJ_MISSING,
          }),
        ),
      }),
    ],
  });
  const row = out[0];
  assert.equal(row.subject.length, 60);
  assert.equal(row.subject.startsWith("line1 line2 'quoted' AAAA"), true);
  assert.equal(/[\n\t"]/.test(row.subject), false);
  assert.equal(row.reportPath, "C:\\a_b\\r.md");
});

// ─── 4. 던지지 않음 · 입력 동결 ─────────────────────────────────────────
test("깨진 입력 전수 표본에서 던지지 않고 얼린 배열을 돌려준다", () => {
  const weirds = [
    undefined,
    null,
    5,
    "x",
    [],
    {},
    { messages: [null, 5, "x", [], {}, { payload: "{" }] },
    { messages: [{ type: 5, payload: { _orcaLifecycleRejection: 1 } }] },
    { messages: [{ payload: { _orcaLifecycleRejection: "txt" } }] },
    {
      messages: [
        { payload: { _orcaLifecycleRejection: { code: 5, reason: {} } } },
      ],
    },
    { messages: [{ subject: 5, body: 5, payload: "null" }] },
    { messages: [{ created_at: 5, sequence: "x", payload: "[]" }] },
  ];
  for (const w of weirds) {
    const out = classifyRejectedReports(w);
    assert.ok(Array.isArray(out));
    assert.ok(Object.isFrozen(out));
    for (const row of out) assert.ok(Object.isFrozen(row));
  }
});

test("거부 표시 칸이 문자열 · 숫자여도 거부 한 건으로 나오고 code 는 unknown 이다", () => {
  const out = run({
    messages: [
      msg({
        id: "m_s",
        payload: {
          dispatchId: "ctx_aaaa000000a1",
          _orcaLifecycleRejection: "boom",
        },
      }),
      msg({
        id: "m_n",
        sequence: 2,
        payload: { dispatchId: "ctx_aaaa000000a1", _orcaLifecycleRejection: 1 },
      }),
      msg({
        id: "m_o",
        sequence: 3,
        payload: {
          dispatchId: "ctx_aaaa000000a1",
          _orcaLifecycleRejection: {},
        },
      }),
    ],
  });
  assert.deepEqual(
    out.map((x) => [x.messageId, x.code]),
    [
      ["m_s", "unknown"],
      ["m_n", "unknown"],
      ["m_o", "unknown"],
    ],
  );
});

test("입력을 바꾸지 않는다: 깊게 얼린 입력에서도 던지지 않고 입력 순서 · 내용이 그대로다", () => {
  const messages = [
    rejectedStr("ctx_bbbb000000b2", {
      id: "late",
      created_at: "2026-12-01T09:00:00Z",
    }),
    rejectedStr("ctx_aaaa000000a1", {
      id: "early",
      created_at: "2026-12-01T01:00:00Z",
    }),
    acceptedStr("ctx_aaaa000000a1", { id: "acc" }),
  ];
  const ledger = LEDGER.map((r) => ({ ...r }));
  const before = JSON.stringify({ messages, ledger });
  deepFreeze(messages);
  deepFreeze(ledger);
  const out = classifyRejectedReports({
    messages,
    ledgerRecords: ledger,
    resultFile: DONE_FILE,
  });
  assert.deepEqual(
    out.map((x) => x.messageId),
    ["early", "late"],
  );
  assert.equal(JSON.stringify({ messages, ledger }), before);
  assert.deepEqual(
    messages.map((m) => m.id),
    ["late", "early", "acc"],
  );
});

test("입력을 바꾸지 않는다: 얼리지 않은 입력도 호출 앞뒤가 같다(제자리 정렬 금지)", () => {
  const messages = [
    rejectedStr("ctx_bbbb000000b2", {
      id: "late",
      created_at: "2026-12-01T09:00:00Z",
    }),
    rejectedStr("ctx_aaaa000000a1", {
      id: "early",
      created_at: "2026-12-01T01:00:00Z",
    }),
  ];
  const before = JSON.stringify(messages);
  run({ messages });
  assert.equal(JSON.stringify(messages), before);
  assert.deepEqual(
    messages.map((m) => m.id),
    ["late", "early"],
  );
});

// ─── 5. 한 줄 꼴 ─────────────────────────────────────────────────────────
test("한 줄 꼴 표본 1개: 전체 문자열 동등", () => {
  const out = run({
    messages: [
      rejectedStr("ctx_aaaa000000a1", {
        payload: JSON.stringify(
          payloadOf("ctx_aaaa000000a1", {
            reportPath: "C:/r/coder.md",
            _orcaLifecycleRejection: REJ_REVOKED,
          }),
        ),
      }),
    ],
    resultFile: NO_DONE_FILE,
  });
  assert.equal(
    formatRejectedLine(out[0]),
    '2026-12-01 10:00:00 KST worker_done HYK-900-synth-1 ctx_aaaa000000a1 rejected=dispatch_capability_invalid reason=capability_revoked file_done=no envelope=not-scanned report_path=C:/r/coder.md subject="Rejected worker_done: HYK-900-synth-1 done"',
  );
});

test("한 줄 꼴: 라벨 · dispatch 모르면 - 로 채운다", () => {
  const out = run({
    messages: [
      msg({
        payload: "{",
        body: "Orca rejected this worker_done: x",
        subject: "S",
        created_at: undefined,
      }),
    ],
  });
  assert.equal(
    formatRejectedLine(out[0]),
    '- worker_done - - rejected=unparsed-payload reason=other file_done=no-file envelope=not-scanned report_path=- subject="S"',
  );
});

// ─── 6. CLI(프로덕션 진입점을 자식 프로세스로 그대로) ─────────────────────
function makeFixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), "hyk458-scan-"));
  const queue = join(dir, "queue.json");
  const ledger = join(dir, "ledger.jsonl");
  const resultFile = join(dir, "coder.md");
  const queueBody = {
    id: "x",
    ok: true,
    result: {
      messages: [
        rejectedStr("ctx_aaaa000000a1", { id: "msg_c1" }),
        acceptedStr("ctx_bbbb000000b2", { id: "msg_c2", sequence: 2 }),
        rejectedStr(
          "ctx_bbbb000000b2",
          { id: "msg_c3", sequence: 3, created_at: "2026-12-01T02:00:00Z" },
          REJ_REVOKED,
        ),
      ],
      count: 3,
    },
  };
  writeFileSync(queue, JSON.stringify(queueBody));
  writeFileSync(ledger, LEDGER.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(resultFile, DONE_FILE);
  return { dir, queue, ledger, resultFile };
}

function runCli(args, env = {}) {
  const r = spawnSync(process.execPath, [MODULE_PATH, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      SystemRoot: process.env.SystemRoot ?? "",
      ...env,
    },
    timeout: 30_000,
  });
  return {
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    lines: r.stdout.split("\n").filter((l) => l.length > 0),
  };
}

test("CLI: 합성 큐 사본 → 거부 2건 2줄 · 종료 값 0 · 거부가 있어도 0", () => {
  const f = makeFixtureDir();
  const r = runCli([
    "--queue-json",
    f.queue,
    "--ledger",
    f.ledger,
    "--result-file",
    f.resultFile,
  ]);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.equal(r.lines.length, 2);
  assert.equal(
    r.lines[0],
    '2026-12-01 10:00:00 KST worker_done HYK-900-synth-1 ctx_aaaa000000a1 rejected=dispatch_capability_invalid reason=capability_missing file_done=yes envelope=not-scanned report_path=- subject="Rejected worker_done: HYK-900-synth-1 done"',
  );
  assert.equal(
    r.lines[1],
    '2026-12-01 11:00:00 KST worker_done HYK-901-synth-2 ctx_bbbb000000b2 rejected=dispatch_capability_invalid reason=capability_revoked file_done=yes envelope=not-scanned report_path=- subject="Rejected worker_done: HYK-900-synth-1 done"',
  );
});

test("CLI: 받아들여진 보고만 있는 큐 → 거부 없음 한 줄 · 종료 값 0", () => {
  const f = makeFixtureDir();
  const accepted = join(f.dir, "ok.json");
  writeFileSync(
    accepted,
    JSON.stringify({ messages: [acceptedStr("ctx_aaaa000000a1")] }),
  );
  const r = runCli(["--queue-json", accepted, "--ledger", f.ledger]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.lines, [
    "rejected-report-scan: none (scanned 1 messages)",
  ]);
});

test("CLI: 큐 사본 모양 3가지(명령 응답 · {messages} · 배열)를 같게 읽는다", () => {
  const f = makeFixtureDir();
  const msgs = [rejectedStr("ctx_aaaa000000a1")];
  const forms = [{ result: { messages: msgs } }, { messages: msgs }, msgs];
  const outs = forms.map((form, i) => {
    const p = join(f.dir, `form${i}.json`);
    writeFileSync(p, JSON.stringify(form));
    return runCli(["--queue-json", p, "--ledger", f.ledger]);
  });
  for (const o of outs) {
    assert.equal(o.status, 0);
    assert.equal(o.lines.length, 1);
    assert.equal(o.lines[0], outs[0].lines[0]);
  }
  assert.equal(outs[0].lines[0].includes("HYK-900-synth-1"), true);
});

test("CLI: 큐 사본이 깨졌으면 사유 줄 1개 · 종료 값 0 (없음 · JSON 아님 · 배열 아님 · 인자 없음 · 모르는 인자)", () => {
  const f = makeFixtureDir();
  const notJson = join(f.dir, "bad.json");
  writeFileSync(notJson, "{{{");
  const noArray = join(f.dir, "noarr.json");
  writeFileSync(noArray, JSON.stringify({ result: { messages: "x" } }));
  const cases = [
    [
      ["--queue-json", join(f.dir, "missing.json"), "--ledger", f.ledger],
      "rejected-report-scan: queue-json-unreadable (ENOENT)",
    ],
    [
      ["--queue-json", notJson, "--ledger", f.ledger],
      "rejected-report-scan: queue-json-not-json",
    ],
    [
      ["--queue-json", noArray, "--ledger", f.ledger],
      "rejected-report-scan: queue-json-no-messages-array",
    ],
    [[], "rejected-report-scan: usage-error (--queue-json is required)"],
    [
      ["--queue-json", f.queue, "--coordinator", "x"],
      "rejected-report-scan: usage-error (unknown argument --coordinator)",
    ],
    [
      ["--queue-json"],
      "rejected-report-scan: usage-error (--queue-json needs a value)",
    ],
    [
      ["--queue-json", f.queue, "--queue-json", f.queue],
      "rejected-report-scan: usage-error (--queue-json given twice)",
    ],
  ];
  for (const [args, expected] of cases) {
    const r = runCli(args);
    assert.equal(r.status, 0, args.join(" "));
    assert.deepEqual(r.lines, [expected], args.join(" "));
  }
});

test("CLI: 원장이 없거나 상대경로면 사유 한 줄을 앞에 달고 거부 줄은 라벨 - 로 나온다", () => {
  const f = makeFixtureDir();
  const noLedgerArg = runCli(["--queue-json", f.queue]);
  assert.equal(noLedgerArg.status, 0);
  assert.equal(
    noLedgerArg.lines[0],
    "rejected-report-scan: ledger-not-given -- labels shown as -",
  );
  assert.equal(noLedgerArg.lines.length, 3);
  assert.equal(noLedgerArg.lines[1].includes(" - ctx_aaaa000000a1 "), true);

  const rel = runCli(["--queue-json", f.queue, "--ledger", "ledger.jsonl"]);
  assert.equal(rel.status, 0);
  assert.equal(
    rel.lines[0],
    "rejected-report-scan: ledger-unavailable (not-absolute-path) -- labels shown as -",
  );
  assert.equal(rel.lines.length, 3);

  const missing = runCli([
    "--queue-json",
    f.queue,
    "--ledger",
    join(f.dir, "nope.jsonl"),
  ]);
  assert.equal(missing.status, 0);
  assert.equal(
    missing.lines[0],
    "rejected-report-scan: ledger-unavailable (ENOENT) -- labels shown as -",
  );
});

test("CLI: 원장 안의 깨진 줄은 건너뛰고 읽히는 줄의 라벨을 쓴다", () => {
  const f = makeFixtureDir();
  const mixed = join(f.dir, "mixed.jsonl");
  writeFileSync(
    mixed,
    "not json\n" +
      JSON.stringify(LEDGER[0]) +
      "\n\n[1,2]\n" +
      JSON.stringify(LEDGER[1]) +
      "\n",
  );
  const r = runCli(["--queue-json", f.queue, "--ledger", mixed]);
  assert.equal(r.status, 0);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].includes(" HYK-900-synth-1 "), true);
  assert.equal(r.lines[1].includes(" HYK-901-synth-2 "), true);
});

test("CLI: 결과 파일 인자가 없는 파일이면 no-file · 파일 내용에 표지가 없으면 no", () => {
  const f = makeFixtureDir();
  const absent = runCli([
    "--queue-json",
    f.queue,
    "--ledger",
    f.ledger,
    "--result-file",
    join(f.dir, "absent.md"),
  ]);
  assert.equal(absent.status, 0);
  assert.equal(
    absent.lines.every((l) => l.includes(" file_done=no-file ")),
    true,
  );
  const nomark = join(f.dir, "nomark.md");
  writeFileSync(nomark, NO_DONE_FILE);
  const r = runCli([
    "--queue-json",
    f.queue,
    "--ledger",
    f.ledger,
    "--result-file",
    nomark,
  ]);
  assert.equal(
    r.lines.every((l) => l.includes(" file_done=no ")),
    true,
  );
});

test("CLI: 파일을 쓰지 않는다(폴더 목록 · 원장 · 큐 사본 바이트 전후 동일)", () => {
  const f = makeFixtureDir();
  const listing = () => readdirSync(f.dir).sort().join(",");
  const bytes = (p) => readFileSync(p, "utf8");
  const before = [
    listing(),
    bytes(f.queue),
    bytes(f.ledger),
    bytes(f.resultFile),
  ];
  const r = runCli([
    "--queue-json",
    f.queue,
    "--ledger",
    f.ledger,
    "--result-file",
    f.resultFile,
  ]);
  assert.equal(r.status, 0);
  const after = [
    listing(),
    bytes(f.queue),
    bytes(f.ledger),
    bytes(f.resultFile),
  ];
  assert.deepEqual(after, before);
});

test("CLI: import 만 하면 아무것도 출력하지 않는다(진입점은 직접 실행일 때만)", () => {
  const r = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import ${JSON.stringify(new URL("./rejected-report-scan.mjs", import.meta.url).href)};`,
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("runRejectedReportScan: 읽기 함수를 주입해 파일 없이도 같은 줄을 낸다(주입 읽기 함수만 쓴다)", () => {
  const files = new Map([
    [
      "/q.json",
      JSON.stringify({ messages: [rejectedStr("ctx_aaaa000000a1")] }),
    ],
    ["/l.jsonl", JSON.stringify(LEDGER[0]) + "\n"],
  ]);
  const calls = [];
  const lines = runRejectedReportScan(
    ["--queue-json", "/q.json", "--ledger", "/l.jsonl"],
    {
      readFileFn: (p) => {
        calls.push(p);
        if (!files.has(p))
          throw Object.assign(new Error("x"), { code: "ENOENT" });
        return files.get(p);
      },
      isAbsoluteFn: () => true,
    },
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0].includes(" HYK-900-synth-1 ctx_aaaa000000a1 "), true);
  assert.deepEqual(calls, ["/q.json", "/l.jsonl"]);
});

// ─── 7. TZ=UTC 자식 프로세스 · KST 가 자식 TZ 와 무관 ─────────────────────
test("TZ=UTC 자식 프로세스 1회 + 다른 TZ 1회: 같은 입력이면 같은 KST 줄이다(시계는 안 읽는다)", () => {
  const f = makeFixtureDir();
  const args = ["--queue-json", f.queue, "--ledger", f.ledger];
  const utc = runCli(args, { TZ: "UTC" });
  const other = runCli(args, { TZ: "Pacific/Honolulu" });
  assert.equal(utc.status, 0);
  assert.equal(other.status, 0);
  assert.equal(utc.lines.length, 2);
  assert.deepEqual(other.lines, utc.lines);
  assert.equal(utc.lines[0].startsWith("2026-12-01 10:00:00 KST "), true);
});

// ─── 8. 정적 가드 ────────────────────────────────────────────────────────
test("정적 가드: 새 모듈 원문에 자식 프로세스 · 쓰기 · 응답 표시 · 실패 종료가 없다", () => {
  const src = readFileSync(MODULE_PATH, "utf8");
  const banned = [
    /child_process/,
    /\bspawn\w*/,
    /\bexec\w*/,
    /--ack\b/,
    /writeFile/,
    /appendFile/,
    /process\.exit\(\s*1/,
    /createWriteStream/,
    /\bunlink/,
    /\brename/,
    /\bmkdir/,
    /fetch\(/,
    /node:https?/,
    /node:net/,
    /new Date\(\s*\)/,
    /Date\.now/,
    /process\.env/,
  ];
  for (const re of banned) {
    assert.equal(re.test(src), false, `금지 문구 발견: ${re}`);
  }
  const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(imports.sort(), ["node:fs", "node:path", "node:url"]);
});
