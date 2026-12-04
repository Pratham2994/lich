// The revival case shared by the MCP tools and the `check`, `record` and `revive` commands.
// It imports no command module, so the MCP server can use it without pulling in commander.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { attackInputs as inputsOf, check, CheckError, extensionsFor, type AttackMap, type CheckResult } from "@lich/checker";
import {
  validateSoul,
  type AdvisoryResult,
  type DeadReason,
  type FailureEntry,
  type ProofReport,
  type SafetyCheck,
  type SoulDocument,
  type Verdict,
} from "@lich/core";
import { TEST_EXIT_PREFIX, record, type RecordResult } from "@lich/recorder";
import { soulToSpec } from "@lich/soul-spec";
import { fetchAdvisories, type AdvisoryFacts } from "./advisories.js";
import { nextNodePath, readAttacks, readPins } from "./check-inputs.js";
import { runDoctorChecks } from "./doctor-checks.js";
import { CliError } from "./errors.js";
import { EXIT } from "./exit-codes.js";
import { readLockfile } from "./lockfile.js";
import { findNextNode } from "./next-node.js";
import { casePaths, segment } from "./proof-io.js";
import { mutationOf, runSabotage, type SabotageResult } from "./sabotage-run.js";
import { fetchTarball, unpackTarball } from "./tarball.js";

const DIFF_LIMIT = 200 * 1024;
// The report cannot tell which agent wrote the attack inputs, only that open_case received them.
const ATTACK_SOURCE = "given to open_case";
// The same cut the check uses when it shows an input: a 5,000-character attack input pasted in
// full made the case spec unreadable.
const INPUT_SHOWN = 80;

// ---------- record ----------

const RECORD_NEXT_STEP: Record<string, string> = {
  "no-integrity": "Run `npm install --package-lock-only` to write a current package-lock.json, then `npm ci`",
  "env-mismatch": "Run the tests in one environment",
  "version-mismatch": "Make one version of the package the only one installed",
  "validation-failed": "Report this with --verbose",
  mocked: "Run tests that call the real package",
  "not-loaded": "Run tests that load the package, by its name or a path inside it such as <package>/<file>",
};

function isInstalled(projectDir: string, pkg: string): boolean {
  let dir = projectDir;
  for (;;) {
    if (existsSync(path.join(dir, "node_modules", pkg, "package.json"))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    createRequire(path.join(projectDir, "package.json")).resolve(`${pkg}/package.json`);
    return true;
  } catch {
    return false;
  }
}

export function assertInstalled(projectDir: string, pkg: string): void {
  if (!isInstalled(projectDir, pkg)) {
    throw new CliError(`${pkg} is not installed in ${projectDir}`, "Run `npm install`", EXIT.usage);
  }
}

// Runs the recorder; the caller decides what to do when no soul was written.
export async function recordProject(projectDir: string, pkg: string, command?: string): Promise<RecordResult> {
  try {
    return await record({ projectDir, target: pkg, ...(command !== undefined ? { command } : {}) });
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), "Run again with --verbose", EXIT.usage);
  }
}

export function notWrittenError(result: RecordResult): CliError {
  const nw = result.notWritten;
  if (nw === undefined) {
    return new CliError("The recorder wrote no soul and gave no reason", "Run again with --verbose", EXIT.usage);
  }
  // The package never loading usually means the test command failed before it reached it.
  if ((nw.reason === "mocked" || nw.reason === "not-loaded") && result.exitCode !== 0) {
    return new CliError(
      `The test command exited with code ${result.exitCode} before the package loaded`,
      "Make `npm test` pass on this machine (or pass --command), then record again",
      EXIT.usage,
    );
  }
  return new CliError(`${nw.reason}: ${nw.detail}`, RECORD_NEXT_STEP[nw.reason] ?? "Run again with --verbose", EXIT.usage);
}

export async function rerecord(projectDir: string, pkg: string): Promise<{ soul: string; calls: number }> {
  assertCaseNotOpen(projectDir, pkg);
  assertInstalled(projectDir, pkg);
  const result = await recordProject(projectDir, pkg);
  if (result.soulPath === undefined) throw notWrittenError(result);
  return { soul: result.soulPath, calls: result.calls };
}

// ---------- soul and check helpers ----------

export function loadSoul(file: string, pkg: string): SoulDocument {
  if (!existsSync(file)) {
    throw new CliError(`The soul file ${file} does not exist`, `Run \`lich-cli record ${pkg}\``, EXIT.usage);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new CliError(
      `${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      `Record again with \`lich-cli record ${pkg}\``,
      EXIT.usage,
    );
  }
  const res = validateSoul(doc);
  if (!res.valid) {
    const first = res.errors[0];
    const detail = first === undefined ? "unknown error" : `${first.pointer || "/"}: ${first.message}`;
    throw new CliError(`${file} is not a valid soul: ${detail}`, `Record again with \`lich-cli record ${pkg}\``, EXIT.usage);
  }
  return doc as SoulDocument;
}

export function mismatchMessage(result: Extract<CheckResult, { kind: "environment-mismatch" }>): string {
  if (result.fields !== undefined && result.fields.length > 0) {
    const lines = result.fields.map((f) => `${f.field}: recorded ${f.recorded}, live ${f.live}`);
    return `The live environment differs from the recording. ${lines.join("; ")}`;
  }
  if (result.call !== undefined) {
    const limit = result.call.limitReached !== undefined ? `, limit reached: ${result.call.limitReached}` : "";
    return `The old version did not behave as recorded at call ${result.call.position}${limit}`;
  }
  return "The old version did not behave as recorded";
}

const CHECK_NEXT_STEP: Record<string, string> = {
  "fetch-failed": "Check the network, or pass --tarball-cache",
  "integrity-mismatch": "Run `npm ci` and record again",
  "package-mismatch": "Record again with `lich-cli record <package>`",
  "checksum-mismatch": "Record again with `lich-cli record <package>`",
  "bad-new-dir": "Check the --new folder",
};

// Turns a checker failure into a CliError; anything else is rethrown as it is.
export function checkErrorToCli(err: unknown): unknown {
  if (err instanceof CheckError) {
    return new CliError(
      `${err.code}: ${err.message}`,
      CHECK_NEXT_STEP[err.code] ?? "Run again with --verbose and report the output",
      EXIT.usage,
    );
  }
  return err;
}

export function writeReport(file: string, report: ProofReport): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

export function summaryLine(report: ProofReport): string {
  const { recordedMatched, recordedReplayed } = report.totals;
  const notRun = report.safety.filter((c) => c.status === "not run").map((c) => c.name);
  const note = notRun.length > 0 ? ` (not run: ${notRun.join(", ")})` : "";
  return `${recordedMatched} of ${recordedReplayed} calls match. Verdict: ${report.verdict}${note}`;
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function openCaseFirst(what: string, pkg: string): CliError {
  return new CliError(`${what} is missing for ${pkg}`, "Call open_case first", EXIT.usage);
}

// ---------- the open marker ----------

// The open marker freezes the proof inputs: the sha256 of the exact bytes of the soul, the pins
// and the attack file when the case opened. A check compares them again, so a change is caught
// however it was made.
export interface OpenMarker {
  soul: string;
  pins: string;
  attacks: string | null;
  openedAt: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileHash(file: string): string | null {
  return existsSync(file) ? sha256(readFileSync(file)) : null;
}

// Undefined when no case is open. Null when the marker is empty, old-style or not valid,
// which counts as changed.
export function readOpenMarker(file: string): OpenMarker | null | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const doc = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const { soul, pins, attacks, openedAt } = doc;
    if (typeof soul !== "string" || !SHA256.test(soul)) return null;
    if (typeof pins !== "string" || !SHA256.test(pins)) return null;
    if (attacks !== null && (typeof attacks !== "string" || !SHA256.test(attacks))) return null;
    if (typeof openedAt !== "string") return null;
    return { soul, pins, attacks, openedAt };
  } catch {
    return null;
  }
}

function reopenStep(pkg: string): string {
  return `Delete .lich/cases/${segment(pkg)}/open, record again with \`lich-cli record ${pkg}\`, and open the case again`;
}

function inputsChanged(pkg: string): CliError {
  return new CliError(
    "The soul, pins or attack file changed after the case was opened, so this check would not prove anything",
    reopenStep(pkg),
    EXIT.usage,
  );
}

function sameInputs(marker: OpenMarker | null, soul: string | null, pins: string | null, attacks: string | null): boolean {
  return marker !== null && soul !== null && pins !== null && marker.soul === soul && marker.pins === pins && marker.attacks === attacks;
}

// A new soul while a case is open would change what the check proves.
export function assertCaseNotOpen(projectDir: string, pkg: string): void {
  if (existsSync(casePaths(projectDir, pkg).open)) {
    throw new CliError(`The case for ${pkg} is open, so a new soul would change the proof inputs`, reopenStep(pkg), EXIT.usage);
  }
}

// ---------- open_case ----------

export interface OpenCaseResult {
  calls: number;
  advisoryIds: string[];
  warnings: string[];
  revival: string;
  pins: string;
  attacks: string | null;
  spec: string;
  revivalKept: boolean;
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

export async function openCase(projectDir: string, pkg: string, attackInputs?: AttackMap): Promise<OpenCaseResult> {
  const paths = casePaths(projectDir, pkg);
  const seg = segment(pkg);
  const warnings: string[] = [];

  // Only Node blocks a case: gh and kiro-cli are needed later, if at all.
  for (const c of runDoctorChecks(projectDir)) {
    if (c.level === "ok") continue;
    if (c.level === "fail" && c.name === "node") {
      throw new CliError(`node: ${c.detail}`, c.next ?? "Install Node 22.12 or later", EXIT.usage);
    }
    warnings.push(`${c.name}: ${c.detail}${c.next !== undefined ? `. Next: ${c.next}` : ""}`);
  }

  // An open case keeps its inputs: opening it again with other bytes would re-freeze a changed soul.
  const marker = readOpenMarker(paths.open);
  if (marker !== undefined && !existsSync(paths.soul)) throw inputsChanged(pkg);

  if (!existsSync(paths.soul)) await rerecord(projectDir, pkg);
  const soul = loadSoul(paths.soul, pkg);
  if (soul.mocked) warnings.push(`the tests mocked ${pkg}, so this soul does not count`);
  for (const entry of soul.notProvable) {
    if (entry.reason === "unsupported" && entry.exportPath?.length === 0 && entry.detail.startsWith(TEST_EXIT_PREFIX)) {
      warnings.push(entry.detail);
    }
  }

  const locked = readLockfile(projectDir, pkg);
  const pinsText = `${JSON.stringify(locked.pins, null, 2)}\n`;
  const attacksText = attackInputs !== undefined ? `${JSON.stringify(attackInputs, null, 2)}\n` : undefined;
  if (marker !== undefined) {
    const attacksHash = attacksText !== undefined ? sha256(attacksText) : fileHash(paths.attacks);
    if (!sameInputs(marker, fileHash(paths.soul), sha256(pinsText), attacksHash)) throw inputsChanged(pkg);
  }
  if (locked.integrity === undefined) {
    throw new CliError(
      `package-lock.json has no integrity for ${pkg}@${locked.version}, so the old version cannot be checked`,
      "Install it from the npm registry with `npm ci`",
      EXIT.usage,
    );
  }
  // Fetched before any write, so a mismatch leaves the case folder as it was.
  const tgz = await fetchTarball(pkg, locked.version, locked.integrity);

  mkdirSync(paths.dir, { recursive: true });
  const revivalKept = isDirectory(paths.revival);
  if (!revivalKept) {
    const tmp = path.join(paths.dir, ".revival-tmp");
    rmSync(tmp, { recursive: true, force: true });
    try {
      const { skipped } = unpackTarball(tgz, tmp);
      if (skipped > 0) warnings.push(`${skipped} tarball entries that are not files or folders were left out`);
      renameSync(tmp, paths.revival);
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true });
      throw err;
    }
  }

  writeFileSync(paths.pins, pinsText, "utf8");

  if (attacksText !== undefined) writeFileSync(paths.attacks, attacksText, "utf8");
  const attacks = existsSync(paths.attacks) ? readAttacks(paths.attacks) : undefined;
  const advisoryIds = attacks !== undefined ? Object.keys(attacks) : [];

  // The spec states the real advisory: its aliases, severity, range, fix and weakness. The
  // weakness decides the slow-input wording (CWE-1333, or CWE-400 on a regular expression).
  let facts: AdvisoryFacts[] = [];
  if (advisoryIds.length > 0) {
    try {
      facts = await fetchAdvisories(pkg, locked.version);
    } catch (err) {
      warnings.push(`advisories: ${err instanceof Error ? err.message : String(err)}, so the case spec names only the advisory IDs`);
    }
  }
  const factsOf = (id: string): AdvisoryFacts | undefined => facts.find((f) => f.id === id || f.aliases.includes(id));
  const deadReasons: DeadReason[] =
    advisoryIds.length > 0
      ? [
          {
            kind: "advisory",
            advisories: advisoryIds.map((id) => {
              const f = factsOf(id);
              return {
                id,
                aliases: f === undefined ? [] : [f.id, ...f.aliases].filter((a) => a !== id),
                severity: f?.severity ?? "unknown",
                range: f !== undefined && f.ranges.length > 0 ? f.ranges.join("; ") : `=${locked.version}`,
                fixed: f?.fixed ?? "none",
              };
            }),
          },
        ]
      : [];
  const advisoryDetails = Object.fromEntries(
    advisoryIds.flatMap((id) => {
      const f = factsOf(id);
      return f === undefined ? [] : [[id, { summary: f.summary, cwes: f.cwes }] as const];
    }),
  );
  const attacksRel = toPosix(path.relative(path.resolve(projectDir), paths.attacks));
  const shown = (input: string): string =>
    input.length <= INPUT_SHOWN ? input : `${input.slice(0, INPUT_SHOWN)}... (${input.length} characters, in full in ${attacksRel})`;
  const spec = soulToSpec({
    packageName: pkg,
    revivalDir: `${toPosix(path.relative(path.resolve(projectDir), paths.revival))}/`,
    souls: [{ fileName: `.lich/souls/${seg}.soul.json`, soul }],
    deadReasons,
    advisoryDetails,
    // The spec lists the input strings; entries only tell the checker how to build the value.
    ...(attacks !== undefined
      ? { badInputs: Object.fromEntries(Object.entries(attacks).map(([id, a]) => [id, inputsOf(a).map(shown)])) }
      : {}),
  });
  mkdirSync(paths.spec, { recursive: true });
  for (const name of [".config.kiro", "bugfix.md", "design.md", "tasks.md"] as const) {
    writeFileSync(path.join(paths.spec, name), spec.files[name], "utf8");
  }

  // Opening again with the same inputs keeps the first marker and its openedAt.
  if (marker === undefined) {
    const frozen: OpenMarker = {
      soul: sha256(readFileSync(paths.soul)),
      pins: sha256(readFileSync(paths.pins)),
      attacks: fileHash(paths.attacks),
      openedAt: new Date().toISOString(),
    };
    writeFileSync(paths.open, `${JSON.stringify(frozen, null, 2)}\n`, "utf8");
  }

  return {
    calls: soul.calls.length,
    advisoryIds,
    warnings,
    revival: paths.revival,
    pins: paths.pins,
    attacks: attacks !== undefined ? paths.attacks : null,
    spec: paths.spec,
    revivalKept,
  };
}

// ---------- check ----------

export interface CaseCheck {
  pass: boolean;
  verdict: Verdict;
  matched: number;
  replayed: number;
  firstDifference: { soulChecksum: string; call: number } | null;
  shortestFailing: FailureEntry | null;
  reportPath: string;
  nextNodeMissing: boolean;
  advisories: AdvisoryResult[];
  safety: SafetyCheck[];
  // Set when a passing check also ran the sabotage check.
  sabotage: { result: SabotageResult; path: string } | null;
}

export interface CaseCheckOptions {
  // A node binary of the other major; it wins over LICH_NEXT_NODE and the lookup.
  nextNode?: string | undefined;
  // Kiro credits the revive used, when the caller knows them. Left out, the report says "not measured".
  aiCredits?: number | undefined;
  // After a pass, plant one bug at a time in the revival and count how many the check catches.
  sabotage?: boolean | undefined;
}

function shortest(failures: readonly FailureEntry[]): FailureEntry | null {
  let best: FailureEntry | null = null;
  let bestLen = Infinity;
  for (const f of failures) {
    const len = JSON.stringify(f.input).length;
    if (len < bestLen) {
      best = f;
      bestLen = len;
    }
  }
  return best;
}

// True when the only thing that kept the verdict from pass is the missing other Node major.
function onlyNextNodeMissing(report: ProofReport): boolean {
  const { recordedMatched, recordedReplayed } = report.totals;
  if (report.verdict !== "fail" || recordedReplayed === 0 || recordedMatched !== recordedReplayed) return false;
  if (report.advisories.some((a) => a.status === "fail")) return false;
  const open = report.safety.filter((c) => c.status === "fail" || c.status === "not run");
  return open.length === 1 && open[0]?.name === "node-versions" && open[0].status === "not run";
}

export async function runCaseCheck(projectDir: string, pkg: string, options: CaseCheckOptions = {}): Promise<CaseCheck> {
  const paths = casePaths(projectDir, pkg);
  const marker = readOpenMarker(paths.open);
  if (marker !== undefined && !sameInputs(marker, fileHash(paths.soul), fileHash(paths.pins), fileHash(paths.attacks))) {
    throw inputsChanged(pkg);
  }
  const soul = loadSoul(paths.soul, pkg);
  if (!isDirectory(paths.revival)) throw openCaseFirst("The revival folder", pkg);
  if (!existsSync(paths.pins)) throw openCaseFirst("pins.json", pkg);
  const pins = readPins(paths.pins);
  const attacks = existsSync(paths.attacks) ? readAttacks(paths.attacks) : undefined;
  const envNext = process.env["LICH_NEXT_NODE"];
  const nextNode =
    options.nextNode !== undefined
      ? await nextNodePath(options.nextNode)
      : envNext !== undefined && envNext !== ""
        ? await nextNodePath(envNext)
        : findNextNode()?.path;
  const tarballCache = process.env["LICH_TARBALL_CACHE"];

  const input = {
    souls: [soul],
    oldPackage: {
      name: pkg,
      version: soul.version,
      pins,
      ...(tarballCache !== undefined && tarballCache !== "" ? { tarballCache: path.resolve(tarballCache) } : {}),
    },
    newDir: paths.revival,
    aiCredits: options.aiCredits ?? 0,
    extensions: extensionsFor({
      ...(attacks !== undefined ? { attacks } : {}),
      ...(nextNode !== undefined ? { nextNode } : {}),
    }),
  };
  let result: CheckResult;
  try {
    result = await check(input);
  } catch (err) {
    throw checkErrorToCli(err);
  }
  if (result.kind === "environment-mismatch") {
    throw new CliError(mismatchMessage(result), "Record again on this machine", EXIT.usage);
  }

  let report = result.report;
  let sabotage: CaseCheck["sabotage"] = null;
  if (report.verdict === "pass" && options.sabotage === true) {
    const sabotageResult = await runSabotage(input);
    const sabotagePath = paths.report.replace(/\.json$/, ".sabotage.json");
    writeFileSync(sabotagePath, `${JSON.stringify(sabotageResult, null, 2)}\n`, "utf8");
    report = { ...report, mutation: mutationOf(sabotageResult) };
    sabotage = { result: sabotageResult, path: sabotagePath };
  }
  writeReport(paths.report, report);
  const firstDifference =
    result.firstDifference !== undefined
      ? { soulChecksum: result.firstDifference.soulChecksum, call: result.firstDifference.call }
      : null;
  const checkFile = {
    pass: report.verdict === "pass",
    verdict: report.verdict,
    matched: report.totals.recordedMatched,
    replayed: report.totals.recordedReplayed,
    firstDifference,
    aiCreditsMeasured: options.aiCredits !== undefined,
  };
  writeFileSync(paths.check, `${JSON.stringify(checkFile, null, 2)}\n`, "utf8");

  return {
    pass: checkFile.pass,
    verdict: checkFile.verdict,
    matched: checkFile.matched,
    replayed: checkFile.replayed,
    firstDifference,
    advisories: report.advisories,
    safety: report.safety,
    shortestFailing: shortest(report.failures),
    reportPath: paths.report,
    nextNodeMissing: onlyNextNodeMissing(report),
    sabotage,
  };
}

// ---------- report ----------

export interface CaseReport {
  summary: string;
  diff: string;
  // Null when Kiro wrote no audit log: its hooks did not run (an untrusted folder).
  auditLines: number | null;
  // Undefined when no check was told the credits: the report then says "not measured".
  aiCredits: number | undefined;
  attackInputs: AttackMap;
  attackSource: string;
  closed: boolean;
}

function readCheckFile(file: string): Record<string, unknown> {
  try {
    const doc = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return typeof doc === "object" && doc !== null ? (doc as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// Turns "a/old/index.js" and "b/new/index.js" in the header lines into "a/index.js" and "b/index.js".
function stripSideFolders(diff: string): string {
  return diff
    .split("\n")
    .map((line) =>
      /^(diff --git |--- |\+\+\+ )/.test(line)
        ? line.replace(/(^|\s)a\/old\//g, "$1a/").replace(/(^|\s)b\/new\//g, "$1b/")
        : line,
    )
    .join("\n");
}

// The old version is unpacked again from the checked tarball, so the diff never trusts a copy on disk.
async function revivalDiff(projectDir: string, pkg: string, revival: string): Promise<string> {
  const locked = readLockfile(projectDir, pkg);
  if (locked.integrity === undefined) {
    throw new CliError(`package-lock.json has no integrity for ${pkg}@${locked.version}`, "Install it with `npm ci`", EXIT.usage);
  }
  const tgz = await fetchTarball(pkg, locked.version, locked.integrity);
  const tmp = mkdtempSync(path.join(tmpdir(), "lich-diff-"));
  try {
    // Both sides sit in one temp folder and git runs there, so the diff shows short relative
    // paths and never a local folder name.
    unpackTarball(tgz, path.join(tmp, "old"));
    cpSync(revival, path.join(tmp, "new"), { recursive: true });
    const res = spawnSync("git", ["diff", "--no-index", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "old", "new"], {
      cwd: tmp,
      encoding: "buffer",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (res.error !== undefined) {
      throw new CliError(`git did not start: ${res.error.message}`, "Install git", EXIT.usage);
    }
    // Exit 1 only means the folders differ.
    if (res.status !== 0 && res.status !== 1) {
      throw new CliError(`git diff failed: ${res.stderr.toString("utf8").trim()}`, "Run again with --verbose", EXIT.usage);
    }
    const out = Buffer.from(stripSideFolders(res.stdout.toString("utf8")), "utf8");
    if (out.length <= DIFF_LIMIT) return out.toString("utf8");
    return `${out.subarray(0, DIFF_LIMIT).toString("utf8")}\n[diff cut at 200 KB]\n`;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function caseReport(projectDir: string, pkg: string): Promise<CaseReport> {
  const paths = casePaths(projectDir, pkg);
  if (!existsSync(paths.report)) {
    throw new CliError("No report yet. Call `check` first.", "Call `check` first", EXIT.usage);
  }
  const report = JSON.parse(readFileSync(paths.report, "utf8")) as ProofReport;
  if (!isDirectory(paths.revival)) throw openCaseFirst("The revival folder", pkg);
  const diff = await revivalDiff(projectDir, pkg, paths.revival);

  const auditLines = existsSync(paths.audit)
    ? readFileSync(paths.audit, "utf8").split("\n").filter((l) => l.trim() !== "").length
    : null;
  const attackInputs = existsSync(paths.attacks) ? readAttacks(paths.attacks) : {};

  // Read before the case closes, so the summary names the soul, pins and attacks it froze.
  const marker = readOpenMarker(paths.open);
  const frozen =
    marker === undefined || marker === null
      ? [`Frozen inputs: ${marker === undefined ? "no open case" : "the open marker is not valid"}`]
      : [
          `Soul sha256: ${marker.soul}`,
          `Pins sha256: ${marker.pins}`,
          `Attacks sha256: ${marker.attacks ?? "none"}`,
          `Opened at: ${marker.openedAt}`,
        ];
  const checkFile = readCheckFile(paths.check);
  const closed = checkFile["pass"] === true;
  if (closed) rmSync(paths.open, { force: true });

  return {
    summary: [summaryLine(report), ...frozen].join("\n"),
    diff,
    auditLines,
    aiCredits: checkFile["aiCreditsMeasured"] === true && typeof report.aiCredits === "number" ? report.aiCredits : undefined,
    attackInputs,
    attackSource: ATTACK_SOURCE,
    closed,
  };
}
