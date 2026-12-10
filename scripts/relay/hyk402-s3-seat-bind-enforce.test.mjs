import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyEnforceMarker,
  enforceBlockReason,
} from "./seat-role-bind-core.mjs";
import {
  runContractCheck,
  REASON,
} from "../check/dispatch-arg-contract-core.mjs";
import { CLI_CONTRACTS } from "../check/dispatch-arg-contract-registry.mjs";

// HYK-402 S3 (seat-bind-s3-2): 표지 뒤 «차단 신호»(기본 꺼짐) + 인자 계약 등재 +
// 패치 문서 · 고정 사본. 시험은 전부 mkdtemp 합성 입력이다 -- 합성 terminal list ·
// 합성 등록부 · 합성 표지 · 합성 ps1 조각. 실제 `orca` 0 · 관제실 접근 0 · 네트워크 0.
// CLI 는 «자식 프로세스»로 구동한다(종료 코드 · stdout 바이트). 기대값은 전부 이
// 파일에 손으로 적었다(프로덕션 함수로 만들지 않는다). 시각 의존 0(--delivered-at-ms
// 를 고정 값으로 넘긴다) -- TZ 와 무관하다.

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, "..", "..");
const BIND_CLI = join(THIS_DIR, "seat-role-bind-cli.mjs");
const PATCH_DOC = join(
  REPO_ROOT,
  "docs",
  "control-room-patches",
  "HYK-402-seat-role-bind-s3-enforce-marker.md",
);
const FIXTURE_DIR = join(REPO_ROOT, "scripts", "check", "fixtures");
const HOLD_FIXTURE = join(
  FIXTURE_DIR,
  "control-room-dispatch-worker-2026-12-07-hyk507-hold-applied.ps1.txt",
);
const S3_FIXTURE = join(
  FIXTURE_DIR,
  "control-room-dispatch-worker-2026-12-09-hyk402-s3-enforce-applied.ps1.txt",
);
const SHAPE_CLI = join(
  REPO_ROOT,
  "scripts",
  "check",
  "seat-proof-wrapper-shape.mjs",
);

const WORKTREE = "C:/Users/Synthetic/orca/workspaces/PROJ/wt-one";
const CODER_PREVIEW = "Opus 4.7 · bypass permissions on (shift+tab to cycle)";
const DELIVERED_MS = Date.parse("2026-11-18T07:35:35.000Z");
const MARKER_NAME = "seat-role-bind-enforce.json";

const SEAT_CODER = {
  handle: "term_coder",
  tabId: "tabA",
  leafId: "leafA",
  worktreePath: WORKTREE,
  title: "synthetic",
  preview: CODER_PREVIEW,
};
function regRecord(paneKey, role) {
  return {
    paneKey,
    role,
    engine: null,
    model: null,
    effort: null,
    worktree: WORKTREE,
    launchedVia: "orca-worker-seat.ps1",
    launchedAt: "2026-11-01T00:00:00.000Z",
  };
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "hyk402-s3-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 세 장면: 같은 terminal list(코더 좌석 하나)에 등록부만 달리한다.
const SCENES = Object.freeze({
  MISMATCH: { records: [regRecord("tabA:leafA", "REVIEW")], role: "CODER" },
  MATCH: { records: [regRecord("tabA:leafA", "CODER")], role: "CODER" },
  UNDECIDABLE: { records: [regRecord("tabZ:leafZ", "REVIEW")], role: "CODER" },
  ERROR: { records: [regRecord("tabA:leafA", "CODER")], role: "NOBODY" },
});

// ctlDir = 등록부 폴더(= 표지 폴더). 목록 파일은 별도 폴더에 둔다.
function sceneArgs(dir, ctlDir, scene) {
  mkdirSync(ctlDir, { recursive: true });
  const listPath = join(dir, "list.json");
  writeFileSync(
    listPath,
    JSON.stringify({ ok: true, result: { terminals: [SEAT_CODER] } }),
  );
  const regPath = join(ctlDir, "seat-launch-registry.jsonl");
  writeFileSync(
    regPath,
    scene.records.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
  return [
    "--record-only",
    "--terminal-list",
    listPath,
    "--worktree",
    WORKTREE,
    "--role",
    scene.role,
    "--registry-path",
    regPath,
    "--handle",
    "term_coder",
    "--delivered-at-ms",
    String(DELIVERED_MS),
  ];
}

function runBind(args) {
  const r = spawnSync(process.execPath, [BIND_CLI, ...args], {
    encoding: "utf8",
  });
  const line = (r.stdout ?? "")
    .split(/\r?\n/)
    .find((l) => l.startsWith('{"seat_bind"'));
  return {
    exitCode: r.status,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
    json: line ? JSON.parse(line).seat_bind : null,
  };
}

function runScene(sceneName, markerText /* undefined = 표지 파일 없음 */) {
  return withTempDir((dir) => {
    const ctlDir = join(dir, "ctl");
    const args = sceneArgs(dir, ctlDir, SCENES[sceneName]);
    if (markerText !== undefined)
      writeFileSync(join(ctlDir, MARKER_NAME), markerText);
    return runBind(args);
  });
}

// ---- ⑴ 표지 값 표 -- 켜짐은 «JSON 객체 ∧ enabled === true» 하나뿐 --------------------

const OFF_VALUES = Object.freeze([
  ["빈 파일", ""],
  ["공백만", "  \n "],
  ["깨진 JSON", "{not json"],
  ["배열", "[true]"],
  ["배열 안 객체", '[{"enabled":true}]'],
  ["문자열", '"true"'],
  ["문자열 true 값", '{"enabled":"true"}'],
  ["숫자 1", "1"],
  ["숫자 1 값", '{"enabled":1}'],
  ["불리언 false", "false"],
  ["enabled false", '{"enabled":false}'],
  ["enabled 배열", '{"enabled":[true]}'],
  ["null", "null"],
  ["키 없음", '{"on":true}'],
  ["키 대소문자", '{"Enabled":true}'],
]);

test("표지 없음 = 기준선: MISMATCH 는 종료 0 · JSON 에 차단 필드가 없다", () => {
  const base = runScene("MISMATCH");
  assert.equal(base.exitCode, 0);
  assert.ok(base.json, base.stdout);
  assert.equal(base.json.verdict, "MISMATCH");
  // --handle 을 넘기는 호출(라이브 모양)에서 등록 역할이 어긋나면 사유는 HANDLE_ROLE_MISMATCH.
  assert.equal(base.json.reason, "HANDLE_ROLE_MISMATCH");
  assert.ok(!("enforce_block" in base.json));
  // S2 의 키 집합 그대로(손으로 적은 목록 · 순서까지 같다).
  assert.deepEqual(Object.keys(base.json), [
    "verdict",
    "reason",
    "candidates",
    "delivered_at_ms",
    "registry_records",
    "registry_corrupted_lines",
    "select_reason",
  ]);
});

// ---- ⑴-b 표지 없음 출력 = 이 레인 이전 CLI(base 40aa3d2)와 «바이트까지» 같다 ----------
// (판정 1722 §4 · seat-bind-s3-3). 위·아래의 상대 비교 칸(표지 꺼짐 값 ↔ 표지 없음)은
// 둘 다 «지금» CLI 의 출력이라, 프로덕션 코드가 표지 없음 출력 자체를 바꿔도(필드를
// 늘 더하는 등) 둘이 함께 변해 초록으로 남는다. 이 칸은 그 사각을 막는다: 아래 기대
// stdout · 종료 코드는 이 레인 «이전» 커밋 40aa3d2 의 scripts/relay/seat-role-bind-cli.mjs ·
// seat-role-bind-core.mjs 를 `git show` 로 워크트리 밖 합성 폴더에 꺼내 같은 합성 입력
// (이 파일의 SCENES · --handle term_coder · --delivered-at-ms 고정)으로 돌려 잰 값을
// 손으로 옮겨 적은 «리터럴»이다(측정 2026-12-09 · 같은 입력 2회 바이트 동일 확인 ·
// stderr 빈 문자열). 시험은 실행 중에 옛 코드를 꺼내 돌리지 않는다 -- 리터럴만 본다.
// 끝의 "\n" 은 CLI 가 console.log 로 찍는 줄바꿈 한 개다.
const PRE_LANE_NO_MARKER_OUTPUT = Object.freeze({
  MATCH: {
    exitCode: 0,
    stdout:
      '{"seat_bind":{"verdict":"MATCH","reason":"ROLE_MATCH","candidates":"tabA:leafA=CODER/REGISTERED_AGENT","delivered_at_ms":1794987335000,"registry_records":1,"registry_corrupted_lines":0}}\n',
  },
  MISMATCH: {
    exitCode: 0,
    stdout:
      '{"seat_bind":{"verdict":"MISMATCH","reason":"HANDLE_ROLE_MISMATCH","candidates":"tabA:leafA=REVIEW/REGISTERED_AGENT","delivered_at_ms":1794987335000,"registry_records":1,"registry_corrupted_lines":0,"select_reason":"HANDLE_ROLE_MISMATCH"}}\n',
  },
  UNDECIDABLE: {
    exitCode: 0,
    stdout:
      '{"seat_bind":{"verdict":"UNDECIDABLE","reason":"PANE_NOT_IN_REGISTRY","candidates":"tabA:leafA=UNREGISTERED/UNREGISTERED_AGENT","delivered_at_ms":1794987335000,"registry_records":1,"registry_corrupted_lines":0,"select_reason":"UNREGISTERED_AGENT"}}\n',
  },
});

for (const sceneName of ["MATCH", "MISMATCH", "UNDECIDABLE"]) {
  test(`표지 없음 + ${sceneName}: stdout 바이트 · 종료 코드가 이 레인 이전 CLI(40aa3d2)에서 잰 손글씨 리터럴과 같다`, () => {
    const now = runScene(sceneName);
    const expected = PRE_LANE_NO_MARKER_OUTPUT[sceneName];
    assert.equal(now.exitCode, expected.exitCode);
    assert.equal(now.stderr, "");
    assert.equal(now.stdout, expected.stdout);
  });
}

for (const [name, text] of OFF_VALUES) {
  test(`표지 꺼짐 값 «${name}»: stdout 바이트 · 종료 코드가 표지 없음과 같다 (MISMATCH)`, () => {
    const base = runScene("MISMATCH");
    const withMarker = runScene("MISMATCH", text);
    assert.equal(withMarker.exitCode, 0);
    assert.equal(withMarker.stdout, base.stdout);
    assert.ok(!("enforce_block" in withMarker.json));
  });
}

for (const [name, text] of [
  ["정확한 true", '{"enabled": true}'],
  ["BOM + true(Windows PowerShell 5.1 이 쓰는 모양)", '\uFEFF{"enabled":true}'],
  ["다른 키 동반", '{"enabled":true,"note":"owner yes"}'],
]) {
  test(`표지 켜짐 값 «${name}» + MISMATCH: 종료 0 · 차단 필드 = 판정 사유 · 나머지 키는 그대로`, () => {
    const base = runScene("MISMATCH");
    const on = runScene("MISMATCH", text);
    assert.equal(on.exitCode, 0);
    assert.equal(on.json.enforce_block, "HANDLE_ROLE_MISMATCH");
    const rest = { ...on.json };
    delete rest.enforce_block;
    assert.deepEqual(rest, base.json);
    // 필드는 끝에 «하나» 더해진 것뿐이다.
    assert.deepEqual(Object.keys(on.json), [
      ...Object.keys(base.json),
      "enforce_block",
    ]);
  });
}

// ---- ⑵ MISMATCH 가 아니면 표지가 켜져도 막지 않는다 ------------------------------------

for (const sceneName of ["MATCH", "UNDECIDABLE", "ERROR"]) {
  test(`표지 켜짐 + ${sceneName}: 차단 필드 없음 · 출력 바이트가 표지 없음과 같다 (UNDECIDABLE · ERROR 는 막지 않는다)`, () => {
    const base = runScene(sceneName);
    const on = runScene(sceneName, '{"enabled":true}');
    assert.equal(on.exitCode, 0);
    assert.equal(on.json.verdict, sceneName);
    assert.ok(!("enforce_block" in on.json));
    assert.equal(on.stdout, base.stdout);
  });
}

test("표지 위치 = --registry-path 와 «같은 폴더»: 다른 폴더의 표지는 켜짐이 아니다 · 같은 폴더의 표지는 켜짐이다", () => {
  withTempDir((dir) => {
    const ctlDir = join(dir, "ctl");
    const args = sceneArgs(dir, ctlDir, SCENES.MISMATCH);
    // 목록 폴더(dir) 와 현재 작업 폴더 · 워크트리 이름의 폴더에는 켜진 표지를 둬도 소용없다.
    writeFileSync(join(dir, MARKER_NAME), '{"enabled":true}');
    const elsewhere = runBind(args);
    assert.ok(!("enforce_block" in elsewhere.json));
    writeFileSync(join(ctlDir, MARKER_NAME), '{"enabled":true}');
    const here = runBind(args);
    assert.equal(here.json.enforce_block, "HANDLE_ROLE_MISMATCH");
    assert.equal(here.exitCode, 0);
  });
});

test("표지가 폴더이거나 읽을 수 없으면 꺼짐(예외 0 · 종료 0 · 출력 바이트 같음)", () => {
  withTempDir((dir) => {
    const ctlDir = join(dir, "ctl");
    const args = sceneArgs(dir, ctlDir, SCENES.MISMATCH);
    const base = runBind(args);
    mkdirSync(join(ctlDir, MARKER_NAME));
    const asDir = runBind(args);
    assert.equal(asDir.exitCode, 0);
    assert.equal(asDir.stdout, base.stdout);
  });
});

test("S1 모드(--record-only 없음)는 표지를 읽지 않는다 -- 표지가 켜져도 출력 · 종료 코드 무변", () => {
  withTempDir((dir) => {
    const ctlDir = join(dir, "ctl");
    const args = sceneArgs(dir, ctlDir, SCENES.MISMATCH).filter(
      (a) =>
        a !== "--record-only" &&
        a !== "--delivered-at-ms" &&
        a !== String(DELIVERED_MS),
    );
    const base = runBind(args);
    writeFileSync(join(ctlDir, MARKER_NAME), '{"enabled":true}');
    const on = runBind(args);
    assert.equal(on.exitCode, base.exitCode);
    assert.equal(on.stdout, base.stdout);
    assert.ok(!on.stdout.includes("enforce_block"));
  });
});

// ---- ⑶ 코어 판정 함수 값 표 -----------------------------------------------------------

test("classifyEnforceMarker: 값 표(켜짐 1 · 꺼짐 나머지 전부)", () => {
  assert.equal(classifyEnforceMarker('{"enabled":true}').on, true);
  assert.equal(classifyEnforceMarker('\uFEFF{"enabled":true}').on, true);
  assert.equal(classifyEnforceMarker(null).on, false);
  assert.equal(classifyEnforceMarker(undefined).on, false);
  assert.equal(classifyEnforceMarker('{"enabled":true}', true).on, false);
  assert.equal(classifyEnforceMarker(5).on, false);
  for (const [, text] of OFF_VALUES)
    assert.equal(classifyEnforceMarker(text).on, false, text);
  assert.equal(
    classifyEnforceMarker('{"enabled":"true"}').token,
    "ENABLED_NOT_TRUE",
  );
  assert.equal(classifyEnforceMarker("[true]").token, "NOT_OBJECT");
});

test("enforceBlockReason: MISMATCH ∧ 표지 켜짐일 때만 값이 있고 값 = 사유", () => {
  const on = { on: true };
  const off = { on: false };
  assert.equal(
    enforceBlockReason("MISMATCH", "ROLE_MISMATCH", on),
    "ROLE_MISMATCH",
  );
  assert.equal(enforceBlockReason("MISMATCH", "ROLE_MISMATCH", off), null);
  assert.equal(
    enforceBlockReason("MISMATCH", "ROLE_MISMATCH", undefined),
    null,
  );
  for (const v of ["MATCH", "UNDECIDABLE", "ERROR", "", undefined])
    assert.equal(enforceBlockReason(v, "X", on), null, String(v));
  assert.equal(enforceBlockReason("MISMATCH", "", on), "MISMATCH");
});

// ---- ⑷ S3 인자 계약 등재 ----------------------------------------------------------------

test("레지스트리: seat-role-bind-cli 계약 = 손으로 적은 필수 5개 · 6번째 항목", () => {
  assert.equal(CLI_CONTRACTS.length, 6);
  const c = CLI_CONTRACTS.find((x) => x.id === "seat-role-bind-cli");
  assert.ok(c);
  assert.equal(c.scriptBasename, "scripts/relay/seat-role-bind-cli.mjs");
  assert.deepEqual(
    c.requiredArgs.map((r) => r.flags.join("|")),
    [
      "--record-only",
      "--terminal-list",
      "--worktree",
      "--role",
      "--registry-path",
    ],
  );
});

for (const [label, path] of [
  ["12-07 HOLD 적용 고정 사본(라이브와 같은 바이트)", HOLD_FIXTURE],
  ["새 S3 적용 고정 사본", S3_FIXTURE],
]) {
  test(`인자 계약: ${label} 는 6개 CLI 전부 PASS · ALL_OK`, () => {
    const result = runContractCheck(readFileSync(path, "utf8"));
    assert.equal(result.findings.length, 6);
    for (const f of result.findings)
      assert.equal(f.reasonCode, REASON.PASS, `${f.id}: ${f.detail}`);
    assert.equal(result.ok, true);
  });
}

// ---- ⑸ 패치 문서 · 새 고정 사본 -----------------------------------------------------------

const lf = (s) => s.replace(/\r\n/g, "\n");

function readS3Blocks() {
  const doc = lf(readFileSync(PATCH_DOC, "utf8"));
  const fences = [...doc.matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) =>
    m[1].replace(/\s+$/, ""),
  );
  return { doc, anchor: fences[0], insert: fences[1], count: fences.length };
}

test("패치 문서: 코드펜스 2개(앵커 한 줄 · 삽입 블록) · 지문 래퍼 함수 이름 글자 0", () => {
  const b = readS3Blocks();
  assert.equal(b.count, 2);
  assert.equal(b.anchor.split("\n").length, 1);
  assert.equal(b.anchor, 'Write-Host "[2/3] 배정 기록 생성 (dispatch)"');
  assert.ok(b.insert.includes("enforce_block"));
  // 실문서 수 단언(control-room-patch-canonical-sync.test.mjs = 3)을 건드리지 않으려면 이 이름이 없어야 한다.
  assert.ok(!b.doc.includes("Invoke-SeatProof" + "Gate"));
});

test("패치 문서를 12-07 고정 사본의 앵커 «바로 앞»에 적용하면 새 고정 사본과 바이트가 같다", () => {
  const { anchor, insert } = readS3Blocks();
  const before = lf(readFileSync(HOLD_FIXTURE, "utf8"));
  const occurrences = before.split(`\n${anchor}\n`).length - 1;
  assert.equal(occurrences, 1, "앵커 줄은 사본에 정확히 1번");
  const applied = before.replace(`\n${anchor}\n`, `\n${insert}\n${anchor}\n`);
  assert.equal(applied, lf(readFileSync(S3_FIXTURE, "utf8")));
});

test("새 고정 사본의 지문 래퍼 함수 지문 = 정본(64e900c5…) -- 편집이 함수 본문 «밖»이다 (WRAPPER_CHANGED: NO · exit 0)", () => {
  const r = spawnSync(process.execPath, [SHAPE_CLI, "--script", S3_FIXTURE], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^WRAPPER_CHANGED: NO$/m);
});

test("새 고정 사본: S3 블록은 S2 블록 끝 줄 «뒤»이고 [2/3] 줄 «앞»이다 (S2 블록 줄은 무변)", () => {
  const text = lf(readFileSync(S3_FIXTURE, "utf8"));
  const s2End = text.indexOf("[HYK-402 기록만] seat_bind=");
  const s3 = text.indexOf("HYK-402 S3 (표지 뒤 차단");
  // 같은 문자열이 위쪽 다른 줄에도 있으므로 «열 0 줄 전체»가 이 문자열인 행을 S3 블록 뒤에서 찾는다.
  const dispatch = text.indexOf(
    '\nWrite-Host "[2/3] 배정 기록 생성 (dispatch)"\n',
    s3,
  );
  assert.ok(s2End > 0 && s3 > s2End && dispatch > s3);
  // S3 블록 줄만 더해졌다: 12-07 사본의 모든 줄이 순서대로 그대로 남아 있다.
  const oldLines = lf(readFileSync(HOLD_FIXTURE, "utf8")).split("\n");
  const newLines = text.split("\n");
  assert.equal(newLines.length - oldLines.length, 10);
  const rest = newLines.filter((_, i) => i < 727 - 1 || i >= 727 - 1 + 10);
  assert.deepEqual(rest, oldLines);
});

// ---- ⑹ ps1 -- 파서 · 블록 «실행» (pwsh 없으면 사유 있는 skip) -----------------------

function findPwsh() {
  for (const exe of ["pwsh", "powershell"]) {
    const r = spawnSync(
      exe,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$PSVersionTable.PSVersion.Major",
      ],
      { encoding: "utf8" },
    );
    if (r.status === 0) return exe;
  }
  return null;
}

test("새 고정 사본 전체가 PowerShell 파서 오류 0 (pwsh 없으면 사유 있는 skip)", (t) => {
  const exe = findPwsh();
  if (!exe) {
    t.skip(
      "pwsh/powershell 이 이 기계에 없다 -- 파서 검증 불가(사유: 실행기 부재)",
    );
    return;
  }
  withTempDir((dir) => {
    const ps1 = join(dir, "s3-fixture.ps1");
    writeFileSync(ps1, "\uFEFF" + lf(readFileSync(S3_FIXTURE, "utf8")), "utf8");
    const parseCmd =
      `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1.replace(/'/g, "''")}',[ref]$t,[ref]$e);` +
      "if($e.Count -gt 0){$e|ForEach-Object{'PARSE_ERROR: '+$_.Message+' @'+$_.Extent.StartLineNumber};exit 3}else{'PARSE_OK'}";
    const r = spawnSync(
      exe,
      ["-NoProfile", "-NonInteractive", "-Command", parseCmd],
      {
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /PARSE_OK/);
  });
});

// 삽입 블록을 합성 ps1 조각으로 자식 pwsh 에서 «실행»한다. $seatBindObj 만 합성한다(S2 블록이
// 파싱해 둔 값). 관제실 파일 · orca · 네트워크 0. ErrorActionPreference Stop 은 배달기와 같다.
function runS3Block(exe, dir, seatBindObjSetup) {
  const { insert } = readS3Blocks();
  const script = [
    '$ErrorActionPreference = "Stop"',
    "$Role = 'CODER'",
    seatBindObjSetup,
    insert,
    'Write-Output "CONTINUED"',
  ].join("\n");
  const ps1 = join(dir, `block-${Math.random().toString(16).slice(2)}.ps1`);
  writeFileSync(ps1, "\uFEFF" + script, "utf8");
  return spawnSync(exe, ["-NoProfile", "-NonInteractive", "-File", ps1], {
    encoding: "utf8",
    timeout: 90_000,
  });
}

const OBJ = (json) => `$seatBindObj = '${json}' | ConvertFrom-Json`;

test("블록 «실행»: 차단 필드가 있을 때만 exit 13 으로 멈춘다(CONTINUED 안 찍힘 · 거부 문구) · 그 밖은 전부 계속", (t) => {
  const exe = findPwsh();
  if (!exe) {
    t.skip(
      "pwsh/powershell 이 이 기계에 없다 -- 실행 검증 불가(사유: 실행기 부재)",
    );
    return;
  }
  withTempDir((dir) => {
    const stop = runS3Block(
      exe,
      dir,
      OBJ(
        '{"verdict":"MISMATCH","reason":"ROLE_MISMATCH","enforce_block":"ROLE_MISMATCH"}',
      ),
    );
    assert.equal(stop.status, 13, `${stop.stdout}${stop.stderr}`);
    assert.match(stop.stdout, /SEAT_ROLE_BIND_REFUSED: .*reason=ROLE_MISMATCH/);
    assert.doesNotMatch(stop.stdout, /CONTINUED/);

    const go = [
      [
        "필드 없음(MISMATCH · 표지 꺼짐)",
        OBJ('{"verdict":"MISMATCH","reason":"ROLE_MISMATCH"}'),
      ],
      ["필드 없음(MATCH)", OBJ('{"verdict":"MATCH","reason":"ROLE_MATCH"}')],
      ["필드가 빈 문자열", OBJ('{"verdict":"MISMATCH","enforce_block":""}')],
      ["필드가 null", OBJ('{"verdict":"MISMATCH","enforce_block":null}')],
      ["$seatBindObj = $null (CLI 출력 못 읽음)", "$seatBindObj = $null"],
      ["$seatBindObj 미정의 (CLI 부재 경로)", ""],
    ];
    for (const [name, setup] of go) {
      const r = runS3Block(exe, dir, setup);
      assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout, /CONTINUED/, name);
      assert.doesNotMatch(r.stdout, /SEAT_ROLE_BIND_REFUSED/, name);
    }
  });
});
