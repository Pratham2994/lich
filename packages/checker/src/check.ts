// The Check_Function. It runs the seven steps of a check in order: the input, the Limits, soul
// intake, install, replay, the Extensions and the report. Every input check and the soul intake
// run before the Installer fetches anything (2.1). Every path ends in the finally block, which
// stops every Side_Process the check started and then removes the Work_Folder (1.8).
import { rm } from "node:fs/promises";
import { isValidPackageName, validateProofReport, validateSoul, verifyChecksum } from "@lich/core";
import type { ProofReport, SoulDocument } from "@lich/core";
import { CheckError } from "./errors.js";
import { prepareNewSide, prepareSides } from "./install.js";
import type {
  CheckInput,
  CheckResult,
  EnvironmentMismatchResult,
  Extension,
  ExtensionContext,
  ExtensionResult,
  InstalledSides,
  Limits,
  OldPackage,
  SoulReplay,
} from "./protocol.js";
import { compareOutcomes, replaySoul } from "./replay.js";
import { buildReport, firstDifference } from "./report.js";
import type { MockedSoulEntry } from "./report.js";
import { SideProcessSet } from "./side.js";

const DEFAULT_LIMITS: Limits = {
  perCallMs: 1_000,
  batchMs: 3_000,
  batchSize: 250,
  memoryMb: 64,
  failureLimit: 100,
};

// No version can hold a path separator or a `..` segment, because the version is part of the
// Tarball_Cache path and the Registry URL.
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/u;
// The same rule as the Installer's, checked here so a bad pin fails before anything is fetched.
const TOKEN = /^(?:sha1|sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}$/u;

export async function check(input: CheckInput): Promise<CheckResult> {
  const startedAt = new Date().toISOString();
  checkInput(input);
  const limits = mergeLimits(input.limits);
  const { souls, mocked } = takeSouls(input.souls, input.oldPackage);

  const processes = new SideProcessSet();
  const stepMs: Record<string, number> = {};
  let sides: InstalledSides | undefined;
  let settled = false;
  try {
    let started = performance.now();
    // This exact object goes to prepareNewSide later: the Installer keeps the pins and the cache
    // against it.
    const installed = await prepareSides(input.oldPackage, input.newDir, souls);
    sides = installed;
    stepMs.install = performance.now() - started;

    started = performance.now();
    const replays: SoulReplay[] = [];
    for (const soul of souls) {
      const replay = await replaySoul(soul, installed, limits, { againstRecording: true, processes });
      if (isMismatch(replay)) {
        settled = true;
        return replay;
      }
      replays.push(replay);
    }
    stepMs.replay = performance.now() - started;

    const context = extensionContext(installed, limits, replays, processes);
    const results: ExtensionResult[] = [];
    for (const extension of input.extensions ?? []) {
      started = performance.now();
      results.push(await runExtension(extension, context));
      stepMs[`ext:${extension.name}`] = performance.now() - started;
    }

    started = performance.now();
    const built = buildReport({
      oldPackage: { name: input.oldPackage.name, version: input.oldPackage.version },
      newSide: installed.new,
      replays,
      mocked,
      extensions: results,
      aiCredits: input.aiCredits,
      failureLimit: limits.failureLimit,
      startedAt,
      // Replaced below: the end and the report step's time are known only once the builder ran.
      endedAt: startedAt,
      stepMs,
    });
    stepMs.report = performance.now() - started;
    // Set before the validation, so the report that is checked is the one that is returned.
    const report: ProofReport = { ...built, endedAt: new Date().toISOString(), stepMs: { ...stepMs } };
    const validation = validateProofReport(report);
    if (!validation.valid) {
      const first = validation.errors[0];
      const where = first === undefined ? "" : `, the first at ${pointerText(first.pointer)}: ${first.message}`;
      throw new CheckError(
        "invalid-report",
        `The built report fails the report format with ${validation.errors.length} error(s)${where}`,
        validation.errors,
      );
    }
    const difference = firstDifference(replays);
    settled = true;
    return { kind: "report", report, ...(difference === undefined ? {} : { firstDifference: difference }) };
  } finally {
    await cleanUp(processes, sides, settled);
  }
}

// ---------------------------------------------------------------------------------------------
// Step 1: the input. The CLI builds it from files and flags, so each field is checked at run time
// and not only by its type.

function checkInput(input: CheckInput): void {
  const bad = (message: string): CheckError => new CheckError("bad-input", message);
  const raw: unknown = input;
  if (!isRecord(raw)) throw bad("The Check_Input must be an object");
  if (!Array.isArray(raw.souls) || raw.souls.length === 0) throw bad("souls must be a non-empty list of souls");
  const credits = raw.aiCredits;
  if (typeof credits !== "number" || !Number.isFinite(credits) || credits < 0) {
    throw bad("aiCredits must be a finite number of 0 or more");
  }
  if (typeof raw.newDir !== "string" || raw.newDir === "") throw bad("newDir must be the path of a folder");

  const pkg = raw.oldPackage;
  if (!isRecord(pkg)) throw bad("oldPackage must be an object");
  checkNameAndVersion(pkg, "oldPackage");
  if (!Array.isArray(pkg.pins)) throw bad("oldPackage.pins must be a list");
  pkg.pins.forEach((pin: unknown, index) => {
    const field = `oldPackage.pins[${index}]`;
    if (!isRecord(pin)) throw bad(`${field} must be an object`);
    checkNameAndVersion(pin, field);
    if (typeof pin.integrity !== "string" || !TOKEN.test(pin.integrity)) {
      throw bad(`${field}.integrity must be one sha1, sha256, sha384 or sha512 integrity token`);
    }
  });
  if (pkg.tarballCache !== undefined && (typeof pkg.tarballCache !== "string" || pkg.tarballCache === "")) {
    throw bad("oldPackage.tarballCache must be the path of a folder");
  }
  if (pkg.registry !== undefined && !isHttpUrl(pkg.registry)) throw bad("oldPackage.registry must be an http or https URL");

  const extensions = raw.extensions;
  if (extensions === undefined) return;
  if (!Array.isArray(extensions)) throw bad("extensions must be a list");
  const names = new Set<string>();
  extensions.forEach((extension: unknown, index) => {
    if (!isRecord(extension) || typeof extension.name !== "string" || extension.name === "" || typeof extension.run !== "function") {
      throw bad(`extensions[${index}] must have a non-empty name and a run function`);
    }
    // Each Extension's time goes in stepMs under its name, so two with one name would lose one.
    if (names.has(extension.name)) throw bad(`two Extensions have the name ${JSON.stringify(extension.name)}`);
    names.add(extension.name);
  });
}

function checkNameAndVersion(value: Record<string, unknown>, field: string): void {
  const { name, version } = value;
  if (typeof name !== "string" || !isValidPackageName(name)) {
    throw new CheckError("bad-input", `${field}.name must be a valid npm package name, found ${shortText(name)}`);
  }
  if (typeof version !== "string" || !VERSION.test(version)) {
    throw new CheckError("bad-input", `${field}.version must be an exact version, found ${shortText(version)}`);
  }
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Step 2: the Limits (1.6, 1.7, 1.9)

function mergeLimits(given: CheckInput["limits"]): Limits {
  if (given === undefined) return DEFAULT_LIMITS;
  const raw: unknown = given;
  if (!isRecord(raw)) throw new CheckError("bad-limits", "limits must be an object");
  // A misspelt field would otherwise leave its limit at the default with no sign of it.
  for (const field of Object.keys(raw)) {
    if (!Object.hasOwn(DEFAULT_LIMITS, field)) throw new CheckError("bad-limits", `The Limits have no field ${field}`);
  }
  const out: { -readonly [K in keyof Limits]: Limits[K] } = { ...DEFAULT_LIMITS };
  for (const field of Object.keys(DEFAULT_LIMITS) as (keyof Limits)[]) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
      throw new CheckError("bad-limits", `The Limits field ${field} must be a whole number of 1 or more, found ${shortText(value)}`);
    }
    out[field] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Step 3: soul intake (Requirement 2)

function takeSouls(
  given: readonly SoulDocument[],
  pkg: OldPackage,
): { readonly souls: SoulDocument[]; readonly mocked: MockedSoulEntry[] } {
  given.forEach((soul, index) => {
    const place = `souls[${index}]`;
    const validation = validateSoul(soul);
    if (!validation.valid) {
      const first = validation.errors[0];
      const where = first === undefined ? "" : `: the first error is at ${pointerText(first.pointer)}: ${first.message}`;
      throw new CheckError("invalid-soul", `${place} is not a valid soul${where}`, validation.errors);
    }
    if (!verifyChecksum(soul)) throw new CheckError("checksum-mismatch", `${place} does not match its checksum`);
    if (soul.package !== pkg.name || soul.version !== pkg.version) {
      throw new CheckError(
        "package-mismatch",
        `${place} records ${soul.package}@${soul.version}, but the old package is ${pkg.name}@${pkg.version}`,
      );
    }
  });

  // The checksum covers `mocked`, so a duplicate is the same soul in every field, and a mocked
  // soul listed twice gives one entry.
  const seen = new Set<string>();
  const souls: SoulDocument[] = [];
  const mocked: MockedSoulEntry[] = [];
  for (const soul of given) {
    if (seen.has(soul.checksum)) continue;
    seen.add(soul.checksum);
    if (!soul.mocked) {
      souls.push(soul);
      continue;
    }
    // The builder puts the checksum at the start of the detail, as for every other entry.
    mocked.push({
      soulChecksum: soul.checksum,
      entry: { reason: "mocked", detail: "the tests that recorded this soul mocked the package, so it was not replayed" },
    });
  }
  if (souls.length === 0) {
    throw new CheckError("no-usable-soul", "Every soul comes from tests that mocked the package, so none can be replayed");
  }
  return { souls, mocked };
}

// ---------------------------------------------------------------------------------------------
// Steps 5 and 6: the replay result and the Extensions

function isMismatch(result: SoulReplay | EnvironmentMismatchResult): result is EnvironmentMismatchResult {
  return "kind" in result;
}

function extensionContext(
  sides: InstalledSides,
  limits: Limits,
  replays: readonly SoulReplay[],
  processes: SideProcessSet,
): ExtensionContext {
  return {
    sides,
    limits,
    replays,
    async replay(soul, options) {
      // Spread first, so an option object cannot turn the check against a recording on or swap
      // the shared process set, which the finally block needs to stop every process.
      const result = await replaySoul(soul, sides, limits, { ...options, againstRecording: false, processes });
      if (isMismatch(result)) {
        throw new Error("a replay with no recording gave an environment mismatch, which only a recording can give");
      }
      return result;
    },
    prepareNewSide: (dir) => prepareNewSide(sides, dir),
    compare: (a, b, soul, position) => compareOutcomes(a, b, { soul, position }),
  };
}

async function runExtension(extension: Extension, context: ExtensionContext): Promise<ExtensionResult> {
  const fail = (why: string): CheckError =>
    new CheckError("extension-failed", `The Extension ${JSON.stringify(extension.name)} failed: ${why}`);
  let result: ExtensionResult;
  try {
    result = await extension.run(context);
  } catch (error) {
    throw fail(errorLine(error));
  }
  // The builder reads the result's fields, so a missing result fails here with the name. The
  // type says an object, but an Extension written in plain JavaScript can still give none.
  if (!isRecord(result)) throw fail("it gave no result object");
  return result;
}

// ---------------------------------------------------------------------------------------------
// Clean-up (1.8)

async function cleanUp(processes: SideProcessSet, sides: InstalledSides | undefined, settled: boolean): Promise<void> {
  // A running process keeps its files locked on Windows, so every exit comes before the removal.
  await processes.stopAll();
  if (sides === undefined) return;
  try {
    await rm(sides.workFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    // When the check already failed, its own error says more than a folder left behind, and a
    // throw here would replace it.
    if (settled) throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pointerText(pointer: string): string {
  return pointer === "" ? "the root" : pointer;
}

// A value from the input, kept short, because a message is one line.
function shortText(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.length > 80 ? `${value.slice(0, 80)}...` : value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return String(value);
  return `a value of type ${typeof value}`;
}

// The first line of a thrown value. A CheckError keeps its code, so the caller still sees which
// set-up step failed inside the Extension.
function errorLine(error: unknown): string {
  if (error instanceof CheckError) return `${error.code}: ${error.message}`;
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : `a thrown value of type ${typeof error}`;
  return text.split(/\r?\n/u)[0] ?? "";
}
