// End-to-end test for the Lich check action: runs run.mjs on a copy of the url-regex recorder
// fixture whose pull request branch points url-regex at a copy of a checker revival fixture.
// It uses the npm registry, because `npm ci` and `npm install` download packages.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { binPath, buildCli } from "../../../packages/cli/test/build-cli.js";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const runScript = path.join(repoRoot, "actions", "lich-check", "run.mjs");
const recorderFixture = path.join(repoRoot, "fixtures", "recorder", "cjs node-test é");
const revivalsDir = path.join(repoRoot, "fixtures", "checker", "revivals");
const tarballCache = path.join(repoRoot, "fixtures", "checker", "cache");
const attacksDir = path.join(repoRoot, "fixtures", "checker", "attacks");
const attackFixture = path.join(attacksDir, "url-regex@5.0.0.json");

// Other test files write node_modules, .lich and test-results.xml inside the recorder fixture
// while this file runs, so those are left out of the copy and of the unchanged check.
const LEFT_OUT = new Set(["node_modules", ".lich", "test-results.xml"]);
const watched = [
  { dir: recorderFixture, leaveOut: LEFT_OUT },
  { dir: path.join(revivalsDir, "url-regex-good"), leaveOut: new Set<string>() },
  { dir: path.join(revivalsDir, "url-regex-old"), leaveOut: new Set<string>() },
  { dir: tarballCache, leaveOut: new Set<string>() },
  { dir: attacksDir, leaveOut: new Set<string>() },
];

// One "<relative path> <sha256>" line per file (or "-> <target>" per symlink), sorted.
function snapshot(root: string, leaveOut: Set<string>): string[] {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (dir === root && leaveOut.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isSymbolicLink()) lines.push(`${rel} -> ${readlinkSync(full)}`);
      else if (entry.isDirectory()) walk(full);
      else lines.push(`${rel} ${createHash("sha256").update(readFileSync(full)).digest("hex")}`);
    }
  };
  walk(root);
  return lines.sort();
}

// The outer `npm test` may have been started with `--workspace`. A child npm would read that from
// the environment and look for the workspace in the project copy.
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (/^npm_config_(workspaces?|include_workspace_root)$/i.test(key)) delete env[key];
  }
  for (const key of ["LICH_NEXT_NODE", "LICH_GITHUB_TOKEN", "GITHUB_EVENT_NAME"]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

function git(args: string[], cwd: string): void {
  const result = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
}

const work: string[] = [];
let before: string[][] = [];

beforeAll(() => {
  buildCli();
  before = watched.map((w) => snapshot(w.dir, w.leaveOut));
}, 600_000);

afterAll(() => {
  for (const dir of work) rmSync(dir, { recursive: true, force: true });
});

// Builds the project copy with a bare origin, a base commit on main and a pull request branch
// whose package.json points url-regex at a copy of the named revival. Returns the project folder.
function setUp(revival: string, withAttacks = true): { project: string; commentFile: string } {
  const root = mkdtempSync(path.join(tmpdir(), "lich-action-e2e-"));
  work.push(root);
  const project = path.join(root, "project");
  const revivalCopy = path.join(root, "revival");
  const origin = path.join(root, "origin.git");
  cpSync(recorderFixture, project, { recursive: true, filter: (source) => !LEFT_OUT.has(path.basename(source)) });
  cpSync(path.join(revivalsDir, revival), revivalCopy, { recursive: true });
  mkdirSync(origin);
  git(["init", "--bare", "-b", "main"], origin);

  git(["init", "-b", "main"], project);
  git(["config", "user.name", "Lich Test"], project);
  git(["config", "user.email", "lich-test@example.com"], project);
  git(["add", "-A"], project);
  git(["commit", "-m", "Base"], project);
  git(["remote", "add", "origin", origin], project);
  git(["push", "origin", "main"], project);

  git(["checkout", "-b", "lich/revive-url-regex"], project);
  const pkgPath = path.join(project, "package.json");
  const doc = JSON.parse(readFileSync(pkgPath, "utf8")) as { dependencies: Record<string, string>; overrides?: Record<string, string> };
  const spec = `file:${revivalCopy}`;
  doc.dependencies["url-regex"] = spec;
  doc.overrides = { "url-regex": spec };
  writeFileSync(pkgPath, `${JSON.stringify(doc, null, 2)}\n`);
  mkdirSync(path.join(project, ".lich", "proof"), { recursive: true });
  writeFileSync(path.join(project, ".lich", "proof", "url-regex.json"), `${JSON.stringify({ package: "url-regex", verdict: "pass" }, null, 2)}\n`);
  // The revive route copies the attack file into the pull request. Without it the old regex
  // meets no attack input and the old package would pass.
  if (withAttacks) {
    mkdirSync(path.join(project, ".lich", "attacks"), { recursive: true });
    cpSync(attackFixture, path.join(project, ".lich", "attacks", "url-regex.json"));
  }
  git(["add", "-A"], project);
  git(["commit", "-m", "Revive url-regex"], project);
  return { project, commentFile: path.join(root, "comment.md") };
}

function runAction(project: string, commentFile: string, nextNode: string | undefined) {
  const extra: Record<string, string> = {
    LICH_BASE_REF: "main",
    LICH_COMMENT_FILE: commentFile,
    LICH_TARBALL_CACHE: tarballCache,
    LICH_CLI: binPath,
  };
  if (nextNode !== undefined) extra["LICH_NEXT_NODE"] = nextNode;
  const result = spawnSync(process.execPath, [runScript], {
    cwd: project,
    env: childEnv(extra),
    encoding: "utf8",
    shell: false,
    maxBuffer: 256 * 1024 * 1024,
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

const nextNode = process.env["LICH_NEXT_NODE"] ?? "";
const skipGood = nextNode === "" && process.env["CI"] === undefined;
if (skipGood) console.warn("LICH_NEXT_NODE is not set: skipping the url-regex-good action test.");

describe("actions/lich-check run.mjs", () => {
  test.skipIf(skipGood)("a good revival passes and the comment says so", () => {
    if (nextNode === "") throw new Error("LICH_NEXT_NODE must be the path of a Node binary of the other major version");
    const { project, commentFile } = setUp("url-regex-good");
    const { status, output } = runAction(project, commentFile, nextNode);
    expect(existsSync(commentFile), output.slice(-4000)).toBe(true);
    const comment = readFileSync(commentFile, "utf8");
    const lines = comment.split("\n");
    expect(lines[0]).toBe("<!-- lich-check -->");
    expect(lines).toContain("### url-regex");
    expect(lines, comment).toContain("Verdict: pass");
    expect(lines).toContain("Attack timings:");
    expect(lines).not.toContain("No attack file");
    expect(status, output.slice(-4000)).toBe(0);
  }, 900_000);

  test("the old package as the revival fails the check", () => {
    const { project, commentFile } = setUp("url-regex-old");
    const { status, output } = runAction(project, commentFile, nextNode === "" ? undefined : nextNode);
    expect(status, output.slice(-4000)).toBe(1);
    expect(output).toContain("url-regex: verdict fail");
    expect(readFileSync(commentFile, "utf8").split("\n")).toContain("Verdict: fail");
  }, 900_000);

  test("a retry fails when the check cannot write a fresh report", () => {
    const { project, commentFile } = setUp("url-regex-good", false);
    const reports = path.join(project, ".lich", "reports");
    mkdirSync(reports, { recursive: true });
    writeFileSync(path.join(reports, "url-regex.json"), JSON.stringify({ verdict: "pass" }));

    const { status, output } = runAction(project, commentFile, path.join(project, "missing-node"));
    expect(output).toContain("did not run");
    expect(status, output).toBe(1);
    expect(readFileSync(commentFile, "utf8").split("\n")).toContain("Verdict: missing");
  }, 900_000);

  test("the fixture folders are unchanged", () => {
    const after = watched.map((w) => snapshot(w.dir, w.leaveOut));
    for (let i = 0; i < watched.length; i++) expect(after[i]).toEqual(before[i]);
  });
});
