// Runs one regular expression on one input in a child process, so a hang costs only the child.
import { spawn } from "node:child_process";
import type { RegExpSource } from "../protocol.js";

const START_LIMIT_MS = 10_000;

// The script prints "r" once the expression compiles, so the limit measures the match only,
// then "d" when test() returns.
const SCRIPT = [
  'let raw = "";',
  'process.stdin.setEncoding("utf8");',
  'process.stdin.on("data", (c) => { raw += c; });',
  'process.stdin.on("end", () => {',
  "  const job = JSON.parse(raw);",
  "  const re = new RegExp(job.source, job.flags);",
  '  process.stdout.write("r");',
  "  re.test(job.input);",
  '  process.stdout.write("d");',
  "});",
].join("\n");

export function probe(re: RegExpSource, input: string, limitMs: number): Promise<"done" | "timeout"> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=64", "-e", SCRIPT], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (result: "done" | "timeout"): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(result);
    };
    const arm = (ms: number): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => finish("timeout"), ms);
    };

    arm(START_LIMIT_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (chunk.includes("d")) finish("done");
      else if (chunk.includes("r")) arm(limitMs);
    });
    // A child that cannot start is an error for the caller. One that dies later did not hang.
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => finish("done"));
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify({ source: re.source, flags: re.flags, input }));
  });
}
