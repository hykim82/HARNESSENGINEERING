// HYK-368-ci-skip-observe-1 (slice 1, SHADOW): which test cells did the CI
// run SKIP, and are they in the hand-written CI-legitimate-skip registry?
//
// WHY: the green check a human sees at the merge button says nothing about
// cells that were skipped. A skip caused by something the job itself is
// supposed to guarantee (pwsh, gitleaks, POSIX sh) silently turns an
// enforcement cell off. This observer makes the skip names visible, as
// GitHub check-run annotations (readable anonymously), without ever changing
// the job result.
//
// WHAT IT READS: the per-run logs the canonical runner (isolated-suite-
// runner.mjs, via `npm test`) ALREADY writes inside the checkout --
// `.harness/full-runner-<N>.log` (spec reporter) and, when the serial family
// ran, `.harness/full-runner-<N>-serial.log`; the highest N wins. The runner's
// TAP file is deleted when the run ends, so the spec log is the only per-cell
// record that survives. A skipped cell is one spec line:
//   `﹣ <test name> (<ms>ms) # <reason>`   (U+FE63 symbol; `# SKIP` when no reason)
// The runner is NOT touched (no change to isolated-suite-runner.mjs).
//
// WHAT IT PRINTS (notice annotations only; at most 9 lines -- GitHub shows
// about 10 notices per step and ambient-sweep-report already uses 1):
//   1 summary line, <= MAX_UNREGISTERED_SHOWN names NOT in the registry,
//   1 "more" line, 1 registry-unseen line, 1 cross-check line.
// A missing / unreadable / cut-off input is an "OBSERVATION UNAVAILABLE"
// notice -- never a silent zero.
//
// WHAT IT IS NOT: a gate. Every function returns rc 0 and the CLI exits 0
// for every input. Turning "NOT registered" into red is a later slice that
// needs the owner's ruling on the shadow values first.
//
// HONEST LIMITS: (1) the spec skip-line shape was captured on Node v26; CI
// pins Node 20 whose spec reporter was not run here -- the cross-check line
// (extracted names vs the runner's own `skipped N` summary) is what notices a
// shape change. (2) A test that silently `return`s instead of skipping is
// invisible to any log reader. (3) A skip name carries no file path: the
// registry matches by a literal substring of the cell name. (4) The registry
// is hand-written from reading the sources; it has not been measured against
// a real CI run.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LOG_DIR,
  pickLatestRunnerLogs,
  scrubName,
} from "./ci-fail-annotate.mjs";

export const MAX_UNREGISTERED_SHOWN = 5;
export const MAX_UNSEEN_IDS_SHOWN = 8;
export const DEFAULT_REGISTRY_PATH = fileURLToPath(
  new URL("./ci-legit-skips.json", import.meta.url),
);

const TITLE = "ci-skip-observe";
// eslint-disable-next-line no-control-regex -- stripping terminal escapes
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// spec reporter skip line: `<indent>﹣ <name> (<ms>ms)[ # <reason>]`
const SKIP_LINE_RE = /^\s*﹣ (.+?) \((\d+(?:\.\d+)?)ms\)(?: # (.*?))?\s*$/;
// fallback for a reporter that prints another symbol but still `# SKIP`
const SKIP_MARK_RE =
  /^\s*[^\s✔✖ℹ▶]\S* (.+?) \((\d+(?:\.\d+)?)ms\) # (SKIP)\s*$/;

function lastNumber(text, re) {
  const all = [...text.matchAll(re)];
  return all.length > 0 ? Number(all[all.length - 1][1]) : null;
}

// Pure: spec log text -> { skips: [{name, reason}], summarySkipped }.
// `summarySkipped` is the LAST `ℹ skipped N` (a nested child run can print an
// earlier fake summary, same reason ci-fail-annotate uses "last match").
export function extractSkips(text) {
  const clean = (typeof text === "string" ? text : "").replace(ANSI_RE, "");
  const skips = [];
  for (const line of clean.split(/\r?\n/)) {
    const m = SKIP_LINE_RE.exec(line) ?? SKIP_MARK_RE.exec(line);
    if (!m) continue;
    skips.push({ name: m[1], reason: m[3] ?? "SKIP" });
  }
  const summarySkipped =
    lastNumber(clean, /^ℹ skipped (\d+)\s*$/gm) ??
    lastNumber(clean, /^# skipped (\d+)\s*$/gm);
  return { skips, summarySkipped };
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim() !== "";
}

function isValidEntry(e) {
  return (
    Boolean(e) &&
    ["id", "name_contains", "reason", "basis"].every((k) =>
      isNonEmptyString(e[k]),
    )
  );
}

// Returns an error string for the first invalid entry, or null.
function findEntryError(entries) {
  const seen = new Set();
  for (const [i, e] of entries.entries()) {
    if (!isValidEntry(e)) {
      return `entry #${i} needs non-empty id / name_contains / reason / basis`;
    }
    if (seen.has(e.id)) return `duplicate id ${e.id}`;
    seen.add(e.id);
  }
  return null;
}

// Reads + validates the registry. Never throws.
export function loadRegistry(path, { readFile = readFileSync } = {}) {
  let raw;
  try {
    raw = readFile(path, "utf8");
  } catch (err) {
    return { ok: false, error: `cannot read (${err?.code ?? err?.name})` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
  if (!parsed || !Array.isArray(parsed.entries)) {
    return { ok: false, error: "no `entries` array" };
  }
  const entryError = findEntryError(parsed.entries);
  if (entryError) return { ok: false, error: entryError };
  return { ok: true, entries: parsed.entries };
}

function escapeData(s) {
  return String(s)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function notice(subtitle, body) {
  const title = subtitle ? `${TITLE} ${subtitle}` : TITLE;
  return `::notice title=${title}::${escapeData(body)}`;
}

function unavailable(reason) {
  return { rc: 0, lines: [notice("", `OBSERVATION UNAVAILABLE -- ${reason}`)] };
}

function readRunnerLogs(dir, { readdir, readFile }) {
  let names;
  try {
    names = readdir(dir);
  } catch {
    return {
      error: `runner log directory ${dir} is missing or unreadable`,
    };
  }
  const pick = pickLatestRunnerLogs(names);
  if (pick === null) return { error: `no full-runner-<N>.log under ${dir}` };
  const parts = [];
  for (const name of [pick.main, pick.serial]) {
    if (name === null) continue;
    try {
      parts.push(extractSkips(readFile(join(dir, name), "utf8")));
    } catch {
      return { error: `runner log ${name} is unreadable` };
    }
  }
  const summaries = parts
    .map((p) => p.summarySkipped)
    .filter((n) => n !== null);
  return {
    runNumber: pick.n,
    files: pick.serial === null ? "main" : "main+serial",
    skips: parts.flatMap((p) => p.skips),
    // null when NO log carried a summary line (cut off / other shape)
    summarySkipped:
      summaries.length === 0 ? null : summaries.reduce((a, n) => a + n, 0),
  };
}

function skipLabel(skip) {
  const name = scrubName(skip.name);
  const reason = skip.reason === "SKIP" ? "" : scrubName(skip.reason);
  return reason ? `${name} -- ${reason}` : name;
}

function buildLines({ run, entries }) {
  const registered = [];
  const unregistered = [];
  const matchedIds = new Set();
  for (const skip of run.skips) {
    const hit = entries.find((e) => skip.name.includes(e.name_contains));
    if (hit) {
      registered.push(skip);
      matchedIds.add(hit.id);
    } else {
      unregistered.push(skip);
    }
  }
  const unseen = entries.filter((e) => !matchedIds.has(e.id));
  const lines = [
    notice(
      "",
      `run ${run.runNumber} [${run.files}]: ${run.skips.length} skipped · ${registered.length} registered · ${unregistered.length} NOT registered · ${unseen.length} registry ${unseen.length === 1 ? "entry" : "entries"} unseen · shadow (job result unchanged)`,
    ),
  ];
  for (const skip of unregistered.slice(0, MAX_UNREGISTERED_SHOWN)) {
    lines.push(notice("unregistered", skipLabel(skip)));
  }
  if (unregistered.length > MAX_UNREGISTERED_SHOWN) {
    lines.push(
      notice(
        "more",
        `${unregistered.length - MAX_UNREGISTERED_SHOWN} more NOT-registered skip(s) not shown (${unregistered.length} total, ${MAX_UNREGISTERED_SHOWN} shown)`,
      ),
    );
  }
  if (unseen.length > 0) {
    const shown = unseen.slice(0, MAX_UNSEEN_IDS_SHOWN).map((e) => e.id);
    const more =
      unseen.length > shown.length
        ? ` (+${unseen.length - shown.length} more)`
        : "";
    lines.push(
      notice(
        "registry-unseen",
        `${unseen.length} registry ${unseen.length === 1 ? "entry" : "entries"} matched no skipped cell this run: ${shown.join(", ")}${more}`,
      ),
    );
  }
  if (run.summarySkipped === null) {
    lines.push(
      notice(
        "summary",
        "no 'skipped N' summary line in the runner log(s) -- extracted count cannot be cross-checked (log cut off, or the reporter shape differs)",
      ),
    );
  } else if (run.summarySkipped !== run.skips.length) {
    lines.push(
      notice(
        "mismatch",
        `extracted ${run.skips.length} skip name(s) but the runner summary says skipped=${run.summarySkipped} -- some skipped cell was not extracted (shape differs? suite-level skip?)`,
      ),
    );
  }
  return lines;
}

// Pure-ish core. ALWAYS returns { rc: 0, lines }; every input problem is an
// "OBSERVATION UNAVAILABLE" line, never a thrown error or a silent zero.
export function observeSkips({
  dir = DEFAULT_LOG_DIR,
  registryPath = DEFAULT_REGISTRY_PATH,
  readdir = readdirSync,
  readFile = readFileSync,
} = {}) {
  try {
    const registry = loadRegistry(registryPath, { readFile });
    if (!registry.ok) {
      return unavailable(
        `registry ${registryPath} unreadable or invalid: ${registry.error}`,
      );
    }
    const run = readRunnerLogs(dir, { readdir, readFile });
    if (run.error) return unavailable(run.error);
    return { rc: 0, lines: buildLines({ run, entries: registry.entries }) };
  } catch (err) {
    return unavailable(`internal error (${err?.name ?? "Error"})`);
  }
}

// CLI body. ALWAYS returns 0 (shadow).
export function runObserveCli(
  argv,
  {
    readdir = readdirSync,
    readFile = readFileSync,
    write = (s) => process.stdout.write(s),
  } = {},
) {
  const { lines } = observeSkips({
    dir: argv[0] || DEFAULT_LOG_DIR,
    registryPath: argv[1] || DEFAULT_REGISTRY_PATH,
    readdir,
    readFile,
  });
  try {
    write(`${lines.join("\n")}\n`);
  } catch {
    // stdout closed: nothing left to report to, and the exit code stays 0
  }
  return 0;
}

const invokedDirectly =
  process.argv[1] &&
  fileURLToPath(import.meta.url).replace(/\\/g, "/") ===
    process.argv[1].replace(/\\/g, "/");
if (invokedDirectly) {
  process.exitCode = runObserveCli(process.argv.slice(2));
}
