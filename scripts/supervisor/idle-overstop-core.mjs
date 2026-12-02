// HYK-395-overstop-core-1 (S1 판정 코어) -- «유휴 정지 과잉» 기계 판정.
//
// 배경(HYK-395 · PM 설계 2026-12-01 (나)): 하네스 레인이 0 인 채로 N 시간이
// 넘게 이어졌는데 «왜 서 있는지»를 말하는 유효한 정지 사유가 없으면, 그것은
// 정당한 정지가 아니라 과잉 정지(OVERSTOP)다. 이 모듈은 그 판정만 한다.
//
// 판정(입력 전부 인자 · 반환만 한다):
//   원장 텍스트가 안 읽히면                         -> UNDECIDABLE
//   문턱(임계 N · 종류별 기한 상한 · 길다 문턱 · 기계 정지 허용 목록 · 상태 파일
//   낡음 상한)이 인자에 없으면                      -> UNDECIDABLE THRESHOLD_NOT_RULED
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
// - 차단 0 · 통지 0 · 종료 코드 0 -- 이 모듈은 값을 돌려줄 뿐이다. 결선(설정
//   파일 읽기 · 파일 읽기 · watch.log · 통지)은 idle-overstop-wire.mjs 와
//   watch-run.mjs · reach-report-core.mjs 몫이다(S2).
//
// 정직 한계(S11):
// 1. 정지 사유 파일은 ORCH 가 쓴다 = 이 판정은 독립이 아니다. kind · 기한을
//    맞춰 계속 갱신하면 과잉 유휴도 조용해진다(기한 상한을 인자로 받는 것이
//    그 보완의 전부다).
// 2. 기계 정지는 상태 파일의 «마지막으로 쓴 값»을 읽을 뿐이다(S2 에서 좁힘:
//    허용 목록 안 verdict ∧ 닫힘 ∧ at 이 낡음 상한 이내만 정당). 그래도 at 은
//    게이트 스스로 쓴 시각이라 게이트가 죽은 채 마지막 닫힘 값이 12시간 안에 남아
//    있으면 그 12시간은 정당으로 읽힌다 · 허용 목록은 게이트가 내는 이름 전수와
//    어긋날 수 있다(저장소 안 사본이 옛 판이다 -- 대조 시험의 한계).
// 3. 원장에 안 실리는 레인(게이트를 우회한 배달)이 있으면 레인 0 으로
//    오판해 시끄러운 쪽으로 틀린다.
// 4. 감시기 자신이 멈추면 이 판정도 호출되지 않는다.
// 5. «길다» 표지(justifiedMs · longJustified)는 «지금 정당인 회차의 레인 0 경과»다 --
//    정당 상태가 끊김 없이 이어진 시간이 아니다(예: 레인 0 이 100시간인데 5분 전에
//    사유가 기입되면 곧바로 길다 표지가 붙는다). 표지일 뿐 통지도 열림도 아니다.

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

// memory-gate.ps1 의 Write-GateState 가 status 칸에 쓰는 «닫힘» 값. 어느 verdict
// 가 «기계 정지»로 치는 이름인지는 이 코드가 아니라 설정 파일(허용 목록)이 정한다.
const MEMORY_CLOSED_STATUS = "closed";

// 기계 정지가 «아닌» 이유 토큰(상태 파일이 닫힘인데 정당으로 못 치는 경우만).
// 알림 문면이 «어느 사유로 열렸는지»를 말하는 재료다.
export const MACHINE_STOP_NOT_CAUSE = Object.freeze({
  STATE_UNREADABLE: "STATE_UNREADABLE",
  STATE_DRY_RUN: "STATE_DRY_RUN",
  CLOSED_NOT_ALLOWED: "CLOSED_NOT_ALLOWED",
  STATE_AT_MISSING: "STATE_AT_MISSING",
  STATE_AT_UNREADABLE: "STATE_AT_UNREADABLE",
  STATE_AT_FUTURE: "STATE_AT_FUTURE",
  STATE_STALE: "STATE_STALE",
});

// OVERSTOP 이 «열린 이유» 토큰 -> 알림 문면 한 줄에 쓰는 말(받는 사람이 고장인지
// 과잉 유휴인지 바로 가르게 한다). 토큰 집합이 닫혀 있다는 것이 시험으로 고정된다.
export const OVERSTOP_OPEN_CAUSE_LABEL = Object.freeze({
  REASONS_READ_FAILED: "정지 사유 파일을 읽지 못함",
  NO_REASON_RECORDED: "정지 사유 없음",
  REASON_EXPIRED: "사유 기한 만료",
  REASON_CAP_EXCEEDED: "사유 기한이 종류별 상한 초과",
  REASON_INVALID: "무효한 사유(옛 형식 · 종류 · 시각 · 범위 불일치)",
  NO_VALID_REASON: "유효한 정지 사유 없음",
  STATE_UNREADABLE: "메모리 상태 파일을 읽지 못함",
  STATE_DRY_RUN: "메모리 상태 파일이 dry_run 닫힘",
  CLOSED_NOT_ALLOWED: "허용 목록 밖 닫힘",
  STATE_AT_MISSING: "메모리 상태 파일에 시각(at) 없음",
  STATE_AT_UNREADABLE: "메모리 상태 파일 시각(at)을 읽지 못함",
  STATE_AT_FUTURE: "메모리 상태 파일 시각(at)이 미래",
  STATE_STALE: "낡은 상태 파일",
});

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

// 기계 정지 판독 결과(상태 파일 -> 이 값). stopped = 정당 기계 정지.
// notStopCause = 닫힘인데 정당으로 못 친 이유 토큰(MACHINE_STOP_NOT_CAUSE) · 그 밖은 null.
function machineStopResult(fields) {
  return {
    stopped: false,
    verdict: null,
    ageMs: null,
    notStopCause: null,
    ...fields,
  };
}

function emptyMachineStop() {
  return machineStopResult({});
}

// ── 문턱 ────────────────────────────────────────────────────────────────

function readCaps(caps) {
  if (!isPlainObject(caps)) return null;
  const out = {};
  for (const kind of STOP_REASON_KINDS) {
    if (!isPositiveFinite(caps[kind])) return null;
    out[kind] = caps[kind];
  }
  return out;
}

function isNonEmptyStringList(v) {
  return (
    Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0)
  );
}

// 문턱 · 허용 목록 · 낡음 상한 · «길다» 문턱 전부 인자다 -- 하나라도 빠졌거나 모양이
// 틀리면 판정하지 않는다(기본값으로 메우지 않는다).
function readThresholds(a) {
  if (!isPositiveFinite(a.thresholdMs)) return { ok: false };
  const caps = readCaps(a.recheckCapMs);
  if (caps === null) return { ok: false };
  if (!isPositiveFinite(a.longJustifiedMs)) return { ok: false };
  if (!isPositiveFinite(a.machineStopMaxAgeMs)) return { ok: false };
  if (!isNonEmptyStringList(a.machineStopVerdicts)) return { ok: false };
  return {
    ok: true,
    thresholdMs: a.thresholdMs,
    caps,
    longJustifiedMs: a.longJustifiedMs,
    machineStopVerdicts: [...a.machineStopVerdicts],
    machineStopMaxAgeMs: a.machineStopMaxAgeMs,
  };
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

// 메모리 게이트 상태 파일 -> 기계 정지(상신 0817 (가) · 책임자 판정 B-9). 정당은
// 딱 이 조건 전부일 때뿐이다: 상태 닫힘 ∧ dry_run 아님 ∧ verdict 가 허용 목록 안 ∧
// at 이 읽히고 now 기준 낡음 상한 이내. 그 밖은 전부 «기계 정지 아님» = 열리는 쪽이며
// 닫힘이었는데 못 친 이유는 notStopCause 토큰으로 남는다(없는 파일 · 열림 · deferred
// 는 닫힘이 아니므로 이유 없음).
//
// at 이 미래인 경우: 감시 회차의 now 는 회차 시작에 잡히고 게이트는 그 뒤에 쓸 수
// 있어 몇 초 앞서는 것은 정상이다 -- 낡음 상한과 같은 크기까지는 신선으로 본다(새
// 문턱을 만들지 않는다). 그 이상 미래면 시계 고장이므로 정당으로 치지 않는다.
function classifyStateAge(atRaw, nowMs, maxAgeMs) {
  const C = MACHINE_STOP_NOT_CAUSE;
  if (atRaw === undefined || atRaw === null)
    return { cause: C.STATE_AT_MISSING };
  const atMs = parseIso(atRaw);
  if (atMs === null) return { cause: C.STATE_AT_UNREADABLE };
  const ageMs = nowMs - atMs;
  if (ageMs < -maxAgeMs) return { cause: C.STATE_AT_FUTURE, ageMs };
  if (ageMs > maxAgeMs) return { cause: C.STATE_STALE, ageMs };
  return { cause: null, ageMs };
}

function readMachineStop(text, nowMs, rule) {
  const C = MACHINE_STOP_NOT_CAUSE;
  if (text === null || text === undefined) return emptyMachineStop();
  const parsed = parseJson(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return machineStopResult({ notStopCause: C.STATE_UNREADABLE });
  }
  const state = parsed.value;
  if (state.status !== MEMORY_CLOSED_STATUS) return emptyMachineStop();
  const verdict = typeof state.verdict === "string" ? state.verdict : null;
  if (state.dry_run === true) {
    return machineStopResult({ verdict, notStopCause: C.STATE_DRY_RUN });
  }
  if (verdict === null || !rule.machineStopVerdicts.includes(verdict)) {
    return machineStopResult({
      verdict,
      notStopCause: C.CLOSED_NOT_ALLOWED,
    });
  }
  const age = classifyStateAge(state.at, nowMs, rule.machineStopMaxAgeMs);
  return machineStopResult({
    stopped: age.cause === null,
    verdict,
    ageMs: age.ageMs ?? null,
    notStopCause: age.cause,
  });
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
    openCauses: [],
    justifiedMs: null,
    longJustified: false,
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
  const machine = machineStop.stopped;
  if (validCount > 0 && machine) return "VALID_REASON_AND_MACHINE_STOP";
  return validCount > 0 ? "VALID_REASON" : "MACHINE_STOP";
}

// OVERSTOP 이 «왜 열렸는가» -- 사유 파일 쪽 이유 + 기계 정지 쪽 이유를 전부 모은다
// (둘은 독립이라 함께 나올 수 있다). 사유 쪽은 한 건이라도 있는 칸만 말한다. 오래된
// 닫힌 사유(closed) · 아직 안 열린 사유는 «열린 이유»가 아니라 이력이므로 말하지 않고,
// 그 두 칸뿐이면 NO_VALID_REASON 한 낱말이 된다.
function reasonOpenCauses(reasons) {
  const c = reasons.counts;
  if (reasons.status === OVERSTOP_REASONS_STATUS.READ_FAILED) {
    return ["REASONS_READ_FAILED"];
  }
  const total = Object.values(c).reduce((sum, n) => sum + n, 0);
  if (total === 0) return ["NO_REASON_RECORDED"];
  const causes = [];
  if (c.expired > 0) causes.push("REASON_EXPIRED");
  if (c.cap_exceeded > 0) causes.push("REASON_CAP_EXCEEDED");
  if (c.legacy + c.bad_kind + c.bad_time + c.scope_other > 0) {
    causes.push("REASON_INVALID");
  }
  return causes.length > 0 ? causes : ["NO_VALID_REASON"];
}

function computeOpenCauses(reasons, machineStop) {
  const causes = reasonOpenCauses(reasons);
  if (machineStop.notStopCause !== null) causes.push(machineStop.notStopCause);
  return causes;
}

// 정당 유휴가 «길다» 문턱을 넘었는가. justifiedMs = 레인 0 이 이어진 시간(정당으로 판정된
// 회차에만 값). ⚠️이 값은 «지금 정당»인 회차의 레인 0 경과이지 «정당 상태가 끊김 없이
// 이어진 시간»이 아니다(그 연속성은 이 순수 코어가 모른다 -- 정직 한계 5).
function justifiedFields(timing, longJustifiedMs) {
  return {
    justifiedMs: timing.lane0Ms,
    longJustified: timing.lane0Ms >= longJustifiedMs,
  };
}

function decide(lane, rule, nowMs, reasons, machineStop) {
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
  if (timing.lane0Ms < rule.thresholdMs) {
    return result({
      ...base,
      ...timing,
      verdict: V.IDLE_WITHIN,
      reason: "BELOW_THRESHOLD",
    });
  }
  if (reasons.counts.valid > 0 || machineStop.stopped) {
    return result({
      ...base,
      ...timing,
      ...justifiedFields(timing, rule.longJustifiedMs),
      verdict: V.IDLE_JUSTIFIED,
      reason: justifiedReason(reasons.counts.valid, machineStop),
    });
  }
  const failed = reasons.status === OVERSTOP_REASONS_STATUS.READ_FAILED;
  return result({
    ...base,
    ...timing,
    verdict: V.OVERSTOP,
    reason: failed ? "REASONS_READ_FAILED" : "NO_VALID_REASON",
    openCauses: computeOpenCauses(reasons, machineStop),
  });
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
  const machineStop = readMachineStop(a.memoryGateStateText, a.nowMs, rule);
  return decide(lane, rule, a.nowMs, reasons, machineStop);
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

// «열린 이유» 토큰 목록 -> 로그 한 토큰(쉼표 구분 · 닫힌 집합 밖 이름은 버린다 ·
// 비면 NONE). 값에 공백 0.
function openCausesToken(causes) {
  const known = Array.isArray(causes)
    ? causes.filter((c) => Object.hasOwn(OVERSTOP_OPEN_CAUSE_LABEL, c))
    : [];
  return known.length > 0 ? known.join(",") : "NONE";
}

// formatOverstopLogFields -- watch.log 한 줄에 붙일 «사람 확인» 조각. 공백
// 구분 8칸 · 값에 공백 0. 임계는 판정 결과에 없으므로 둘째 인자로 받는다
// (없으면 none). 쓸 수 없는 결과도 던지지 않고 UNDECIDABLE 줄을 낸다.
// overstop_open = OVERSTOP 이 열린 이유(없으면 NONE) · overstop_long = 정당 유휴가
// «길다» 문턱을 넘었는가(1/0 -- 표지일 뿐 통지·열림과 무관).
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
    `overstop_open=${openCausesToken(r.openCauses)}`,
    `overstop_long=${r.longJustified === true ? 1 : 0}`,
  ].join(" ");
}

// HYK-506-reason-expiry-1: 좌석 유휴 축(orch-stall-detect.mjs isReasonOpen)이 같은
// 사유 판정을 «그대로» 부르도록 내보내는 줄뿐이다(로직 바이트 0).
export { classifyReason };
export { BUCKET as REASON_BUCKET };
