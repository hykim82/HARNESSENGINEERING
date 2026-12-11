// HYK-368-ci-skip-observe-1: drives scripts/check/ci-skip-observe.mjs against
// SYNTHETIC runner logs written into mkdtemp dirs -- never the real `.harness`,
// never a real CI run, never a real GitHub call. Every expected value below is
// a hand-written literal (the observer's own output is never used to build an
// expectation).
//
// What is pinned: (1) the spec-reporter skip-line extraction, (2) the
// registry comparison (registered / NOT registered / registry-unseen), (3) the
// "observation unavailable" notice for every missing/unreadable input (never a
// silent zero), (4) rc is ALWAYS 0 (shadow), (5) the annotation caps, (6) the
// real registry file's own shape + the "executor-absent skips are NOT
// registered" rule, (7) the wiring in ambient-sweep-report.mjs lives in
// ambient-sweep-report.test.mjs (existing report bytes + rc unchanged).
//
// HONEST LIMIT: the spec skip-line shape (`﹣ <name> (<ms>ms) # <reason>`) was
// captured on this machine's Node (v26); CI pins Node 20 whose spec reporter
// was NOT run here. A shape change degrades to the "extracted count != runner
// summary" notice, never to a silent 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractSkips,
  observeSkips,
  runObserveCli,
  loadRegistry,
  MAX_UNREGISTERED_SHOWN,
} from "./ci-skip-observe.mjs";

const SKIP = "﹣"; // ﹣ small hyphen-minus: the spec reporter's skip symbol
const INFO = "ℹ"; // ℹ

function skipLine(name, reason, indent = "") {
  return `${indent}${SKIP} ${name} (0.5ms) # ${reason}`;
}
function passLine(name, indent = "") {
  return `${indent}✔ ${name} (0.5ms)`;
}
function summaryLines({ tests, skipped }) {
  return [
    `${INFO} tests ${tests}`,
    `${INFO} suites 0`,
    `${INFO} pass ${tests - skipped}`,
    `${INFO} fail 0`,
    `${INFO} cancelled 0`,
    `${INFO} skipped ${skipped}`,
    `${INFO} todo 0`,
    `${INFO} duration_ms 12.5`,
  ];
}
function spec(lines) {
  return `${lines.join("\n")}\n`;
}

const REGISTRY = {
  version: 1,
  entries: [
    {
      id: "alpha",
      name_contains: "synthetic-alpha cell",
      file: "scripts/check/synthetic.test.mjs",
      reason: "synthetic reason A",
      basis: "synthetic basis A",
    },
    {
      id: "beta",
      name_contains: "synthetic-beta cell",
      file: "scripts/check/synthetic.test.mjs",
      reason: "synthetic reason B",
      basis: "synthetic basis B",
    },
  ],
};

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "ci-skip-observe-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function writeLog(dir, name, text) {
  writeFileSync(join(dir, name), text, "utf8");
}
function writeRegistry(dir, obj = REGISTRY) {
  const p = join(dir, "registry.json");
  writeFileSync(p, typeof obj === "string" ? obj : JSON.stringify(obj), "utf8");
  return p;
}

test("extractSkips: spec 줄에서 skip 칸 이름과 사유만 뽑는다 (통과·todo 줄은 안 뽑고, 들여쓰기·색 문자 무관)", () => {
  const text = spec([
    passLine("plain pass"),
    skipLine("opt skip true", "SKIP"),
    skipLine("opt skip reason", "no pwsh here (사유: 실행기 부재)"),
    "▶ suite A",
    skipLine("nested skipped", "nested reason", "  "),
    `  ✔ todo one (0.1ms) # later`,
    `\u001b[90m${SKIP} colored skip (0.1ms) # SKIP\u001b[39m`,
    ...summaryLines({ tests: 6, skipped: 4 }),
  ]);
  const { skips, summarySkipped } = extractSkips(text);
  assert.deepEqual(skips, [
    { name: "opt skip true", reason: "SKIP" },
    { name: "opt skip reason", reason: "no pwsh here (사유: 실행기 부재)" },
    { name: "nested skipped", reason: "nested reason" },
    { name: "colored skip", reason: "SKIP" },
  ]);
  assert.equal(summarySkipped, 4);
});

test("extractSkips: 입력이 문자열이 아니거나 비어 있으면 skip 0 · 요약 null (던지지 않는다)", () => {
  assert.deepEqual(extractSkips(undefined), {
    skips: [],
    summarySkipped: null,
  });
  assert.deepEqual(extractSkips(""), { skips: [], summarySkipped: null });
});

test("1b RED→GREEN: 합성 spec 로그에 등록 밖 skip 1개 -> notice 에 그 이름, rc 0", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("synthetic-alpha cell: registered one", "SKIP"),
        skipLine("brand new unregistered cell", "pwsh 없음 -- 검증 불가"),
        ...summaryLines({ tests: 10, skipped: 2 }),
      ]),
    );
    const registryPath = writeRegistry(dir);
    const res = observeSkips({ dir, registryPath });
    assert.equal(res.rc, 0);
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 2 skipped · 1 registered · 1 NOT registered · 1 registry entry unseen · shadow (job result unchanged)",
      "::notice title=ci-skip-observe unregistered::brand new unregistered cell -- pwsh 없음 -- 검증 불가",
      "::notice title=ci-skip-observe registry-unseen::1 registry entry matched no skipped cell this run: beta",
    ]);
  });
});

test("등록 안 skip -> 등록 밖 0 (등록 밖 줄이 없다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-2.log",
      spec([
        skipLine("synthetic-alpha cell: one", "SKIP"),
        skipLine("synthetic-beta cell: two", "reason B"),
        ...summaryLines({ tests: 5, skipped: 2 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 2 [main]: 2 skipped · 2 registered · 0 NOT registered · 0 registry entries unseen · shadow (job result unchanged)",
    ]);
  });
});

test("skip 0 건 + 요약 skipped 0 -> 정상 0건 notice (관측 불가가 아니다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([passLine("only pass"), ...summaryLines({ tests: 1, skipped: 0 })]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 0 skipped · 0 registered · 0 NOT registered · 2 registry entries unseen · shadow (job result unchanged)",
      "::notice title=ci-skip-observe registry-unseen::2 registry entries matched no skipped cell this run: alpha, beta",
    ]);
  });
});

test("가장 큰 N 의 main + serial 로그를 함께 읽는다 (작은 N 은 안 읽는다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("stale old run skip", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    writeLog(
      dir,
      "full-runner-3.log",
      spec([
        skipLine("main pass skip", "SKIP"),
        ...summaryLines({ tests: 2, skipped: 1 }),
      ]),
    );
    writeLog(
      dir,
      "full-runner-3-serial.log",
      spec([
        skipLine("serial family skip", "serial reason"),
        ...summaryLines({ tests: 3, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.equal(
      res.lines[0],
      "::notice title=ci-skip-observe::run 3 [main+serial]: 2 skipped · 0 registered · 2 NOT registered · 2 registry entries unseen · shadow (job result unchanged)",
    );
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe unregistered::main pass skip",
      ),
    );
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe unregistered::serial family skip -- serial reason",
      ),
    );
    assert.ok(!res.lines.some((l) => l.includes("stale old run skip")));
  });
});

test("관측 불가: 로그 디렉터리 없음 -> 'OBSERVATION UNAVAILABLE' notice 1건 · rc 0 (0건으로 접지 않는다)", () => {
  withDir((dir) => {
    const res = observeSkips({
      dir: join(dir, "no-such-dir"),
      registryPath: writeRegistry(dir),
    });
    assert.equal(res.rc, 0);
    assert.equal(res.lines.length, 1);
    assert.match(
      res.lines[0],
      /^::notice title=ci-skip-observe::OBSERVATION UNAVAILABLE -- runner log directory .*no-such-dir is missing or unreadable$/,
    );
    assert.ok(!res.lines[0].includes("0 skipped"));
  });
});

test("관측 불가: 디렉터리는 있으나 full-runner-<N>.log 가 없음 -> notice 1건 · rc 0", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "unrelated.txt"), "x", "utf8");
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.equal(res.lines.length, 1);
    assert.match(
      res.lines[0],
      /^::notice title=ci-skip-observe::OBSERVATION UNAVAILABLE -- no full-runner-<N>\.log under /,
    );
  });
});

test("관측 불가: 로그 읽기 실패(주입) -> notice 1건 · rc 0", () => {
  withDir((dir) => {
    writeLog(dir, "full-runner-1.log", "x");
    const registryPath = writeRegistry(dir);
    const res = observeSkips({
      dir,
      registryPath,
      readFile: (p, enc) => {
        if (String(p).endsWith("full-runner-1.log")) throw new Error("EIO");
        return readFileSync(p, enc);
      },
    });
    assert.equal(res.rc, 0);
    assert.equal(res.lines.length, 1);
    assert.equal(
      res.lines[0],
      "::notice title=ci-skip-observe::OBSERVATION UNAVAILABLE -- runner log full-runner-1.log is unreadable",
    );
  });
});

test("관측 불가: 등록부가 없거나 깨짐 -> notice 1건(등록부 사유) · rc 0", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([skipLine("x", "SKIP"), ...summaryLines({ tests: 1, skipped: 1 })]),
    );
    const missing = observeSkips({ dir, registryPath: join(dir, "nope.json") });
    const broken = observeSkips({
      dir,
      registryPath: writeRegistry(dir, "{ not json"),
    });
    const invalid = observeSkips({
      dir,
      registryPath: writeRegistry(dir, {
        version: 1,
        entries: [{ id: "a", name_contains: "" }],
      }),
    });
    for (const res of [missing, broken, invalid]) {
      assert.equal(res.rc, 0);
      assert.equal(res.lines.length, 1);
      assert.match(
        res.lines[0],
        /^::notice title=ci-skip-observe::OBSERVATION UNAVAILABLE -- registry .* unreadable or invalid: /,
      );
    }
  });
});

test("요약 줄 없음(끊긴 로그) -> 이름은 보이되 '교차 확인 불가' notice 가 붙는다", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([skipLine("cut off skip", "SKIP")]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe summary::no 'skipped N' summary line in the runner log(s) -- extracted count cannot be cross-checked (log cut off, or the reporter shape differs)",
      ),
    );
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe unregistered::cut off skip",
      ),
    );
  });
});

test("추출 수 != 요약 skipped -> '불일치' notice (모양이 달라 못 뽑은 skip 이 조용히 빠지지 않는다)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("only one extracted", "SKIP"),
        ...summaryLines({ tests: 4, skipped: 3 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe mismatch::extracted 1 skip name(s) but the runner summary says skipped=3 -- some skipped cell was not extracted (shape differs? suite-level skip?)",
      ),
    );
  });
});

test("annotation 상한: 등록 밖 8건 -> 이름 5건 + '3 more' 1줄 (notice 총 줄 수 상한)", () => {
  withDir((dir) => {
    const lines = [];
    for (let i = 1; i <= 8; i++)
      lines.push(skipLine(`unreg cell ${i}`, "SKIP"));
    writeLog(
      dir,
      "full-runner-1.log",
      spec([...lines, ...summaryLines({ tests: 8, skipped: 8 })]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    assert.equal(res.rc, 0);
    assert.equal(MAX_UNREGISTERED_SHOWN, 5);
    const named = res.lines.filter((l) =>
      l.startsWith("::notice title=ci-skip-observe unregistered::"),
    );
    assert.deepEqual(named, [
      "::notice title=ci-skip-observe unregistered::unreg cell 1",
      "::notice title=ci-skip-observe unregistered::unreg cell 2",
      "::notice title=ci-skip-observe unregistered::unreg cell 3",
      "::notice title=ci-skip-observe unregistered::unreg cell 4",
      "::notice title=ci-skip-observe unregistered::unreg cell 5",
    ]);
    assert.ok(
      res.lines.includes(
        "::notice title=ci-skip-observe more::3 more NOT-registered skip(s) not shown (8 total, 5 shown)",
      ),
    );
    assert.ok(res.lines.length <= 9, `lines=${res.lines.length}`);
  });
});

test("이름 안의 '::' · 줄바꿈 · 시크릿 모양은 두 번째 워크플로 명령을 못 연다 (scrub + 이스케이프)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("evil ::error::boom 100%", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: writeRegistry(dir) });
    const nameLine = res.lines.find((l) => l.includes("unregistered"));
    assert.equal(
      nameLine,
      "::notice title=ci-skip-observe unregistered::evil : :error: :boom 100%25",
    );
  });
});

test("CLI(runObserveCli): 어떤 입력에도 0 을 돌려주고 줄을 쓴다 (없는 디렉터리 · 던지는 readdir)", () => {
  const written = [];
  const rc1 = runObserveCli(["no-such-dir-anywhere"], {
    write: (s) => written.push(s),
  });
  assert.equal(rc1, 0);
  assert.match(written.join(""), /OBSERVATION UNAVAILABLE/);
  const written2 = [];
  const rc2 = runObserveCli(["x"], {
    readdir: () => {
      throw new TypeError("boom");
    },
    write: (s) => written2.push(s),
  });
  assert.equal(rc2, 0);
  assert.match(written2.join(""), /OBSERVATION UNAVAILABLE/);
  // stdout closed -> still 0
  const rc3 = runObserveCli(["x"], {
    write: () => {
      throw new Error("EPIPE");
    },
  });
  assert.equal(rc3, 0);
});

test("CLI(spawnSync): 실제 프로세스 exit code 0 + 등록 밖 이름이 stdout 에 나온다 (그림자)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine("cli unregistered cell", "SKIP"),
        ...summaryLines({ tests: 1, skipped: 1 }),
      ]),
    );
    const script = fileURLToPath(
      new URL("./ci-skip-observe.mjs", import.meta.url),
    );
    const res = spawnSync(process.execPath, [script, dir, writeRegistry(dir)], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.match(
      res.stdout,
      /::notice title=ci-skip-observe unregistered::cli unregistered cell\n/,
    );
  });
});

// ---------------------------------------------------------------------------
// The REAL registry file (scripts/check/ci-legit-skips.json).
// ---------------------------------------------------------------------------
const REAL_REGISTRY_PATH = fileURLToPath(
  new URL("./ci-legit-skips.json", import.meta.url),
);

test("실제 등록부: 읽히고, 항목은 정확히 7개(id 손글씨 리터럴)이며 각 항목에 사유·근거가 있다", () => {
  const reg = loadRegistry(REAL_REGISTRY_PATH);
  assert.equal(reg.ok, true, `registry error: ${reg.error}`);
  assert.deepEqual(
    reg.entries.map((e) => e.id),
    [
      "control-room-dispatch-worker",
      "settings-local-guard-47",
      "settings-local-guard-58",
      "installed-hooks-existence",
      "installed-hooks-same-modules",
      "installed-hooks-second-checkout",
      "installed-precommit-gitleaks-copy",
    ],
  );
  for (const e of reg.entries) {
    assert.ok(e.reason.length > 10, `${e.id}: reason too short`);
    assert.ok(e.basis.length > 10, `${e.id}: basis too short`);
  }
});

test("실제 등록부: 실행기 부재 skip(pwsh · gitleaks · sh)은 등록하지 않는다 -> 등록 밖으로 보인다 (설계 E14 기준)", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(
          "⑧ ps1 -- 파서 검증: 실행기 없음",
          "pwsh/powershell 이 이 기계에 없다 -- 파서 검증 불가(사유: 실행기 부재)",
        ),
        skipLine(
          "NC-1 gitleaks/attack: a synthetic dummy secret staged for commit -> BLOCKED (protect --staged, local hook's real invocation)",
          "gitleaks not on PATH",
        ),
        skipLine("hyk462 bash 의존 시험: POSIX sh 없음", "POSIX 셸이 없다"),
        ...summaryLines({ tests: 3, skipped: 3 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    assert.equal(res.rc, 0);
    assert.match(res.lines[0], /3 skipped · 0 registered · 3 NOT registered/);
    assert.equal(
      res.lines.filter((l) => l.includes("ci-skip-observe unregistered"))
        .length,
      3,
    );
  });
});

test("실제 등록부: 정당 skip 7건의 실제 시험 이름 조각이 모두 '등록됨'으로 분류된다", () => {
  withDir((dir) => {
    writeLog(
      dir,
      "full-runner-1.log",
      spec([
        skipLine(
          "실물: 현재 관제실 dispatch-worker.ps1이 있으면 정본 지문과 일치(회귀 0); 없으면(CI) 사유와 함께 skip",
          "control room absent",
        ),
        skipLine(
          "(47) real-repo regression guard: the actual enforcement-inventory.json + the actual repo .claude/settings.local.json agree (report-style-guard drift closed, HYK-160 라이더ⓐ)",
          "settings.local.json absent",
        ),
        skipLine(
          "(58) real-repo regression guard: EXPECTED_INJECTED_HOOKS all appear in the actual repo settings.local.json + user-level settings.json (both real files, additive check against live wiring)",
          "settings.local.json absent",
        ),
        skipLine(
          "NC-1 install/measurement (environment-conditional): installed .git/hooks/* also exist with a sane size, when this checkout has them installed",
          "no installed hooks",
        ),
        skipLine(
          "NC-1 install/measurement (environment-conditional): the INSTALLED copies (when present) reference the same modules as the tracked mirror",
          "no installed hooks",
        ),
        skipLine(
          "NC-1 install/measurement (additional, environment-conditional): the same location-dependent mechanism reproduces against this machine's two REAL checkouts -- corroborates, does not replace, the synthetic proof above",
          "no second checkout",
        ),
        skipLine(
          "NC-1 gitleaks/measurement (environment-conditional): the INSTALLED pre-commit copy (when present) also documents the fail-open branch",
          "no installed hooks",
        ),
        ...summaryLines({ tests: 7, skipped: 7 }),
      ]),
    );
    const res = observeSkips({ dir, registryPath: REAL_REGISTRY_PATH });
    assert.deepEqual(res.lines, [
      "::notice title=ci-skip-observe::run 1 [main]: 7 skipped · 7 registered · 0 NOT registered · 0 registry entries unseen · shadow (job result unchanged)",
    ]);
  });
});
