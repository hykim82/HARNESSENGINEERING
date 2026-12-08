// HYK-507-judge-root-1 -- 패치 문서 효과 시험. 전부 합성 · 고정 사본만 읽는다.
//
// 세 층이다:
//   ⑴ 모양: 문서 6개의 단위 수 · id 의 stage 표지 · 18곳 표 · 앵커 유일/겹침 0 · 도구 출력 = 고정 사본(바이트) · SHA-256 고정 ·
//       CRLF 원본에도 앵커가 맞음 · 18곳 전부 `Join-Path $Worktree "scripts…` 판정 경로 0(보류 문서까지 적용한 «완전 적용» 사본 기준).
//   ⑵ 기존 정적 검사기와의 양립: 패치 뒤 배달기 원문에 `dispatch-arg-contract.mjs` · `seat-proof-wrapper-shape.mjs` 가 통과하는가
//       (:604 · :640 보류의 근거 -- 그 둘을 적용한 사본은 WRAPPER_CHANGED: YES 가 되고 그 새 지문 값이 보류 문서의 값과 같다).
//   ⑶ 행동: 패치가 만든 PowerShell 블록(도우미 + 가드 + 게이트 호출)을 «적용 사본에서 잘라» 실제 pwsh 로 부분 구동한다 --
//       합성 본체 클론(git 저장소 + 로컬 베어 원격) · 합성 작업자 워크트리. 실제 orca · 원장 · 관제실 · 받는함 0.
//
// ⚠️정직 한계: (ⓐ) 배달기 «전체»는 구동하지 않는다(orca 호출 때문) -- 패치가 바꾼 블록(도우미 · 가드 · 게이트 호출 · 런처 도우미)만 구동한다.
// (ⓑ) pwsh 가 없는 환경이면 행동 칸은 이유를 적고 건너뛴다(모양 · 정적 칸은 항상 돈다) -- 이 라운드는 Windows pwsh 에서만 쟀고 Linux CI pwsh 는 못 쟀다.
// (ⓒ) 메모리 게이트는 부분 구동하지 않는다(Get-CimInstance · Get-Counter 가 Windows 전용) -- 정적 단언 + pwsh 파서 통과만 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parsePatchDocument,
  applyControlRoomPatch,
  applyPatchUnits,
} from "./control-room-patch-apply.mjs";
import { findPowerShell } from "./seat-proof-wrapper-behavior.mjs";

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const DOCS_DIR = here("../../docs/control-room-patches/");
const FX = (name) => here(`./fixtures/${name}`);
const doc = (name) => readFileSync(join(DOCS_DIR, name), "utf8");
const fx = (name) => readFileSync(FX(name), "utf8");
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");

const DOC = {
  overview: "HYK-507-judge-root.md",
  dw1: "HYK-507-judge-root-dispatch-worker-stage1.md",
  dw2: "HYK-507-judge-root-dispatch-worker-stage2.md",
  hold: "HYK-507-judge-root-dispatch-worker-seatproof-HOLD.md",
  seat1: "HYK-507-judge-root-seat-stage1.md",
  seat2: "HYK-507-judge-root-seat-stage2.md",
  mg2: "HYK-507-judge-root-memory-gate-stage2.md",
};
const FXN = {
  dwBefore:
    "control-room-dispatch-worker-2026-12-01-hyk507-judge-root-before.ps1.txt",
  dwS1: "control-room-dispatch-worker-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt",
  dwApplied:
    "control-room-dispatch-worker-2026-12-01-hyk507-judge-root-applied.ps1.txt",
  seatBefore:
    "control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-before.ps1.txt",
  seatS1:
    "control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-stage1-applied.ps1.txt",
  seatApplied:
    "control-room-orca-worker-seat-2026-12-01-hyk507-judge-root-applied.ps1.txt",
  mgBefore:
    "control-room-memory-gate-2026-12-01-hyk507-judge-root-before.ps1.txt",
  mgApplied:
    "control-room-memory-gate-2026-12-01-hyk507-judge-root-applied.ps1.txt",
};
const SHA_PIN = {
  dwBefore: "15d4f3cc365fe5b90d72f871e4fc1a463d0e19dc5cf48030dccaa849871f1f0c",
  dwS1: "7e8b71d9d154e80b740a3bfcce796de9dc935c481f83c1c741ac2b33969a0b43",
  dwApplied: "c3963e10126648d7a56295f96a8c10a77abdfa2624f8bf580bfb259170c287b0",
  seatBefore:
    "6e69909429962d0953502db41c3ec584c61a1bb34667cd1492e091439810ebe9",
  seatS1: "4bca440f86a3c8a5dffd6c710853b55fddbaf3af743c86933983c07de9a406cd",
  seatApplied:
    "b009f9eab4778f61e50455fde8e75765adb027b472008ce2fc23c235b46a76fc",
  mgBefore: "3611201b8176d621681068b8bd97cb3c0796fa40cc98ab8cc88a2aa3fc9cc48c",
  mgApplied: "c4cd71f42f7f65a465bee5fb6f9f11a7d28eb841d4ba6b2e727214bbc4a21213",
};
// 라이브 원본(CRLF 배달기)의 sha -- 문서가 말하는 값. 고정 사본은 LF 정규화본이라 다르다(.gitattributes 무접촉).
const LIVE_DW_SHA =
  "68e4626c31183d1bccf63f5d7b4e4f68a440ee0adb2ec3dea71015ef0b602edb";
const HOLD_NEW_CANONICAL_SHA =
  "64e900c56547bc5540177e030edc20b689d25583913e1e678687507b7c46f76e";

// 손으로 쓴 18곳 표: [스크립트, 원본 줄, 단계, 보류 여부, 문서, 판정 파일]
const SITES = [
  ["dw", 183, 2, false, "dw2", "scripts/check/seat-engine-detect.mjs"],
  ["dw", 292, 2, false, "dw2", "scripts/check/dispatch-arg-contract.mjs"],
  ["dw", 307, 1, false, "dw1", "scripts/check/dispatch-gate-decision.mjs"],
  ["dw", 328, 1, false, "dw1", "scripts/supervisor/admission-cli.mjs"],
  ["dw", 336, 1, false, "dw1", "scripts/supervisor/concurrency-cap.json"],
  ["dw", 362, 2, false, "dw2", "scripts/check/seat-proof-wrapper-shape.mjs"],
  ["dw", 379, 2, false, "dw2", "scripts/relay/dispatch-receipt-cli.mjs"],
  ["dw", 384, 2, false, "dw2", "scripts/check/hyk400-receiver-guard.mjs"],
  [
    "dw",
    435,
    2,
    false,
    "dw2",
    "scripts/supervisor/dispatch-start-confirm-cli.mjs",
  ],
  [
    "dw",
    548,
    2,
    false,
    "dw2",
    "scripts/supervisor/derive-claude-project-dir-cli.mjs",
  ],
  [
    "dw",
    604,
    1,
    true,
    "hold",
    "scripts/relay/dispatch-worker-seat-proof-gate.mjs",
  ],
  ["dw", 640, 2, true, "hold", "scripts/relay/dispatch-worker-modal-check.mjs"],
  ["dw", 650, 1, false, "dw1", "scripts/relay/seat-role-bind-cli.mjs"],
  ["seat", 36, 2, false, "seat2", "scripts/check/seat-preflight.mjs"],
  ["seat", 42, 2, false, "seat2", "scripts/check/engine-profile-cli.mjs"],
  [
    "seat",
    150,
    2,
    false,
    "seat2",
    "scripts/supervisor/worker-launch-rules.mjs",
  ],
  ["seat", 175, 1, false, "seat1", "scripts/check/seat-origin-registry.mjs"],
  [
    "mg",
    267,
    2,
    false,
    "mg2",
    "scripts/supervisor/usage-snapshot-read-cli.mjs",
  ],
];
const SUPPORT_IDS = {
  dw1: ["hyk507-stage1-dw-guard"],
  seat1: ["hyk507-stage1-seat-helper"],
  mg2: ["hyk507-stage2-mg-judgeroot"],
};
const UNIT_ID_RE = /^hyk507-stage([12])(-hold)?-(dw|seat|mg)-(\d+)-[a-z0-9-]+$/;

const units = (docKey) => {
  const parsed = parsePatchDocument(doc(DOC[docKey]));
  assert.equal(parsed.ok, true, `${docKey}: ${parsed.reason}`);
  return parsed.units;
};
const applyDoc = (docKey, source) => {
  const r = applyControlRoomPatch(doc(DOC[docKey]), source);
  assert.equal(r.ok, true, `${docKey}: ${r.reason}`);
  return r.result;
};

// 문서 → 사본 체인(고정 사본이 아니라 «문서»로 직접 만든다 -- 문서를 되돌린 변이가 이 사본에서 드러난다).
const chain = () => {
  const dwBefore = fx(FXN.dwBefore);
  const dwS1 = applyDoc("dw1", dwBefore);
  const dwAll = applyDoc("dw2", dwS1);
  const dwFull18 = applyDoc("hold", dwAll);
  const seatBefore = fx(FXN.seatBefore);
  const seatS1 = applyDoc("seat1", seatBefore);
  const seatAll = applyDoc("seat2", seatS1);
  const mgBefore = fx(FXN.mgBefore);
  const mgAll = applyDoc("mg2", mgBefore);
  return {
    dwBefore,
    dwS1,
    dwAll,
    dwFull18,
    seatBefore,
    seatS1,
    seatAll,
    mgBefore,
    mgAll,
  };
};

// ───────────── ⑴ 모양 ─────────────
test("문서 구성: 개요 문서는 단위 0 · 나머지 5개 문서의 단위 수 고정(가드 1 + 17곳 + 도우미 정의 2)", () => {
  assert.equal(
    (doc(DOC.overview).match(/```control-room-patch-unit/g) ?? []).length,
    0,
    "개요 문서는 적용 대상이 아니다",
  );
  const counts = Object.fromEntries(
    ["dw1", "dw2", "hold", "seat1", "seat2", "mg2"].map((k) => [
      k,
      units(k).length,
    ]),
  );
  assert.deepEqual(counts, {
    dw1: 5,
    dw2: 7,
    hold: 2,
    seat1: 2,
    seat2: 3,
    mg2: 2,
  });
});

test("18곳 표: 판정 사이트 단위 18개가 손으로 쓴 표(스크립트 · 줄 · 단계 · 보류 · 문서)와 정확히 같다", () => {
  const found = [];
  for (const key of ["dw1", "dw2", "hold", "seat1", "seat2", "mg2"]) {
    for (const u of units(key)) {
      const m = UNIT_ID_RE.exec(u.id);
      if (m)
        found.push([m[3], Number(m[4]), Number(m[1]), m[2] === "-hold", key]);
    }
  }
  const expected = SITES.map(([s, line, stage, hold, key]) => [
    s,
    line,
    stage,
    hold,
    key,
  ]);
  const norm = (rows) => rows.map((r) => r.join("|")).sort();
  assert.deepEqual(norm(found), norm(expected));
  assert.equal(found.length, 18);
  assert.equal(
    found.filter((r) => r[2] === 1).length,
    6,
    "1단계 판정 사이트 6곳",
  );
  assert.equal(found.filter((r) => r[2] === 2).length, 12, "2단계 12곳");
});

test("stage 표지: 모든 단위 id 가 hyk507-stage1|stage2 로 시작하고 문서의 단계와 맞다(가드 · 정의 단위 포함)", () => {
  const stageOfDoc = { dw1: 1, seat1: 1, dw2: 2, seat2: 2, mg2: 2 };
  for (const [key, stage] of Object.entries(stageOfDoc)) {
    for (const u of units(key)) {
      assert.match(
        u.id,
        /^hyk507-stage[12]-/,
        `${key}:${u.id} 에 stage 표지가 없다`,
      );
      assert.ok(
        u.id.startsWith(`hyk507-stage${stage}-`),
        `${key}:${u.id} 는 stage${stage} 문서에 있는데 단계 표지가 다르다`,
      );
    }
  }
  for (const u of units("hold")) assert.match(u.id, /^hyk507-stage[12]-hold-/);
  for (const [key, ids] of Object.entries(SUPPORT_IDS)) {
    const have = units(key).map((u) => u.id);
    for (const id of ids)
      assert.ok(have.includes(id), `${key} 에 ${id} 가 없다`);
  }
});

test("앵커: 단위마다 원본에서 유일하고 겹치지 않으며, 1단계 · 2단계 · 보류 문서의 앵커가 서로 겹치지 않는다(순서 무관 · 같은 결과)", () => {
  const dwBefore = fx(FXN.dwBefore);
  const all = [...units("dw1"), ...units("dw2"), ...units("hold")];
  const r = applyPatchUnits(all, dwBefore);
  assert.equal(r.ok, true, r.reason);
  const reversed = applyPatchUnits([...all].reverse(), dwBefore);
  assert.equal(reversed.result, r.result, "선언 순서가 결과를 바꾸지 않는다");
  // 문서 순서(1 → 2 → 보류)로 이어 적용한 결과 = 한 번에 적용한 결과
  const stepwise = applyDoc("hold", applyDoc("dw2", applyDoc("dw1", dwBefore)));
  assert.equal(stepwise, r.result);
  // 런처도 같다
  const seatBefore = fx(FXN.seatBefore);
  const seatAllAtOnce = applyPatchUnits(
    [...units("seat1"), ...units("seat2")],
    seatBefore,
  );
  assert.equal(seatAllAtOnce.ok, true, seatAllAtOnce.reason);
  assert.equal(
    seatAllAtOnce.result,
    applyDoc("seat2", applyDoc("seat1", seatBefore)),
  );
});

test("도구 출력 = 고정 사본(바이트) · 고정 사본 SHA-256 고정 · 라이브 원본 sha 는 문서에 적혀 있다", () => {
  const c = chain();
  assert.equal(c.dwS1, fx(FXN.dwS1));
  assert.equal(c.dwAll, fx(FXN.dwApplied));
  assert.equal(c.seatS1, fx(FXN.seatS1));
  assert.equal(c.seatAll, fx(FXN.seatApplied));
  assert.equal(c.mgAll, fx(FXN.mgApplied));
  for (const [k, v] of Object.entries(SHA_PIN)) {
    assert.equal(sha(fx(FXN[k])), v, `${k} 고정 사본 SHA-256`);
  }
  assert.ok(
    doc(DOC.dw1).includes(LIVE_DW_SHA),
    "문서가 라이브 원본 sha256 을 적는다",
  );
  assert.ok(doc(DOC.overview).includes(LIVE_DW_SHA));
  for (const k of ["seatBefore", "mgBefore"]) {
    assert.ok(doc(DOC.overview).includes(SHA_PIN[k]));
  }
  assert.ok(fx(FXN.dwBefore).indexOf("\r") === -1, "고정 사본은 LF 정규화본");
});

test("CRLF 원본에도 앵커가 맞는다: before 를 CRLF 로 바꿔 1 → 2 단계 적용해도 LF 로 접으면 같은 결과", () => {
  const crlf = fx(FXN.dwBefore).replace(/\n/g, "\r\n");
  const r1 = applyDoc("dw1", crlf);
  const r2 = applyDoc("dw2", r1);
  assert.equal(r2.replace(/\r\n/g, "\n"), fx(FXN.dwApplied));
  assert.ok(
    !/(?<!\r)\n/.test(r2),
    "CRLF 원본이면 삽입된 줄도 CRLF 로 들어간다(가드 블록 · 2줄 앵커)",
  );
});

test("판정 자리는 스크립트마다 변수 1곳 · 리터럴 1회 · 작업자 워크트리는 «자료 인자»로만 남는다", () => {
  const c = chain();
  const ROOT = "C:\\Users\\Administrator\\Documents\\HARNESSENGINEERING";
  for (const [name, text] of [
    ["dw", c.dwFull18],
    ["seat", c.seatAll],
    ["mg", c.mgAll],
  ]) {
    assert.equal(
      (text.match(/^\$JudgeRoot = /gm) ?? []).length,
      1,
      `${name}: $JudgeRoot 정의 1곳`,
    );
    assert.equal(
      text.split(ROOT).length - 1,
      1,
      `${name}: 본체 클론 경로 리터럴 1회`,
    );
  }
  for (const needle of [
    "--expect-repo-root $Worktree",
    '"--harness-dir", (Join-Path $Worktree ".harness")',
    '@("--worktree", $Worktree)',
    "--worktree-path (Norm $Worktree)",
    '"--worktree", $Worktree,',
    "--repo-root",
  ]) {
    assert.ok(
      c.dwFull18.includes(needle),
      `배달기: 자료 인자 ${needle} 는 그대로`,
    );
  }
  assert.ok(c.seatAll.includes("Set-Location $Worktree"));
  assert.ok(c.seatAll.includes("--worktree $Worktree"));
});

const WT_JUDGE_RE = /Join-Path\s+\$Worktree\s+["']scripts[\\/]/g;
test('18곳 전부 `Join-Path $Worktree "scripts…` 판정 경로 0 — 보류 문서까지 적용한 완전 적용 사본(적용 전 17 + cwd 상대 1 = 18)', () => {
  const c = chain();
  const before = {
    dw: (c.dwBefore.match(WT_JUDGE_RE) ?? []).length,
    seat: (c.seatBefore.match(WT_JUDGE_RE) ?? []).length,
    mg: (c.mgBefore.match(WT_JUDGE_RE) ?? []).length,
    bare: (
      c.seatBefore.match(
        /^\$global:LASTEXITCODE = 1; node scripts\/check\/seat-preflight\.mjs;/gm,
      ) ?? []
    ).length,
  };
  assert.deepEqual(
    before,
    { dw: 13, seat: 3, mg: 1, bare: 1 },
    "적용 전: 13 + 3 + 1 + cwd 상대 1 = 18곳",
  );
  assert.equal(
    (c.dwFull18.match(WT_JUDGE_RE) ?? []).length,
    0,
    "배달기 13곳 → 0",
  );
  assert.equal((c.seatAll.match(WT_JUDGE_RE) ?? []).length, 0, "런처 → 0");
  assert.equal(
    (c.mgAll.match(WT_JUDGE_RE) ?? []).length,
    0,
    "메모리 게이트 → 0",
  );
  assert.ok(
    !/node scripts\/check\/seat-preflight\.mjs/.test(c.seatAll),
    "cwd 상대 호출 → 0",
  );
  // 1단계 중간 사본: 남은 것 = 1단계에서 안 바뀐 곳 + 보류 2곳
  assert.equal(
    (c.dwS1.match(WT_JUDGE_RE) ?? []).length,
    9,
    "배달기 1단계 뒤 남은 판정 경로 = 13 - 4(적용분)",
  );
  assert.equal(
    (c.seatS1.match(WT_JUDGE_RE) ?? []).length,
    2,
    "런처 1단계 뒤 = 3 - 1",
  );
  assert.equal(
    (c.dwAll.match(WT_JUDGE_RE) ?? []).length,
    2,
    "보류 문서 전: :604 · :640 둘이 남는다(보류)",
  );
});

test("삽입 모양: 삽입한 주석 줄이 앞 줄 끝에 붙지 않는다(줄 앞 공백뿐) · 삽입 블록 표지는 시작/끝이 짝", () => {
  const c = chain();
  for (const [name, text] of Object.entries(c)) {
    assert.ok(
      !/\S# (>>>|<<<|HYK-507)/.test(text),
      `${name}: 삽입 주석이 앞 줄 끝에 붙었다`,
    );
  }
  for (const text of [c.dwS1, c.seatS1]) {
    assert.equal(
      (text.match(/# >>> HYK-507 judge-root \(stage1\) begin/g) ?? []).length,
      1,
    );
    assert.equal(
      (text.match(/# <<< HYK-507 judge-root \(stage1\) end/g) ?? []).length,
      1,
    );
  }
});

test("도우미 호출 수:배달기 완전 적용 사본에 Get-JudgeCli 호출 = 판정 사이트 13 + 가드 CLI 1 = 14 (정의 1)", () => {
  const c = chain();
  const calls = (c.dwFull18.match(/Get-JudgeCli\s+['"]scripts\//g) ?? [])
    .length;
  assert.equal(calls, 14, "13 사이트 + 가드 CLI 1");
  assert.equal((c.dwFull18.match(/function Get-JudgeCli/g) ?? []).length, 1);
  assert.equal(
    (c.seatAll.match(/Get-JudgeCli[\s(]+"scripts\//g) ?? []).length,
    4,
    "런처 4곳",
  );
  assert.ok(c.mgAll.includes("CLOSED_JUDGE_CLI_MISSING_IN_MASTER"));
});

// ───────────── ⑵ 기존 정적 검사기와의 양립 ─────────────
function runNodeCli(args) {
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: { ...process.env, TZ: "UTC" },
  });
}
// HYK-507-canonical-fp-2 (판정 1258 3-2): 저장소 정본이 HOLD 적용본(64e900c5)으로
// 바뀌었다. 이 시험은 «:604 · :640 을 안 건드린 사본은 래퍼 모양 NO · 적용하면
// YES» 라는 뜻(= 옛 정본을 전제한 단언)을 그대로 두려고, 옛 정본(손으로 적은
// 910dfbcd)을 임시 json 으로 따로 못 박아 `--canonical` 로 넘긴다(검사기가 이미
// 받는 인자 -- 코드 변경 0). 둘째 인자 = 그 임시 json 경로.
const OLD_CANONICAL_SHA256 =
  "910dfbcd0527f74b29b508981bfcd982afbc67153da86abb02043b036f007156";
function withTempScript(text, fn) {
  const dir = mkdtempSync(join(tmpdir(), "hyk507-static-"));
  try {
    const p = join(dir, "dispatch-worker.ps1");
    writeFileSync(p, text, "utf8");
    const oldCanonicalPath = join(dir, "old-canonical-910dfbcd.json");
    writeFileSync(
      oldCanonicalPath,
      JSON.stringify({ sha256: OLD_CANONICAL_SHA256 }),
      "utf8",
    );
    return fn(p, oldCanonicalPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const SHAPE_CLI = here("./seat-proof-wrapper-shape.mjs");
const CONTRACT_CLI = here("./dispatch-arg-contract.mjs");

test("정적 검사기 양립: 1단계 · 1+2단계 적용 사본은 래퍼 모양 NO · 인자 계약 ALL_OK (:604 · :640 을 안 건드리면 통과)", () => {
  const c = chain();
  for (const [name, text] of [
    ["before", c.dwBefore],
    ["stage1", c.dwS1],
    ["stage1+2", c.dwAll],
  ]) {
    withTempScript(text, (p, oldCanonicalPath) => {
      const shape = runNodeCli([
        SHAPE_CLI,
        "--script",
        p,
        "--canonical",
        oldCanonicalPath,
      ]);
      assert.match(
        shape.stdout,
        /WRAPPER_CHANGED: NO/,
        `${name}: ${shape.stdout}`,
      );
      const contract = runNodeCli([CONTRACT_CLI, "--script", p]);
      assert.equal(contract.status, 0, `${name}: ${contract.stdout}`);
      assert.match(contract.stdout, /dispatch-arg-contract: ALL_OK/);
    });
  }
});

test("보류 근거(실측): :604 · :640 까지 적용하면 WRAPPER_CHANGED: YES · 새 지문 = 보류 문서에 적힌 값 · 인자 계약은 그래도 ALL_OK", () => {
  const c = chain();
  withTempScript(c.dwFull18, (p, oldCanonicalPath) => {
    const shape = runNodeCli([
      SHAPE_CLI,
      "--script",
      p,
      "--canonical",
      oldCanonicalPath,
    ]);
    assert.match(
      shape.stdout,
      /WRAPPER_CHANGED: YES reason=CANONICAL_MISMATCH/,
    );
    const both = `${shape.stdout}\n${shape.stderr}`;
    const m = /actual sha256=([0-9a-f]{64})/.exec(both);
    assert.ok(m, both);
    assert.equal(
      m[1],
      HOLD_NEW_CANONICAL_SHA,
      "보류 문서 §4 의 새 지문 값과 같다",
    );
    assert.ok(doc(DOC.hold).includes(HOLD_NEW_CANONICAL_SHA));
    const contract = runNodeCli([CONTRACT_CLI, "--script", p]);
    assert.equal(contract.status, 0, contract.stdout);
  });
  // :604 한 곳만 바꿔도 같은 결과(보류가 «둘 다»가 아니라 함수 본문 안이라서)임을 고정
  const only604 = units("hold").filter((u) => u.id.includes("-604-"));
  const r = applyPatchUnits(only604, c.dwAll);
  assert.equal(r.ok, true);
  withTempScript(r.result, (p, oldCanonicalPath) => {
    const shape = runNodeCli([
      SHAPE_CLI,
      "--script",
      p,
      "--canonical",
      oldCanonicalPath,
    ]);
    assert.match(shape.stdout, /WRAPPER_CHANGED: YES/);
  });
});

// ───────────── 정본 승계 (HYK-507-canonical-fp-2 · 판정 1258) ─────────────
// 위 두 칸은 «옛 정본을 임시 json 으로 따로 못 박은» 뜻 그대로의 칸이다. 아래는
// 실제 저장소 정본(canonical.json = 64e900c5)과 새 고정 사본의 관계를 못 박는다.
// 기대값(지문 hex · 고정 사본 sha)은 손으로 적은 값이다.
const HOLD_APPLIED_FIXTURE =
  "control-room-dispatch-worker-2026-12-07-hyk507-hold-applied.ps1.txt";
const HOLD_APPLIED_FIXTURE_SHA =
  "68e9726ef5190a180f408210695806442ca17e8992604f97d0774969b1b654fa";

test("정본 승계1: 새 고정 사본 = 문서 체인(1단계 → 2단계 → HOLD) 적용 결과 바이트 그대로 · SHA-256 고정 · LF · 실제 canonical.json 에서 WRAPPER_CHANGED: NO · 인자 계약 ALL_OK", () => {
  const c = chain();
  const fixture = fx(HOLD_APPLIED_FIXTURE);
  assert.equal(c.dwFull18, fixture, "새 고정 사본 = 적용 도구 출력(손질 0)");
  assert.equal(sha(fixture), HOLD_APPLIED_FIXTURE_SHA);
  assert.ok(fixture.indexOf("\r") === -1, "고정 사본은 LF 정규화본");
  assert.ok(doc(DOC.hold).includes(HOLD_NEW_CANONICAL_SHA));
  withTempScript(fixture, (p) => {
    const shape = runNodeCli([SHAPE_CLI, "--script", p]);
    assert.equal(shape.status, 0, `${shape.stdout}\n${shape.stderr}`);
    assert.match(shape.stdout, /^WRAPPER_CHANGED: NO$/m);
    const contract = runNodeCli([CONTRACT_CLI, "--script", p]);
    assert.equal(contract.status, 0, contract.stdout);
    assert.match(contract.stdout, /dispatch-arg-contract: ALL_OK/);
  });
});

test("정본 승계2: 실제 정본(64e900c5)에서 HOLD 를 적용하지 않은 사본(전 · 1단계 · 1+2단계)과 한 단위만 적용한 사본(:604 만 · :640 만)은 WRAPPER_CHANGED: YES -- 둘 다 적용해야 일치한다", () => {
  const c = chain();
  const hold = units("hold");
  const only604 = applyPatchUnits(
    hold.filter((u) => u.id.includes("-604-")),
    c.dwAll,
  );
  const only640 = applyPatchUnits(
    hold.filter((u) => u.id.includes("-640-")),
    c.dwAll,
  );
  assert.equal(only604.ok, true);
  assert.equal(only640.ok, true);
  for (const [name, text] of [
    ["before", c.dwBefore],
    ["stage1", c.dwS1],
    ["stage1+2", c.dwAll],
    ["only604", only604.result],
    ["only640", only640.result],
  ]) {
    withTempScript(text, (p) => {
      const shape = runNodeCli([SHAPE_CLI, "--script", p]);
      assert.equal(shape.status, 2, `${name}: ${shape.stdout}`);
      assert.match(
        shape.stdout,
        /WRAPPER_CHANGED: YES reason=CANONICAL_MISMATCH/,
        name,
      );
      const both = `${shape.stdout}\n${shape.stderr}`;
      assert.ok(
        both.includes(`expected sha256=${HOLD_NEW_CANONICAL_SHA}`),
        `${name}: ${both}`,
      );
    });
  }
});

// ───────────── ⑶ 행동: 패치가 만든 블록을 pwsh 로 부분 구동 ─────────────
const PS_EXE = findPowerShell();
const NO_PS = PS_EXE
  ? false
  : "SKIP_REASON: no PowerShell executable found on PATH -- the behavioral layer of the HYK-507 judge-root patch cannot run here; the shape and static checker tests above still gate the documents and fixtures";

function git(cwd, args) {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=syn",
      "-c",
      "user.email=syn@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

const STUB_MAIN_REJECT =
  'console.log("STUB_GATE_FROM_MAIN"); process.exit(1);\n';
const STUB_MAIN_PASS = 'console.log("STUB_GATE_FROM_MAIN"); process.exit(0);\n';
const STUB_WORKER_PASS =
  'console.log("STUB_GATE_FROM_WORKTREE"); process.exit(0);\n';
const STUB_WORKER_REJECT =
  'console.log("STUB_GATE_FROM_WORKTREE"); process.exit(1);\n';

// 합성 판정 자리(본체 클론) + 합성 작업자 워크트리. mainGate = 본체의 판정 파일 stub (null 이면 파일 없음).
function makeWorld({
  mainGate = STUB_MAIN_REJECT,
  workerGate = STUB_WORKER_PASS,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hyk507-world-"));
  const origin = join(dir, "origin.git");
  const seed = join(dir, "seed");
  const main = join(dir, "main");
  const wt = join(dir, "wt");
  mkdirSync(origin);
  git(origin, ["init", "-q", "--bare", "--initial-branch=master"]);
  mkdirSync(join(seed, "scripts", "check"), { recursive: true });
  git(seed, ["init", "-q", "--initial-branch=master"]);
  copyFileSync(
    here("./judge-root-guard.mjs"),
    join(seed, "scripts", "check", "judge-root-guard.mjs"),
  );
  writeFileSync(
    join(seed, "scripts", "check", "other.mjs"),
    "// tracked file for DIRTY cells\n",
  );
  if (mainGate !== null) {
    writeFileSync(
      join(seed, "scripts", "check", "dispatch-gate-decision.mjs"),
      mainGate,
    );
  }
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-q", "-m", "c1"]);
  git(seed, ["remote", "add", "origin", origin]);
  git(seed, ["push", "-q", "origin", "master"]);
  git(dir, ["clone", "-q", origin, main]);
  mkdirSync(join(wt, "scripts", "check"), { recursive: true });
  mkdirSync(join(wt, ".harness"), { recursive: true });
  writeFileSync(
    join(wt, "scripts", "check", "dispatch-gate-decision.mjs"),
    workerGate,
  );
  writeFileSync(
    join(wt, ".harness", "coder-task.md"),
    "task_id: HYK-000-syn\n",
  );
  const driverDir = join(dir, "driver");
  mkdirSync(driverDir);
  return {
    dir,
    main,
    wt,
    origin,
    driverDir,
    inbox: join(dir, "inbox"),
    marker: join(driverDir, "judge-root-enforce.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const BEGIN = "# >>> HYK-507 judge-root (stage1) begin";
const END = "# <<< HYK-507 judge-root (stage1) end";
const REAL_ROOT = "C:\\Users\\Administrator\\Documents\\HARNESSENGINEERING";
const REAL_INBOX = "D:\\문서관리\\통역\\받는함";

// 적용 사본에서 도우미 + 가드 블록을 잘라 합성 경로로 바꾼다. 실제 경로(본체 클론 · 받는함)가 남으면 시험 결함이다.
function guardBlockFor(world, appliedText) {
  const s = appliedText.indexOf(BEGIN);
  const e = appliedText.indexOf(END);
  assert.ok(
    s !== -1 && e > s,
    "도우미 + 가드 블록 표지를 적용 사본에서 찾는다",
  );
  let block = appliedText.slice(s, e + END.length);
  assert.equal(block.split(REAL_ROOT).length - 1, 1);
  assert.equal(block.split(REAL_INBOX).length - 1, 1);
  block = block.replace(REAL_ROOT, world.main).replace(REAL_INBOX, world.inbox);
  assert.ok(
    !block.includes("D:\\문서관리"),
    "실제 관제실 · 받는함 경로가 구동 블록에 남아 있지 않다",
  );
  assert.ok(
    !block.includes("Documents\\HARNESSENGINEERING"),
    "실제 본체 클론 경로가 구동 블록에 남아 있지 않다",
  );
  return block;
}

// 적용 사본에서 «배달 허용 게이트 호출 블록»(:306~316)을 자른다.
function gateBlockFrom(text) {
  const m =
    /^ {2}\$gateScript = [\s\S]*?GATE_REJECTED: 위 사유로[^\n]*\n {2}\}\n/m.exec(
      text,
    );
  assert.ok(m, "게이트 호출 블록을 찾는다");
  return m[0];
}

function runDriver(world, { guardBlock, gateBlock, name = "driver" }) {
  const receipt = join(world.dir, "receipts.jsonl");
  const ledger = join(world.dir, "ledger.json");
  const body = [
    "$ErrorActionPreference = 'Stop'",
    `$Worktree = '${world.wt}'`,
    "$Role = 'CODER'",
    `$ReceiptPath = '${receipt}'`,
    `$admissionLedgerPath = '${ledger}'`,
    guardBlock,
    gateBlock,
    "Write-Host 'DRIVER_REACHED_END'",
  ].join("\n");
  const path = join(world.driverDir, `${name}.ps1`);
  writeFileSync(path, body, "utf8");
  const r = spawnSync(
    PS_EXE,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", path],
    {
      encoding: "utf8",
      env: { ...process.env, TZ: "UTC" },
    },
  );
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test(
  "완료조건2 ALWAYS_PASS_WORKER_COPY: 작업자 워크트리의 판정 파일을 «항상 통과» 로 바꿔도 판정은 그대로(본체 판본이 판정) — 패치 적용 사본의 게이트 호출을 pwsh 로 구동",
  { skip: NO_PS },
  () => {
    const c = chain();
    const world = makeWorld({
      mainGate: STUB_MAIN_REJECT,
      workerGate: STUB_WORKER_PASS,
    });
    try {
      const guardBlock = guardBlockFor(world, c.dwS1);
      // ① 패치 적용 사본: 본체 판정 파일(거부)이 판정한다 -- 작업자 사본이 항상 통과여도 거부가 유지된다.
      const patched = runDriver(world, {
        guardBlock,
        gateBlock: gateBlockFrom(c.dwS1),
        name: "patched",
      });
      assert.notEqual(patched.status, 0, patched.out);
      assert.match(patched.out, /STUB_GATE_FROM_MAIN/);
      assert.doesNotMatch(
        patched.out,
        /STUB_GATE_FROM_WORKTREE/,
        "작업자 사본은 불리지 않는다",
      );
      assert.match(patched.out, /GATE_REJECTED/);
      assert.doesNotMatch(patched.out, /DRIVER_REACHED_END/);
      // ② 음성 대조: 패치 «전» 블록은 작업자 사본(항상 통과)이 판정해 거부가 사라진다 -- 이 시험이 변화를 가를 수 있다는 증거.
      const unpatched = runDriver(world, {
        guardBlock: "",
        gateBlock: gateBlockFrom(c.dwBefore),
        name: "unpatched",
      });
      assert.equal(unpatched.status, 0, unpatched.out);
      assert.match(unpatched.out, /STUB_GATE_FROM_WORKTREE/);
      assert.match(unpatched.out, /DRIVER_REACHED_END/);
      // ③ 작업자 사본은 시험이 건드리지 않았다
      assert.equal(
        readFileSync(
          join(world.wt, "scripts", "check", "dispatch-gate-decision.mjs"),
          "utf8",
        ),
        STUB_WORKER_PASS,
      );
    } finally {
      world.cleanup();
    }
  },
);

test(
  "완료조건2 (반대 방향): 작업자 사본이 «항상 거부» 여도 본체 판정 파일이 통과면 통과 — 판정은 본체 판본을 따른다",
  { skip: NO_PS },
  () => {
    const c = chain();
    const world = makeWorld({
      mainGate: STUB_MAIN_PASS,
      workerGate: STUB_WORKER_REJECT,
    });
    try {
      const r = runDriver(world, {
        guardBlock: guardBlockFor(world, c.dwS1),
        gateBlock: gateBlockFrom(c.dwS1),
      });
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /STUB_GATE_FROM_MAIN/);
      assert.doesNotMatch(r.out, /STUB_GATE_FROM_WORKTREE/);
      assert.match(r.out, /DRIVER_REACHED_END/);
    } finally {
      world.cleanup();
    }
  },
);

test(
  "완료조건3 JUDGE_CLI_MISSING_IN_MASTER: 판정 자리에 판정 파일이 없으면 사유와 함께 거부 — 기록만(표지 없음) · 막기(표지 켜짐) 둘 다",
  { skip: NO_PS },
  () => {
    const c = chain();
    for (const markerOn of [false, true]) {
      const world = makeWorld({ mainGate: null, workerGate: STUB_WORKER_PASS });
      try {
        if (markerOn) writeFileSync(world.marker, '{ "enabled": true }');
        const r = runDriver(world, {
          guardBlock: guardBlockFor(world, c.dwS1),
          gateBlock: gateBlockFrom(c.dwS1),
        });
        assert.equal(r.status, 11, `markerOn=${markerOn}: ${r.out}`);
        assert.match(
          r.out,
          /JUDGE_CLI_MISSING_IN_MASTER: .*dispatch-gate-decision\.mjs/,
        );
        assert.doesNotMatch(
          r.out,
          /STUB_GATE_FROM_WORKTREE/,
          "작업자 사본으로 조용히 넘어가지 않는다",
        );
        assert.doesNotMatch(r.out, /DRIVER_REACHED_END/);
      } finally {
        world.cleanup();
      }
    }
  },
);

test(
  "완료조건3 JUDGE_CLI_MISSING_IN_MASTER: 가드 CLI 자신이 판정 자리에 없어도(옛 본체) 방식과 무관하게 거부 — 종료 11 · 사유 토큰",
  { skip: NO_PS },
  () => {
    const c = chain();
    const world = makeWorld();
    try {
      rmSync(join(world.main, "scripts", "check", "judge-root-guard.mjs"));
      const r = runDriver(world, {
        guardBlock: guardBlockFor(world, c.dwS1),
        gateBlock: gateBlockFrom(c.dwS1),
      });
      assert.equal(r.status, 11, r.out);
      assert.match(
        r.out,
        /JUDGE_CLI_MISSING_IN_MASTER: .*judge-root-guard\.mjs/,
      );
    } finally {
      world.cleanup();
    }
  },
);

test(
  "가드 결선(pwsh): 기록만 = 본체가 더러우면 사유 줄 후 진행(게이트가 판정) · 막기 = 종료 12 로 게이트 호출 전에 거부",
  { skip: NO_PS },
  () => {
    const c = chain();
    const world = makeWorld({
      mainGate: STUB_MAIN_PASS,
      workerGate: STUB_WORKER_REJECT,
    });
    try {
      writeFileSync(
        join(world.main, "scripts", "check", "other.mjs"),
        "// dirtied\n",
      );
      const guardBlock = guardBlockFor(world, c.dwS1);
      const rec = runDriver(world, {
        guardBlock,
        gateBlock: gateBlockFrom(c.dwS1),
        name: "record",
      });
      assert.equal(rec.status, 0, rec.out);
      assert.match(rec.out, /JUDGE_ROOT_DIRTY: /);
      assert.match(rec.out, /DRIVER_REACHED_END/);
      writeFileSync(world.marker, '{ "enabled": true }');
      const blk = runDriver(world, {
        guardBlock,
        gateBlock: gateBlockFrom(c.dwS1),
        name: "block",
      });
      assert.equal(blk.status, 12, blk.out);
      assert.match(blk.out, /JUDGE_ROOT_REFUSED/);
      assert.doesNotMatch(
        blk.out,
        /STUB_GATE_FROM_MAIN/,
        "막기면 게이트를 부르기 전에 멈춘다",
      );
      // 표지가 «정확히 true» 가 아니면 막기가 켜지지 않는다
      writeFileSync(world.marker, '{ "enabled": "true" }');
      const strOn = runDriver(world, {
        guardBlock,
        gateBlock: gateBlockFrom(c.dwS1),
        name: "string-true",
      });
      assert.equal(strOn.status, 0, strOn.out);
    } finally {
      world.cleanup();
    }
  },
);

test(
  "런처 도우미(pwsh): 판정 자리에 CLI 가 없으면 BLOCKED -- JUDGE_CLI_MISSING_IN_MASTER · 종료 3, 있으면 그 경로를 돌려준다",
  { skip: NO_PS },
  () => {
    const c = chain();
    const world = makeWorld();
    try {
      const s = c.seatS1.indexOf(BEGIN);
      const e = c.seatS1.indexOf(END);
      assert.ok(s !== -1 && e > s);
      const helper = c.seatS1
        .slice(s, e + END.length)
        .replace(REAL_ROOT, world.main);
      assert.ok(!helper.includes("Documents\\HARNESSENGINEERING"));
      const run = (rel, name) => {
        const path = join(world.driverDir, `${name}.ps1`);
        writeFileSync(
          path,
          [
            "$ErrorActionPreference = 'Stop'",
            "$Role = 'CODER'",
            helper,
            `$got = Get-JudgeCli '${rel}'`,
            'Write-Host "GOT=$got"',
          ].join("\n"),
          "utf8",
        );
        const r = spawnSync(
          PS_EXE,
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", path],
          {
            encoding: "utf8",
            env: { ...process.env, TZ: "UTC" },
          },
        );
        return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
      };
      const missing = run("scripts/check/seat-origin-registry.mjs", "missing");
      assert.equal(missing.status, 3, missing.out);
      assert.match(missing.out, /BLOCKED -- JUDGE_CLI_MISSING_IN_MASTER/);
      const present = run("scripts/check/other.mjs", "present");
      assert.equal(present.status, 0, present.out);
      assert.match(present.out, /GOT=.*other\.mjs/);
    } finally {
      world.cleanup();
    }
  },
);

test(
  "pwsh 파서: 모든 적용 사본(1단계 · 1+2단계 · 완전 적용 · 런처 · 메모리 게이트)이 구문 오류 없이 파싱된다",
  { skip: NO_PS },
  () => {
    const c = chain();
    const dir = mkdtempSync(join(tmpdir(), "hyk507-parse-"));
    try {
      const files = {
        "dw-stage1.ps1": c.dwS1,
        "dw-stage12.ps1": c.dwAll,
        "dw-full18.ps1": c.dwFull18,
        "seat-stage1.ps1": c.seatS1,
        "seat-all.ps1": c.seatAll,
        "mg-all.ps1": c.mgAll,
      };
      for (const [name, text] of Object.entries(files))
        writeFileSync(join(dir, name), text, "utf8");
      const script = [
        "$bad = 0",
        `Get-ChildItem -LiteralPath '${dir}' -Filter *.ps1 | ForEach-Object {`,
        "  $errs = $null; $tokens = $null",
        "  [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$tokens, [ref]$errs)",
        '  if ($errs -and $errs.Count -gt 0) { $bad++; Write-Host "PARSE_ERROR $($_.Name): $($errs[0].Message)" } else { Write-Host "PARSE_OK $($_.Name)" }',
        "}",
        "exit $bad",
      ].join("\n");
      const driverDir = mkdtempSync(join(tmpdir(), "hyk507-parse-driver-"));
      try {
        const sp = join(driverDir, "parse-driver.ps1");
        writeFileSync(sp, script, "utf8");
        const r = spawnSync(
          PS_EXE,
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", sp],
          { encoding: "utf8", env: { ...process.env, TZ: "UTC" } },
        );
        assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
        assert.equal((r.stdout.match(/PARSE_OK/g) ?? []).length, 6);
      } finally {
        rmSync(driverDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("실행 환경 무관: 이 시험 파일은 로컬 시각 생성자 · 로컬 접근자 · toLocale* 를 쓰지 않는다 · 자식 프로세스는 TZ=UTC 를 받는다", () => {
  const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const forbidden = [
    "new Date" + "(",
    ".getHours" + "(",
    ".getDate" + "(",
    ".toLoc" + "ale",
    "process.cwd" + "()",
  ];
  for (const f of forbidden) assert.ok(!src.includes(f), `금지 낱말 ${f}`);
  assert.ok(src.includes('TZ: "UTC"'));
});
