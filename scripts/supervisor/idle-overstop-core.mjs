// HYK-395-overstop-core-1 (S1 판정 코어) -- «유휴 정지 과잉» 기계 판정.
//
// 배경(HYK-395 · PM 설계 2026-12-01 (나)): 하네스 레인이 0 인 채로 N 시간이
// 넘게 이어졌는데 «왜 서 있는지»를 말하는 유효한 정지 사유가 없으면, 그것은
// 정당한 정지가 아니라 과잉 정지(OVERSTOP)다. 이 모듈은 그 판정만 한다.
//
// 판정(입력 전부 인자 · 반환만 한다):
//   원장 텍스트가 안 읽히면                         -> UNDECIDABLE
//   문턱(임계 N · 종류별 기한 상한)이 인자에 없으면 -> UNDECIDABLE THRESHOLD_NOT_RULED
//   활성 예약 >= 1                                  -> NOT_IDLE
//   활성 0 · 경과 < N                               -> IDLE_WITHIN
//   활성 0 · 경과 >= N(정확히 N 이면 «열림») 이고
//     유효 사유 >= 1 또는 기계 정지                 -> IDLE_JUSTIFIED
//   그 밖                                           -> OVERSTOP
//
// 비타협(coder-task.md §2):
// - 부작용 0: 파일 · 시계 · 환경 변수 · 네트워크 · 자식 프로세스를 건드리지
//   않는다. 현재 시각은 `nowMs` 인자로만 받는다. import 는 같은 폴더의 순수
//   모듈 admission-ledger-core.mjs 하나뿐이다(활성 수를 세는 기존 함수와
//   원장 형식 검사를 그대로 쓴다 -- 새로 지어내지 않는다).
// - 임계 N · 사유 기한 상한의 «기본값»을 이 코드에 두지 않는다(책임자 판정
//   전). 인자가 없거나 양의 유한수가 아니면 던지지 않고 UNDECIDABLE +
//   THRESHOLD_NOT_RULED 로 닫는다.
// - 모르는 것은 «열리는 쪽»으로 접는다: 사유 파일이 깨졌으면 사유 0 · 상태
//   파일이 깨졌으면 기계 정지 아님. 경보를 끄는 쪽으로 접는 경로는 없다.
//   (원장 자체가 안 읽히면 OVERSTOP 도 NOT_IDLE 도 아닌 UNDECIDABLE 이다.)
// - 차단 0 · 통지 0 · 종료 코드 0 -- 이 모듈은 값을 돌려줄 뿐 아무 데도
//   결선되어 있지 않다(결선은 S2 · 문턱 판정 뒤).
//
// 정직 한계(S11):
// 1. 정지 사유 파일은 ORCH 가 쓴다 = 이 판정은 독립이 아니다. kind · 기한을
//    맞춰 계속 갱신하면 과잉 유휴도 조용해진다(기한 상한을 인자로 받는 것이
//    그 보완의 전부다).
// 2. 기계 정지는 상태 파일의 «마지막으로 쓴 값»을 읽을 뿐이다 -- 파일이
//    낡았는지는 이 코어가 모른다(낡음 문턱 = 판정 전이라 두지 않았다).
// 3. 원장에 안 실리는 레인(게이트를 우회한 배달)이 있으면 레인 0 으로
//    오판해 시끄러운 쪽으로 틀린다.
// 4. 감시기 자신이 멈추면 이 판정도 호출되지 않는다.

import { countActive, isWellFormedLedger } from "./admission-ledger-core.mjs";

export const OVERSTOP_VERDICT = Object.freeze({
  NOT_IDLE: "NOT_IDLE",
  IDLE_WITHIN: "IDLE_WITHIN",
  IDLE_JUSTIFIED: "IDLE_JUSTIFIED",
  OVERSTOP: "OVERSTOP",
  UNDECIDABLE: "UNDECIDABLE",
});

export const OVERSTOP_STATUS = Object.freeze({
  JUDGED: "JUDGED",
  UNDECIDABLE: "UNDECIDABLE",
});

// 정지 사유 종류의 닫힌 목록(B-7-5-b ⓐⓑⓒ).
export const STOP_REASON_KINDS = Object.freeze([
  "RULE_LIMIT",
  "PHYSICAL",
  "HARDSTOP_OR_HANYONG",
]);

const VALID_SCOPES = Object.freeze(["harness", "*"]);

export const OVERSTOP_REASONS_STATUS = Object.freeze({
  ABSENT: "ABSENT",
  PRESENT: "PRESENT",
  READ_FAILED: "READ_FAILED",
});

export const OVERSTOP_UNDECIDABLE_REASON = Object.freeze({
  THRESHOLD_NOT_RULED: "THRESHOLD_NOT_RULED",
  NOW_INVALID: "NOW_INVALID",
  LEDGER_UNREADABLE: "LEDGER_UNREADABLE",
  LEDGER_NO_RESERVATIONS: "LEDGER_NO_RESERVATIONS",
  LEDGER_MALFORMED: "LEDGER_MALFORMED",
  LEDGER_NO_EVENTS: "LEDGER_NO_EVENTS",
  LEDGER_TIME_IN_FUTURE: "LEDGER_TIME_IN_FUTURE",
});

// memory-gate.ps1 이 verdict 칸에 쓰는 wk 접기 판정 이름(Write-GateState).
const WK_FOLD_VERDICT = "CLOSED_WK_FOLD";
const MEMORY_CLOSED_STATUS = "closed";

const MS_PER_HOUR = 3_600_000;

// 정지 사유 한 건이 들어가는 칸(우선순위 순 · 한 건은 한 칸에만 센다).
const BUCKET = Object.freeze({
  LEGACY: "legacy",
  BAD_KIND: "bad_kind",
  BAD_TIME: "bad_time",
  SCOPE_OTHER: "scope_other",
  NOT_YET_OPEN: "not_yet_open",
  CLOSED: "closed",
  EXPIRED: "expired",
  CAP_EXCEEDED: "cap_exceeded",
  VALID: "valid",
});

// 시간대 표기(Z 또는 ±hh:mm)가 있는 ISO 만 읽는다 -- 표기가 없으면 실행
// 환경의 시간대(TZ)에 따라 값이 달라지므로 «읽히지 않음»으로 친다.
const STRICT_ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isPositiveFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function parseIso(v) {
  if (typeof v !== "string" || !STRICT_ISO_RE.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

function parseJson(text) {
  if (typeof text !== "string") return { ok: false, value: null };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

function zeroCounts() {
  const counts = {};
  for (const key of Object.values(BUCKET)) counts[key] = 0;
  return counts;
}

function emptyMachineStop() {
  return { memoryClosed: false, wkFold: false };
}

// ── 문턱 ────────────────────────────────────────────────────────────────

function readThresholds(a) {
  if (!isPositiveFinite(a.thresholdMs)) return { ok: false };
  const caps = a.recheckCapMs;
  if (!isPlainObject(caps)) return { ok: false };
  const out = {};
  for (const kind of STOP_REASON_KINDS) {
    if (!isPositiveFinite(caps[kind])) return { ok: false };
    out[kind] = caps[kind];
  }
  return { ok: true, thresholdMs: a.thresholdMs, caps: out };
}

// ── 원장 ────────────────────────────────────────────────────────────────

// 모든 예약의 admitted_at · completed_at 중 최댓값. suspect_at ·
// flagged_unjudgeable_at 은 sweep 이 남기는 장부 표지이지 «일이 있었던
// 시각»이 아니므로 넣지 않는다. 읽히지 않는 시각이 하나라도 있으면 null.
function latestEventMs(reservations) {
  let latest = -Infinity;
  for (const entry of Object.values(reservations)) {
    const admitted = parseIso(entry.admitted_at);
    if (admitted === null) return null;
    latest = Math.max(latest, admitted);
    if (entry.completed_at === null) continue;
    const completed = parseIso(entry.completed_at);
    if (completed === null) return null;
    latest = Math.max(latest, completed);
  }
  return latest;
}

function readLedger(text, nowMs) {
  const U = OVERSTOP_UNDECIDABLE_REASON;
  const parsed = parseJson(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return { ok: false, reason: U.LEDGER_UNREADABLE };
  }
  if (!isPlainObject(parsed.value.reservations)) {
    return { ok: false, reason: U.LEDGER_NO_RESERVATIONS };
  }
  if (!isWellFormedLedger(parsed.value)) {
    return { ok: false, reason: U.LEDGER_MALFORMED };
  }
  const latest = latestEventMs(parsed.value.reservations);
  if (latest === null) return { ok: false, reason: U.LEDGER_MALFORMED };
  const activeCount = countActive(parsed.value);
  if (activeCount > 0) return { ok: true, activeCount, startMs: null };
  if (latest === -Infinity) return { ok: false, reason: U.LEDGER_NO_EVENTS };
  if (latest > nowMs) return { ok: false, reason: U.LEDGER_TIME_IN_FUTURE };
  return { ok: true, activeCount, startMs: latest };
}

// ── 정지 사유 ───────────────────────────────────────────────────────────

function readReasonTimes(r) {
  const openedAt = parseIso(r.openedAt);
  const recheckBy = parseIso(r.recheckBy);
  if (openedAt === null || recheckBy === null) return null;
  const noClosedAt = r.closedAt === undefined || r.closedAt === null;
  const closedAt = noClosedAt ? null : parseIso(r.closedAt);
  if (!noClosedAt && closedAt === null) return null;
  return { openedAt, recheckBy, closedAt };
}

function classifyWindow(t, nowMs, capMs) {
  if (t.openedAt > nowMs) return BUCKET.NOT_YET_OPEN;
  if (t.closedAt !== null && t.closedAt <= nowMs) return BUCKET.CLOSED;
  if (t.recheckBy <= nowMs) return BUCKET.EXPIRED;
  if (t.recheckBy - t.openedAt > capMs) return BUCKET.CAP_EXCEEDED;
  return BUCKET.VALID;
}

function classifyReason(r, nowMs, caps) {
  if (!isPlainObject(r)) return BUCKET.BAD_KIND;
  if (r.kind === undefined || r.kind === null) return BUCKET.LEGACY;
  if (!STOP_REASON_KINDS.includes(r.kind)) return BUCKET.BAD_KIND;
  const times = readReasonTimes(r);
  if (times === null) return BUCKET.BAD_TIME;
  if (!VALID_SCOPES.includes(r.scope)) return BUCKET.SCOPE_OTHER;
  return classifyWindow(times, nowMs, caps[r.kind]);
}

function readReasons(text, nowMs, caps) {
  const S = OVERSTOP_REASONS_STATUS;
  const counts = zeroCounts();
  if (text === null || text === undefined) return { status: S.ABSENT, counts };
  const parsed = parseJson(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return { status: S.READ_FAILED, counts };
  }
  if (!Array.isArray(parsed.value.reasons)) {
    return { status: S.READ_FAILED, counts };
  }
  for (const r of parsed.value.reasons)
    counts[classifyReason(r, nowMs, caps)] += 1;
  return { status: S.PRESENT, counts };
}

// ── 기계 정지 ───────────────────────────────────────────────────────────

// 메모리 게이트 상태 파일: status 가 닫힘이거나 verdict 가 wk 접기 판정이면
// 정당(ORCH 기입 불요). 깨졌거나 dry_run 이면 기계 정지가 아니다(열리는 쪽).
function readMachineStop(text) {
  const parsed = parseJson(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) return emptyMachineStop();
  if (parsed.value.dry_run === true) return emptyMachineStop();
  return {
    memoryClosed: parsed.value.status === MEMORY_CLOSED_STATUS,
    wkFold: parsed.value.verdict === WK_FOLD_VERDICT,
  };
}

// ── 판정 ────────────────────────────────────────────────────────────────

function result(fields) {
  return {
    status: OVERSTOP_STATUS.JUDGED,
    verdict: null,
    reason: null,
    lane0StartMs: null,
    lane0Ms: null,
    activeCount: null,
    reasonsStatus: null,
    reasons: zeroCounts(),
    machineStop: emptyMachineStop(),
    ...fields,
  };
}

function undecidable(reason) {
  return result({
    status: OVERSTOP_STATUS.UNDECIDABLE,
    verdict: OVERSTOP_VERDICT.UNDECIDABLE,
    reason,
  });
}

function justifiedReason(validCount, machineStop) {
  const machine = machineStop.memoryClosed || machineStop.wkFold;
  if (validCount > 0 && machine) return "VALID_REASON_AND_MACHINE_STOP";
  return validCount > 0 ? "VALID_REASON" : "MACHINE_STOP";
}

function decide(lane, thresholdMs, nowMs, reasons, machineStop) {
  const V = OVERSTOP_VERDICT;
  const base = {
    activeCount: lane.activeCount,
    reasonsStatus: reasons.status,
    reasons: reasons.counts,
    machineStop,
  };
  if (lane.activeCount > 0) {
    return result({
      ...base,
      verdict: V.NOT_IDLE,
      reason: "ACTIVE_RESERVATION",
    });
  }
  const timing = { lane0StartMs: lane.startMs, lane0Ms: nowMs - lane.startMs };
  if (timing.lane0Ms < thresholdMs) {
    return result({
      ...base,
      ...timing,
      verdict: V.IDLE_WITHIN,
      reason: "BELOW_THRESHOLD",
    });
  }
  const machine = machineStop.memoryClosed || machineStop.wkFold;
  if (reasons.counts.valid > 0 || machine) {
    const reason = justifiedReason(reasons.counts.valid, machineStop);
    return result({ ...base, ...timing, verdict: V.IDLE_JUSTIFIED, reason });
  }
  const failed = reasons.status === OVERSTOP_REASONS_STATUS.READ_FAILED;
  const reason = failed ? "REASONS_READ_FAILED" : "NO_VALID_REASON";
  return result({ ...base, ...timing, verdict: V.OVERSTOP, reason });
}

// judgeIdleOverstop -- 입력 전부 인자. `reasonsText` · `memoryGateStateText`
// 는 null = 파일 없음. 던지지 않는다.
export function judgeIdleOverstop(input) {
  const a = isPlainObject(input) ? input : {};
  const rule = readThresholds(a);
  if (!rule.ok)
    return undecidable(OVERSTOP_UNDECIDABLE_REASON.THRESHOLD_NOT_RULED);
  if (typeof a.nowMs !== "number" || !Number.isFinite(a.nowMs)) {
    return undecidable(OVERSTOP_UNDECIDABLE_REASON.NOW_INVALID);
  }
  const lane = readLedger(a.ledgerText, a.nowMs);
  if (!lane.ok) return undecidable(lane.reason);
  const reasons = readReasons(a.reasonsText, a.nowMs, rule.caps);
  const machineStop = readMachineStop(a.memoryGateStateText);
  return decide(lane, rule.thresholdMs, a.nowMs, reasons, machineStop);
}

// ── 로그 조각 ───────────────────────────────────────────────────────────

const LOG_COUNT_KEYS = Object.freeze([
  "valid",
  "expired",
  "legacy",
  "scope_other",
  "bad_kind",
  "cap_exceeded",
]);

function hoursText(ms, digits) {
  return Number.isFinite(ms) ? (ms / MS_PER_HOUR).toFixed(digits) : "none";
}

function thresholdHoursText(thresholdMs) {
  if (!isPositiveFinite(thresholdMs)) return "none";
  return String(Number((thresholdMs / MS_PER_HOUR).toFixed(2)));
}

function logToken(value, fallback) {
  const text = typeof value === "string" ? value.replace(/\s+/g, "_") : "";
  return text.length > 0 ? text : fallback;
}

function countToken(counts) {
  const source = isPlainObject(counts) ? counts : {};
  return LOG_COUNT_KEYS.map((key) => {
    const n = source[key];
    return `${key}:${Number.isInteger(n) && n >= 0 ? n : 0}`;
  }).join(",");
}

// formatOverstopLogFields -- watch.log 한 줄에 붙일 «사람 확인» 조각. 공백
// 구분 6칸 · 값에 공백 0. 임계는 판정 결과에 없으므로 둘째 인자로 받는다
// (없으면 none). 쓸 수 없는 결과도 던지지 않고 UNDECIDABLE 줄을 낸다.
export function formatOverstopLogFields(res, opts) {
  const usable = isPlainObject(res) && typeof res.verdict === "string";
  const r = usable ? res : {};
  const status = r.status === OVERSTOP_STATUS.JUDGED ? "JUDGED" : "UNDECIDABLE";
  const verdict = usable ? logToken(r.verdict, "UNDECIDABLE") : "UNDECIDABLE";
  const reason = usable ? logToken(r.reason, "NONE") : "RESULT_INVALID";
  const thresholdMs = isPlainObject(opts) ? opts.thresholdMs : undefined;
  return [
    `overstop_status=${status}`,
    `overstop_verdict=${verdict}`,
    `overstop_lane0_h=${hoursText(r.lane0Ms, 1)}`,
    `overstop_threshold_h=${thresholdHoursText(thresholdMs)}`,
    `overstop_reason=${reason}`,
    `overstop_reasons=${countToken(r.reasons)}`,
  ].join(" ");
}
