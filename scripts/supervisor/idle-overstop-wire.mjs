// HYK-395-overstop-wire-1 (S2 결선) -- «유휴 정지 과잉» 판정(S1 코어)을 예약 감시
// 회차에 붙이는 얇은 결선.
//
// 하는 일 = 설정 파일(문턱이 사는 «한 곳») · 원장 · 정지 사유 파일 · 메모리 게이트
// 상태 파일을 «읽기만» 하고, 코어를 한 번 부른 뒤, watch.log 에 붙일 `overstop_*`
// 조각 한 줄을 만든다. 그 조각이 곧 통지 · 아침 보고의 입력이다: reach-report-core.mjs
// 의 AXES 가 이 조각을 읽어 받는함 통지(첫 열림 1장 · 같은 열림이 이어지면 0장)와 아침
// 보고 «열린 이상» · «길다» 줄을 만든다(새 통지 상태 파일 · 새 알림 길 0 -- 이중 통지와
// 이중 진실을 만들지 않는다).
//
// 비타협(coder-task.md §2):
// - 알림만. 자동 착수 0 · 차단 0 · 좌석 · 배달 0 · 회차 종료 코드 관여 0. 이 모듈의
//   반환값은 watch-run 의 감지기 결과(detectorResult · exit code)에 닿지 않는다.
// - 문턱은 설정 파일 «한 곳»에만 산다. 이 코드에는 기본값이 없다 -- 파일 없음 · 깨짐 ·
//   키 누락 · 양의 유한수 아님은 판정 UNDECIDABLE(THRESHOLD_NOT_RULED)이다. 설정 값을
//   바꾸는 코드 경로 0.
// - 읽기 전용: 원장 · 정지 사유 · 상태 파일에 쓰지 않는다. 경로는 감시가 이미 쓰는
//   «watchDir 의 부모(관제실 루트)» 유도를 그대로 쓴다. 시각은 `now` 인자로만 받는다.
// - 던지지 않는다: 이 단계 자신의 실패가 감시 회차를 죽이지 않는다 -- 실패는
//   UNDECIDABLE 조각(overstop_reason=STEP_EXCEPTION)으로 시끄럽게 남는다.
//
// 정직 한계(S2):
// 1. 원장에 안 실리는 레인(게이트를 우회한 배달 · 에디터 저장소 레인)은 레인 0 으로
//    오판해 시끄러운 쪽으로 틀린다(에디터 레인 확인 결과는 known-gaps 에 있다).
// 2. 정지 사유 파일은 ORCH 가 쓴다 -- 이 판정은 독립 앵커가 아니다.
// 3. 원장 · 상태 파일을 쓰는 도중에 읽으면 한 회차가 UNDECIDABLE(측정 불가)로 보일 수
//    있다 -- 조용히 접지 않고 측정 불가로 알리는 쪽을 택했다.
// 4. 감시기가 멈추면 이 단계도 안 돈다. 다만 멈췄다 돌아온 첫 회차는 «원장 기준 경과»로
//    판정하므로 감시 공백만큼 늦게 열리지 않는다.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  judgeIdleOverstop,
  formatOverstopLogFields,
  OVERSTOP_STATUS,
  OVERSTOP_VERDICT,
  STOP_REASON_KINDS,
} from "./idle-overstop-core.mjs";

export const IDLE_OVERSTOP_CONFIG_FILE = "idle-overstop-config.json";
export const ADMISSION_LEDGER_FILE = "admission-ledger.json";
export const STOP_REASONS_FILE = "stop-reasons.json";
export const MEMORY_GATE_STATE_FILE = "memory-gate-state.json";

const MS_PER_HOUR = 3_600_000;

export function defaultIdleOverstopConfigPath() {
  return fileURLToPath(new URL(IDLE_OVERSTOP_CONFIG_FILE, import.meta.url));
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isPositiveFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isStringList(v) {
  return Array.isArray(v) && v.every((s) => typeof s === "string" && s);
}

// 읽기 실패의 두 종류: 파일 없음(ENOENT) = null · 그 밖(깨짐 · 권한 · 알 수 없는 오류) =
// "" (코어가 «읽히지 않음/깨짐»으로 접는다 -- 사유 파일은 READ_FAILED · 상태 파일은
// STATE_UNREADABLE · 원장은 LEDGER_UNREADABLE).
function readOptionalText(readFn, filePath) {
  try {
    return readFn(filePath, "utf8");
  } catch (err) {
    return err && err.code === "ENOENT" ? null : "";
  }
}

function invalid(key) {
  return { ok: false, token: `CONFIG_INVALID:${key}` };
}

// ── 설정 파일 ───────────────────────────────────────────────────────────

function readHours(parsed, key) {
  const v = parsed[key];
  return isPositiveFinite(v) ? v * MS_PER_HOUR : null;
}

function readCapHours(parsed) {
  const caps = parsed.recheckCapHours;
  if (!isPlainObject(caps)) return null;
  const out = {};
  for (const kind of STOP_REASON_KINDS) {
    if (!isPositiveFinite(caps[kind])) return null;
    out[kind] = caps[kind] * MS_PER_HOUR;
  }
  return out;
}

function readMachineLists(parsed) {
  const allowed = parsed.machineStopVerdicts;
  const denied = parsed.machineStopDenied;
  if (!isStringList(allowed) || allowed.length === 0) {
    return { ok: false, key: "machineStopVerdicts" };
  }
  if (!isStringList(denied)) return { ok: false, key: "machineStopDenied" };
  if (denied.some((name) => allowed.includes(name))) {
    return { ok: false, key: "machineStopLists_overlap" };
  }
  return { ok: true, allowed: [...allowed], denied: [...denied] };
}

// 설정 파일 하나를 읽어 판정 문턱(ms)으로 바꾼다. 실패하면 {ok:false, token} -- 기본값으로
// 메우지 않는다. 기계 정지 낡음 상한은 별도 칸이 아니라 recheckCapHours.PHYSICAL 이다.
export function loadIdleOverstopConfig({ configPath, readFn = readFileSync }) {
  let text;
  try {
    text = readFn(configPath, "utf8");
  } catch (err) {
    const missing = err && err.code === "ENOENT";
    return {
      ok: false,
      token: missing ? "CONFIG_FILE_MISSING" : "CONFIG_FILE_UNREADABLE",
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, token: "CONFIG_JSON_INVALID" };
  }
  if (!isPlainObject(parsed)) return invalid("root");
  const thresholdMs = readHours(parsed, "thresholdHours");
  if (thresholdMs === null) return invalid("thresholdHours");
  const recheckCapMs = readCapHours(parsed);
  if (recheckCapMs === null) return invalid("recheckCapHours");
  const longJustifiedMs = readHours(parsed, "longJustifiedHours");
  if (longJustifiedMs === null) return invalid("longJustifiedHours");
  const lists = readMachineLists(parsed);
  if (!lists.ok) return invalid(lists.key);
  return {
    ok: true,
    config: {
      thresholdMs,
      recheckCapMs,
      longJustifiedMs,
      machineStopVerdicts: lists.allowed,
      machineStopDenied: lists.denied,
      machineStopMaxAgeMs: recheckCapMs.PHYSICAL,
    },
  };
}

// ── 한 회차 ─────────────────────────────────────────────────────────────

function failureSegment(reason) {
  const fields = formatOverstopLogFields(
    {
      status: OVERSTOP_STATUS.UNDECIDABLE,
      verdict: OVERSTOP_VERDICT.UNDECIDABLE,
      reason,
    },
    {},
  );
  return `${fields} overstop_config=UNKNOWN`;
}

function judgeWithConfig({ config, watchDir, now, readFn, ledgerPath }) {
  const controlRoot = path.dirname(watchDir);
  return judgeIdleOverstop({
    ledgerText: readOptionalText(
      readFn,
      ledgerPath ?? path.join(controlRoot, ADMISSION_LEDGER_FILE),
    ),
    reasonsText: readOptionalText(
      readFn,
      path.join(controlRoot, STOP_REASONS_FILE),
    ),
    memoryGateStateText: readOptionalText(
      readFn,
      path.join(watchDir, MEMORY_GATE_STATE_FILE),
    ),
    nowMs: now,
    thresholdMs: config.thresholdMs,
    recheckCapMs: config.recheckCapMs,
    longJustifiedMs: config.longJustifiedMs,
    machineStopVerdicts: config.machineStopVerdicts,
    machineStopMaxAgeMs: config.machineStopMaxAgeMs,
  });
}

// runIdleOverstopOnce -- 한 회차. 모든 I/O 는 주입 가능(시험은 mkdtemp 경로 · 합성 파일만).
// `now` 는 필수(기본값 없음 -- 시계를 읽지 않는다). 던지지 않는다.
export function runIdleOverstopOnce({
  watchDir,
  now,
  readFn = readFileSync,
  configPath = defaultIdleOverstopConfigPath(),
  ledgerPath = null,
}) {
  try {
    const loaded = loadIdleOverstopConfig({ configPath, readFn });
    const config = loaded.ok ? loaded.config : null;
    // 설정이 없으면 코어를 «문턱 없이» 부른다 -> UNDECIDABLE THRESHOLD_NOT_RULED
    // (코드 기본값으로 메우지 않는다 · 다른 파일은 읽지도 않는다).
    const result = config
      ? judgeWithConfig({ config, watchDir, now, readFn, ledgerPath })
      : judgeIdleOverstop({ nowMs: now });
    const fields = formatOverstopLogFields(result, {
      thresholdMs: config ? config.thresholdMs : undefined,
    });
    const configToken = loaded.ok ? "OK" : loaded.token;
    return {
      notRun: false,
      failed: false,
      result,
      configToken,
      segment: `${fields} overstop_config=${configToken}`,
    };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    return {
      notRun: false,
      failed: true,
      message,
      result: null,
      configToken: "UNKNOWN",
      segment: failureSegment("STEP_EXCEPTION"),
    };
  }
}
