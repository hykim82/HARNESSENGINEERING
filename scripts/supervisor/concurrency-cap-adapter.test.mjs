// HYK-193 1R (coder-task.md §2, §3, §5) -- concurrency-cap-adapter.mjs 계약
// 시험.
//
// 이 계약이 보장하지 않는 것 (S11):
// 1. 이 시험은 실제 값 파일(`concurrency-cap.json`)이 아니라 mkdtemp에
//    합성한 사본 파일을 읽는다 -- 실제 값 파일이 이 스키마를 따르는지는
//    별도로 concurrency-cap-check.test.mjs(§4 확인 명령)와
//    quality-check(JSON 파싱) 양쪽에서 확인한다.
// 2. `readConcurrencyCap`이 반환한 `cap`이 `concurrency-core.mjs`의
//    `globalCap` 인자에 실제로 결선돼 있는지는 이 시험의 범위 밖이다
//    (live=false, 호출자 없음 -- concurrency-core.test.mjs의 "S-5
//    regression" 시험 머리 주석 참조).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  readConcurrencyCap,
  CONCURRENCY_CAP_REASON,
  CONCURRENCY_CAP_SCHEMA_VERSION,
  readCapPolicy,
  resolveEffectiveCap,
  formatCapSourceLine,
  buildCapOverrideRecord,
  formatCapOverrideNotice,
  CAP_OVERRIDE_SCHEMA_VERSION,
  defaultRefExists,
} from "./concurrency-cap-adapter.mjs";
import { mkdirSync } from "node:fs";

function withTempCapFile(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "nc-concurrency-cap-"));
  const filePath = join(dir, "concurrency-cap.json");
  try {
    if (content !== undefined) writeFileSync(filePath, content, "utf8");
    return fn(filePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 양성 경로 -- 스키마가 온전한 파일은 정확한 값을 반환한다.
// ---------------------------------------------------------------------------
test("readConcurrencyCap: well-formed file -> ok:true with the exact cap value", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, true);
      assert.equal(result.cap, 2);
      assert.equal(result.capPath, capPath);
    },
  );
});

// ---------------------------------------------------------------------------
// HYK-193 §5 -- "값을 바꿔 넣으면 판정이 따라 움직인다"를 어댑터 층에서
// 행동으로 증명한다: 같은 경로에 다른 값을 쓰면 어댑터가 그 새 값을
// 그대로 반환한다(캐시하거나 이전 값을 고수하지 않는다).
// ---------------------------------------------------------------------------
test("readConcurrencyCap reacts to the file's actual content -- writing a different value changes the return value (not merely 'code that reads a file exists')", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
    }),
    (capPath) => {
      const before = readConcurrencyCap({ capPath });
      assert.equal(before.ok, true);
      assert.equal(before.cap, 2);

      writeFileSync(
        capPath,
        JSON.stringify({
          schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
          global_hard_cap: 7,
        }),
        "utf8",
      );
      const after = readConcurrencyCap({ capPath });
      assert.equal(after.ok, true);
      assert.equal(
        after.cap,
        7,
        "changing the committed file's content must change what the adapter returns",
      );
    },
  );
});

test("readConcurrencyCap: global_hard_cap=0 is a structurally valid (if unusual) value -- adapter does not special-case zero", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 0,
    }),
    (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, true);
      assert.equal(result.cap, 0);
    },
  );
});

// ---------------------------------------------------------------------------
// fail-closed -- 부재·읽기 실패·형식 위반·스키마 불일치 전부 실패 객체
// (⛔숫자 기본값 폴백 없음).
// ---------------------------------------------------------------------------
test("readConcurrencyCap: file does not exist -> ok:false, FILE_UNREADABLE, no fallback number", () => {
  withTempCapFile(undefined, (capPath) => {
    const result = readConcurrencyCap({ capPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.FILE_UNREADABLE);
    assert.equal(result.cap, undefined);
  });
});

test("readConcurrencyCap: readFn throws -> ok:false, FILE_UNREADABLE, no throw escapes", () => {
  const result = readConcurrencyCap({
    capPath: "/does/not/matter",
    readFn: () => {
      throw new Error("simulated read failure");
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, CONCURRENCY_CAP_REASON.FILE_UNREADABLE);
});

test("readConcurrencyCap: malformed JSON -> ok:false, MALFORMED_JSON", () => {
  withTempCapFile("{ this is not json", (capPath) => {
    const result = readConcurrencyCap({ capPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.MALFORMED_JSON);
  });
});

const SCHEMA_VIOLATIONS = [
  {
    label: "missing schema_version",
    body: { global_hard_cap: 2 },
  },
  {
    label: "wrong schema_version string",
    body: { schema_version: "concurrency-cap/v2", global_hard_cap: 2 },
  },
  {
    label: "schema_version is not a string",
    body: { schema_version: 1, global_hard_cap: 2 },
  },
  {
    label: "missing global_hard_cap",
    body: { schema_version: CONCURRENCY_CAP_SCHEMA_VERSION },
  },
  {
    label: "global_hard_cap is a string",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: "2",
    },
  },
  {
    label: "global_hard_cap is negative",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: -1,
    },
  },
  {
    label: "global_hard_cap is not an integer",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2.5,
    },
  },
  {
    label: "global_hard_cap is NaN-producing (Infinity)",
    body: {
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: Infinity,
    },
  },
  {
    label: "top-level is an array",
    body: [CONCURRENCY_CAP_SCHEMA_VERSION, 2],
  },
  {
    label: "top-level is null",
    body: null,
  },
];
for (const { label, body } of SCHEMA_VIOLATIONS) {
  test(`readConcurrencyCap: schema violation (${label}) -> ok:false, SCHEMA_MISMATCH (denominator: ${SCHEMA_VIOLATIONS.length})`, () => {
    withTempCapFile(JSON.stringify(body), (capPath) => {
      const result = readConcurrencyCap({ capPath });
      assert.equal(result.ok, false);
      assert.equal(result.reason, CONCURRENCY_CAP_REASON.SCHEMA_MISMATCH);
    });
  });
}

test("false-positive count is 0 across all schema-violation fixtures above (every one produced ok:false)", () => {
  const falsePositives = SCHEMA_VIOLATIONS.filter(({ body }) => {
    let result;
    withTempCapFile(JSON.stringify(body), (capPath) => {
      result = readConcurrencyCap({ capPath });
    });
    return result.ok !== false;
  });
  assert.deepEqual(
    falsePositives.map((f) => f.label),
    [],
    `denominator=${SCHEMA_VIOLATIONS.length}, false positives=${falsePositives.length}`,
  );
});

// ---------------------------------------------------------------------------
// fail-closed / INVALID_ARGUMENTS -- 인자 자체가 이상한 경우.
// ---------------------------------------------------------------------------
for (const badArgs of [null, undefined, "x", 1, [], true]) {
  test(`fail-closed: readConcurrencyCap(${JSON.stringify(badArgs)}) -> INVALID_ARGUMENTS`, () => {
    const result = readConcurrencyCap(badArgs);
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
  });
}

for (const badPath of [null, undefined, "", 1, [], {}]) {
  test(`fail-closed: capPath=${JSON.stringify(badPath)} -> INVALID_ARGUMENTS`, () => {
    const result = readConcurrencyCap({ capPath: badPath });
    assert.equal(result.ok, false);
    assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
  });
}

test("fail-closed: readFn provided but not a function -> INVALID_ARGUMENTS, real fs is never touched", () => {
  const result = readConcurrencyCap({
    capPath: "/does/not/matter",
    readFn: "not-a-function",
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
});

// ---------------------------------------------------------------------------
// throw 0 -- 이 어댑터의 어떤 공개 경로도 예외를 던지지 않는다
// (approval-authority-adapter.mjs 선례와 같은 원칙).
// ---------------------------------------------------------------------------
test("readConcurrencyCap never throws across every fixture above (adversarial sweep)", () => {
  const attempts = [
    () => readConcurrencyCap(null),
    () => readConcurrencyCap({}),
    () => readConcurrencyCap({ capPath: "" }),
    () =>
      readConcurrencyCap({
        capPath: "/nonexistent/path/concurrency-cap.json",
      }),
    () =>
      readConcurrencyCap({
        capPath: "/x",
        readFn: () => {
          throw new Error("boom");
        },
      }),
    () =>
      readConcurrencyCap({
        capPath: "/x",
        readFn: () => "{ not json",
      }),
  ];
  for (const attempt of attempts) {
    assert.doesNotThrow(attempt);
  }
});

// ===========================================================================
// HYK-474 조각 A (판정 2222 §2) -- resolveEffectiveCap 순수 판정 시험.
//
// 기대값(applied · 상태 낱말 · 출력 줄)은 전부 이 시험 안에 손으로 적은
// 리터럴이다(⛔프로덕션 함수로 기대값을 만들지 않는다). 시각은 고정 문자열
// `now` 로 주입하고 실제 시계는 읽지 않는다. 저장소 정책 값(상한 2 · 상한의
// 상한 3 · 만료 상한 12h)도 이 시험의 상수다.
//
// 정직 한계: 이 시험은 «판정 함수»를 본다 -- 배달기가 실제로 이 판정을
// 부르는지(조각 B)와 관제실 덮어쓰기 파일이 누가 쓰는지는 보지 않는다.
// 덮어쓰기 파일은 ORCH 가 쓸 수 있으므로 위조 방지가 아니다.
// ===========================================================================
const REPO_POLICY = { cap: 2, ceiling: 3, maxHours: 12 };
const FIXED_NOW = "2026-12-10T14:00:00.000Z"; // = 2026-12-10 23:00:00 KST
const OUTBOX_REF = "D:\\문서관리\\통역\\보내는함\\2026-12-10-2222-판정.md";
const INBOX_REF = "D:\\문서관리\\통역\\받는함\\2026-12-10-2138-상신.md";
const KNOWN_REFS = new Set([OUTBOX_REF, INBOX_REF]);
const refExistsStub = (p) => KNOWN_REFS.has(p);

function overrideText(patch = {}) {
  return JSON.stringify({
    schema_version: CAP_OVERRIDE_SCHEMA_VERSION,
    global_hard_cap: 3,
    reason: "병렬 레인 하나 더",
    reason_ref: OUTBOX_REF,
    written_at: "2026-12-10 22:00:00 KST",
    expires_at: "2026-12-11 04:00:00 KST",
    written_by: { role: "ORCH", label: "ORCH-158", seat: "pane:key" },
    extension_count: 1,
    ...patch,
  });
}

function resolveWith(text, over = {}) {
  return resolveEffectiveCap({
    repo: REPO_POLICY,
    overrideText: text,
    now: FIXED_NOW,
    refExists: refExistsStub,
    ...over,
  });
}

test("HYK-474 resolve: no override file (null / undefined) -> repo value, ABSENT, ext '-'", () => {
  for (const absent of [null, undefined]) {
    const r = resolveWith(absent);
    assert.equal(r.ok, true);
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "ABSENT");
    assert.equal(r.extensionCount, null);
  }
});

test("HYK-474 resolve: recorded + unexpired + raising with an outbox (보내는함) reason_ref -> APPLIED applied=3", () => {
  const r = resolveWith(overrideText());
  assert.equal(r.ok, true);
  assert.equal(r.applied, 3);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
  assert.equal(r.repo, 2);
  assert.equal(r.ceiling, 3);
  assert.equal(r.extensionCount, 1);
  assert.equal(r.expires, "2026-12-11 04:00:00 KST");
  assert.equal(r.reasonRef, OUTBOX_REF);
  assert.equal(r.reason, "병렬 레인 하나 더");
});

test("HYK-474 resolve: same raise but reason_ref is an inbox (받는함) file -> UNRECORDED, repo value", () => {
  const r = resolveWith(overrideText({ reason_ref: INBOX_REF }));
  assert.equal(r.applied, 2);
  assert.equal(r.source, "repo");
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: the word 보내는함 only in the FILE NAME does not make a raise valid (folder segment required)", () => {
  const sneaky = "D:\\문서관리\\통역\\받는함\\보내는함.md";
  const r = resolveWith(overrideText({ reason_ref: sneaky }), {
    refExists: (p) => p === sneaky,
  });
  assert.equal(r.applied, 2);
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: forward-slash outbox path is recognised too (platform-independent segment check)", () => {
  const ref = "/data/통역/보내는함/판정.md";
  const r = resolveWith(overrideText({ reason_ref: ref }), {
    refExists: (p) => p === ref,
  });
  assert.equal(r.applied, 3);
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: LOWERING (value < repo) with an inbox reason_ref is valid -> APPLIED applied=1 (ORCH alone)", () => {
  const r = resolveWith(
    overrideText({ global_hard_cap: 1, reason_ref: INBOX_REF }),
  );
  assert.equal(r.applied, 1);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: value equal to repo value is not a raise -> APPLIED with an inbox reason_ref", () => {
  const r = resolveWith(
    overrideText({ global_hard_cap: 2, reason_ref: INBOX_REF }),
  );
  assert.equal(r.applied, 2);
  assert.equal(r.source, "override");
  assert.equal(r.status, "APPLIED");
});

test("HYK-474 resolve: expired (now >= expires_at) -> EXPIRED, repo value; one millisecond earlier it is still APPLIED", () => {
  const at = "2026-12-10T19:00:00.000Z"; // = 2026-12-11 04:00:00 KST = expires_at
  const expired = resolveWith(overrideText(), { now: at });
  assert.equal(expired.applied, 2);
  assert.equal(expired.source, "repo");
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.extensionCount, 1);
  const before = resolveWith(overrideText(), {
    now: "2026-12-10T18:59:59.999Z",
  });
  assert.equal(before.applied, 3);
  assert.equal(before.status, "APPLIED");
});

test("HYK-474 resolve: window longer than override_max_hours -> WINDOW_INVALID; exactly 12h is fine, 12h+1s is not", () => {
  const exact = resolveWith(
    overrideText({ expires_at: "2026-12-11 10:00:00 KST" }),
  );
  assert.equal(exact.status, "APPLIED");
  const over = resolveWith(
    overrideText({ expires_at: "2026-12-11 10:00:01 KST" }),
  );
  assert.equal(over.applied, 2);
  assert.equal(over.status, "WINDOW_INVALID");
});

test("HYK-474 resolve: expires_at not after written_at -> WINDOW_INVALID", () => {
  for (const expires of [
    "2026-12-10 22:00:00 KST",
    "2026-12-10 21:00:00 KST",
  ]) {
    const r = resolveWith(overrideText({ expires_at: expires }));
    assert.equal(r.applied, 2);
    assert.equal(r.status, "WINDOW_INVALID");
  }
});

test("HYK-474 resolve: written_at more than 5 minutes in the future -> FUTURE_DATED; exactly 5 minutes is accepted", () => {
  const edge = resolveWith(
    overrideText({ written_at: "2026-12-10 23:05:00 KST" }),
  );
  assert.equal(edge.status, "APPLIED");
  const future = resolveWith(
    overrideText({ written_at: "2026-12-10 23:05:01 KST" }),
  );
  assert.equal(future.applied, 2);
  assert.equal(future.status, "FUTURE_DATED");
});

const RECORD_FIELDS = [
  ["reason", { reason: "" }],
  ["reason missing", { reason: undefined }],
  ["reason_ref empty", { reason_ref: "" }],
  ["reason_ref missing", { reason_ref: undefined }],
  ["written_at empty", { written_at: "" }],
  ["expires_at missing", { expires_at: undefined }],
  ["written_by.role empty", { written_by: { role: "" } }],
  ["written_by missing", { written_by: undefined }],
  ["extension_count missing", { extension_count: undefined }],
  ["extension_count negative", { extension_count: -1 }],
  ["extension_count not an integer", { extension_count: 1.5 }],
];
for (const [label, patch] of RECORD_FIELDS) {
  test(`HYK-474 resolve: record field blank (${label}) -> UNRECORDED, repo value (denominator: ${RECORD_FIELDS.length})`, () => {
    const r = resolveWith(overrideText(patch));
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "UNRECORDED");
  });
}

test("HYK-474 resolve: reason_ref points at a file that does not exist -> UNRECORDED", () => {
  const r = resolveWith(overrideText(), { refExists: () => false });
  assert.equal(r.applied, 2);
  assert.equal(r.status, "UNRECORDED");
});

test("HYK-474 resolve: refExists missing or throwing -> UNRECORDED, never a throw", () => {
  for (const refExists of [
    undefined,
    "no",
    () => {
      throw new Error("boom");
    },
  ]) {
    let r;
    assert.doesNotThrow(() => {
      r = resolveWith(overrideText(), { refExists });
    });
    assert.equal(r.applied, 2);
    assert.equal(r.status, "UNRECORDED");
  }
});

test("HYK-474 resolve: above override_ceiling -> ABOVE_CEILING, repo value, NOT clamped (applied is 2, never 3)", () => {
  const r = resolveWith(overrideText({ global_hard_cap: 4 }));
  assert.equal(r.applied, 2);
  assert.equal(r.source, "repo");
  assert.equal(r.status, "ABOVE_CEILING");
  assert.equal(r.overrideValue, 4);
  assert.notEqual(
    r.applied,
    3,
    "clamping to the ceiling would silently apply an unrecorded value",
  );
});

test("HYK-474 resolve: the ceiling itself (3) is allowed, ceiling+1 is not", () => {
  assert.equal(resolveWith(overrideText({ global_hard_cap: 3 })).applied, 3);
  assert.equal(resolveWith(overrideText({ global_hard_cap: 4 })).applied, 2);
});

const POLICY_GAPS = [
  ["ceiling missing", { cap: 2, maxHours: 12 }],
  ["max_hours missing", { cap: 2, ceiling: 3 }],
  ["ceiling not an integer", { cap: 2, ceiling: "3", maxHours: 12 }],
  ["ceiling negative", { cap: 2, ceiling: -1, maxHours: 12 }],
  ["max_hours zero", { cap: 2, ceiling: 3, maxHours: 0 }],
  ["max_hours NaN", { cap: 2, ceiling: 3, maxHours: Number.NaN }],
];
for (const [label, repo] of POLICY_GAPS) {
  test(`HYK-474 resolve: repo policy key problem (${label}) -> POLICY_UNSET, repo value (denominator: ${POLICY_GAPS.length})`, () => {
    const r = resolveWith(overrideText(), { repo });
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "POLICY_UNSET");
  });
}

const MALFORMED_TEXTS = [
  ["not json", "{ this is not json"],
  ["empty string", ""],
  ["top level array", "[]"],
  ["top level null", "null"],
  [
    "wrong schema_version",
    overrideText({ schema_version: "concurrency-cap-override/v0" }),
  ],
  ["value is a string", overrideText({ global_hard_cap: "3" })],
  ["value is negative", overrideText({ global_hard_cap: -1 })],
  ["value is not an integer", overrideText({ global_hard_cap: 2.5 })],
  [
    "written_at wrong shape",
    overrideText({ written_at: "2026-12-10 22:00 KST" }),
  ],
  [
    "expires_at wrong zone",
    overrideText({ expires_at: "2026-12-11 04:00:00 UTC" }),
  ],
  [
    "expires_at impossible date",
    overrideText({ expires_at: "2026-02-31 04:00:00 KST" }),
  ],
];
for (const [label, text] of MALFORMED_TEXTS) {
  test(`HYK-474 resolve: malformed override (${label}) -> MALFORMED, falls back to the repo value, no throw (denominator: ${MALFORMED_TEXTS.length})`, () => {
    let r;
    assert.doesNotThrow(() => {
      r = resolveWith(text);
    });
    assert.equal(r.ok, true);
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    assert.equal(r.status, "MALFORMED");
  });
}

test("HYK-474 resolve: bad arguments -> ok:false INVALID_ARGUMENTS (never a number), no throw", () => {
  const bad = [
    null,
    {},
    { repo: { cap: -1 } },
    { repo: { cap: "2" }, now: FIXED_NOW },
    { repo: REPO_POLICY, now: "not a time" },
    { repo: REPO_POLICY },
  ];
  for (const args of bad) {
    let r;
    assert.doesNotThrow(() => {
      r = resolveEffectiveCap(args);
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, CONCURRENCY_CAP_REASON.INVALID_ARGUMENTS);
    assert.equal(r.applied, undefined);
  }
});

test("HYK-474 resolve: result does not depend on the real clock -- the same text flips only when the injected now moves", () => {
  const text = overrideText();
  assert.equal(
    resolveWith(text, { now: "2026-12-10T14:00:00.000Z" }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: new Date("2026-12-10T14:00:00.000Z") }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: Date.parse("2026-12-10T14:00:00.000Z") }).status,
    "APPLIED",
  );
  assert.equal(
    resolveWith(text, { now: "2027-01-01T00:00:00.000Z" }).status,
    "EXPIRED",
  );
});

test("HYK-474 CAP_SOURCE line: exact text for APPLIED / ABSENT / EXPIRED / ABOVE_CEILING (ext count is a number in the line)", () => {
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText({ extension_count: 2 })),
      "ab12cd34",
    ),
    "CAP_SOURCE source=override applied=3 repo=2 ceiling=3 override=APPLIED expires=2026-12-11 04:00:00 KST ext=2 sha=ab12cd34",
  );
  assert.equal(
    formatCapSourceLine(resolveWith(null), null),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ABSENT expires=- ext=- sha=-",
  );
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText(), { now: "2026-12-10T19:00:00.000Z" }),
      "ab12cd34",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=EXPIRED expires=2026-12-11 04:00:00 KST ext=1 sha=ab12cd34",
  );
  assert.equal(
    formatCapSourceLine(
      resolveWith(overrideText({ global_hard_cap: 4, extension_count: 0 })),
      "00000000",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=3 override=ABOVE_CEILING expires=2026-12-11 04:00:00 KST ext=0 sha=00000000",
  );
  assert.equal(
    formatCapSourceLine(
      resolveEffectiveCap({
        repo: { cap: 2 },
        overrideText: "{}",
        now: FIXED_NOW,
      }),
      "11111111",
    ),
    "CAP_SOURCE source=repo applied=2 repo=2 ceiling=unset override=POLICY_UNSET expires=- ext=- sha=11111111",
  );
});

test("HYK-474 notice: record + notice text carry value · reason · expiry · ext as numbers", () => {
  const record = buildCapOverrideRecord(
    resolveWith(overrideText({ extension_count: 3 })),
    {
      at: "2026-12-10T14:00:00.000Z",
      sha8: "ab12cd34",
    },
  );
  assert.deepEqual(record, {
    at: "2026-12-10T14:00:00.000Z",
    sha: "ab12cd34",
    status: "APPLIED",
    source: "override",
    applied: 3,
    repo: 2,
    ceiling: 3,
    value: 3,
    ext: 3,
    expires: "2026-12-11 04:00:00 KST",
    reason: "병렬 레인 하나 더",
    reason_ref: OUTBOX_REF,
  });
  assert.equal(
    formatCapOverrideNotice(record),
    `- [2026-12-10T14:00:00.000Z] CAP_OVERRIDE APPLIED source=override applied=3 repo=2 value=3 ceiling=3 expires=2026-12-11 04:00:00 KST ext=3 sha=ab12cd34 reason="병렬 레인 하나 더" reason_ref=${OUTBOX_REF}\n`,
  );
});

// ---------------------------------------------------------------------------
// readCapPolicy -- 저장소 값 파일의 두 정책 키(override_ceiling ·
// override_max_hours). readConcurrencyCap 은 건드리지 않는다.
// ---------------------------------------------------------------------------
test("HYK-474 readCapPolicy: committed concurrency-cap.json carries override_ceiling=3 and override_max_hours=12 (owner ruling 2222)", () => {
  const real = join(
    dirname(fileURLToPath(import.meta.url)),
    "concurrency-cap.json",
  );
  const r = readCapPolicy({ capPath: real });
  assert.equal(r.ok, true);
  assert.equal(r.ceiling, 3);
  assert.equal(r.maxHours, 12);
});

test("HYK-474 readCapPolicy: reads the file ONCE and returns the same cap readConcurrencyCap returns; missing keys -> null", () => {
  let reads = 0;
  const body = JSON.stringify({
    schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
    global_hard_cap: 2,
  });
  const readFn = () => {
    reads += 1;
    return body;
  };
  const r = readCapPolicy({ capPath: "/x", readFn });
  assert.equal(reads, 1);
  assert.deepEqual(r, {
    ok: true,
    cap: 2,
    capPath: "/x",
    ceiling: null,
    maxHours: null,
  });
  const plain = readConcurrencyCap({ capPath: "/x", readFn });
  assert.deepEqual(plain, { ok: true, cap: 2, capPath: "/x" });
});

test("HYK-474 readCapPolicy: failures are exactly readConcurrencyCap's failures (fail-closed unchanged)", () => {
  withTempCapFile("{ not json", (capPath) => {
    assert.deepEqual(
      readCapPolicy({ capPath }),
      readConcurrencyCap({ capPath }),
    );
  });
  withTempCapFile(undefined, (capPath) => {
    assert.deepEqual(
      readCapPolicy({ capPath }),
      readConcurrencyCap({ capPath }),
    );
  });
  for (const bad of [null, undefined, {}, { capPath: "/x", readFn: "no" }]) {
    assert.deepEqual(readCapPolicy(bad), readConcurrencyCap(bad));
  }
});

test("HYK-474 readCapPolicy: extra policy keys do not change readConcurrencyCap's result (byte contract of the old reader)", () => {
  withTempCapFile(
    JSON.stringify({
      schema_version: CONCURRENCY_CAP_SCHEMA_VERSION,
      global_hard_cap: 2,
      override_ceiling: 3,
      override_max_hours: 12,
    }),
    (capPath) => {
      assert.deepEqual(readConcurrencyCap({ capPath }), {
        ok: true,
        cap: 2,
        capPath,
      });
      const p = readCapPolicy({ capPath });
      assert.equal(p.ceiling, 3);
      assert.equal(p.maxHours, 12);
    },
  );
});

// ===========================================================================
// HYK-474 조각 A 2R -- 검토 1R P1 수리: reason_ref 는 «실존하는 일반 파일»만
// 근거가 되고, 경로에 `.` · `..` · 빈 칸이 하나라도 있으면 정규화하지 않고
// 거부한다(올림 · 내림 같게). 1R 판은 보내는함 «폴더 자체» · `..` 경로로 올림이
// APPLIED(applied=3) 되었다.
//
// 이 칸들은 «실제» defaultRefExists 를 쓴다(스텁 아님) -- 합성 임시 폴더에
// 통역/보내는함/ruling.md · 통역/받는함/note.md 를 만들고(받는함 아래 `보내는함`
// 폴더는 «없다»), 검토 재현 입력 4개를 그대로 넣는다. 기대값은 전부 이 시험의
// 리터럴이다. 시각은 FIXED_NOW 주입(실제 시계 0).
//
// 정직 한계: 보내는함 검사는 여전히 «폴더 이름이 보내는함인 칸» 모양만 본다(P2-1
// 은 책임자 판정 대기 -- 이 칸들이 진짜 통역 뿌리를 증명하지 않는다).
// ===========================================================================
function withRefTree(fn) {
  const base = mkdtempSync(join(tmpdir(), "cap-ref-tree-"));
  try {
    const outbox = join(base, "통역", "보내는함");
    const inbox = join(base, "통역", "받는함");
    mkdirSync(outbox, { recursive: true });
    mkdirSync(inbox, { recursive: true });
    const outFile = join(outbox, "ruling.md");
    const inFile = join(inbox, "note.md");
    writeFileSync(outFile, "판정\n");
    writeFileSync(inFile, "상신\n");
    fn({ base, outbox, inbox, outFile, inFile });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

function resolveReal(ref, value) {
  return resolveWith(
    overrideText({ reason_ref: ref, global_hard_cap: value }),
    { refExists: defaultRefExists },
  );
}

test("HYK-474 2R ref: control -- a real regular file under 보내는함 raises to 3, a real file under 받는함 lowers to 1 (real defaultRefExists)", () => {
  withRefTree((t) => {
    const up = resolveReal(t.outFile, 3);
    assert.equal(up.status, "APPLIED");
    assert.equal(up.applied, 3);
    const down = resolveReal(t.inFile, 1);
    assert.equal(down.status, "APPLIED");
    assert.equal(down.applied, 1);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = the 보내는함 FOLDER itself (trailing separator) -> UNRECORDED, repo value 2", () => {
  withRefTree((t) => {
    const r = resolveReal(`${t.outbox}/`, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
    assert.equal(r.source, "repo");
    const bare = resolveReal(t.outbox, 3);
    assert.equal(bare.status, "UNRECORDED");
    assert.equal(bare.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <보내는함>/. -> UNRECORDED, repo value 2", () => {
  withRefTree((t) => {
    const r = resolveReal(`${t.outbox}/.`, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <보내는함>/../받는함/note.md (real file, dot-dot walks into the inbox) -> UNRECORDED", () => {
  withRefTree((t) => {
    const ref = `${t.outbox}/../받는함/note.md`;
    assert.equal(
      defaultRefExists(ref),
      true,
      "premise: the OS folds this path onto the real inbox file",
    );
    const r = resolveReal(ref, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: RAISE with reason_ref = <받는함>/보내는함/../note.md (the 받는함/보내는함 folder does not exist) -> UNRECORDED", () => {
  withRefTree((t) => {
    const ref = `${t.inbox}/보내는함/../note.md`;
    const r = resolveReal(ref, 3);
    assert.equal(r.status, "UNRECORDED");
    assert.equal(r.applied, 2);
  });
});

test("HYK-474 2R ref: dot-dot / dot / empty path segment is rejected BEFORE refExists is asked (fake refExists always true), raising and lowering alike", () => {
  const refs = [
    "D:\\문서관리\\통역\\보내는함\\..\\받는함\\x.md",
    "D:\\문서관리\\통역\\보내는함\\.\\x.md",
    "D:\\문서관리\\통역\\보내는함\\\\x.md",
    "D:/문서관리/통역/보내는함/../받는함/x.md",
    "/data/통역/보내는함/./x.md",
    "/data/통역/보내는함//x.md",
    "D:\\문서관리\\통역\\보내는함\\...\\x.md",
  ];
  for (const ref of refs) {
    for (const value of [3, 1]) {
      const r = resolveWith(
        overrideText({ reason_ref: ref, global_hard_cap: value }),
        { refExists: () => true },
      );
      assert.equal(r.status, "UNRECORDED", `${ref} value=${value}`);
      assert.equal(r.applied, 2, `${ref} value=${value}`);
      assert.equal(r.source, "repo", `${ref} value=${value}`);
    }
  }
});

test("HYK-474 2R ref: LOWERING (value 1) with a folder / dot / dot-dot / missing reason_ref -> UNRECORDED, repo value 2 (same rule as raising)", () => {
  withRefTree((t) => {
    const refs = [
      `${t.inbox}/`,
      t.inbox,
      `${t.inbox}/.`,
      `${t.inbox}/../받는함/note.md`,
      `${t.outbox}/../받는함/note.md`,
      `${t.inbox}/없는파일.md`,
    ];
    for (const ref of refs) {
      const r = resolveReal(ref, 1);
      assert.equal(r.status, "UNRECORDED", ref);
      assert.equal(r.applied, 2, ref);
      assert.equal(r.source, "repo", ref);
    }
  });
});

test("HYK-474 2R ref: defaultRefExists accepts only an existing REGULAR file with an absolute path (folder · missing · relative · non-string -> false)", () => {
  withRefTree((t) => {
    assert.equal(defaultRefExists(t.outFile), true);
    assert.equal(defaultRefExists(t.inFile), true);
    assert.equal(defaultRefExists(t.outbox), false);
    assert.equal(defaultRefExists(`${t.outbox}/`), false);
    assert.equal(defaultRefExists(t.base), false);
    assert.equal(defaultRefExists(join(t.outbox, "none.md")), false);
    assert.equal(defaultRefExists("통역/보내는함/ruling.md"), false);
    for (const bad of [undefined, null, 3, {}]) {
      assert.equal(defaultRefExists(bad), false);
    }
  });
});

test("HYK-474 2R ref: a clean absolute path with a leading root / UNC prefix is NOT mistaken for an empty segment (POSIX and UNC raise still APPLIED with an accepting refExists)", () => {
  for (const ref of [
    "/data/통역/보내는함/판정.md",
    "\\\\server\\share\\통역\\보내는함\\판정.md",
    "D:\\통역\\보내는함\\판정.md",
    "D:/통역/보내는함/판정.md",
  ]) {
    const r = resolveWith(overrideText({ reason_ref: ref }), {
      refExists: () => true,
    });
    assert.equal(r.status, "APPLIED", ref);
    assert.equal(r.applied, 3, ref);
  }
});
