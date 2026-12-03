// The Record_Function: runs a Project's tests once with the Recording_Hook loaded into every
// Test_Process, then merges the Process_Files into one Soul_File (Requirement 2). It runs in the
// Recorder's own process, the one `lich-cli record` starts.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isValidPackageName } from "@lich/core";
import { moduleShape } from "./hooks.js";
import { merge, type NotWritten } from "./merge.js";
import { pathSegment } from "./segment.js";

export { TEST_EXIT_PREFIX, testExitWarning, type NotWritten } from "./merge.js";

export interface RecordOptions {
  readonly projectDir: string;
  readonly target: string;
  readonly command?: string;
}

export interface RecordResult {
  readonly exitCode: number; // the Test_Command's exit code (R-D2)
  readonly soulPath?: string; // set when a Soul_File was written
  readonly notWritten?: NotWritten; // set when no Soul_File was written
  readonly calls: number; // number of Soul_Calls
  readonly notProvable: number; // number of Not_Provable_Entries
  readonly mocked: boolean;
  readonly processes: number; // Test_Processes that recorded events
  readonly otherCopies: number; // copies of the Target other than the Target_Copy (3.6)
}

// The first Node that has `module.registerHooks`, which the ESM hooks need (3.5, R-D5).
const ESM_MINIMUM = [22, 15, 0] as const;

// The first Node where `register.cts` can load `hooks.js` with `require(esm)` without a flag. Every
// Target needs it, CommonJS or ESM, because the preload loads the hooks the same way (2.1, R-D5).
const REQUIRE_ESM_MINIMUM = [22, 12, 0] as const;

// `src/` and `dist/` sit side by side, so these URLs give the same files from either (2.9).
const REGISTER_FILE = fileURLToPath(new URL("../dist/register.cjs", import.meta.url));
const JEST_SETUP_FILE = fileURLToPath(new URL("../dist/jest-setup.cjs", import.meta.url));
const RECORDER_PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));

// The default for the `command` input is the Project's own `test` script (R-D6).
const DEFAULT_COMMAND = "npm test";

export async function record(options: RecordOptions): Promise<RecordResult> {
  const { target } = options;

  // 0. The preload loads the hooks with `require(esm)`. Below Node 22.12.0 that throws inside the
  // preload, so the run would end as a misleading "mocked". Stop before anything runs.
  if (!nodeAtLeast(process.versions.node, REQUIRE_ESM_MINIMUM)) {
    throw new Error(
      `Recording needs Node ${REQUIRE_ESM_MINIMUM.join(".")} or later, but this is Node ${process.versions.node}.`,
    );
  }

  // 1. The target name.
  if (!isValidPackageName(target)) {
    throw new Error(`"${target}" is not a valid npm package name, so it cannot be recorded.`);
  }
  const requested = resolve(options.projectDir);
  if (!isDirectory(requested)) {
    throw new Error(`The project folder ${requested} does not exist or is not a folder.`);
  }
  // The real path, so the folder of the Target_Copy that Node resolves lies under it and the
  // lockfile key the merge builds from the two paths is right.
  const projectDir = realpathSync(requested);

  // 2. The Target_Copy, the one Node resolves from the Project's root (R-D1).
  const resolved = resolveTarget(projectDir, target);

  // 3. The module shape decides whether the ESM hooks are needed.
  if (moduleShape(resolved.entryPath) === "module" && !nodeAtLeast(process.versions.node, ESM_MINIMUM)) {
    throw new Error(
      `${target} is an ESM package, and recording an ESM package needs Node ${ESM_MINIMUM.join(".")} or later, ` +
        `but this is Node ${process.versions.node}.`,
    );
  }

  // 4. The Test_Command.
  const given = options.command?.trim();
  const manifest = readProjectManifest(projectDir);
  if (given === undefined || given === "") {
    if (!hasTestScript(manifest)) {
      throw new Error(
        `No command was given and ${join(projectDir, "package.json")} has no "test" script. ` +
          `Give a command, or add a "test" script to the project.`,
      );
    }
  }
  let command = given === undefined || given === "" ? DEFAULT_COMMAND : given;

  // Jest loads its own registry for each test file, so it needs the setup file as well (4.2).
  // This runs `jest --showConfig`, which runs no tests, so it comes after the checks above.
  const jest = detectJest(projectDir, command, manifest);
  if (jest !== undefined) command = withJestSetupFile(projectDir, command, jest);

  // 5. The Lich_Dir. Only files below it are written (16.3).
  const lichDir = join(projectDir, ".lich");
  const soulDir = join(lichDir, "souls");
  mkdirSync(soulDir, { recursive: true });
  writeGitignoreIfMissing(join(lichDir, ".gitignore"));

  // 6. Concurrent runs must only see their own process files.
  requireFile(REGISTER_FILE);
  const eventDir = mkdtempSync(join(soulDir, `${pathSegment(target)}.run-`));

  // 7. A copy of the environment, so this process's own variables never change (16.4). The three
  // LICH_RECORDER_* variables are what `register.cjs` and the Jest setup file read.
  const env: NodeJS.ProcessEnv = { ...process.env };
  setVariable(env, "NODE_OPTIONS", withPreload(getVariable(env, "NODE_OPTIONS"), REGISTER_FILE));
  setVariable(env, "LICH_RECORDER_TARGET", target);
  setVariable(env, "LICH_RECORDER_TARGET_PATH", resolved.entryPath);
  setVariable(env, "LICH_RECORDER_SOUL_DIR", eventDir);

  let exitCode: number;
  let merged: ReturnType<typeof merge>;
  try {
    // 8. The exit code is kept whatever it is, because failing tests still give a soul (R-D2).
    exitCode = await runCommand(command, projectDir, env);

    // 9. The merge runs whatever the exit code.
    merged = merge({
      projectDir,
      soulDir,
      eventDir,
      target,
      exitCode,
      targetCopyDir: resolved.copyDir,
      recorderPackageDir: RECORDER_PACKAGE_DIR,
    });
  } finally {
    // After an unsuccessful run, keep any process files for inspection (13.9).
    removeEmptyEventDir(eventDir);
  }

  return {
    exitCode,
    ...(merged.soulPath === undefined ? {} : { soulPath: merged.soulPath }),
    ...(merged.notWritten === undefined ? {} : { notWritten: merged.notWritten }),
    calls: merged.calls,
    notProvable: merged.notProvable,
    mocked: merged.mocked,
    processes: merged.processes,
    otherCopies: merged.otherCopies,
  };
}

// ---------------------------------------------------------------------------------------------
// The Target_Copy

interface ResolvedTarget {
  // The entry file. Only when no file can be found from `exports`, `module` or `main` is it the
  // package's `package.json`, which `moduleShape` accepts and the ESM hooks handle, but the
  // CommonJS hook does not.
  readonly entryPath: string;
  readonly copyDir: string; // the Target_Copy's package folder
}

function resolveTarget(projectDir: string, target: string): ResolvedTarget {
  const projectRequire = createRequire(join(projectDir, "package.json"));
  // An ESM-only package whose `exports` map has only an `import` condition makes `resolve` throw
  // ERR_PACKAGE_PATH_NOT_EXPORTED, and so can `<target>/package.json`. The last step looks for the
  // package folder the way Node's `node_modules` walk does.
  const entryPath =
    tryResolve(projectRequire, target) ??
    tryResolve(projectRequire, `${target}/package.json`) ??
    findInstalledManifest(projectDir, target);
  if (entryPath === undefined) {
    throw new Error(`The Target ${target} cannot be resolved from ${projectDir}. Is it installed there?`);
  }
  const real = realpathOr(entryPath);
  // The CommonJS hook matches the entry FILE, so a `package.json` path wraps nothing and the run
  // ends with a `mock` and an `other-copy` event and no calls. Give the file whenever it is found.
  const entryFile = real.toLowerCase().endsWith(".json") ? manifestEntryFile(real) : undefined;
  return { entryPath: entryFile ?? real, copyDir: findCopyDir(real, target) };
}

const IMPORT_CONDITIONS = ["node", "import", "module", "default"];

// The file an `import` of the package gets from its `exports` map, the same walk as `hooks.ts`.
function exportsImportEntry(field: unknown): string | undefined {
  if (typeof field === "string") return field;
  if (Array.isArray(field)) {
    for (const item of field) {
      const found = exportsImportEntry(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof field !== "object" || field === null) return undefined;
  const map = field as Record<string, unknown>;
  const keys = Object.keys(map);
  if (keys.some((key) => key.startsWith("."))) return exportsImportEntry(map["."]);
  for (const key of keys) {
    if (!IMPORT_CONDITIONS.includes(key)) continue;
    const found = exportsImportEntry(map[key]);
    if (found !== undefined) return found;
  }
  return undefined;
}

// The entry file named by a package's `package.json`, when it exists on disk.
function manifestEntryFile(manifestPath: string): string | undefined {
  const manifest = readJson(manifestPath);
  if (manifest === undefined) return undefined;
  const named = exportsImportEntry(manifest.exports) ?? (manifest.exports === undefined ? manifest.module ?? manifest.main : undefined);
  if (typeof named !== "string") return undefined;
  const file = resolve(dirname(manifestPath), named);
  return existsSync(file) && statSync(file).isFile() ? realpathOr(file) : undefined;
}

function tryResolve(require: NodeJS.Require, request: string): string | undefined {
  try {
    return require.resolve(request);
  } catch {
    return undefined;
  }
}

function findInstalledManifest(projectDir: string, target: string): string | undefined {
  for (let dir = projectDir; ; dir = dirname(dir)) {
    const file = join(dir, "node_modules", ...target.split("/"), "package.json");
    if (existsSync(file)) return file;
    if (dirname(dir) === dir) return undefined;
  }
}

// The same rule as `hooks.ts` and `jest-setup.ts`: the first folder up from the entry whose
// package.json carries the Target's name, so a sub-folder package.json that only sets `type` is
// not taken for the root. An aliased install has another name, so the nearest package.json wins.
function findCopyDir(entryPath: string, target: string): string {
  const start = dirname(entryPath);
  let nearest: string | undefined;
  for (let dir = start; ; dir = dirname(dir)) {
    const manifest = readJson(join(dir, "package.json"));
    if (manifest !== undefined) {
      if (manifest.name === target) return dir;
      nearest ??= dir;
    }
    if (dirname(dir) === dir) return nearest ?? start;
  }
}

// ---------------------------------------------------------------------------------------------
// The Project

type JsonObject = Record<string, unknown>;

function readJson(path: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : undefined;
  } catch {
    return undefined;
  }
}

function readProjectManifest(projectDir: string): JsonObject | undefined {
  return readJson(join(projectDir, "package.json"));
}

function scriptsOf(manifest: JsonObject | undefined): Record<string, string> {
  const scripts = manifest?.scripts;
  if (typeof scripts !== "object" || scripts === null) return {};
  const out: Record<string, string> = {};
  for (const [name, text] of Object.entries(scripts)) if (typeof text === "string") out[name] = text;
  return out;
}

function hasTestScript(manifest: JsonObject | undefined): boolean {
  return (scriptsOf(manifest).test ?? "").trim() !== "";
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function realpathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function nodeAtLeast(version: string, minimum: readonly [number, number, number]): boolean {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < 3; i += 1) {
    const found = parts[i] ?? 0;
    const need = minimum[i] ?? 0;
    if (found !== need) return found > need;
  }
  return true;
}

function requireFile(path: string): void {
  if (!existsSync(path)) {
    throw new Error(`The Recorder's file ${path} is missing. Build @lich/recorder first (npm run build).`);
  }
}

// ---------------------------------------------------------------------------------------------
// The Lich_Dir

// `wx` keeps a `.gitignore` that is already there, whatever it holds (R-D7).
function writeGitignoreIfMissing(path: string): void {
  try {
    writeFileSync(path, "*\n", { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

function removeEmptyEventDir(dir: string): void {
  try {
    rmdirSync(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// The environment of the Test_Command

// Windows variable names have no case, and `{ ...process.env }` keeps the case the system gave,
// so a lookup by exact name could miss `Node_Options` and leave two variables of one name.
function variableKeys(env: NodeJS.ProcessEnv, name: string): string[] {
  if (process.platform !== "win32") return name in env ? [name] : [];
  return Object.keys(env).filter((key) => key.toUpperCase() === name);
}

function getVariable(env: NodeJS.ProcessEnv, name: string): string | undefined {
  for (const key of variableKeys(env, name)) {
    const value = env[key];
    if (value !== undefined) return value;
  }
  return undefined;
}

function setVariable(env: NodeJS.ProcessEnv, name: string, value: string): void {
  for (const key of variableKeys(env, name)) delete env[key];
  env[name] = value;
}

// The path goes in double quotes so spaces and non-ASCII characters survive (2.9). Node reads a
// backslash inside quotes in NODE_OPTIONS as an escape, so each `\` and `"` in the path is escaped.
// Written raw, `C:\a\b` reaches `--require` as `C:ab` on Windows (checked on Node 24.21.0).
function withPreload(existing: string | undefined, preloadPath: string): string {
  const quoted = preloadPath.replace(/[\\"]/gu, "\\$&");
  const option = `--require "${quoted}"`;
  return existing === undefined || existing.trim() === "" ? option : `${existing} ${option}`;
}

// ---------------------------------------------------------------------------------------------
// Running the command

// `shell: true` with one command string, so `npm test` also starts on Windows, where `npm` is a
// `.cmd` file. The standard streams pass straight through, so the Project sees what it always saw.
function runCommand(command: string, cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, { shell: true, cwd, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code !== null) resolveExit(code);
      // A shell reports a signal as 128 plus its number, so the caller sees a non-zero code.
      else resolveExit(128 + (signal === null ? 1 : (osConstants.signals[signal] ?? 1)));
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Jest

interface JestRun {
  readonly configArgs: readonly string[]; // `--config <file>` as the command gave it
}

const JEST_CONFIG_FILES = ["js", "ts", "mjs", "cjs", "json", "mts", "cts"].map((ext) => `jest.config.${ext}`);
// A Project can hold a Jest config yet run another runner. These words in the command or script
// then settle it, so a stray Jest config does not make a Vitest run look like Jest.
const OTHER_RUNNERS = /\b(vitest|mocha|ava|tap|playwright|cypress)\b|\bnode\s+(--\S+\s+)*--test\b/u;

// Jest if the command or the `npm` script it runs names `jest`, or else if the Project has a Jest
// config and nothing names another runner (4.2).
function detectJest(projectDir: string, command: string, manifest: JsonObject | undefined): JestRun | undefined {
  const text = commandText(command, scriptsOf(manifest), 0);
  const named = /\bjest\b/u.test(text);
  if (!named) {
    const configured = JEST_CONFIG_FILES.some((file) => existsSync(join(projectDir, file))) || manifest?.jest !== undefined;
    if (!configured || OTHER_RUNNERS.test(text)) return undefined;
  }
  return { configArgs: jestConfigArgs(text) };
}

// The command, plus the text of each `npm` script it runs, up to three levels, so
// `npm test` -> `"test": "npm run unit"` -> `"unit": "jest"` is found.
function commandText(command: string, scripts: Record<string, string>, depth: number): string {
  if (depth >= 3) return command;
  const names = scriptNames(command);
  const nested = names.flatMap((name) => {
    const body = scripts[name];
    return body === undefined ? [] : [commandText(body, scripts, depth + 1)];
  });
  return [command, ...nested].join(" ; ");
}

function scriptNames(command: string): string[] {
  const names: string[] = [];
  for (const match of command.matchAll(/\bnpm(?:\.cmd)?\s+(?:(?:run|run-script|rum|urn)\s+(?:--?\S+\s+)*([\w:.-]+)|(test|tst|t)\b)/gu)) {
    names.push(match[1] ?? "test");
  }
  return names;
}

// `--config <file>` or `-c <file>` from the command that runs Jest, so `--showConfig` reads the
// same configuration the tests will use.
function jestConfigArgs(text: string): string[] {
  const start = text.search(/\bjest\b/u);
  const segment = (start < 0 ? text : text.slice(start)).split(/&&|\|\||;|\|/u)[0] ?? "";
  const found = /(?:^|\s)(?:--config|-c)(?:=|\s+)("[^"]+"|'[^']+'|[^\s"']+)/u.exec(segment);
  const value = found?.[1];
  return value === undefined ? [] : ["--config", value.replace(/^(["'])(.*)\1$/u, "$2")];
}

function withJestSetupFile(projectDir: string, command: string, jest: JestRun): string {
  requireFile(JEST_SETUP_FILE);
  const current = readJestSetupFiles(projectDir, jest);
  // The Project's files stay first and in order; the Recorder's goes last. A file listed twice
  // would run twice, so it is added only when missing.
  const merged = current.includes(JEST_SETUP_FILE) ? current : [...current, JEST_SETUP_FILE];
  // `--setupFiles` on the command line replaces the configured list, which is why the whole merged
  // list is passed. One flag per file, because the array flag would otherwise swallow the test path
  // patterns that follow it.
  const flags = merged.map((file) => shellQuote(`--setupFiles=${file}`)).join(" ");
  // `npm` hands its own flags on only after `--`. Other runners and a direct `jest` take them as given.
  const hasSeparator = /\s--(\s|$)/u.test(command);
  const viaNpm = scriptNames(command).length > 0;
  return `${command} ${viaNpm && !hasSeparator ? "-- " : ""}${flags}`;
}

// Reads the resolved `setupFiles` with the Project's own Jest. `--showConfig` prints the
// configuration and runs no tests.
function readJestSetupFiles(projectDir: string, jest: JestRun): string[] {
  const projectRequire = createRequire(join(projectDir, "package.json"));
  const manifestPath = tryResolve(projectRequire, "jest/package.json");
  const bin = manifestPath === undefined ? undefined : join(dirname(manifestPath), "bin", "jest.js");
  if (bin === undefined || !existsSync(bin)) {
    throw new Error(`The command runs Jest, but Jest is not installed in ${projectDir}, so its setup files cannot be read.`);
  }
  const run = spawnSync(process.execPath, [bin, "--showConfig", ...jest.configArgs], {
    cwd: projectDir,
    env: process.env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error !== undefined || run.status !== 0) {
    const why = run.error?.message ?? (run.stderr.trim().split("\n")[0] ?? `exit code ${String(run.status)}`);
    throw new Error(`jest --showConfig failed in ${projectDir}: ${why}`);
  }
  const printed = run.stdout.slice(run.stdout.indexOf("{"));
  let shown: unknown;
  try {
    shown = JSON.parse(printed);
  } catch {
    throw new Error(`jest --showConfig printed output that is not JSON, in ${projectDir}.`);
  }
  const configs = (shown as { configs?: unknown }).configs;
  if (!Array.isArray(configs) || configs.length !== 1) {
    // One `--setupFiles` flag would apply to every project, which changes projects that never
    // listed the file, so the Recorder stops instead of guessing.
    throw new Error(`Jest in ${projectDir} has ${Array.isArray(configs) ? configs.length : "no"} projects; recording supports one.`);
  }
  const files = (configs[0] as { setupFiles?: unknown }).setupFiles;
  return Array.isArray(files) ? files.filter((file): file is string => typeof file === "string") : [];
}

// One shell word for the command string. Windows `cmd` has only double quotes; POSIX shells read
// everything inside single quotes literally.
function shellQuote(text: string): string {
  if (process.platform === "win32") return `"${text.replaceAll('"', '""')}"`;
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
