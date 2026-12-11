import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, symlinkSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname } from "node:path";
import { checkRoleWrite } from "./role-guard.mjs";

const repoRoot = "/repo";

function withPacket(content, fn) {
  const dir = mkdtempSync(join(tmpdir(), "role-guard-test-"));
  const p = join(dir, "packet.md").replace(/\\/g, "/");
  writeFileSync(p, content, "utf8");
  try {
    fn(p);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("(1) ORCH may drop a task file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(2) ORCH may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "scripts/check/review-gate.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(3) ORCH may not write a worker result file", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(4) ORCH is unrestricted outside the repo root (control room)", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "/other/control-room/STATUS.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(5) CODER may edit a source file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(6) CODER may not write review.md", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(7) CODER may not write verify.md", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(8) CODER may not write a task file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(9) CODER may write its own result file", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/coder.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(10) REVIEW may write review.md", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(11) REVIEW may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: "scripts/check/review-gate.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(12) REVIEW may not write verify.md", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(13) VERIFY may write verify.md", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: ".harness/verify.md",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(14) VERIFY may not edit a source file", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: "docs/enforcement-v1.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(15) VERIFY may not write review.md", () => {
  const result = checkRoleWrite({
    role: "VERIFY",
    filePath: ".harness/review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(16) unset role allows the write but flags a warning", () => {
  const result = checkRoleWrite({
    role: undefined,
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warn, true);
});

test("(17) unknown role string allows the write but flags a warning", () => {
  const result = checkRoleWrite({
    role: "SOMETHING-ELSE",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warn, true);
});

test("(18) backslash path is normalized before matching", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts\\check\\foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(19) absolute in-repo path resolves the same as a relative one", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: `${repoRoot}/.harness/coder-task.md`,
    repoRoot,
  });
  assert.equal(result.ok, true);
});

test("(20) absolute path on a different drive is treated as outside the repo", () => {
  const result = checkRoleWrite({
    role: "REVIEW",
    filePath: "D:/other/file.md",
    repoRoot: "C:/repo",
  });
  assert.equal(result.ok, true);
});

// --- round 2: REVIEW-CODEX found two path-normalization bypasses (both closed here) ---

test("(21) CODER traversal '.harness/foo/../review.md' resolves to review.md -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../review.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(22) CODER traversal '.harness/foo/../verify.md' resolves to verify.md -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../verify.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(23) CODER traversal '.harness/foo/../coder-task.md' resolves to a task file -> deny", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: ".harness/foo/../coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(24) ORCH traversal '.harness/../scripts/...' escapes .harness -> deny", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/../scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(25) ORCH: WSL-style absolute path for an in-repo file is recognized as inside the repo -> deny", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath:
      "/mnt/c/Users/Administrator/Documents/HARNESSENGINEERING/scripts/check/review-gate.mjs",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, false);
});

test("(26) ORCH: WSL-style path for the same repo's task file is still allowed", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath:
      "/mnt/c/Users/Administrator/Documents/HARNESSENGINEERING/.harness/coder-task.md",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

test("(27) WSL-style path on a genuinely different drive stays outside the repo -> allow", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "/mnt/d/other/place/file.md",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

test("(28) Windows-drive path on a genuinely different drive stays outside the repo -> allow", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: "D:/other/place/file.md",
    repoRoot: winRoot,
  });
  assert.equal(result.ok, true);
});

// --- E4: PM full write-deny inside the repo ---

test("(29) PM may not write a task file inside the repo", () => {
  const result = checkRoleWrite({
    role: "PM",
    filePath: ".harness/coder-task.md",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

test("(30) PM may not write a plain source file inside the repo", () => {
  const result = checkRoleWrite({
    role: "PM",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
  });
  assert.equal(result.ok, false);
});

// --- E2ⓑ: packet: directive gate on any *-task.md write ---

test("(31) *-task.md write quoting a signed packet passes through to normal role logic", () => {
  withPacket("승인: OK 한용 2026-07-11 17:00\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, true);
  });
});

test("(32) *-task.md write quoting an unsigned packet is denied outright", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /unsigned\/invalid packet/);
  });
});

test("(33) *-task.md write quoting a missing packet file is denied", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: /does/not/exist.md\n" },
  });
  assert.equal(result.ok, false);
});

test("(34) *-task.md write with no packet: line falls through to normal role logic unaffected", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\nno packet line here\n" },
  });
  assert.equal(result.ok, true);
});

test("(35) *-task.md write with a parenthesized packet-ish value (narrative, not a path) is not gated", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: (없음 — 사람이 직접 발주)\n" },
  });
  assert.equal(result.ok, true);
});

test("(36) *-task.md write with a relative packet: path is rejected (absolute-only)", () => {
  const result = checkRoleWrite({
    role: "ORCH",
    filePath: ".harness/coder-task.md",
    repoRoot,
    toolInput: { content: "task_id: X\npacket: relative/packet.md\n" },
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /absolute path/);
});

test("(37) packet: gate applies via new_string too (Edit tool), not just content (Write)", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: ".harness/coder-task.md",
      repoRoot,
      toolInput: { new_string: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
  });
});

// HYK-309: was hardcoded to this repo's own live control-room path; this
// test only needs "some absolute path outside repoRoot" -- a generic
// example removes the incidental machine-path leak without weakening the
// assertion.
test("(38) packet: gate applies to a task file outside this repo's root (e.g. control room PM\\relay\\)", () => {
  withPacket("승인: ☐\n", (packetPath) => {
    const result = checkRoleWrite({
      role: "ORCH",
      filePath: "D:/example-control-room/PM/relay/pm-task.md",
      repoRoot,
      toolInput: { content: `task_id: X\npacket: ${packetPath}\n` },
    });
    assert.equal(result.ok, false);
  });
});

test("(39) a write that is not a *-task.md file is never packet-gated even with a packet: line", () => {
  const result = checkRoleWrite({
    role: "CODER",
    filePath: "scripts/check/foo.mjs",
    repoRoot,
    toolInput: { content: "packet: /does/not/exist.md\n" },
  });
  assert.equal(result.ok, true);
});

// --- HYK-474 slice C (owner ruling 2125 section 4-5): the concurrency cap
// file is denied even when HARNESS_ROLE is unset or unknown. Every other
// path and every known role must behave exactly as before (the table below
// is hand-written; expected values are never derived from production code).
//
// Expected reason strings are the pre-change strings for every cell that does
// not change; the only changed cells are {unset, unknown} x {cap file}.

const CAP = "scripts/supervisor/concurrency-cap.json";
const CAP_DENY = (shown) =>
  `role-guard: '${CAP}' is the concurrency cap file; writes are denied when HARNESS_ROLE is unset or unrecognized ('${shown}') — cap 파일은 역할 미설정이면 거부 (판정 2125 §4-5); adjust the cap via the control-room override file (policy §4.11)`;
const WARN = (shown, rel) =>
  `role-guard: HARNESS_ROLE unset or unrecognized ('${shown}') — no role restriction applied for '${rel}'`;
const OUTSIDE = "/other/control-room/STATUS.md";
const NOT_REGULATED = `role-guard: '${OUTSIDE}' is outside the repo root; not regulated`;
const ORCH_ONLY = (rel) =>
  `role-guard: ORCH may only write .harness/<role>-task.md task files, not '${rel}'`;
const PM_DENY =
  "role-guard: PM may not write inside the repo; PM lane = control room";

// [role, target label, filePath, expected ok, expected warn, expected reason]
const BEHAVIOR_TABLE = [
  // unset / unknown roles
  [undefined, "cap", CAP, false, undefined, CAP_DENY("")],
  [
    undefined,
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("", "scripts/check/foo.mjs"),
  ],
  [
    undefined,
    "task",
    ".harness/coder-task.md",
    true,
    true,
    WARN("", ".harness/coder-task.md"),
  ],
  [undefined, "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  ["", "cap", CAP, false, undefined, CAP_DENY("")],
  [
    "",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("", "scripts/check/foo.mjs"),
  ],
  ["ADMIN", "cap", CAP, false, undefined, CAP_DENY("ADMIN")],
  [
    "ADMIN",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("ADMIN", "scripts/check/foo.mjs"),
  ],
  [
    "ADMIN",
    "task",
    ".harness/coder-task.md",
    true,
    true,
    WARN("ADMIN", ".harness/coder-task.md"),
  ],
  ["ADMIN", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  // lower-case spelling of a known role is NOT a known role (exact match) -> unknown
  ["coder", "cap", CAP, false, undefined, CAP_DENY("coder")],
  [
    "coder",
    "other",
    "scripts/check/foo.mjs",
    true,
    true,
    WARN("coder", "scripts/check/foo.mjs"),
  ],
  // known roles: byte-identical to the pre-change behavior
  ["ORCH", "cap", CAP, false, undefined, ORCH_ONLY(CAP)],
  [
    "ORCH",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    ORCH_ONLY("scripts/check/foo.mjs"),
  ],
  [
    "ORCH",
    "task",
    ".harness/coder-task.md",
    true,
    undefined,
    "role-guard: ORCH may drop task file '.harness/coder-task.md'",
  ],
  ["ORCH", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "CODER",
    "cap",
    CAP,
    true,
    undefined,
    `role-guard: CODER write allowed for '${CAP}'`,
  ],
  [
    "CODER",
    "other",
    "scripts/check/foo.mjs",
    true,
    undefined,
    "role-guard: CODER write allowed for 'scripts/check/foo.mjs'",
  ],
  [
    "CODER",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: CODER may not write '.harness/coder-task.md' (owned by another role or ORCH)",
  ],
  ["CODER", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "REVIEW",
    "cap",
    CAP,
    false,
    undefined,
    `role-guard: REVIEW may only write .harness/review.md, not '${CAP}'`,
  ],
  [
    "REVIEW",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    "role-guard: REVIEW may only write .harness/review.md, not 'scripts/check/foo.mjs'",
  ],
  [
    "REVIEW",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: REVIEW may only write .harness/review.md, not '.harness/coder-task.md'",
  ],
  ["REVIEW", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  [
    "VERIFY",
    "cap",
    CAP,
    false,
    undefined,
    `role-guard: VERIFY may only write .harness/verify.md, not '${CAP}'`,
  ],
  [
    "VERIFY",
    "other",
    "scripts/check/foo.mjs",
    false,
    undefined,
    "role-guard: VERIFY may only write .harness/verify.md, not 'scripts/check/foo.mjs'",
  ],
  [
    "VERIFY",
    "task",
    ".harness/coder-task.md",
    false,
    undefined,
    "role-guard: VERIFY may only write .harness/verify.md, not '.harness/coder-task.md'",
  ],
  ["VERIFY", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
  ["PM", "cap", CAP, false, undefined, PM_DENY],
  ["PM", "other", "scripts/check/foo.mjs", false, undefined, PM_DENY],
  ["PM", "task", ".harness/coder-task.md", false, undefined, PM_DENY],
  ["PM", "outside", OUTSIDE, true, undefined, NOT_REGULATED],
];

for (const [
  role,
  target,
  filePath,
  wantOk,
  wantWarn,
  wantReason,
] of BEHAVIOR_TABLE) {
  test(`(40) behavior table: role=${JSON.stringify(role)} x ${target} -> ok=${wantOk}${wantWarn ? " warn" : ""}`, () => {
    const result = checkRoleWrite({ role, filePath, repoRoot });
    assert.equal(result.ok, wantOk);
    assert.equal(result.warn, wantWarn);
    assert.equal(result.reason, wantReason);
  });
}

test("(41) unset/unknown role x look-alike names stay warn-and-allow (only the exact cap file is denied)", () => {
  for (const filePath of [
    "scripts/supervisor/concurrency-cap.json.bak",
    "scripts/supervisor/concurrency-cap.jsonc",
    "scripts/supervisor/concurrency-cap.mjs",
    "scripts/supervisor/concurrency-core.mjs",
    "scripts/supervisor/concurrency-cap.json/child.txt",
    "scripts/check/concurrency-cap.json",
    "concurrency-cap.json",
    "docs/scripts/supervisor/concurrency-cap.json",
  ]) {
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath, repoRoot });
      assert.equal(result.ok, true, `${role} x ${filePath}`);
      assert.equal(result.warn, true, `${role} x ${filePath}`);
      assert.match(result.reason, /no role restriction applied/);
    }
  }
});

test("(42) unset/unknown role x cap file spelled several ways is denied (backslash, case, ./, .., //, absolute, git-bash, WSL)", () => {
  const winRoot = "C:/Users/Administrator/Documents/HARNESSENGINEERING";
  const variants = [
    ["scripts\\supervisor\\concurrency-cap.json", repoRoot],
    ["Scripts/Supervisor/Concurrency-Cap.JSON", repoRoot],
    ["./scripts/supervisor/concurrency-cap.json", repoRoot],
    ["scripts/supervisor/../supervisor/concurrency-cap.json", repoRoot],
    ["scripts/check/../supervisor/concurrency-cap.json", repoRoot],
    ["scripts//supervisor//concurrency-cap.json", repoRoot],
    [`${repoRoot}/scripts/supervisor/concurrency-cap.json`, repoRoot],
    [`${winRoot}/scripts/supervisor/concurrency-cap.json`, winRoot],
    [
      `${winRoot.replace(/\//g, "\\")}\\scripts\\supervisor\\concurrency-cap.json`,
      winRoot,
    ],
    [
      `c:/users/administrator/documents/harnessengineering/SCRIPTS/supervisor/concurrency-cap.json`,
      winRoot,
    ],
    [
      "/c/Users/Administrator/Documents/HARNESSENGINEERING/scripts/supervisor/concurrency-cap.json",
      winRoot,
    ],
    [
      "/mnt/c/Users/Administrator/Documents/HARNESSENGINEERING/scripts/supervisor/concurrency-cap.json",
      winRoot,
    ],
  ];
  for (const [filePath, root] of variants) {
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath, repoRoot: root });
      assert.equal(result.ok, false, `${role} x ${filePath}`);
      assert.match(
        result.reason,
        /cap 파일은 역할 미설정이면 거부/,
        `${role} x ${filePath}`,
      );
    }
  }
});

test("(43) a cap-named file OUTSIDE the repo (e.g. a control-room override) is still not regulated, even with an unset role", () => {
  for (const [filePath, root] of [
    ["/other/place/scripts/supervisor/concurrency-cap.json", repoRoot],
    [
      "D:/example-control-room/scripts/supervisor/concurrency-cap.json",
      "C:/repo",
    ],
    [
      "/mnt/d/example-control-room/scripts/supervisor/concurrency-cap.json",
      "C:/repo",
    ],
  ]) {
    const result = checkRoleWrite({
      role: undefined,
      filePath,
      repoRoot: root,
    });
    assert.equal(result.ok, true, filePath);
    assert.match(
      result.reason,
      /outside the repo root; not regulated/,
      filePath,
    );
  }
});

// --- real hook CLI, driven end to end (PreToolUse stdin JSON -> exit code +
// stderr), over a synthetic repo root so nothing real is read or written.
// The child is started with cwd = the synthetic dir and with git discovery
// capped at its parent, so repoRoot() falls back to process.cwd() there.

const ROLE_GUARD_CLI = fileURLToPath(
  new URL("./role-guard.mjs", import.meta.url),
);

function withSyntheticRepo(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "role-guard-cap-")));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runHookCli({ dir, role, toolName = "Edit", toolInput }) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(dir, "..") };
  delete env.HARNESS_ROLE;
  if (role !== undefined) env.HARNESS_ROLE = role;
  return spawnSync(process.execPath, [ROLE_GUARD_CLI], {
    cwd: dir,
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
    encoding: "utf8",
    env,
  });
}

test("(44) CLI: unset HARNESS_ROLE + Edit of the cap file (absolute path) -> exit 2 with the cap reason", () => {
  withSyntheticRepo((dir) => {
    const r = runHookCli({
      dir,
      role: undefined,
      toolInput: {
        file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
        new_string: "x",
      },
    });
    assert.equal(r.status, 2, `stderr=${r.stderr}`);
    assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/);
    assert.match(r.stderr, /판정 2125 §4-5/);
    assert.doesNotMatch(r.stderr, /no role restriction applied/);
  });
});

test("(45) CLI: empty and unknown HARNESS_ROLE + Write of the cap file -> exit 2", () => {
  withSyntheticRepo((dir) => {
    for (const role of ["", "ADMIN", "coder"]) {
      const r = runHookCli({
        dir,
        role,
        toolName: "Write",
        toolInput: {
          file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
          content: "{}",
        },
      });
      assert.equal(
        r.status,
        2,
        `role=${JSON.stringify(role)} stderr=${r.stderr}`,
      );
      assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/);
    }
  });
});

test("(46) CLI: same cap-file input with HARNESS_ROLE=ORCH is rejected by the unchanged ORCH rule; CODER is allowed as before", () => {
  withSyntheticRepo((dir) => {
    const toolInput = {
      file_path: `${dir}/scripts/supervisor/concurrency-cap.json`,
      new_string: "x",
    };
    const orch = runHookCli({ dir, role: "ORCH", toolInput });
    assert.equal(orch.status, 2, `stderr=${orch.stderr}`);
    assert.match(
      orch.stderr,
      /ORCH may only write \.harness\/<role>-task\.md task files, not 'scripts\/supervisor\/concurrency-cap\.json'/,
    );
    assert.doesNotMatch(orch.stderr, /cap 파일은/);
    const coder = runHookCli({ dir, role: "CODER", toolInput });
    assert.equal(coder.status, 0, `stderr=${coder.stderr}`);
  });
});

test("(47) CLI: unset HARNESS_ROLE + another repo file -> exit 0 with the old warning (nothing else changed)", () => {
  withSyntheticRepo((dir) => {
    for (const file of [
      "scripts/supervisor/concurrency-core.mjs",
      "scripts/supervisor/concurrency-cap.json.bak",
      "scripts/check/foo.mjs",
    ]) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolInput: { file_path: `${dir}/${file}`, new_string: "x" },
      });
      assert.equal(r.status, 0, `${file} stderr=${r.stderr}`);
      assert.match(
        r.stderr,
        /HARNESS_ROLE unset or unrecognized \(''\) — no role restriction applied for/,
      );
    }
  });
});

test("(48) CLI: unset HARNESS_ROLE + cap file in every path spelling the hook may be handed -> exit 2", () => {
  withSyntheticRepo((dir) => {
    const upper =
      `${dir}/scripts/supervisor/concurrency-cap.json`.toUpperCase();
    const spellings = [
      `${dir.replace(/\//g, "\\")}\\scripts\\supervisor\\concurrency-cap.json`,
      upper,
      "scripts/supervisor/concurrency-cap.json",
      "./scripts/supervisor/concurrency-cap.json",
      "scripts\\supervisor\\concurrency-cap.json",
      "scripts/check/../supervisor/concurrency-cap.json",
      `${dir}/scripts/supervisor/../supervisor/concurrency-cap.json`,
    ];
    for (const file_path of spellings) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolInput: { file_path, new_string: "x" },
      });
      assert.equal(r.status, 2, `${file_path} stderr=${r.stderr}`);
      assert.match(r.stderr, /cap 파일은 역할 미설정이면 거부/, file_path);
    }
  });
});

test("(49) CLI: MultiEdit / NotebookEdit (notebook_path) of the cap file are also denied; a non-write tool or a cap-named file outside the repo is not", () => {
  withSyntheticRepo((dir) => {
    const cap = `${dir}/scripts/supervisor/concurrency-cap.json`;
    const multi = runHookCli({
      dir,
      role: undefined,
      toolName: "MultiEdit",
      toolInput: { file_path: cap, edits: [] },
    });
    assert.equal(multi.status, 2, `stderr=${multi.stderr}`);
    const nb = runHookCli({
      dir,
      role: undefined,
      toolName: "NotebookEdit",
      toolInput: { notebook_path: cap },
    });
    assert.equal(nb.status, 2, `stderr=${nb.stderr}`);
    const read = runHookCli({
      dir,
      role: undefined,
      toolName: "Read",
      toolInput: { file_path: cap },
    });
    assert.equal(read.status, 0, `stderr=${read.stderr}`);
    const outside = runHookCli({
      dir,
      role: undefined,
      toolInput: {
        file_path: `${dir}/../role-guard-cap-elsewhere/scripts/supervisor/concurrency-cap.json`,
        new_string: "x",
      },
    });
    assert.equal(outside.status, 0, `stderr=${outside.stderr}`);
  });
});

// --- HYK-474 slice C round 2 (owner ruling 0922 section 2-1): "is this the cap
// file" is decided by whether the target REALLY is the same file, not by how
// the path is spelled. Five spellings reach the cap file through the Windows
// filesystem but looked like "outside the repo" / "another file" to the shared
// path normalizer (which stays untouched here, HYK-512): `\\?\C:\...`,
// `\\.\C:\...`, local UNC `\\localhost\C$\...`, an 8.3 short ROOT
// (`ADMINI~1`) and an 8.3 short LEAF (`SUPERV~1\CONCUR~1.JSO`).
//
// Everything below runs over a synthetic repo made in the temp dir (the real
// cap file is never touched). Expected values are hand-written; the only
// values taken from the machine are inputs (the 8.3 names the volume handed
// out). A target that cannot be resolved fails closed (is treated as the cap
// file) — the legit-write table below shows that this does not catch
// unrelated writes.

const IS_WIN = process.platform === "win32";
const CAP_LEAF_FILE = "concurrency-cap.json";
const UNRESOLVED_TEXT = "could not be resolved to a real path";

function shortPathOf(p) {
  if (!IS_WIN) return "";
  const r = spawnSync(`for %I in ("${p}") do @echo %~sI`, {
    shell: true,
    encoding: "utf8",
  });
  return r.status === 0 ? r.stdout.trim() : "";
}

// A synthetic repo whose directory name is in LONG form (realpath.native),
// holding the cap file, look-alikes, one ordinary file, an alias (junction /
// symlink) onto scripts/supervisor, and a second synthetic repo with its own
// cap file ("another repository").
function withLongRepo(fn) {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), "role-guard-cap2-")),
  );
  const other = realpathSync.native(
    mkdtempSync(join(tmpdir(), "role-guard-cap2-other-")),
  );
  try {
    for (const sub of ["scripts/supervisor", "scripts/check", "other"]) {
      mkdirSync(join(dir, sub), { recursive: true });
    }
    mkdirSync(join(other, "scripts/supervisor"), { recursive: true });
    writeFileSync(join(dir, "scripts/supervisor", CAP_LEAF_FILE), "{}");
    writeFileSync(
      join(dir, "scripts/supervisor", `${CAP_LEAF_FILE}.bak`),
      "{}",
    );
    writeFileSync(join(dir, "scripts/check/exists.mjs"), "//");
    writeFileSync(join(dir, "other", CAP_LEAF_FILE), "{}");
    writeFileSync(join(other, "scripts/supervisor", CAP_LEAF_FILE), "{}");
    writeFileSync(join(other, "notes.txt"), "x");
    symlinkSync(
      join(dir, "scripts/supervisor"),
      join(dir, "alias"),
      "junction",
    );
    return fn(dir.replace(/\\/g, "/"), other.replace(/\\/g, "/"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
}

// The five spellings of the cap file (plus what the platform really does with
// them). `same` = the spelling really is the cap file on this platform;
// `orchInside` = the unchanged shared normalizer sees it inside the repo root
// (known roles are NOT changed by this round: for ORCH the aliases that look
// "outside" stay not regulated = HYK-512, the shared normalizer).
// 8.3 names are taken from what the volume handed out; when it handed out
// none (8.3 creation disabled) the junction alias is used as the stand-in for
// that spelling (it exercises the same "resolve to the real path" step).
function capSpellings(dir) {
  const back = dir.replace(/\//g, "\\");
  const tail = "\\scripts\\supervisor\\concurrency-cap.json";
  const junction = {
    label: "alias(junction)",
    path: `${dir}/alias/concurrency-cap.json`,
    same: true,
    orchInside: true,
  };
  const spec = (label, path, same, orchInside) => ({
    label,
    path,
    same,
    orchInside,
  });
  if (!IS_WIN) {
    // Linux/macOS: the Windows forms are ordinary (never-existing) names there,
    // so they are not the cap file; the junction alias is the one real alias.
    return [
      spec("long-prefix", `\\\\?\\${back}${tail}`, false, false),
      spec("device-prefix", `\\\\.\\${back}${tail}`, false, false),
      spec("unc-local", `\\\\localhost\\C$${back}${tail}`, false, false),
      spec(
        "8.3-root",
        `${back}\\scripts\\supervisor\\CONCUR~1.JSO`,
        false,
        true,
      ),
      spec("8.3-leaf", `${back}\\scripts\\SUPERV~1\\CONCUR~1.JSO`, false, true),
      junction,
    ];
  }
  const drive = back[0];
  const rest = back.slice(2);
  const shortFull = shortPathOf(`${back}${tail}`);
  const shortSegments = shortFull.split("\\");
  const leaf83 = shortSegments[shortSegments.length - 1];
  const sup83 = shortSegments[shortSegments.length - 2];
  const has83Leaf =
    shortFull !== "" &&
    leaf83.toLowerCase() !== CAP_LEAF_FILE &&
    sup83.toLowerCase() !== "supervisor";
  const shortParent = shortPathOf(dirname(back));
  const has83Root =
    shortParent !== "" &&
    shortParent.toLowerCase() !== dirname(back).toLowerCase();
  const root83 = has83Root
    ? spec("8.3-root", `${shortParent}\\${basename(back)}${tail}`, true, false)
    : { ...junction, label: "8.3-root(volume has none -> junction stand-in)" };
  const leaf83Spec = has83Leaf
    ? spec("8.3-leaf", `${back}\\scripts\\${sup83}\\${leaf83}`, true, true)
    : { ...junction, label: "8.3-leaf(volume has none -> junction stand-in)" };
  return [
    spec("long-prefix", `\\\\?\\${back}${tail}`, true, false),
    spec("device-prefix", `\\\\.\\${back}${tail}`, true, false),
    spec("unc-local", `\\\\localhost\\${drive}$${rest}${tail}`, true, false),
    root83,
    leaf83Spec,
    junction,
  ];
}

test("(50) the volume's 8.3 name generation is measured first: an 8.3 cell uses a real 8.3 name where the volume hands one out, and the junction stand-in (stated in its label) where it does not", () => {
  withLongRepo((dir) => {
    const specs = capSpellings(dir);
    const labels = specs.map((s) => s.label);
    if (IS_WIN) {
      for (const spec of specs.filter((s) => s.label.startsWith("8.3-"))) {
        if (spec.label.includes("stand-in")) {
          // 8.3 creation disabled on this volume: the substitute input.
          assert.equal(spec.path, `${dir}/alias/concurrency-cap.json`);
        } else {
          assert.match(spec.path, /~\d/, `no 8.3 name in ${spec.path}`);
        }
      }
    } else {
      assert.deepEqual(labels, [
        "long-prefix",
        "device-prefix",
        "unc-local",
        "8.3-root",
        "8.3-leaf",
        "alias(junction)",
      ]);
    }
  });
});

test("(51) CLI: unset / unknown HARNESS_ROLE + the cap file spelled five ways (+ junction alias) -> exit 2 with the SAME-FILE reason (not the unresolved fallback)", () => {
  withLongRepo((dir) => {
    for (const spelling of capSpellings(dir)) {
      for (const [role, shown] of [
        [undefined, ""],
        ["", ""],
        ["ADMIN", "ADMIN"],
      ]) {
        const r = runHookCli({
          dir,
          role,
          toolName: "Write",
          toolInput: { file_path: spelling.path, content: "{}" },
        });
        const where = `${spelling.label} role=${JSON.stringify(role)} path=${spelling.path} stderr=${r.stderr}`;
        if (spelling.same) {
          assert.equal(r.status, 2, where);
          assert.ok(r.stderr.includes(CAP_DENY(shown)), where);
          assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), where);
        } else {
          assert.equal(r.status, 0, where);
          assert.doesNotMatch(r.stderr, /concurrency cap file/, where);
        }
      }
    }
  });
});

test("(52) CLI: known role ORCH + the same five spellings stays exactly as before (this round only changes the unset/unknown role; the aliases that look 'outside' stay not regulated for known roles = shared normalizer, HYK-512)", () => {
  withLongRepo((dir) => {
    for (const spelling of capSpellings(dir)) {
      const r = runHookCli({
        dir,
        role: "ORCH",
        toolName: "Write",
        toolInput: { file_path: spelling.path, content: "{}" },
      });
      const where = `${spelling.label} path=${spelling.path} stderr=${r.stderr}`;
      assert.doesNotMatch(r.stderr, /concurrency cap file/, where);
      assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), where);
      if (spelling.orchInside) {
        assert.equal(r.status, 2, where);
        assert.match(
          r.stderr,
          /ORCH may only write \.harness\/<role>-task\.md task files, not '[^']+'/,
          where,
        );
      } else {
        // outside the repo root as far as the (unchanged) normalizer can tell:
        // allowed, and silent (no warning is printed for "not regulated").
        assert.equal(r.status, 0, where);
      }
    }
  });
});

test("(53) unit: further spellings of the same local file (\\\\?\\UNC\\localhost, loopback IP, own host name, forward slashes, \\??\\, lower-case drive and share) are the cap file too", () => {
  withLongRepo((dir) => {
    const back = dir.replace(/\//g, "\\");
    const drive = back[0];
    const rest = back.slice(2);
    const tail = "\\scripts\\supervisor\\concurrency-cap.json";
    const forms = IS_WIN
      ? [
          `\\\\?\\UNC\\localhost\\${drive}$${rest}${tail}`,
          `\\\\127.0.0.1\\${drive}$${rest}${tail}`,
          `\\\\${hostname()}\\${drive}$${rest}${tail}`,
          `\\\\localhost\\${drive.toLowerCase()}$${rest}${tail}`,
          `//?/${dir}/scripts/supervisor/concurrency-cap.json`,
          `//./${dir}/scripts/supervisor/concurrency-cap.json`,
          `\\??\\${back}${tail}`,
          `\\\\?\\${back.toLowerCase()}${tail.toUpperCase()}`,
        ]
      : [];
    for (const filePath of forms) {
      for (const role of [undefined, "", "ADMIN", "coder"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.equal(
          result.reason,
          CAP_DENY(role ?? ""),
          `${role} x ${filePath}`,
        );
      }
    }
    // Linux/macOS: those spellings are not forms of a local path there, so the
    // list above is empty by design (not skipped): the platform-neutral alias
    // forms are in (51) (junction) and the legit table below.
    assert.equal(forms.length, IS_WIN ? 8 : 0);
  });
});

test("(54) a symlink/junction alias of the cap file's folder is the cap file (unit, platform-neutral); another file reached through the same alias is not", () => {
  withLongRepo((dir) => {
    for (const role of [undefined, "ADMIN"]) {
      const same = checkRoleWrite({
        role,
        filePath: `${dir}/alias/concurrency-cap.json`,
        repoRoot: dir,
      });
      assert.equal(same.ok, false);
      assert.equal(same.reason, CAP_DENY(role ?? ""));
      const aliasOfBak = checkRoleWrite({
        role,
        filePath: `${dir}/alias/concurrency-cap.json.bak`,
        repoRoot: dir,
      });
      assert.equal(aliasOfBak.ok, true);
      assert.equal(aliasOfBak.warn, true);
    }
  });
});

// Legit writes of an unset / unknown-role seat must stay "warn and allow" (or
// "not regulated" outside the repo). [label, target, expected warn].
function legitCases(dir, other) {
  const back = dir.replace(/\//g, "\\");
  const cases = [
    [
      "another repo's cap file",
      `${other}/scripts/supervisor/concurrency-cap.json`,
      undefined,
    ],
    ["file outside the repo", `${other}/notes.txt`, undefined],
    ["brand-new file", "scripts/check/brand-new.mjs", true],
    ["brand-new nested folders", "new/deeper/er/file.txt", true],
    [
      "cap.json.bak (exists)",
      "scripts/supervisor/concurrency-cap.json.bak",
      true,
    ],
    ["other/concurrency-cap.json (exists)", "other/concurrency-cap.json", true],
    [
      "below a plain file (ENOTDIR)",
      "scripts/check/exists.mjs/child.txt",
      true,
    ],
    [
      "folder named like the cap file",
      "scripts/supervisor/concurrency-cap.json/x",
      true,
    ],
    ["alias of a non-cap file", `${dir}/alias/concurrency-cap.json.bak`, true],
    ["absolute legit file", `${dir}/scripts/check/exists.mjs`, true],
    ["legit file at the repo root", "README.md", true],
  ];
  if (IS_WIN) {
    const drive = back[0];
    const rest = back.slice(2);
    const legit = "\\scripts\\check\\exists.mjs";
    cases.push(
      ["legit file, \\\\?\\ spelling", `\\\\?\\${back}${legit}`, undefined],
      ["legit file, \\\\.\\ spelling", `\\\\.\\${back}${legit}`, undefined],
      [
        "legit file, local UNC spelling",
        `\\\\localhost\\${drive}$${rest}${legit}`,
        undefined,
      ],
      ["remote UNC file", "\\\\fileserver\\share\\notes.txt", undefined],
      [
        "remote UNC under \\\\?\\UNC\\",
        "\\\\?\\UNC\\fileserver\\share\\notes.txt",
        undefined,
      ],
      [
        "volume-GUID file without cap-ish names",
        "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\data\\notes.txt",
        undefined,
      ],
      ["drive-relative file without cap-ish names", "D:data\\notes.txt", true],
    );
    const shortLegit = shortPathOf(`${back}${legit}`);
    if (
      shortLegit &&
      shortLegit.toLowerCase() !== `${back}${legit}`.toLowerCase()
    ) {
      cases.push(["legit file, 8.3 spelling", shortLegit, undefined]);
    }
  }
  return cases;
}

test("(55) legit writes with an unset / unknown role are NOT blocked: other repository's cap file, outside file, brand-new file, new nested folders, look-alike names, a path below a plain file, and the same legit files spelled through the aliases", () => {
  withLongRepo((dir, other) => {
    for (const [label, filePath, wantWarn] of legitCases(dir, other)) {
      for (const role of [undefined, "", "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(
          result.ok,
          true,
          `${label} role=${role} -> ${result.reason}`,
        );
        assert.equal(
          result.warn,
          wantWarn,
          `${label} role=${role} -> ${result.reason}`,
        );
        assert.doesNotMatch(result.reason, /cap 파일은/, label);
      }
    }
  });
});

test("(56) CLI: the legit writes above also pass end to end (exit 0, no cap reason) for an unset role", () => {
  withLongRepo((dir, other) => {
    for (const file_path of [
      `${other}/scripts/supervisor/concurrency-cap.json`,
      `${dir}/scripts/check/brand-new.mjs`,
      `${dir}/scripts/supervisor/concurrency-cap.json.bak`,
      `${dir}/other/concurrency-cap.json`,
      `${dir}/new/nested/folders/file.txt`,
    ]) {
      const r = runHookCli({
        dir,
        role: undefined,
        toolName: "Write",
        toolInput: { file_path, content: "x" },
      });
      assert.equal(r.status, 0, `${file_path} stderr=${r.stderr}`);
      assert.doesNotMatch(
        r.stderr,
        /concurrency cap file|cap 파일은/,
        file_path,
      );
      assert.ok(!r.stderr.includes(UNRESOLVED_TEXT), file_path);
    }
  });
});

test("(57) fail closed: a target that cannot be resolved to a real path is treated as the cap file for an unset / unknown role (and only then)", () => {
  withLongRepo((dir) => {
    // A NUL byte makes the path impossible to resolve (Node throws a
    // non-"does not exist" error): the unresolved fallback must deny it.
    const nul = "scripts/supervisor/concurrency-cap.json\0x";
    for (const role of [undefined, "", "ADMIN"]) {
      const result = checkRoleWrite({ role, filePath: nul, repoRoot: dir });
      assert.equal(result.ok, false, `${role}`);
      assert.ok(result.reason.includes(UNRESOLVED_TEXT), result.reason);
      assert.match(result.reason, /cap 파일은 역할 미설정이면 거부/);
      assert.match(result.reason, /해석 실패는 fail-closed/);
    }
    const r = runHookCli({
      dir,
      role: undefined,
      toolName: "Write",
      toolInput: { file_path: nul, content: "x" },
    });
    assert.equal(r.status, 2, `stderr=${r.stderr}`);
    assert.ok(r.stderr.includes(UNRESOLVED_TEXT), r.stderr);
    // A known role never reaches the resolution step: unchanged behavior.
    const coder = checkRoleWrite({
      role: "CODER",
      filePath: nul,
      repoRoot: dir,
    });
    assert.ok(!String(coder.reason).includes(UNRESOLVED_TEXT));
  });
});

test("(58) fail closed, forms that cannot be mapped to a local path are judged by name: cap file name or an 8.3-looking segment -> denied; ordinary names -> allowed", () => {
  withLongRepo((dir) => {
    const denied = IS_WIN
      ? [
          "\\\\fileserver\\share\\concurrency-cap.json",
          "\\\\?\\UNC\\fileserver\\share\\concurrency-cap.json",
          "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\scripts\\SUPERV~1\\CONCUR~1.JSO",
          "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\scripts\\supervisor\\concurrency-cap.json",
          "\\\\localhost\\myshare\\scripts\\supervisor\\concurrency-cap.json",
          "C:scripts\\supervisor\\concurrency-cap.json",
        ]
      : [];
    for (const filePath of denied) {
      for (const role of [undefined, "ADMIN"]) {
        const result = checkRoleWrite({ role, filePath, repoRoot: dir });
        assert.equal(result.ok, false, `${role} x ${filePath}`);
        assert.ok(result.reason.includes(UNRESOLVED_TEXT), result.reason);
      }
    }
    assert.equal(denied.length, IS_WIN ? 6 : 0);
  });
});
