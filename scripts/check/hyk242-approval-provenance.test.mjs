// HYK-242 · 신원 축 조각 C -- 커밋 게이트 «승인 출처 그림자» 시험.
//
// 무엇을 고정하나: 검토 기록으로 커밋이 «진짜 승인» 통과할 때마다 공유 캐시와 같은 뿌리의
// `.harness/approval-provenance.jsonl` 에 줄 1개가 쌓인다 -- 그 review.md 의 sha256 이 «같은
// 라운드» REVIEW 소비 영수증의 지문(resultFingerprint)과 같은지(MATCH · MISMATCH ·
// NO_RECEIPT). 공유 캐시를 쓸 때는 원본 sha256 이 옆 파일 `<id>.sha256.json` 에 남는다.
// 막힐 때의 사유 문구만 «글자 검사»임이 드러나게 바뀌고, 통과/거부 결과는 base 와 같다.
//
// 모든 칸은 «프로덕션 진입점(`review-gate.mjs <msgfile>` 커밋 훅 입구)을 자식 프로세스로»
// 구동한다(헛시험 차단). 세계는 전부 mkdtemp 합성이다: 합성 git 저장소 · 합성 review.md ·
// 합성 영수증. 실제 `.harness` · 관제실 · 실제 영수증 · 실제 공유 캐시는 읽지도 쓰지도 않는다
// (자식 cwd = 합성 저장소 · 자식 환경에서 ORCA_/HARNESS_ 값을 지운다). 기대값은 전부 이
// 파일 안에서 손으로 정한 값이다 -- 프로덕션 함수로 기대값을 만들지 않는다(지문은 node:crypto
// 로 직접 계산한다 · 영수증이 쓰는 함수를 부르지 않는다).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import {
  computeFingerprint,
  formatBindingBlock,
} from "./review-approval-binding.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REVIEW_GATE_PATH = join(HERE, "review-gate.mjs");
const SCRATCH_ROOT = mkdtempSync(join(tmpdir(), "hyk242-prov-"));
after(() => rmSync(SCRATCH_ROOT, { recursive: true, force: true }));

const ISSUE = "HYK-9801";
const REVIEW_LABEL = "HYK-9801-review-1";
const OTHER_REVIEW_LABEL = "HYK-9801-review-0";
const SHADOW_KEYS = [
  "at",
  "issue_ids",
  "receipt",
  "receipt_fingerprint_8",
  "relation",
  "reason",
  "review_path_kind",
  "review_sha256_8",
].sort();

let seq = 0;
function scratch(prefix) {
  seq += 1;
  return mkdtempSync(join(SCRATCH_ROOT, `${prefix}${seq}-`));
}

const sha256Hex = (text) =>
  createHash("sha256").update(text, "utf8").digest("hex");

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function initRepo(dir) {
  mkdirSync(join(dir, ".harness"), { recursive: true });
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

function addLinkedWorktree(mainDir, label) {
  const dir = scratch(`wt-${label}-`);
  rmSync(dir, { recursive: true, force: true });
  git(mainDir, ["worktree", "add", "-b", `br-${label}-${seq}`, dir]);
  mkdirSync(join(dir, ".harness"), { recursive: true });
  return dir;
}

// 합성 review.md 1개를 dir/.harness/review.md 에 쓰고 «본문 문자열» 을 돌려준다.
// 승인 문서면 지금 워크트리 상태의 결속 블록을 단다(feature.js 를 먼저 stage 해 둘 것).
function writeReview(
  dir,
  { verdict = "approved", role = "REVIEW-CODEX", label = REVIEW_LABEL } = {},
) {
  let binding = "";
  if (verdict === "approved") {
    const fp = computeFingerprint({ cwd: dir });
    assert.equal(fp.ok, true, `fingerprint computable: ${fp.reason}`);
    binding = formatBindingBlock({
      fingerprint: fp.fingerprint,
      entries: fp.entries,
    });
  }
  const text = `for: ${ISSUE}-coder-1\ntask_id: ${label}\nrole: ${role}\nverdict: ${verdict}\n${binding}\n>>> DONE: ${role} @ 2026-12-02 10:00:00 KST\n`;
  writeFileSync(join(dir, ".harness", "review.md"), text, "utf8");
  return text;
}

// 합성 소비 영수증(소비기가 쓰는 모양: binding.resultFingerprint 가 주 열쇠).
function writeReceipt(harnessDir, { n = 1, label, resultFingerprint }) {
  const dir = join(harnessDir, "receipts");
  mkdirSync(dir, { recursive: true });
  const receipt = {
    binding: {
      taskId: label,
      role: "REVIEW",
      droppedAt: "2026-12-02 09:00",
      resultFingerprint,
      dispatchId: "ctx_synthetic_242",
      doneAt: "2026-12-02 10:00:00",
    },
    effects: {
      envelopeArchived: true,
      taskArchived: true,
      admissionReturned: true,
      ledgerRecorded: true,
    },
    verdictLineCount: 1,
  };
  writeFileSync(
    join(dir, `review-receipt-r${n}.json`),
    JSON.stringify(receipt, null, 2) + "\n",
    "utf8",
  );
}

function stageFeature(dir, content = "FIXED\n") {
  writeFileSync(join(dir, "feature.js"), content, "utf8");
  git(dir, ["add", "feature.js"]);
}

function writeCommitMsg(subject, trailer) {
  const dir = scratch("msg-");
  const p = join(dir, "commit-msg.txt");
  writeFileSync(
    p,
    trailer ? `${subject}\n\n${trailer}\n` : `${subject}\n`,
    "utf8",
  );
  return p;
}

// 자식(커밋 훅 입구) 실행. 실제 ORCA_/HARNESS_ 값은 지운다(합성 세계만 본다).
function runGate(msgFile, { cwd, tz } = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ORCA_|HARNESS_)/i.test(k)) continue;
    env[k] = v;
  }
  if (tz !== undefined) env.TZ = tz;
  const res = spawnSync(process.execPath, [REVIEW_GATE_PATH, msgFile], {
    encoding: "utf8",
    cwd,
    env,
  });
  assert.equal(res.error, undefined, `spawn failed: ${res.error?.message}`);
  assert.notEqual(res.status, null, `signal ${res.signal}`);
  return { exit: res.status, stdout: res.stdout, stderr: res.stderr };
}

function readProvenance(mainDir) {
  const p = join(mainDir, ".harness", "approval-provenance.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

// 단일 저장소 세계: 검토가 승인한 코드 상태 그대로 + review.md + (선택) 합성 영수증.
// `receiptOf(text)` 가 지문을 돌려주면 그 지문으로 영수증을 쓴다.
function singleWorld({ receiptOf, role, receiptLabel = REVIEW_LABEL } = {}) {
  const dir = scratch("single-");
  initRepo(dir);
  stageFeature(dir);
  const text = writeReview(dir, role ? { role } : {});
  if (receiptOf) {
    writeReceipt(join(dir, ".harness"), {
      label: receiptLabel,
      resultFingerprint: receiptOf(text),
    });
  }
  return { dir, text };
}

const COMMIT_SUBJECT = `fix(x): ${ISSUE} -- approval provenance shadow`;

function assertShape(row) {
  assert.deepEqual(Object.keys(row).sort(), SHADOW_KEYS, "그림자 줄 칸 이름");
  assert.match(row.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(row.issue_ids, [ISSUE]);
}

// ---- 칸 1: MATCH ----------------------------------------------------------

test("MATCH: 소비 뒤 review.md 가 그대로면 승인 통과 줄 relation=MATCH (지문 앞 8자 · 영수증 found)", () => {
  const w = singleWorld({ receiptOf: sha256Hex });
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w.dir });
  assert.equal(run.exit, 0, `통과(stderr: ${run.stderr.slice(0, 300)})`);
  const rows = readProvenance(w.dir);
  assert.equal(rows.length, 1, "승인 통과 1건 = 줄 1");
  assertShape(rows[0]);
  const want8 = sha256Hex(w.text).slice(0, 8);
  assert.equal(rows[0].review_path_kind, "local");
  assert.equal(rows[0].review_sha256_8, want8);
  assert.equal(rows[0].receipt, "found");
  assert.equal(rows[0].receipt_fingerprint_8, want8);
  assert.equal(rows[0].relation, "MATCH");
  assert.equal(rows[0].reason, "SAME_ROUND_RECEIPT");
});

// ---- 칸 2: MISMATCH (소비 뒤 1바이트 수정) -----------------------------------

test("MISMATCH: 소비 뒤 review.md 끝에 개행 1바이트만 더해도 relation=MISMATCH (게이트 통과는 그대로 · 정규화로 놓치지 않는다)", () => {
  const w = singleWorld({ receiptOf: sha256Hex });
  const consumedFp8 = sha256Hex(w.text).slice(0, 8);
  const tampered = `${w.text}\n`;
  writeFileSync(join(w.dir, ".harness", "review.md"), tampered, "utf8");
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w.dir });
  assert.equal(run.exit, 0, "그림자는 기록만 -- 통과/거부 무변");
  const rows = readProvenance(w.dir);
  assert.equal(rows.length, 1);
  assertShape(rows[0]);
  assert.equal(rows[0].review_sha256_8, sha256Hex(tampered).slice(0, 8));
  assert.notEqual(rows[0].review_sha256_8, consumedFp8);
  assert.equal(rows[0].receipt, "found");
  assert.equal(rows[0].receipt_fingerprint_8, consumedFp8);
  assert.equal(rows[0].relation, "MISMATCH");
});

// ---- 칸 3: NO_RECEIPT ------------------------------------------------------

test("NO_RECEIPT: 영수증이 없거나 다른 라운드 영수증뿐이거나 못 읽으면 relation=NO_RECEIPT (통과 무변)", () => {
  // (a) 영수증 폴더 자체가 없다.
  const a = singleWorld();
  assert.equal(runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: a.dir }).exit, 0);
  const rowA = readProvenance(a.dir)[0];
  assertShape(rowA);
  assert.equal(rowA.receipt, "absent");
  assert.equal(rowA.receipt_fingerprint_8, null);
  assert.equal(rowA.relation, "NO_RECEIPT");
  assert.equal(rowA.reason, "NO_SAME_ROUND_RECEIPT");
  assert.equal(rowA.review_sha256_8, sha256Hex(a.text).slice(0, 8));
  // (b) 다른 라운드(task_id 가 다른) 영수증은 «같은 라운드» 가 아니다 -- 지문이 같아도.
  const b = singleWorld({
    receiptOf: sha256Hex,
    receiptLabel: OTHER_REVIEW_LABEL,
  });
  assert.equal(runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: b.dir }).exit, 0);
  const rowB = readProvenance(b.dir)[0];
  assert.equal(rowB.receipt, "absent");
  assert.equal(rowB.relation, "NO_RECEIPT");
  // (c) 영수증 파일이 깨져 있다.
  const c = singleWorld();
  mkdirSync(join(c.dir, ".harness", "receipts"), { recursive: true });
  writeFileSync(
    join(c.dir, ".harness", "receipts", "review-receipt-r1.json"),
    "{ not json",
    "utf8",
  );
  assert.equal(runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: c.dir }).exit, 0);
  const rowC = readProvenance(c.dir)[0];
  assert.equal(rowC.receipt, "unreadable");
  assert.equal(rowC.receipt_fingerprint_8, null);
  assert.equal(rowC.relation, "NO_RECEIPT");
  assert.equal(rowC.reason, "RECEIPT_UNREADABLE");
});

// ---- 칸 4 · 5: 공유 캐시 경유 + 캐시 옆 파일 ---------------------------------

// 검토 워크트리에서 승인 통과(→ 공유 캐시 + 옆 파일) 후, 재작업 워크트리에서 같은 코드 상태로
// 캐시 경유 통과. 영수증은 검토 워크트리 폴더와 공유 뿌리 폴더에 같은 합성본을 둔다.
function sharedCacheWorld({ withMainReceipt }) {
  const mainDir = scratch("main-");
  initRepo(mainDir);
  const reviewWt = addLinkedWorktree(mainDir, "review");
  const codeWt = addLinkedWorktree(mainDir, "code");
  stageFeature(reviewWt);
  const text = writeReview(reviewWt);
  const fp = sha256Hex(text);
  writeReceipt(join(reviewWt, ".harness"), {
    label: REVIEW_LABEL,
    resultFingerprint: fp,
  });
  if (withMainReceipt) {
    writeReceipt(join(mainDir, ".harness"), {
      label: REVIEW_LABEL,
      resultFingerprint: fp,
    });
  }
  const reviewRun = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: reviewWt });
  stageFeature(codeWt);
  return { mainDir, reviewWt, codeWt, text, fp, reviewRun };
}

test("공유 캐시 경유 통과에서도 줄이 남는다: 검토 워크트리 승인(local) 줄 + 재작업 워크트리 캐시 경유(shared-cache) 줄 · 원본 sha 로 대조", () => {
  const w = sharedCacheWorld({ withMainReceipt: true });
  assert.equal(w.reviewRun.exit, 0, `검토 쪽 통과: ${w.reviewRun.stderr}`);
  const reworkRun = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w.codeWt });
  assert.equal(
    reworkRun.exit,
    0,
    `캐시 경유 통과(stderr: ${reworkRun.stderr.slice(0, 300)})`,
  );
  const rows = readProvenance(w.mainDir);
  assert.equal(rows.length, 2, "승인 통과 2건 = 줄 2(공유 뿌리 한 파일)");
  assertShape(rows[0]);
  assertShape(rows[1]);
  assert.equal(rows[0].review_path_kind, "local");
  assert.equal(rows[0].relation, "MATCH");
  const want8 = w.fp.slice(0, 8);
  assert.equal(rows[1].review_path_kind, "shared-cache");
  assert.equal(
    rows[1].review_sha256_8,
    want8,
    "캐시 경유는 캐시 본문이 아니라 옆 파일의 원본 sha256 으로 대조한다",
  );
  assert.equal(rows[1].receipt, "found");
  assert.equal(rows[1].relation, "MATCH");
  // 공유 뿌리에 영수증이 없으면 캐시 경유 줄은 NO_RECEIPT 로 남는다(통과는 그대로).
  const w2 = sharedCacheWorld({ withMainReceipt: false });
  assert.equal(
    runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w2.codeWt }).exit,
    0,
  );
  const rows2 = readProvenance(w2.mainDir);
  assert.equal(rows2.length, 2);
  assert.equal(rows2[1].review_path_kind, "shared-cache");
  assert.equal(rows2[1].review_sha256_8, w2.fp.slice(0, 8));
  assert.equal(rows2[1].receipt, "absent");
  assert.equal(rows2[1].relation, "NO_RECEIPT");
});

test("캐시 옆 파일: <id>.sha256.json = { source_sha256, source_path_kind, at } · <id>.md 바이트는 손으로 정한 값 그대로", () => {
  const w = sharedCacheWorld({ withMainReceipt: false });
  assert.equal(w.reviewRun.exit, 0, `검토 쪽 통과: ${w.reviewRun.stderr}`);
  const cacheDir = join(w.mainDir, ".harness", "approved-reviews");
  const side = JSON.parse(
    readFileSync(join(cacheDir, `${ISSUE}.sha256.json`), "utf8"),
  );
  assert.deepEqual(Object.keys(side).sort(), [
    "at",
    "source_path_kind",
    "source_sha256",
  ]);
  assert.equal(
    side.source_sha256,
    sha256Hex(w.text),
    "원본 review.md 의 sha256",
  );
  assert.equal(side.source_path_kind, "local");
  assert.match(side.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  // 캐시 본문 = 원문 끝 공백 제거 + 빈 줄 + (결속 사이드카 없음 → 빈 문자열). 손으로 정한 값.
  const wantBody = `${w.text.replace(/\s+$/, "")}\n\n`;
  assert.equal(
    readFileSync(join(cacheDir, `${ISSUE}.md`), "utf8"),
    wantBody,
    "캐시 본문 바이트 무변",
  );
});

// ---- 칸 6: 통과/거부 무변 ---------------------------------------------------

// base 에서 손으로 확인한 (종료 코드 · 표준 오류 조각 · 그림자 줄 수) 표. 줄 수는 «새 줄» 이므로
// base 에는 없던 값이다(통과 6번만 1).
const CASES = [
  {
    name: "승인(role: REVIEW · 결속 일치) 통과",
    build: () => singleWorld({ receiptOf: sha256Hex }),
    subject: COMMIT_SUBJECT,
    exit: 0,
    stderrHas: null,
    lines: 1,
  },
  {
    name: "HYK 태그 없는 커밋 통과(검토 읽지 않음)",
    build: () => singleWorld({ receiptOf: sha256Hex }),
    subject: "chore: no issue tag here",
    exit: 0,
    stderrHas: null,
    lines: 0,
  },
  {
    name: "skip-review 트레일러 통과(검토 읽지 않음)",
    build: () => singleWorld({ receiptOf: sha256Hex }),
    subject: COMMIT_SUBJECT,
    trailer: "skip-review: synthetic reason for the shadow table",
    exit: 0,
    stderrHas: null,
    lines: 0,
  },
  {
    name: "review.md 없음 -> 거부",
    build: () => {
      const dir = scratch("none-");
      initRepo(dir);
      return { dir };
    },
    subject: COMMIT_SUBJECT,
    exit: 1,
    stderrHas: "review file not found",
    lines: 0,
  },
  {
    name: "verdict: rejected -> 거부",
    build: () => {
      const dir = scratch("rej-");
      initRepo(dir);
      stageFeature(dir);
      writeReview(dir, { verdict: "rejected" });
      return { dir };
    },
    subject: COMMIT_SUBJECT,
    exit: 1,
    stderrHas: "review not approved",
    lines: 0,
  },
  {
    name: "role: REVIEW 줄 없음(CODER 자기 승인) -> 거부",
    build: () => singleWorld({ role: "CODER-CLAUDE" }),
    subject: COMMIT_SUBJECT,
    exit: 1,
    stderrHas: "text check only",
    lines: 0,
  },
  {
    name: "승인 뒤 코드가 바뀜(결속 불일치) -> 거부 · 그림자 줄 0(통과하지 않았다)",
    build: () => {
      const w = singleWorld({ receiptOf: sha256Hex });
      stageFeature(w.dir, "CHANGED AFTER REVIEW\n");
      return w;
    },
    subject: COMMIT_SUBJECT,
    exit: 1,
    stderrHas: null,
    lines: 0,
  },
];

for (const c of CASES) {
  test(`통과/거부 무변: ${c.name} -> 종료 ${c.exit} · 그림자 줄 ${c.lines}`, () => {
    const w = c.build();
    const run = runGate(writeCommitMsg(c.subject, c.trailer), { cwd: w.dir });
    assert.equal(run.exit, c.exit, `종료(stderr: ${run.stderr.slice(0, 300)})`);
    if (c.stderrHas) assert.ok(run.stderr.includes(c.stderrHas), run.stderr);
    assert.equal(readProvenance(w.dir).length, c.lines, "그림자 줄 수");
  });
}

// ---- 칸 7: 새 문구 ----------------------------------------------------------

test("새 문구: role 줄 없는 거부 사유는 «글자 검사» 문구이고 옛 «self-certification blocked» 는 없다(이슈 번호 목록 유지)", () => {
  const w = singleWorld({ role: "CODER-CLAUDE" });
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w.dir });
  assert.equal(run.exit, 1);
  assert.ok(
    run.stderr.includes(
      `review evidence for ${ISSUE} has no \`role: REVIEW\` line (text check only -- not an identity check)`,
    ),
    run.stderr,
  );
  assert.ok(!/self-certification blocked/.test(run.stderr));
  assert.ok(!/independent reviewer/.test(run.stderr));
});

// ---- 칸 8: 그림자 쓰기 실패 -------------------------------------------------

test("그림자 쓰기 실패(줄 파일 자리가 폴더): 커밋은 통과(종료 0) + 표준 오류에 «approval-provenance: failed to record» 1줄(조용히 삼키지 않는다)", () => {
  const w = singleWorld({ receiptOf: sha256Hex });
  mkdirSync(join(w.dir, ".harness", "approval-provenance.jsonl"), {
    recursive: true,
  });
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: w.dir });
  assert.equal(run.exit, 0, `쓰기 실패는 커밋을 막지 않는다: ${run.stderr}`);
  const lines = run.stderr
    .split(/\r?\n/)
    .filter((l) => l.startsWith("approval-provenance: failed to record"));
  assert.equal(lines.length, 1, `실패 안내 1줄(stderr: ${run.stderr})`);
  assert.ok(lines[0].includes("commit NOT blocked"));
});

test("캐시 옆 파일 쓰기 실패(옆 파일 자리가 폴더): 캐시 본문 · 통과는 그대로 + 표준 오류 1줄", () => {
  const mainDir = scratch("main-");
  initRepo(mainDir);
  const reviewWt = addLinkedWorktree(mainDir, "review");
  stageFeature(reviewWt);
  const text = writeReview(reviewWt);
  mkdirSync(
    join(mainDir, ".harness", "approved-reviews", `${ISSUE}.sha256.json`),
    {
      recursive: true,
    },
  );
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), { cwd: reviewWt });
  assert.equal(run.exit, 0, `옆 파일 실패는 커밋을 막지 않는다: ${run.stderr}`);
  const lines = run.stderr
    .split(/\r?\n/)
    .filter((l) =>
      l.startsWith("approval-provenance: failed to write cache sidecar"),
    );
  assert.equal(lines.length, 1, `실패 안내 1줄(stderr: ${run.stderr})`);
  assert.equal(
    readFileSync(
      join(mainDir, ".harness", "approved-reviews", `${ISSUE}.md`),
      "utf8",
    ),
    `${text.replace(/\s+$/, "")}\n\n`,
    "캐시 본문은 옆 파일 실패와 무관하게 쓰인다",
  );
});

// ---- 칸 9: TZ=UTC 자식 ------------------------------------------------------

test("TZ=UTC 자식: 시간대를 UTC 로 둔 자식의 승인 통과도 같은 relation 을 남긴다(at 은 ISO Z · 로컬 시각 단언 0)", () => {
  const w = singleWorld({ receiptOf: sha256Hex });
  const run = runGate(writeCommitMsg(COMMIT_SUBJECT), {
    cwd: w.dir,
    tz: "UTC",
  });
  assert.equal(run.exit, 0, run.stderr);
  const rows = readProvenance(w.dir);
  assert.equal(rows.length, 1);
  assertShape(rows[0]);
  assert.equal(rows[0].relation, "MATCH");
});
