// Runs one regular expression, or the value one attack entry builds, on the three pumped attack
// inputs in a child process, the way an attacker would drive it, so a hang costs only the child.
// A soul may never call the pattern on its slow case, so the advisory cannot rely on the soul
// copies alone.
import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { RegExpSource, SideFolder } from "./protocol.js";
import type { JsonValue } from "./safety/types.js";
import { permissionFlag } from "./side.js";

export interface Duration {
  readonly ms: number;
  readonly timedOut: boolean;
  readonly within: boolean; // returned or threw inside the limit
}

const START_LIMIT_MS = 10_000;

// The exec run on `re` for one `input`, shared by both scripts. After an empty match lastIndex
// moves on by one code point, as matchAll does, because V8 moves a lastIndex inside a surrogate
// pair back for a u or v regex, and a step of one unit would then match the same empty string
// for ever.
const EXEC_RUN = [
  "    re.lastIndex = 0;",
  "    const start = performance.now();",
  "    if (all) {",
  "      for (let m = re.exec(input); m !== null; m = re.exec(input)) {",
  "        if (m[0].length > 0) continue;",
  "        const cp = input.codePointAt(re.lastIndex);",
  "        re.lastIndex += wide && cp !== undefined && cp > 0xffff ? 2 : 1;",
  "      }",
  "    } else {",
  "      re.exec(input);",
  "    }",
  '    writeSync(1, `${performance.now() - start}\\n`);',
];

// The script writes "r" once the expression compiles, so the limit covers the matching only, then
// one line with the time in ms for each input. writeSync, because a pipe write on macOS and
// Windows is asynchronous and would not reach the parent while a slow match blocks the loop.
const SCRIPT = [
  'const { writeSync } = require("node:fs");',
  'let raw = "";',
  'process.stdin.setEncoding("utf8");',
  'process.stdin.on("data", (c) => { raw += c; });',
  'process.stdin.on("end", () => {',
  "  const job = JSON.parse(raw);",
  "  const re = new RegExp(job.source, job.flags);",
  "  const all = re.global || re.sticky;",
  '  const wide = re.unicode || job.flags.includes("v");',
  '  writeSync(1, "r");',
  "  for (const input of job.inputs) {",
  ...EXEC_RUN,
  "  }",
  "});",
].join("\n");

// The entry script loads the package as the Worker does, from a file in the cwd, which is the
// side's folder. It writes "r" once the main export has returned, so the limit covers the attack
// only. Package output on stdout is dropped, because it would break the lines the parent reads.
// A load error, a throw from the main export or a value that is neither a RegExp nor a function
// ends the child without "r", so no length counts as finished.
const ENTRY_SCRIPT = [
  'const { writeSync } = require("node:fs");',
  'const { createRequire } = require("node:module");',
  'const { join } = require("node:path");',
  'let raw = "";',
  'process.stdin.setEncoding("utf8");',
  'process.stdin.on("data", (c) => { raw += c; });',
  'process.stdin.on("end", () => {',
  "  const job = JSON.parse(raw);",
  "  process.stdout.write = () => true;",
  "  let value;",
  "  try {",
  '    const loaded = createRequire(join(process.cwd(), "index.cjs"))(job.name);',
  '    const main = typeof loaded === "function" ? loaded : loaded !== null && typeof loaded === "object" && typeof loaded.default === "function" ? loaded.default : undefined;',
  "    if (main === undefined) { process.exitCode = 1; return; }",
  "    value = main(...job.args);",
  "  } catch {",
  "    process.exitCode = 1;",
  "    return;",
  "  }",
  "  if (value instanceof RegExp) {",
  "    const re = value;",
  "    const all = re.global || re.sticky;",
  '    const wide = re.unicode || re.flags.includes("v");',
  '    writeSync(1, "r");',
  "    for (const input of job.inputs) {",
  ...EXEC_RUN.map((line) => `  ${line}`),
  "    }",
  '  } else if (typeof value === "function") {',
  '    writeSync(1, "r");',
  "    for (const input of job.inputs) {",
  "      const start = performance.now();",
  "      try { value(input); } catch {}",
  '      writeSync(1, `${performance.now() - start}\\n`);',
  "    }",
  "  } else {",
  "    process.exitCode = 1;",
  "  }",
  "});",
].join("\n");

export function timeRegExp(
  re: RegExpSource,
  inputs: readonly [string, string, string],
  limitMs: number,
): Promise<Duration[]> {
  return timeChild(["--max-old-space-size=64", "-e", SCRIPT], undefined, { source: re.source, flags: re.flags, inputs }, inputs.length, limitMs);
}

// The child runs package code, so it gets the same read-only permission flags as a Side_Process:
// its own folder and the shared dependency folder next to it, by real path, because the
// permission model checks real paths. Like the safety probe, it has no network guard.
export async function timeEntry(
  side: SideFolder,
  args: readonly JsonValue[],
  inputs: readonly [string, string, string],
  limitMs: number,
): Promise<Duration[]> {
  const flag = permissionFlag(process.versions.node);
  if (flag === undefined) throw new Error(`An attack entry needs Node 22.12 or later, and this is ${process.versions.node}`);
  const [cwd, dependencies] = await Promise.all([realpath(side.folder), realpath(join(dirname(side.folder), "node_modules"))]);
  const reads = [...new Set([cwd, dependencies])];
  const argv = [
    "--max-old-space-size=64",
    "--disallow-code-generation-from-strings",
    flag,
    ...reads.map((path) => `--allow-fs-read=${path}`),
    "-e",
    ENTRY_SCRIPT,
  ];
  return timeChild(argv, cwd, { name: side.name, args, inputs }, inputs.length, limitMs);
}

// Starts the child, sends it the job on stdin and reads "r" and then one time line per input.
// The limit is armed after "r" and after each line. On a time-out the child is killed and that
// length and the later ones count as timed out. A child that exits early did not finish the
// missing lengths. A child that cannot start rejects.
function timeChild(
  argv: readonly string[],
  cwd: string | undefined,
  job: unknown,
  count: number,
  limitMs: number,
): Promise<Duration[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, argv, {
      ...(cwd === undefined ? {} : { cwd }),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const results: Duration[] = [];
    let ready = false;
    let buffer = "";
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (missing: Duration): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      child.kill("SIGKILL");
      while (results.length < count) results.push(missing);
      resolve(results);
    };
    const arm = (ms: number): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => finish({ ms: limitMs, timedOut: true, within: false }), ms);
    };

    arm(START_LIMIT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      buffer += chunk;
      if (!ready) {
        if (!buffer.startsWith("r")) return;
        ready = true;
        buffer = buffer.slice(1);
        arm(limitMs);
      }
      const before = results.length;
      let newline = buffer.indexOf("\n");
      while (newline !== -1 && results.length < count) {
        const ms = Number(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        // A line that is not a time means the child broke, which is no proof it finished.
        results.push(Number.isFinite(ms) ? { ms, timedOut: false, within: true } : { ms: limitMs, timedOut: false, within: false });
        newline = buffer.indexOf("\n");
      }
      if (results.length === count) {
        if (timer !== undefined) clearTimeout(timer);
        settled = true;
        child.kill("SIGKILL");
        resolve(results);
      } else if (results.length > before) {
        arm(limitMs);
      }
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => finish({ ms: limitMs, timedOut: false, within: false }));
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(job));
  });
}
