// HYK-458-reject-scan-1 (조각 1 · 거부 관측기) -- «거부된 완료 보고 · escalation»
// 을 큐 사본에서 찾아 라운드(dispatch)에 묶어 한 줄로 보이게 한다. 기록만 한다.
//
// 배경(HYK-458 · 책임자 판정 1925 답 2 · PM 설계 (라)절 P5):
// Orca 런타임은 capability 가 없거나 폐기된 dispatch 로 온 보고를 «거부» 한다.
// 거부되면 큐의 메시지는 type 이 그대로(worker_done · escalation · heartbeat)인 채
// 본문이 거부 문자열로 바뀌고, payload 에 `_orcaLifecycleRejection{code,reason}` 이
// 붙는다(근거 부록 E1 · E2). 우리 소비 경로는 큐를 읽지 않으므로(E6) 정당한 거부가
// 정당한 신고까지 삼켜도 지금은 아무도 모른다. 이 모듈은 «거부가 일어났다» 를 보이게
// 할 뿐이다 -- 거부 판정 자체는 건드리지 않는다(거부 약화 0).
//
// 비타협(coder-task.md §2):
// - 순수 판정 함수 classifyRejectedReports 는 파일 · 시계 · 환경 값 · 네트워크 ·
//   자식 프로세스에 닿지 않는다. 입력을 바꾸지 않고(제자리 정렬 0) 던지지 않으며
//   얼린 배열을 돌려준다.
// - CLI 는 인자로 받은 파일을 «읽기만» 하고 stdout 에 줄만 쓴다. 큐는 ORCH 가 떠
//   둔 사본(--queue-json)으로만 받는다 -- 이 모듈은 Orca 를 부르지 않는다.
// - 종료 값은 늘 0. 입력이 깨져도 사유 줄 + 0. 차단 0 · 표지 0 · 결선 0(어떤
//   프로덕션 모듈도 이 모듈을 가져다 쓰지 않는다).
//
// 정직 한계:
// 1. 지금은 «사본» 만 읽는다. 라이브 큐를 읽는 결선(어댑터의 peek 호출)은 이번
//    범위 밖이다 -- ORCH 가 사본을 떠 주지 않으면 이 관측기는 아무것도 보지 못한다.
// 2. 큐에는 상한이 있다(근거 부록 E3 · 100건 · 오래된 것은 밀려난다). 사본에 없는
//    거부는 이 모듈이 알 수 없다.
// 3. 거부 표시는 payload 의 `_orcaLifecycleRejection` 칸이 «유일한» 근거다(벤더
//    필드 · 이름이 바뀌면 조용히 0건이 된다). 예외 한 가지: payload 를 못 읽는
//    메시지는 본문이 Orca 거부 문구로 시작할 때만 unparsed-payload 로 센다.
// 4. file_done 은 호출자가 넘긴 «결과 파일 하나» 에 대한 열 0 완료 표지 개수다.
//    그 파일이 거부된 라운드의 것인지는 확인하지 않고(라벨 대조 0), 인용 구역
//    마스킹 · done_stamped_by 표지 · 시각 형식 검사도 하지 않는다 -- 소비 게이트의
//    판정이 아니라 «있나 없나» 힌트다.
// 5. envelope(결과 봉투 보관 여부)는 이 판에서 보지 않는다 -- 줄에 not-scanned 로
//    적는다(설계 줄 꼴의 칸은 유지하되 거짓 값을 쓰지 않는다).
// 6. 건마다 1줄이다: 같은 dispatch 의 거부 2건은 합치지 않고 2줄(시각 순)이다.
// 7. Linux CI · Node 20 에서는 돌려 보지 못했다(이 기계의 Node 로만 시험).

import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

export const REJECTION_FIELD = "_orcaLifecycleRejection";
export const UNPARSED_PAYLOAD_CODE = "unparsed-payload";
export const SCAN_ERROR_CODE = "scan-error";
export const UNKNOWN_CODE = "unknown";
export const REJECTION_REASON_KINDS = Object.freeze([
  "capability_missing",
  "capability_revoked",
  "other",
]);
export const FILE_DONE_STATES = Object.freeze([
  "yes",
  "no",
  "no-file",
  "multi",
]);

const KST_OFFSET_MS = 9 * 3_600_000;
const SUBJECT_MAX = 60;
const TOKEN_MAX = 120;
const REASON_MAX = 200;
const BODY_REJECT_RE = /^Orca rejected this \S+:\s*/;
const DONE_LINE_RE = /^>>>\s*DONE:/gm;
const NOTE_PREFIX = "rejected-report-scan: ";

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function asString(v) {
  return typeof v === "string" ? v : "";
}

// 줄에 넣는 «낱말» 칸: 공백 · 제어문자를 _ 로 · 길이 상한 · 비면 -.
function token(v) {
  const s = asString(v).trim();
  if (s === "") return "-";
  return s.replace(/[\s\p{Cc}]+/gu, "_").slice(0, TOKEN_MAX);
}

// 줄에 넣는 «문장» 칸: 공백 · 제어문자를 한 칸 · 큰따옴표는 작은따옴표 · 앞 N 글자.
function sentence(v, max) {
  const s = asString(v)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .replace(/"/g, "'")
    .trim();
  return Array.from(s).slice(0, max).join("");
}

function parsePayload(raw) {
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function reasonKindOf(reason) {
  if (/capability is missing/i.test(reason)) return "capability_missing";
  if (/capability is revoked/i.test(reason)) return "capability_revoked";
  return "other";
}

// 거부 표시를 읽는다: 있으면 { code, reason } · 없으면 null.
function readRejection(payload, body) {
  if (payload === null) {
    const m = asString(body).match(BODY_REJECT_RE);
    if (m === null) return null;
    const reason = asString(body).slice(m[0].length).slice(0, REASON_MAX);
    return { code: UNPARSED_PAYLOAD_CODE, reason };
  }
  if (!Object.hasOwn(payload, REJECTION_FIELD)) return null;
  const mark = payload[REJECTION_FIELD];
  if (mark === null || mark === undefined || mark === false) return null;
  if (isPlainObject(mark)) {
    const code = token(mark.code);
    return {
      code: code === "-" ? UNKNOWN_CODE : code,
      reason: asString(mark.reason).slice(0, REASON_MAX),
    };
  }
  return { code: UNKNOWN_CODE, reason: asString(mark).slice(0, REASON_MAX) };
}

function timeMsOf(createdAt) {
  if (typeof createdAt !== "string") return null;
  const ms = Date.parse(createdAt);
  return Number.isFinite(ms) ? ms : null;
}

// UTC 밀리초 → "YYYY-MM-DD HH:MM:SS KST" (+9시간 산술 · 로컬 시간대 무관).
function kstOf(ms) {
  if (ms === null) return "-";
  try {
    const iso = new Date(ms + KST_OFFSET_MS).toISOString();
    return `${iso.slice(0, 10)} ${iso.slice(11, 19)} KST`;
  } catch {
    return "-";
  }
}

function isoOf(ms) {
  if (ms === null) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

function fileDoneOf(resultFile) {
  if (typeof resultFile !== "string") return "no-file";
  const n = (resultFile.match(DONE_LINE_RE) ?? []).length;
  if (n === 0) return "no";
  return n === 1 ? "yes" : "multi";
}

// 원장 줄 → dispatch_id → 라벨 (같은 dispatch 가 여럿이면 뒤(최신) 줄이 이긴다).
function ledgerLabels(ledgerRecords) {
  const labels = new Map();
  if (!Array.isArray(ledgerRecords)) return labels;
  for (const rec of ledgerRecords) {
    if (!isPlainObject(rec)) continue;
    const id = asString(rec.dispatch_id).trim();
    const label = asString(rec.harness_task_label).trim();
    if (id !== "" && label !== "") labels.set(id, label);
  }
  return labels;
}

function toItem(message, labels, fileDone) {
  const payload = parsePayload(message.payload);
  const rejection = readRejection(payload, message.body);
  if (rejection === null) return null;
  const at = timeMsOf(message.created_at);
  const dispatchRaw = payload === null ? "" : asString(payload.dispatchId);
  return {
    key: {
      at,
      seq: typeof message.sequence === "number" ? message.sequence : null,
    },
    item: Object.freeze({
      messageId: token(message.id),
      at: isoOf(at),
      atKst: kstOf(at),
      type: token(message.type),
      label: token(labels.get(dispatchRaw.trim())),
      dispatch: token(dispatchRaw),
      taskId: token(payload === null ? "" : payload.taskId),
      code: rejection.code,
      reason: rejection.reason,
      reasonKind: reasonKindOf(rejection.reason),
      fileDone,
      reportPath: token(payload === null ? "" : payload.reportPath),
      subject: sentence(message.subject, SUBJECT_MAX),
    }),
  };
}

// 한 건을 읽다 예기치 못한 오류가 나도 조용히 빠뜨리지 않는다: scan-error 한 줄.
function toItemSafe(message, labels, fileDone) {
  try {
    return toItem(message, labels, fileDone);
  } catch {
    return {
      key: { at: null, seq: null },
      item: Object.freeze({
        messageId: "-",
        at: null,
        atKst: "-",
        type: "-",
        label: "-",
        dispatch: "-",
        taskId: "-",
        code: SCAN_ERROR_CODE,
        reason: "",
        reasonKind: "other",
        fileDone,
        reportPath: "-",
        subject: "",
      }),
    };
  }
}

function rank(n) {
  return n === null ? Number.POSITIVE_INFINITY : n;
}

// 시각(없으면 맨 뒤) → sequence(없으면 뒤) → 입력 순서. 입력 배열은 건드리지 않는다.
function compareEntries(a, b) {
  return (
    rank(a.key.at) - rank(b.key.at) ||
    rank(a.key.seq) - rank(b.key.seq) ||
    a.index - b.index
  );
}

function compareSafe(a, b) {
  const x = compareEntries(a, b);
  return Number.isNaN(x) ? a.index - b.index : x;
}

// 순수 판정: 거부된 보고 · escalation(거부 표시가 붙은 모든 메시지)을 건마다 한 건으로.
export function classifyRejectedReports(input) {
  const src = isPlainObject(input) ? input : {};
  const messages = Array.isArray(src.messages) ? src.messages : [];
  const labels = ledgerLabels(src.ledgerRecords);
  const fileDone = fileDoneOf(src.resultFile);
  const entries = [];
  messages.forEach((message, index) => {
    if (!isPlainObject(message)) return;
    const found = toItemSafe(message, labels, fileDone);
    if (found !== null) entries.push({ ...found, index });
  });
  const ordered = [...entries].sort(compareSafe);
  return Object.freeze(ordered.map((e) => e.item));
}

// 사람이 보는 한 줄(설계 «사람이 칠 읽기 명령» 줄 꼴 + reason= 칸).
export function formatRejectedLine(item) {
  return (
    `${item.atKst} ${item.type} ${item.label} ${item.dispatch} ` +
    `rejected=${item.code} reason=${item.reasonKind} file_done=${item.fileDone} ` +
    `envelope=not-scanned report_path=${item.reportPath} subject="${item.subject}"`
  );
}

// ─── CLI 쪽(읽기만) ──────────────────────────────────────────────────────
const FLAGS = Object.freeze(["--queue-json", "--ledger", "--result-file"]);

export function parseCliArgs(argv) {
  const found = {};
  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    if (!FLAGS.includes(flag)) {
      return { ok: false, reason: `unknown argument ${token(flag)}` };
    }
    const value = args[i + 1];
    if (typeof value !== "string" || value.startsWith("--")) {
      return { ok: false, reason: `${flag} needs a value` };
    }
    if (Object.hasOwn(found, flag)) {
      return { ok: false, reason: `${flag} given twice` };
    }
    found[flag] = value;
  }
  if (!Object.hasOwn(found, "--queue-json")) {
    return { ok: false, reason: "--queue-json is required" };
  }
  return {
    ok: true,
    queueJson: found["--queue-json"],
    ledger: found["--ledger"] ?? null,
    resultFile: found["--result-file"] ?? null,
  };
}

// 큐 사본 모양 3가지: 배열 · { messages } · { result: { messages } }.
export function extractMessages(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (!isPlainObject(parsed)) return null;
  if (Array.isArray(parsed.messages)) return parsed.messages;
  if (isPlainObject(parsed.result) && Array.isArray(parsed.result.messages)) {
    return parsed.result.messages;
  }
  return null;
}

function note(text) {
  return `${NOTE_PREFIX}${text}`;
}

function errTag(err) {
  const code = err && typeof err === "object" ? err.code : undefined;
  return token(typeof code === "string" ? code : "read-failed");
}

// 원장(JSON Lines) 읽기: { records, noteLine }.
function readLedger(path, readFileFn, isAbsoluteFn) {
  const suffix = " -- labels shown as -";
  if (path === null) {
    return { records: [], noteLine: note(`ledger-not-given${suffix}`) };
  }
  if (!isAbsoluteFn(path)) {
    return {
      records: [],
      noteLine: note(`ledger-unavailable (not-absolute-path)${suffix}`),
    };
  }
  let text;
  try {
    text = readFileFn(path, "utf8");
  } catch (err) {
    return {
      records: [],
      noteLine: note(`ledger-unavailable (${errTag(err)})${suffix}`),
    };
  }
  const records = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // 깨진 줄은 건너뛴다(원장은 읽기만 한다).
    }
  }
  return { records, noteLine: null };
}

function readResultFile(path, readFileFn) {
  if (path === null) return undefined;
  try {
    return String(readFileFn(path, "utf8"));
  } catch {
    return undefined;
  }
}

function readQueue(path, readFileFn) {
  let text;
  try {
    text = readFileFn(path, "utf8");
  } catch (err) {
    return { reason: note(`queue-json-unreadable (${errTag(err)})`) };
  }
  let parsed;
  try {
    parsed = JSON.parse(String(text));
  } catch {
    return { reason: note("queue-json-not-json") };
  }
  const messages = extractMessages(parsed);
  if (messages === null)
    return { reason: note("queue-json-no-messages-array") };
  return { messages };
}

// CLI 본체: 줄 배열을 돌려준다(쓰기 0). 입력이 깨지면 사유 줄 1개.
export function runRejectedReportScan(argv, deps = {}) {
  const readFileFn = deps.readFileFn ?? readFileSync;
  const isAbsoluteFn = deps.isAbsoluteFn ?? isAbsolute;
  const args = parseCliArgs(argv);
  if (!args.ok) return [note(`usage-error (${args.reason})`)];
  const queue = readQueue(args.queueJson, readFileFn);
  if (queue.messages === undefined) return [queue.reason];
  const ledger = readLedger(args.ledger, readFileFn, isAbsoluteFn);
  const rows = classifyRejectedReports({
    messages: queue.messages,
    ledgerRecords: ledger.records,
    resultFile: readResultFile(args.resultFile, readFileFn),
  });
  const lines = ledger.noteLine === null ? [] : [ledger.noteLine];
  if (rows.length === 0) {
    lines.push(note(`none (scanned ${queue.messages.length} messages)`));
    return lines;
  }
  return lines.concat(rows.map(formatRejectedLine));
}

function isDirectRun() {
  try {
    const self = realpathSync(fileURLToPath(import.meta.url));
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === self;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  let lines;
  try {
    lines = runRejectedReportScan(process.argv.slice(2));
  } catch {
    lines = [note("internal-error")];
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exitCode = 0;
}
