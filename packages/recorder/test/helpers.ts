// Helpers for the Recorder's end-to-end tests. Each helper reads or runs something and reports it.
// None of them compares a recorded value with an expected one: the tests do that with plain
// literals (Requirement 18.7), so no Node comparison function is the oracle here.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonicalJson,
  validateSoul,
  verifyChecksum,
  type JsonValue,
  type SoulCall,
  type SoulCallKind,
  type SoulDocument,
  type TaggedValue,
} from "@lich/core";

// ---------------------------------------------------------------------------------------------
// Fixture folders

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const fixturesDir = join(REPO_ROOT, "fixtures", "recorder");

// The four fixture projects. The first holds a space and an `é` on purpose (Requirement 2.9).
export const FIXTURES = {
  cjsNodeTest: join(fixturesDir, "cjs node-test é"),
  esmVitest: join(fixturesDir, "esm-vitest"),
  jest: join(fixturesDir, "jest"),
  jestSubpath: join(fixturesDir, "jest-subpath"),
  mochaEsm: join(fixturesDir, "mocha-esm"),
  subpath: join(fixturesDir, "subpath"),
} as const;

// A new empty folder under the system temporary folder, for a runner's result file.
export function makeTempDir(prefix = "lich-recorder-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

// ---------------------------------------------------------------------------------------------
// Running a command without the Recorder

// Runs `command` in `cwd` with the standard streams discarded and resolves to its exit code. The
// command is one string run through the shell, as `record` runs it, so `npm test` starts on
// Windows too. The environment is this process's own, so a caller that needs a clean one wraps the
// call in `withoutVitestEnv`.
export function runWithoutRecorder(command: string, cwd: string): Promise<number> {
  return new Promise((resolveCode, reject) => {
    const child = spawn(command, { cwd, shell: true, stdio: "ignore" });
    child.once("error", reject);
    // `code` is null when a signal ended the process. -1 cannot equal a real exit code.
    child.once("close", (code) => { resolveCode(code ?? -1); });
  });
}

// Removes `VITEST` and every `VITEST_*` variable from `process.env` while `run` runs, then puts
// them back. The outer Vitest sets them, and an inner Vitest would take them as its own.
export async function withoutVitestEnv<T>(run: () => Promise<T>): Promise<T> {
  const saved = new Map<string, string>();
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && /^VITEST(_|$)/i.test(key)) saved.set(key, value);
  }
  for (const key of saved.keys()) delete process.env[key];
  try {
    return await run();
  } finally {
    for (const [key, value] of saved) process.env[key] = value;
  }
}

// ---------------------------------------------------------------------------------------------
// Result files of the four runners

export interface TestOutcome {
  readonly name: string;
  readonly status: "passed" | "failed";
}

// Every reader returns the outcomes sorted by name (code unit order), because runners start test
// files in parallel and the order in the file changes from run to run. A skipped, todo or pending
// test throws: the fixtures hold none, so one means the fixture changed.

function byName(a: TestOutcome, b: TestOutcome): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

function asStatus(status: unknown, name: string): "passed" | "failed" {
  if (status === "passed" || status === "failed") return status;
  throw new Error(`Test "${name}" has the status ${JSON.stringify(status)}, and the fixtures hold no such test.`);
}

// `node --test --test-reporter=junit`: `<testcase name="...">`, with a `<failure>` or `<error>`
// child when it failed. A nested `<testsuite name="...">` adds its name in front, joined by " > ".
export function readJunitResults(file: string): TestOutcome[] {
  const xml = readFileSync(file, "utf8");
  const outcomes: TestOutcome[] = [];
  const suites: string[] = [];
  let current: { name: string; failed: boolean } | undefined;
  // Comments and CDATA are skipped whole, so a tag inside a failure text is not read as a tag.
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)(\w+)((?:[^>"]|"[^"]*")*)>/g;
  for (const match of xml.matchAll(tags)) {
    const [, closing, tagName, attributes] = match;
    if (tagName === undefined || attributes === undefined) continue;
    const isClosing = closing === "/";
    const selfClosing = attributes.endsWith("/");
    if (tagName === "testsuite") {
      if (isClosing) suites.pop();
      else if (!selfClosing) suites.push(xmlAttribute(attributes, "name"));
    } else if (tagName === "testcase") {
      if (isClosing) {
        if (current !== undefined) outcomes.push({ name: current.name, status: current.failed ? "failed" : "passed" });
        current = undefined;
      } else {
        const name = [...suites, xmlAttribute(attributes, "name")].join(" > ");
        if (selfClosing) outcomes.push({ name, status: "passed" });
        else current = { name, failed: false };
      }
    } else if (!isClosing && (tagName === "failure" || tagName === "error") && current !== undefined) {
      current.failed = true;
    } else if (!isClosing && tagName === "skipped") {
      throw new Error(`Test "${current?.name ?? "?"}" was skipped, and the fixtures hold no skipped test.`);
    }
  }
  return outcomes.sort(byName);
}

function xmlAttribute(attributes: string, key: string): string {
  const found = new RegExp(`\\s${key}="([^"]*)"`).exec(attributes);
  if (found?.[1] === undefined) throw new Error(`A JUnit tag has no ${key} attribute: ${attributes.trim()}`);
  return found[1].replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_all, hex, dec, named) => {
    if (typeof hex === "string") return String.fromCodePoint(parseInt(hex, 16));
    if (typeof dec === "string") return String.fromCodePoint(parseInt(dec, 10));
    return { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[(named as string).toLowerCase()] ?? "";
  });
}

// Vitest `--reporter=json` and Jest `--json` share one shape: `testResults[]`, each with
// `assertionResults[]` of `{ fullName, status }`. A test file that failed to load has no
// assertion, so it becomes one failed outcome named after the file.
function readAssertionResults(file: string): TestOutcome[] {
  const data = readJson(file) as { testResults?: unknown } | null;
  if (data === null || !Array.isArray(data.testResults)) throw new Error(`${file} has no testResults list.`);
  const outcomes: TestOutcome[] = [];
  for (const suite of data.testResults as { name?: unknown; status?: unknown; assertionResults?: unknown }[]) {
    const assertions = Array.isArray(suite.assertionResults)
      ? (suite.assertionResults as { fullName?: unknown; title?: unknown; status?: unknown }[])
      : [];
    if (assertions.length === 0 && suite.status === "failed") {
      outcomes.push({ name: `test file failed to run: ${basename(String(suite.name))}`, status: "failed" });
    }
    for (const assertion of assertions) {
      const name = typeof assertion.fullName === "string" ? assertion.fullName : String(assertion.title);
      outcomes.push({ name, status: asStatus(assertion.status, name) });
    }
  }
  return outcomes.sort(byName);
}

export function readVitestResults(file: string): TestOutcome[] {
  return readAssertionResults(file);
}

export function readJestResults(file: string): TestOutcome[] {
  return readAssertionResults(file);
}

// mocha `--reporter json`: `passes[]` and `failures[]`, each test with a `fullTitle`. A pending
// test is in neither list, so a non-empty `pending` throws.
export function readMochaResults(file: string): TestOutcome[] {
  const data = readJson(file) as { passes?: unknown; failures?: unknown; pending?: unknown } | null;
  if (data === null || !Array.isArray(data.passes) || !Array.isArray(data.failures)) {
    throw new Error(`${file} has no passes and failures lists.`);
  }
  if (Array.isArray(data.pending) && data.pending.length > 0) {
    throw new Error(`${file} lists ${data.pending.length} pending tests, and the fixtures hold none.`);
  }
  const title = (test: unknown): string => String((test as { fullTitle?: unknown }).fullTitle);
  const outcomes: TestOutcome[] = [
    ...data.passes.map((test): TestOutcome => ({ name: title(test), status: "passed" })),
    ...data.failures.map((test): TestOutcome => ({ name: title(test), status: "failed" })),
  ];
  return outcomes.sort(byName);
}

// ---------------------------------------------------------------------------------------------
// The Soul_File

// Reads a Soul_File with `JSON.parse` and checks that `validateSoul` gives a valid result and
// `verifyChecksum` gives `true` (Requirement 13.10). Throws with the JSON Pointer of each format
// error when it does not. `soulPath` is `RecordResult.soulPath`, so `undefined` throws too.
export function readSoul(soulPath: string | undefined): SoulDocument {
  if (soulPath === undefined) throw new Error("record wrote no Soul_File: soulPath is undefined.");
  const doc = JSON.parse(readFileSync(soulPath, "utf8")) as unknown;
  const result = validateSoul(doc);
  if (!result.valid) {
    const lines = result.errors.map((error) => `${error.pointer}: ${error.message}`).join("\n");
    throw new Error(`${soulPath} fails validateSoul:\n${lines}`);
  }
  const soul = doc as SoulDocument;
  if (!verifyChecksum(soul)) throw new Error(`${soulPath} fails verifyChecksum.`);
  return soul;
}

// ---------------------------------------------------------------------------------------------
// Finding Soul_Calls

// Calls from different processes interleave by start time, so a test names a call by what it is,
// never by its position. Every field given must match. `args`, when given, must equal the call's
// `args` exactly: same length and the same canonical JSON for each Tagged_Value.
export interface CallQuery {
  readonly kind: SoulCallKind;
  readonly exportPath?: readonly string[];
  readonly member?: string;
  readonly instanceId?: string;
  readonly seq?: number;
  readonly callbackId?: string;
  readonly args?: readonly TaggedValue[];
}

function sameStrings(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((item, i) => item === b[i]);
}

function sameTagged(a: readonly TaggedValue[], b: readonly TaggedValue[]): boolean {
  return a.length === b.length && a.every((item, i) => {
    const other = b[i];
    return other !== undefined && canonicalJson(item as unknown as JsonValue) === canonicalJson(other as unknown as JsonValue);
  });
}

function matches(call: SoulCall, query: CallQuery): boolean {
  return (
    call.kind === query.kind &&
    (query.exportPath === undefined || sameStrings(call.exportPath, query.exportPath)) &&
    (query.member === undefined || call.member === query.member) &&
    (query.instanceId === undefined || call.instanceId === query.instanceId) &&
    (query.seq === undefined || call.seq === query.seq) &&
    (query.callbackId === undefined || call.callbackId === query.callbackId) &&
    (query.args === undefined || sameTagged(call.args, query.args))
  );
}

// Every matching call, in the order of `soul.calls`.
export function findCalls(soul: SoulDocument, query: CallQuery): SoulCall[] {
  return soul.calls.filter((call) => matches(call, query));
}

// The one matching call. Throws when none or more than one matches, and says how many.
export function findCall(soul: SoulDocument, query: CallQuery): SoulCall {
  const found = findCalls(soul, query);
  const [first] = found;
  if (found.length !== 1 || first === undefined) {
    throw new Error(`Expected one Soul_Call for ${JSON.stringify(query)}, found ${found.length}.`);
  }
  return first;
}

// ---------------------------------------------------------------------------------------------
// The Test_Processes behind a soul

// One Test_Process, as far as the soul shows it. Every Instance_Id and Callback_Id starts with the
// process's Id_Prefix `<pid>-<threadId>-<random>-` (Requirement 12.2), so the ids on the calls name
// the processes. A process whose calls hold no Instance_Id or Callback_Id does not appear here, so
// `RecordResult.processes` stays the authoritative count.
export interface SoulProcess {
  readonly prefix: string;
  readonly pid: number;
  readonly threadId: number;
  readonly calls: number; // Soul_Calls whose instanceId or callbackId carries this prefix
}

const ID_PATTERN = /^((\d+)-(\d+)-[0-9a-f]+-)(?:i|cb)\d+$/;

export function processesOf(soul: SoulDocument): SoulProcess[] {
  const found = new Map<string, { pid: number; threadId: number; calls: number }>();
  for (const call of soul.calls) {
    const id = call.instanceId ?? call.callbackId;
    const match = id === undefined ? null : ID_PATTERN.exec(id);
    if (match?.[1] === undefined) continue;
    const entry = found.get(match[1]) ?? { pid: Number(match[2]), threadId: Number(match[3]), calls: 0 };
    entry.calls += 1;
    found.set(match[1], entry);
  }
  return [...found]
    .map(([prefix, entry]): SoulProcess => ({ prefix, ...entry }))
    .sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------
// What `record` leaves on disk (Requirements 16.3 and 2.7)

// The output of `git status --porcelain` for the files under `projectDir`, untracked files listed
// one by one. Take it before `record`, and pass it to `checkProjectUnchanged` after. The text of a
// committed, clean fixture is empty.
export function gitStatusOf(projectDir: string): string {
  return execFileSync("git", ["-c", "core.quotepath=false", "status", "--porcelain", "--untracked-files=all", "--", "."], {
    cwd: projectDir,
    encoding: "utf8",
  });
}

// Throws when the status under `projectDir` differs from `before`. A clean fixture gives `""`
// before, so any line after means `record` changed or added a file that git does not ignore.
export function checkProjectUnchanged(projectDir: string, before: string): void {
  const after = gitStatusOf(projectDir);
  if (after !== before) {
    throw new Error(`git status under ${projectDir} changed.\nBefore:\n${before}\nAfter:\n${after}`);
  }
}

// Throws unless the Soul_Dir holds no `.jsonl` file (the merge removed the Process_Files) and
// `.lich/.gitignore` holds `*`.
export function checkSoulDir(projectDir: string): void {
  const lichDir = join(projectDir, ".lich");
  const leftovers = readdirSync(join(lichDir, "souls")).filter((name) => name.endsWith(".jsonl"));
  if (leftovers.length > 0) throw new Error(`The Soul_Dir still holds Process_Files: ${leftovers.join(", ")}`);
  const ignorePath = join(lichDir, ".gitignore");
  if (!existsSync(ignorePath)) throw new Error(`${ignorePath} does not exist.`);
  const text = readFileSync(ignorePath, "utf8");
  if (text.trim() !== "*") throw new Error(`${ignorePath} holds ${JSON.stringify(text)}, expected "*".`);
}
