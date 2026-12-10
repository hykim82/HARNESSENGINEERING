// HYK-415 (canonical-sync-1/2): tests for the "does a control-room patch
// document ship with EVERY registered fingerprint copy kept in sync?"
// axis. See control-room-patch-canonical-sync.mjs's module header for the
// incident this exists to catch (1R: canonical.json alone; 2R: canonical.json
// was found to not be the only checked-in copy -- FIXED_FUNCTION_TEXT and a
// dedicated snapshot fixture also encode the same body and also drifted).
//
// Groups:
// 1. Synthetic unit tests (in-memory fixtures, no real docs/) covering
//    every REASON branch, including multi-copy sync/unsync.
// 2. Integration tests against the REAL repo state (docs, registry,
//    mention baseline) -- the acceptance check for this round's actual
//    fixes.
// 3. Required "되돌림 변이" (revert mutation) -- per-copy, not just once:
//    each of the 4 registered copies is independently reverted (in-memory
//    override for that ONE copy's getHash, the other 3 copies still
//    resolve against their REAL current file contents) and the axis must
//    go RED specifically naming that copy. A test that only ever reverts
//    canonical.json and calls it done would be exactly the "한 사본만
//    검사하고 나머지는 있다고 치는" gap this round was told to close.
// 4. Mention-registry ratchet (2R, §1-2 "미열거의 기본값은 위험" for the
//    registry itself): an unregistered file mentioning the pinned function
//    must be RED.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import {
  REASON,
  resolveDocSourcePaths,
  judgeDocAgainstPinnedFunction,
  checkControlRoomPatchCanonicalSync,
  checkMentionRegistry,
  PINNED_FUNCTION_REGISTRY,
  MENTION_BASELINE,
  EXEMPTIONS,
} from "./control-room-patch-canonical-sync.mjs";
import { applyControlRoomPatch } from "./control-room-patch-apply.mjs";
import { extractAllFunctionBodies } from "./seat-proof-wrapper-shape.mjs";
import { FIXED_FUNCTION_TEXT } from "./seat-proof-wrapper-fixtures.mjs";

const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const FN = "Invoke-SeatProofGate";
function scriptWith(bodyLine) {
  return [
    "function Other() { return 1 }",
    "",
    `function ${FN}([string]$dispatchId) {`,
    `  ${bodyLine}`,
    "  return $gateExit",
    "}",
    "",
  ].join("\n");
}

const BASE_SOURCE = scriptWith("Write-Host 'base'");

function unitBlock(id, mode, anchor, content) {
  return [
    "```control-room-patch-unit",
    `id: ${id}`,
    `mode: ${mode}`,
    "@@ANCHOR@@",
    anchor,
    "@@CONTENT@@",
    content,
    "@@END@@",
    "```",
  ].join("\n");
}

function fakeReadFile(map) {
  return (p) => {
    if (!(p in map)) throw new Error(`fakeReadFile: no fixture for ${p}`);
    return map[p];
  };
}

function fakeFileExists(map) {
  return (p) => p in map;
}

// A synthetic registry entry with N synthetic copies, all resolving to a
// FIXED hash by default (`goodHash`) -- individual tests override exactly
// one copy's getHash to prove it independently gates the verdict.
function syntheticEntry(goodHash, overrides = {}) {
  return {
    functionName: FN,
    extractBodies: extractAllFunctionBodies,
    copies: ["copyA", "copyB", "copyC"].map((id) => ({
      id,
      getHash: overrides[id] ?? (() => goodHash),
    })),
  };
}

async function appliedHashOf(doc, source) {
  const applied = applyControlRoomPatch(doc, source);
  assert.equal(applied.ok, true);
  const bodies = extractAllFunctionBodies(
    applied.result.replace(/\r\n/g, "\n"),
  );
  return createHash("sha256")
    .update(bodies[bodies.length - 1], "utf8")
    .digest("hex");
}

const TOUCHING_DOC = [
  `touches ${FN}`,
  `--source scripts/check/fixtures/fake-source.ps1.txt`,
  "",
  unitBlock(
    "u1",
    "insert_after",
    "Write-Host 'base'",
    "Write-Host 'base'\n  Write-Host 'added'",
  ),
].join("\n");
const FAKE_SOURCE_PATH = join(
  repoRoot,
  "scripts/check/fixtures/fake-source.ps1.txt",
);

// ---------------------------------------------------------------------
// Group 1: synthetic unit tests
// ---------------------------------------------------------------------

test("resolveDocSourcePaths: placeholder <원본>, live D:\\ path, and missing files are all excluded", () => {
  const doc = [
    "--source <원본 사본>",
    '--source "D:\\문서관리\\하네스-관제실\\dispatch-worker.ps1"',
    "--source scripts/check/fixtures/control-room-dispatch-worker-2026-09-01-hyk271-wire-before.ps1.txt",
    "--source scripts/check/fixtures/does-not-exist-anywhere.ps1.txt",
  ].join("\n");
  const resolved = resolveDocSourcePaths(doc, repoRoot);
  assert.equal(resolved.length, 1);
  assert.match(resolved[0], /hyk271-wire-before\.ps1\.txt$/);
});

test("judgeDocAgainstPinnedFunction: doc never mentions the function name -> OK_NOT_APPLICABLE, no I/O attempted", async () => {
  const doc = "this document is about something else entirely";
  const result = await judgeDocAgainstPinnedFunction(
    doc,
    "docs/control-room-patches/fake.md",
    syntheticEntry("whatever"),
    { repoRoot, readFile: fakeReadFile({}) },
  );
  assert.equal(result.reasonCode, REASON.OK_NOT_APPLICABLE);
});

test("judgeDocAgainstPinnedFunction: mentions the function, zero resolvable --source -> SOURCE_UNRESOLVED (fail-closed, not skipped)", async () => {
  const doc = `mentions ${FN} but names no real fixture: --source <원본>`;
  const result = await judgeDocAgainstPinnedFunction(
    doc,
    "docs/control-room-patches/fake.md",
    syntheticEntry("whatever"),
    { repoRoot, readFile: fakeReadFile({}) },
  );
  assert.equal(result.reasonCode, REASON.SOURCE_UNRESOLVED);
});

test("judgeDocAgainstPinnedFunction: mentions the function, TWO resolvable --source fixtures -> SOURCE_UNRESOLVED (ambiguous, fail-closed)", async () => {
  const doc = [
    `mentions ${FN}`,
    "--source scripts/check/fixtures/control-room-dispatch-worker-2026-09-01-hyk271-wire-before.ps1.txt",
    "--source scripts/check/fixtures/control-room-dispatch-worker-2026-09-01-hyk271-wire-applied.ps1.txt",
  ].join("\n");
  const result = await judgeDocAgainstPinnedFunction(
    doc,
    "docs/control-room-patches/fake.md",
    syntheticEntry("whatever"),
    { repoRoot, readFile: fakeReadFile({}) },
  );
  assert.equal(result.reasonCode, REASON.SOURCE_UNRESOLVED);
});

test("judgeDocAgainstPinnedFunction: source resolves, patch touches the function, ALL copies stale -> CANONICAL_NOT_SYNCED (RED), detail names every unsynced copy", async () => {
  const result = await judgeDocAgainstPinnedFunction(
    TOUCHING_DOC,
    "docs/control-room-patches/fake.md",
    syntheticEntry("stale-value-that-does-not-match-anything"),
    {
      repoRoot,
      readFile: fakeReadFile({ [FAKE_SOURCE_PATH]: BASE_SOURCE }),
      fileExists: fakeFileExists({ [FAKE_SOURCE_PATH]: true }),
    },
  );
  assert.equal(result.reasonCode, REASON.CANONICAL_NOT_SYNCED);
  assert.match(result.detail, /copyA/);
  assert.match(result.detail, /copyB/);
  assert.match(result.detail, /copyC/);
  assert.match(result.detail, /3\/3/);
});

test("judgeDocAgainstPinnedFunction: source resolves, patch touches the function, ALL copies synced -> OK_SYNCED", async () => {
  const expected = await appliedHashOf(TOUCHING_DOC, BASE_SOURCE);
  const result = await judgeDocAgainstPinnedFunction(
    TOUCHING_DOC,
    "docs/control-room-patches/fake.md",
    syntheticEntry(expected),
    {
      repoRoot,
      readFile: fakeReadFile({ [FAKE_SOURCE_PATH]: BASE_SOURCE }),
      fileExists: fakeFileExists({ [FAKE_SOURCE_PATH]: true }),
    },
  );
  assert.equal(result.reasonCode, REASON.OK_SYNCED);
});

test("judgeDocAgainstPinnedFunction: exactly ONE of three copies stale (others synced) -> still CANONICAL_NOT_SYNCED, detail names ONLY the stale one (1/3)", async () => {
  const expected = await appliedHashOf(TOUCHING_DOC, BASE_SOURCE);
  const entry = syntheticEntry(expected, {
    copyB: () => "deliberately-stale-copyB-only",
  });
  const result = await judgeDocAgainstPinnedFunction(
    TOUCHING_DOC,
    "docs/control-room-patches/fake.md",
    entry,
    {
      repoRoot,
      readFile: fakeReadFile({ [FAKE_SOURCE_PATH]: BASE_SOURCE }),
      fileExists: fakeFileExists({ [FAKE_SOURCE_PATH]: true }),
    },
  );
  assert.equal(result.reasonCode, REASON.CANONICAL_NOT_SYNCED);
  assert.match(result.detail, /1\/3/);
  assert.match(result.detail, /copyB/);
  assert.doesNotMatch(result.detail, /copyA \(/); // copyA not listed as unsynced
  assert.doesNotMatch(result.detail, /copyC \(/);
});

test("judgeDocAgainstPinnedFunction: source resolves, patch does NOT touch the pinned function's body -> OK_UNCHANGED regardless of copy values", async () => {
  const doc = [
    `mentions ${FN} in prose only`,
    `--source scripts/check/fixtures/fake-source.ps1.txt`,
    "",
    unitBlock(
      "u1",
      "insert_after",
      "function Other() { return 1 }",
      "\nfunction Unrelated() { return 2 }",
    ),
  ].join("\n");
  const result = await judgeDocAgainstPinnedFunction(
    doc,
    "docs/control-room-patches/fake.md",
    syntheticEntry("does-not-matter-here"),
    {
      repoRoot,
      readFile: fakeReadFile({ [FAKE_SOURCE_PATH]: BASE_SOURCE }),
      fileExists: fakeFileExists({ [FAKE_SOURCE_PATH]: true }),
    },
  );
  assert.equal(result.reasonCode, REASON.OK_UNCHANGED);
});

test("judgeDocAgainstPinnedFunction: source resolves but patch is malformed -> PATCH_APPLY_FAILED (RED, never silently OK)", async () => {
  const doc = [
    `touches ${FN}`,
    `--source scripts/check/fixtures/fake-source.ps1.txt`,
    "",
    "```control-room-patch-unit",
    "id: broken",
    "mode: insert_after",
    "@@ANCHOR@@",
    "text that does not exist in source at all",
    "@@CONTENT@@",
    "whatever",
    "@@END@@",
    "```",
  ].join("\n");
  const result = await judgeDocAgainstPinnedFunction(
    doc,
    "docs/control-room-patches/fake.md",
    syntheticEntry("irrelevant"),
    {
      repoRoot,
      readFile: fakeReadFile({ [FAKE_SOURCE_PATH]: BASE_SOURCE }),
      fileExists: fakeFileExists({ [FAKE_SOURCE_PATH]: true }),
    },
  );
  assert.equal(result.reasonCode, REASON.PATCH_APPLY_FAILED);
});

test("EXEMPTIONS validation: a reason-less exemption entry throws at check time (fail-closed default cannot be silently escaped)", async () => {
  const mod = await import("./control-room-patch-canonical-sync.mjs");
  await assert.rejects(
    mod.checkControlRoomPatchCanonicalSync({
      repoRoot,
      exemptions: [{ doc: "x.md", functionName: FN, reason: "" }],
      readdir: () => [],
    }),
    /non-empty reason/,
  );
});

test("checkMentionRegistry validation: a reason-less MENTION_BASELINE reference entry throws (fail-closed)", () => {
  assert.throws(() => {
    checkMentionRegistry({
      repoRoot,
      baseline: [{ relPath: "x.mjs", role: "reference", reason: "" }],
      listTrackedFiles: () => ["x.mjs"],
      readFile: () => "no mention here",
    });
  }, /reference.*no reason|no reason/i);
});

// ---------------------------------------------------------------------
// Group 2: integration tests against the REAL repo state.
// ---------------------------------------------------------------------

test("REAL repo: every docs/control-room-patches/*.md that mentions Invoke-SeatProofGate has ALL registered copies synced (0 CANONICAL_NOT_SYNCED)", async () => {
  const result = await checkControlRoomPatchCanonicalSync({ repoRoot });
  const notSynced = result.findings.filter(
    (f) => f.reasonCode === REASON.CANONICAL_NOT_SYNCED,
  );
  assert.deepEqual(
    notSynced,
    [],
    `expected 0 CANONICAL_NOT_SYNCED findings, got: ${JSON.stringify(notSynced, null, 2)}`,
  );
  assert.equal(result.ok, true);
  const checkedRealDocs = result.findings.filter(
    (f) =>
      f.reasonCode !== REASON.OK_NOT_APPLICABLE &&
      f.functionName !== "(mention-registry)",
  );
  // HYK-422-dispatch-run-boundary.md (a patch doc for a DIFFERENT function,
  // Invoke-Dispatch) mentions Invoke-SeatProofGate only in its own §모양
  // 고정 scope-investigation prose -- that mention makes it a 3rd doc this
  // sweep judges (resolves OK_UNCHANGED, see control-room-patch-apply-
  // hyk422-canonical-scope.test.mjs), alongside the pre-existing
  // HYK-271-wire-modal-check.md and HYK-327-wire-two-checkers.md.
  assert.equal(checkedRealDocs.length, 3);
});

test("REAL repo: mention registry has 0 UNREGISTERED_MENTION findings (every git-tracked file naming Invoke-SeatProofGate is classified)", () => {
  const result = checkMentionRegistry({ repoRoot });
  assert.deepEqual(
    result.findings,
    [],
    `expected 0 unregistered mentions, got: ${JSON.stringify(result.findings, null, 2)}`,
  );
  assert.equal(result.ok, true);
});

test("REAL repo: MENTION_BASELINE's \"copy\" entries exactly match PINNED_FUNCTION_REGISTRY's registered copy paths (no drift either direction)", () => {
  const baselineCopyPaths = new Set(
    MENTION_BASELINE.filter((e) => e.role === "copy").map((e) => e.relPath),
  );
  const registryCopyPaths = new Set(
    PINNED_FUNCTION_REGISTRY.flatMap((entry) =>
      entry.copies.map((c) => c.relPath),
    ),
  );
  assert.deepEqual(
    [...baselineCopyPaths].sort(),
    [...registryCopyPaths].sort(),
  );
});

// ---------------------------------------------------------------------
// Group 3: required revert mutation, PER COPY (2R §1-2) -- each of the 4
// registered copies is independently proven load-bearing: override ONLY
// that copy's getHash to a stale value while the other 3 resolve against
// their REAL current on-disk contents (via the real ctx.readFile/
// importModule), and confirm HYK-271-wire-modal-check.md flips to
// CANONICAL_NOT_SYNCED, naming exactly that one copy. No file on disk is
// ever written in this group -- only in-memory entry overrides -- so
// there is no restoration step and no git-status risk from these tests.
//
// HYK-507-canonical-fp-2 (판정 1258 3-2 · 정본 승계): the pinned fingerprint
// moved to 64e900c5 (HOLD :604 / :640 applied) and the HYK-271 doc is now an
// EXEMPTION (applied result 910dfbcd = the pre-HOLD body). This group keeps
// its MEANING by running in the "old world" -- the old 910dfbcd canonical is
// pinned by hand in an injected canonical.json text (readFile override) and
// the sweep runs with `exemptions: []` -- so the same four copies are still
// each shown load-bearing against the same doc. The new world is covered by
// Group 5 below.
// ---------------------------------------------------------------------

const REAL_DOC_TEXT = readFileSync(
  join(repoRoot, "docs/control-room-patches/HYK-271-wire-modal-check.md"),
  "utf8",
);
const STALE_SHA256_BEFORE_1R =
  "71d1f630029037d6aad5b991b07a520a1ac18b55bf8cb9f104ae0dc15de065ae";
// Hand-typed pins (never computed by the code under test).
const OLD_CANONICAL_SHA256 =
  "910dfbcd0527f74b29b508981bfcd982afbc67153da86abb02043b036f007156";
const NEW_CANONICAL_SHA256 =
  "64e900c56547bc5540177e030edc20b689d25583913e1e678687507b7c46f76e";
const CANONICAL_REL = "scripts/check/seat-proof-wrapper-canonical.json";
const HYK271_DOC_REL = "docs/control-room-patches/HYK-271-wire-modal-check.md";
const HOLD_DOC_REL =
  "docs/control-room-patches/HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md";
const NEW_FIXTURE_REL =
  "scripts/check/fixtures/control-room-dispatch-worker-2026-12-07-hyk507-hold-applied.ps1.txt";
// HYK-402-seat-bind-s3-2: S3 표지 뒤 차단 패치(편집이 지문 래퍼 함수 «밖»)를 12-07 사본에 적용한 고정 사본.
const S3_ENFORCE_FIXTURE_REL =
  "scripts/check/fixtures/control-room-dispatch-worker-2026-12-09-hyk402-s3-enforce-applied.ps1.txt";
const OLD_HYK271_FIXTURE_REL =
  "scripts/check/fixtures/control-room-dispatch-worker-2026-09-01-hyk271-wire-applied.ps1.txt";
const OLD_HYK327_FIXTURE_REL =
  "scripts/check/fixtures/dispatch-worker-snapshot-2026-08-20-hyk327-applied-hyk271-synced.ps1.txt";

// The old canonical, pinned as the temp-json text the old world reads.
const OLD_CANONICAL_JSON_TEXT = JSON.stringify({
  functionName: FN,
  sha256: OLD_CANONICAL_SHA256,
});

function fingerprintOfText(text) {
  const bodies = extractAllFunctionBodies((text ?? "").replace(/\r\n/g, "\n"));
  if (bodies.length === 0) return null;
  return createHash("sha256")
    .update(bodies[bodies.length - 1], "utf8")
    .digest("hex");
}

// readFile that serves the OLD canonical.json text for the canonical path and
// the real bytes for everything else (source fixtures, repo fixtures).
function readFileWithOldCanonical(p) {
  if (p === join(repoRoot, CANONICAL_REL)) return OLD_CANONICAL_JSON_TEXT;
  return readFileSync(p, "utf8");
}

function fixtureTextCopy(relPath) {
  return {
    id: relPath,
    relPath,
    getHash: (ctx) => {
      try {
        return fingerprintOfText(ctx.readFile(join(ctx.repoRoot, relPath)));
      } catch {
        return null;
      }
    },
  };
}

// The four copies the registry held before this round (ids unchanged), all
// reading the 910dfbcd world: canonical.json (via the injected old json),
// FIXED_FUNCTION_TEXT (unchanged bytes), and the two 910dfbcd fixtures
// (unchanged bytes).
const REAL_CANONICAL_COPY = PINNED_FUNCTION_REGISTRY[0].copies.find(
  (c) => c.id === "scripts/check/seat-proof-wrapper-canonical.json:sha256",
);
const OLD_WORLD_COPIES = [
  REAL_CANONICAL_COPY,
  {
    id: "scripts/check/seat-proof-wrapper-fixtures.mjs:FIXED_FUNCTION_TEXT",
    relPath: "scripts/check/seat-proof-wrapper-fixtures.mjs",
    getHash: () => fingerprintOfText(FIXED_FUNCTION_TEXT),
  },
  fixtureTextCopy(OLD_HYK271_FIXTURE_REL),
  fixtureTextCopy(OLD_HYK327_FIXTURE_REL),
];

function oldWorldEntryWithOneCopyStale(staleCopyId) {
  const real = PINNED_FUNCTION_REGISTRY[0];
  return {
    ...real,
    copies: OLD_WORLD_COPIES.map((c) =>
      c.id === staleCopyId
        ? { ...c, getHash: () => STALE_SHA256_BEFORE_1R }
        : c,
    ),
  };
}

function judgeHyk271InOldWorld(entry) {
  return judgeDocAgainstPinnedFunction(REAL_DOC_TEXT, HYK271_DOC_REL, entry, {
    repoRoot,
    readFile: readFileWithOldCanonical,
    exemptions: [],
  });
}

for (const copy of OLD_WORLD_COPIES) {
  test(`MUTATION (되돌림 변이, 사본별): reverting ONLY "${copy.id}" to the pre-1R stale value makes HYK-271-wire-modal-check.md RED, naming that copy`, async () => {
    const entry = oldWorldEntryWithOneCopyStale(copy.id);
    const result = await judgeHyk271InOldWorld(entry);
    assert.equal(
      result.reasonCode,
      REASON.CANONICAL_NOT_SYNCED,
      `reverting only ${copy.id} must independently trip RED -- if this passes, the other copies are silently doing all the work and this one isn't load-bearing`,
    );
    assert.match(result.detail, /1\/4/);
    assert.ok(
      result.detail.includes(copy.id),
      `detail should name the specific stale copy (${copy.id}): ${result.detail}`,
    );
  });
}

test("MUTATION sanity: with NO copy reverted (old world: old canonical pinned in an injected json, exemptions: [], real files), the same real doc is OK_SYNCED -- proves the per-copy mutations above are each a real flip, not a permanently-red fixture", async () => {
  const entry = { ...PINNED_FUNCTION_REGISTRY[0], copies: OLD_WORLD_COPIES };
  const result = await judgeHyk271InOldWorld(entry);
  assert.equal(result.reasonCode, REASON.OK_SYNCED);
});

// ---------------------------------------------------------------------
// Group 4: mention-registry ratchet mutation -- an unregistered file that
// mentions the pinned function must be caught, not silently ignored.
// ---------------------------------------------------------------------

test("MUTATION: checkMentionRegistry flags a file mentioning Invoke-SeatProofGate that ISN'T in MENTION_BASELINE", () => {
  const result = checkMentionRegistry({
    repoRoot,
    listTrackedFiles: () => ["some/new/unregistered-file.mjs"],
    readFile: () => `// this file quotes Invoke-SeatProofGate somewhere`,
  });
  assert.equal(result.ok, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].reasonCode, REASON.UNREGISTERED_MENTION);
  assert.equal(result.findings[0].relPath, "some/new/unregistered-file.mjs");
});

test('MUTATION: checkMentionRegistry flags a baseline "copy" entry that no longer has a matching PINNED_FUNCTION_REGISTRY copy (registry/baseline drift)', () => {
  const result = checkMentionRegistry({
    repoRoot,
    registry: [{ functionName: FN, copies: [] }], // no copies registered at all
    baseline: [
      {
        relPath: "scripts/check/seat-proof-wrapper-canonical.json",
        role: "copy",
      },
    ],
    listTrackedFiles: () => ["scripts/check/seat-proof-wrapper-canonical.json"],
    readFile: () => `mentions ${FN}`,
  });
  assert.equal(result.ok, false);
  assert.equal(result.findings[0].reasonCode, REASON.UNREGISTERED_MENTION);
});

// ---------------------------------------------------------------------
// Group 5 (HYK-507-canonical-fp-2 · 판정 1258 3-1 · 3-3): the NEW world --
// pinned fingerprint 64e900c5 (HOLD :604 / :640 applied), registry copies =
// canonical.json + the HOLD-applied fixture, ONE exemption (the HYK-271 doc).
//
// 보상 칸 (3-3): with the HYK-271 doc exempt, NO patch doc compares the
// registered copies against canonical.json any more (the HOLD doc names the
// function only as `Invoke-Seat…Gate`, so it is OK_NOT_APPLICABLE). The
// mutation V1 -- ONE registered copy back at the old value -- therefore does
// not turn the doc sweep red by itself; the cell below is the one that does:
// it pins EVERY registered copy to the hand-typed new hex.
// ---------------------------------------------------------------------

function realCtx() {
  return {
    repoRoot,
    readFile: (p) => readFileSync(p, "utf8"),
    importModule: (p) => import(pathToFileURL(p).href),
  };
}

// Registered copies whose current hash is not the hand-typed new pin.
async function copiesNotAtNewPin(entry, ctx) {
  const bad = [];
  for (const c of entry.copies) {
    const hash = await c.getHash(ctx);
    if (hash !== NEW_CANONICAL_SHA256) bad.push({ id: c.id, hash });
  }
  return bad;
}

test("EXEMPTIONS(판정 1258 3-1): 정확히 1줄 · HYK-271 문서 · 새 키 0 · 사유가 후계 문서(HYK-507 HOLD)와 판정 1258 을 이름으로 적는다", () => {
  assert.equal(EXEMPTIONS.length, 1);
  const [e] = EXEMPTIONS;
  assert.equal(e.doc, HYK271_DOC_REL);
  assert.equal(e.functionName, FN);
  assert.deepEqual(Object.keys(e).sort(), ["doc", "functionName", "reason"]);
  assert.match(e.reason, /910dfbcd/);
  assert.ok(e.reason.includes(HOLD_DOC_REL));
  assert.match(e.reason, /1258/);
});

test("신정본: 면제를 빼면 HYK-271 문서는 등록 사본 전부(3/3)에서 CANONICAL_NOT_SYNCED(적용 결과 910dfbcd ≠ 64e900c5) · 면제를 두면 OK_EXEMPT 이고 사유가 후계 문서를 가리킨다", async () => {
  const bare = await judgeDocAgainstPinnedFunction(
    REAL_DOC_TEXT,
    HYK271_DOC_REL,
    PINNED_FUNCTION_REGISTRY[0],
    { repoRoot, exemptions: [] },
  );
  assert.equal(bare.reasonCode, REASON.CANONICAL_NOT_SYNCED);
  assert.match(bare.detail, /3\/3/);
  assert.ok(bare.detail.includes(S3_ENFORCE_FIXTURE_REL));
  assert.ok(bare.detail.includes(`after=${OLD_CANONICAL_SHA256}`));
  assert.ok(bare.detail.includes(NEW_CANONICAL_SHA256));

  const exempt = await judgeDocAgainstPinnedFunction(
    REAL_DOC_TEXT,
    HYK271_DOC_REL,
    PINNED_FUNCTION_REGISTRY[0],
    { repoRoot },
  );
  assert.equal(exempt.reasonCode, REASON.OK_EXEMPT);
  assert.ok(exempt.detail.includes(HOLD_DOC_REL));
});

test("보상 칸(판정 1258 3-3 · V1): 등록 사본은 정확히 3개(canonical.json · HOLD 적용 고정 사본 · S3 표지 뒤 차단 적용 고정 사본)이고 전부의 지문 = canonical.json sha256 = 손으로 적은 64e900c5", async () => {
  const entry = PINNED_FUNCTION_REGISTRY[0];
  assert.deepEqual(
    entry.copies.map((c) => c.id),
    [
      "scripts/check/seat-proof-wrapper-canonical.json:sha256",
      NEW_FIXTURE_REL,
      S3_ENFORCE_FIXTURE_REL,
    ],
  );
  assert.equal(
    JSON.parse(readFileSync(join(repoRoot, CANONICAL_REL), "utf8")).sha256,
    NEW_CANONICAL_SHA256,
  );
  assert.deepEqual(await copiesNotAtNewPin(entry, realCtx()), []);
});

for (const copy of PINNED_FUNCTION_REGISTRY[0].copies) {
  test(`보상 칸 변이(사본별, 메모리): "${copy.id}" 만 옛 값(910dfbcd)으로 되돌리면 보상 칸의 대조가 그 사본 하나를 이름으로 가리킨다 -- 대조가 공회전이 아님`, async () => {
    const real = PINNED_FUNCTION_REGISTRY[0];
    const entry = {
      ...real,
      copies: real.copies.map((c) =>
        c.id === copy.id ? { ...c, getHash: () => OLD_CANONICAL_SHA256 } : c,
      ),
    };
    const bad = await copiesNotAtNewPin(entry, realCtx());
    assert.deepEqual(
      bad.map((b) => b.id),
      [copy.id],
    );
  });
}

test("MENTION_BASELINE(정본 승계): HOLD 적용 고정 사본 = copy · 910dfbcd 시절 3개(fixtures.mjs · 09-01 · 08-20) = reference + 사유가 옛 지문과 후계 HOLD 문서를 이름으로", () => {
  const byPath = new Map(MENTION_BASELINE.map((e) => [e.relPath, e]));
  assert.equal(byPath.get(NEW_FIXTURE_REL).role, "copy");
  assert.equal(byPath.get(S3_ENFORCE_FIXTURE_REL).role, "copy");
  for (const rel of [
    "scripts/check/seat-proof-wrapper-fixtures.mjs",
    OLD_HYK271_FIXTURE_REL,
    OLD_HYK327_FIXTURE_REL,
  ]) {
    const e = byPath.get(rel);
    assert.equal(e.role, "reference", rel);
    assert.match(e.reason, /910dfbcd/, rel);
    assert.ok(e.reason.includes(HOLD_DOC_REL), rel);
  }
});

test("REAL repo 승계 후: 스윕이 HYK-271 문서는 OK_EXEMPT(면제 정확히 1건) · HOLD 문서는 OK_NOT_APPLICABLE(리터럴 이름 0 -- 이 칸이 빨강이면 HOLD 문서가 리터럴을 쓰기 시작해 사본 대조 축이 생긴 것)로 판정한다", async () => {
  const result = await checkControlRoomPatchCanonicalSync({ repoRoot });
  assert.equal(result.ok, true);
  const exempt = result.findings.filter(
    (f) => f.reasonCode === REASON.OK_EXEMPT,
  );
  assert.deepEqual(
    exempt.map((f) => f.doc),
    [HYK271_DOC_REL],
  );
  const hold = result.findings.find((f) => f.doc === HOLD_DOC_REL);
  assert.ok(hold);
  assert.equal(hold.reasonCode, REASON.OK_NOT_APPLICABLE);
});
