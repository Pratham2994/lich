import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { findNextNode, NEXT_NODE_STEP } from "./next-node.js";

export interface DoctorCheck {
  name: string;
  level: "ok" | "warn" | "fail";
  detail: string;
  next?: string;
}

const SPAWN_TIMEOUT_MS = 10_000;
const VERSION = /(\d+)\.(\d+)\.(\d+)/;

type Version = [number, number, number];

function parseVersion(text: string): Version | undefined {
  const match = VERSION.exec(text);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function below(version: Version, min: Version): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (version[i] !== min[i]) return (version[i] ?? 0) < (min[i] ?? 0);
  }
  return false;
}

// shell on Windows only, so .cmd shims such as gh.cmd start there. The shell gets one command
// string, since Node 24 warns (DEP0190) when arguments are passed beside shell: true.
function run(cmd: string, args: string[]): { started: boolean; status: number | null; out: string } {
  const opts = { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS } as const;
  const result =
    process.platform === "win32" ? spawnSync([cmd, ...args].join(" "), { ...opts, shell: true }) : spawnSync(cmd, args, opts);
  return {
    started: result.error === undefined,
    status: result.status,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  };
}

function nodeCheck(): DoctorCheck {
  const version = parseVersion(process.versions.node);
  if (version === undefined || below(version, [22, 12, 0])) {
    return { name: "node", level: "fail", detail: `v${process.versions.node}`, next: "Install Node 22.12 or later" };
  }
  return { name: "node", level: "ok", detail: `v${process.versions.node}` };
}

function gitCheck(): DoctorCheck {
  const r = run("git", ["--version"]);
  if (!r.started || r.status !== 0) {
    return { name: "git", level: "fail", detail: "git did not start", next: "Install git" };
  }
  return { name: "git", level: "ok", detail: r.out.split("\n")[0] ?? "" };
}

function ghCheck(): DoctorCheck {
  const r = run("gh", ["auth", "status"]);
  if (!r.started) return { name: "gh", level: "fail", detail: "gh did not start", next: "Run `gh auth login`" };
  if (r.status !== 0) return { name: "gh", level: "fail", detail: "not logged in to GitHub", next: "Run `gh auth login`" };
  return { name: "gh", level: "ok", detail: "logged in to GitHub" };
}

function kiroCheck(): DoctorCheck {
  const r = run("kiro-cli", ["--version"]);
  // Kiro CLI is only needed for `revive`, so a missing one is fine here. With shell on Windows a
  // missing command starts the shell but exits non-zero, so both cases count as missing.
  if (!r.started || r.status !== 0) {
    return { name: "kiro-cli", level: "ok", detail: "not installed, only `revive` needs it" };
  }
  const version = parseVersion(r.out);
  if (version === undefined) {
    return { name: "kiro-cli", level: "warn", detail: "the version cannot be read", next: "Update Kiro CLI" };
  }
  const text = version.join(".");
  if (below(version, [3, 4, 0])) return { name: "kiro-cli", level: "fail", detail: text, next: "Update Kiro CLI" };
  return { name: "kiro-cli", level: "ok", detail: text };
}

function testScriptCheck(projectDir: string): DoctorCheck {
  const next = "Add a `test` script to package.json";
  const file = path.join(projectDir, "package.json");
  if (!existsSync(file)) return { name: "test script", level: "fail", detail: `no package.json in ${projectDir}`, next };
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { name: "test script", level: "fail", detail: `${file} is not valid JSON`, next };
  }
  const scripts = typeof doc === "object" && doc !== null ? (doc as Record<string, unknown>)["scripts"] : undefined;
  const test = typeof scripts === "object" && scripts !== null ? (scripts as Record<string, unknown>)["test"] : undefined;
  if (typeof test !== "string" || test.trim() === "") {
    return { name: "test script", level: "fail", detail: "package.json has no scripts.test", next };
  }
  // The script `npm init` writes only fails, so the project has no tests to record from yet.
  if (/no test specified/.test(test)) {
    return { name: "test script", level: "fail", detail: "scripts.test is npm's placeholder, so there are no tests to record", next };
  }
  return { name: "test script", level: "ok", detail: test };
}

function nextNodeCheck(): DoctorCheck {
  const found = findNextNode();
  if (found === undefined) {
    return { name: "next node", level: "warn", detail: "no other Node major found", next: NEXT_NODE_STEP };
  }
  return { name: "next node", level: "ok", detail: found.path };
}

function openCaseChecks(projectDir: string): DoctorCheck[] {
  const casesDir = path.join(projectDir, ".lich", "cases");
  let segs: string[];
  try {
    segs = readdirSync(casesDir);
  } catch {
    return [];
  }
  return segs
    .filter((seg) => existsSync(path.join(casesDir, seg, "open")))
    .sort()
    .map((seg) => ({
      name: "open case",
      level: "warn" as const,
      detail: `case ${seg} is open, so the Lich hooks are active`,
      next: `Pass the check and call report, or delete .lich/cases/${seg}/open`,
    }));
}

export function runDoctorChecks(projectDir: string): DoctorCheck[] {
  return [
    nodeCheck(),
    gitCheck(),
    ghCheck(),
    kiroCheck(),
    testScriptCheck(projectDir),
    nextNodeCheck(),
    ...openCaseChecks(projectDir),
  ];
}
