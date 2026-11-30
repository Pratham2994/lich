// End-to-end test for `lich-cli check`: runs the built dist/bin.js as a child process on the
// checker's saved fixtures. The tarball cache means no network.
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prepare, recorderFixture, repoRoot } from "./prepare.js";

const checkerFixtures = path.join(repoRoot, "fixtures", "checker");
const soulFile = path.join(checkerFixtures, "souls", `url-regex@5.0.0.node${process.versions.node.split(".")[0] ?? ""}.json`);
const cache = path.join(checkerFixtures, "cache");

let binPath = "";
let project = "";

function run(env: NodeJS.ProcessEnv, ...args: string[]) {
  const result = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false, env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Without --next-node, check looks for the other Node major itself. A LICH_NEXT_NODE that does not
// exist stops that search, so these runs have no Next_Node on any machine and the verdict is the same.
const NO_NEXT_NODE: NodeJS.ProcessEnv = { ...process.env, LICH_NEXT_NODE: path.join(tmpdir(), "no-such-node") };

function check(revival: string) {
  return run(NO_NEXT_NODE, "check", "url-regex", "--new", path.join(checkerFixtures, "revivals", revival), "--soul", soulFile, "--tarball-cache", cache, "--cwd", project);
}

beforeAll(() => {
  binPath = prepare();
  project = mkdtempSync(path.join(tmpdir(), "lich-check-e2e-"));
  copyFileSync(path.join(checkerFixtures, "package-lock.json"), path.join(project, "package-lock.json"));
}, 600_000);

afterAll(() => {
  if (project !== "") rmSync(project, { recursive: true, force: true });
});

describe("lich-cli check", () => {
  test("a good revival matches all 15 calls and the exit code is 0", () => {
    const { status, stdout } = check("url-regex-good");
    expect(status).toBe(0);
    expect(stdout).toContain("15 of 15 calls match. Verdict: fail (not run: node-versions)");
    expect(stdout).toContain("AI credits: 0");
    expect(stdout).not.toContain("First difference");
    const reportPath = path.join(project, ".lich", "reports", "url-regex.json");
    expect(existsSync(reportPath)).toBe(true);
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as { totals: { recordedReplayed: number; recordedMatched: number } };
    expect(report.totals.recordedReplayed).toBe(15);
    expect(report.totals.recordedMatched).toBe(15);
  });

  test("a wrong revival matches 13 of 15 calls, names call 6 and the exit code is 1", () => {
    const { status, stdout } = check("url-regex-wrong");
    const checksum = (JSON.parse(readFileSync(soulFile, "utf8")) as { checksum: string }).checksum;
    expect(status).toBe(1);
    expect(stdout).toContain("13 of 15 calls match. Verdict: fail");
    expect(stdout).toContain(`First difference: soul ${checksum}, call 6`);
  });

  // Packs the CLI, installs the tarball offline outside the repo and runs the installed bin, so a
  // file missing from the package shows up here. The Next_Node comes from LICH_NEXT_NODE.
  const nextNode = process.env["LICH_NEXT_NODE"] ?? "";
  const needsNextNode = nextNode === "" && process.env["CI"] === undefined;
  if (needsNextNode) console.warn("LICH_NEXT_NODE is not set: skipping the packed CLI test.");
  test.skipIf(needsNextNode)("the packed CLI passes a good revival with every check", () => {
    if (nextNode === "") throw new Error("LICH_NEXT_NODE must be the path of a Node binary of the other major version");
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^npm_config_(workspaces?|include_workspace_root)$/i.test(key)) delete env[key];
    }
    const work = mkdtempSync(path.join(tmpdir(), "lich-packed-e2e-"));
    try {
      const packDir = path.join(work, "pack");
      const installDir = path.join(work, "install");
      const projectDir = path.join(work, "project");
      for (const dir of [packDir, installDir, projectDir]) mkdirSync(dir);
      copyFileSync(path.join(checkerFixtures, "package-lock.json"), path.join(projectDir, "package-lock.json"));
      const sh = (command: string, cwd: string) =>
        spawnSync(command, { cwd, env, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const packed = sh(`npm pack --pack-destination "${packDir}" --silent`, path.join(repoRoot, "packages", "cli"));
      expect(packed.status, packed.stderr).toBe(0);
      const tgz = path.join(packDir, packed.stdout.trim().split(/\r?\n/).pop() ?? "");
      const installed = sh(`npm install --offline --no-audit --no-fund "${tgz}"`, installDir);
      expect(installed.status, installed.stderr).toBe(0);
      const bin = path.join(installDir, "node_modules", "lich-cli", "dist", "bin.js");
      const result = spawnSync(
        process.execPath,
        [
          bin, "check", "url-regex",
          "--new", path.join(checkerFixtures, "revivals", "url-regex-good"),
          "--soul", soulFile,
          "--pins", path.join(checkerFixtures, "pins", "url-regex@5.0.0.json"),
          "--attack", path.join(checkerFixtures, "attacks", "url-regex@5.0.0.json"),
          "--tarball-cache", cache,
          "--next-node", nextNode,
          "--cwd", projectDir,
        ],
        { encoding: "utf8", shell: false },
      );
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      const report = JSON.parse(readFileSync(path.join(projectDir, ".lich", "reports", "url-regex.json"), "utf8")) as { verdict: string };
      expect(report.verdict).toBe("pass");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 300_000);

  // A soul recorded from a real test run holds a call that takes a callback (String#replace with a
  // function) and the callback records it made. The advisory must not time those copies out on
  // both sides, and the entry in the attack file must still catch the unchanged old package,
  // whose `{ strict: false }` pattern hangs on the attack input while the soul never builds it.
  describe.skipIf(needsNextNode)("the advisory on a soul recorded from a real test run", () => {
    let work = "";
    let recordedSoul = "";

    function checkRecorded(revival: string) {
      const projectDir = mkdtempSync(path.join(work, "project-"));
      copyFileSync(path.join(checkerFixtures, "package-lock.json"), path.join(projectDir, "package-lock.json"));
      const result = run(
        process.env,
        "check", "url-regex",
        "--new", path.join(checkerFixtures, "revivals", revival),
        "--soul", recordedSoul,
        "--pins", path.join(checkerFixtures, "pins", "url-regex@5.0.0.json"),
        "--attack", path.join(checkerFixtures, "attacks", "url-regex@5.0.0.json"),
        "--tarball-cache", cache,
        "--next-node", nextNode,
        "--cwd", projectDir,
      );
      const report = JSON.parse(readFileSync(path.join(projectDir, ".lich", "reports", "url-regex.json"), "utf8")) as {
        verdict: string;
        advisories: { status: string; attackTimings?: { newMs: number }[] }[];
      };
      return { ...result, report };
    }

    beforeAll(() => {
      if (nextNode === "") throw new Error("LICH_NEXT_NODE must be the path of a Node binary of the other major version");
      work = mkdtempSync(path.join(tmpdir(), "lich-recorded-e2e-"));
      const copy = path.join(work, "fixture");
      cpSync(recorderFixture, copy, { recursive: true, filter: (src) => path.basename(src) !== ".lich" });
      const recorded = run(process.env, "record", "url-regex", "--cwd", copy);
      expect(recorded.status, `${recorded.stdout}\n${recorded.stderr}`).toBe(0);
      recordedSoul = path.join(copy, ".lich", "souls", "url-regex.soul.json");
    }, 300_000);

    afterAll(() => {
      if (work !== "") rmSync(work, { recursive: true, force: true });
    });

    // The two test files run in parallel, so the call order varies: counts, not positions.
    test("the recorded soul holds one replace call with a function and its two callbacks", () => {
      const soul = JSON.parse(readFileSync(recordedSoul, "utf8")) as {
        calls: { kind: string; member?: string; args: { t: string }[]; duringCall?: number }[];
      };
      expect(soul.calls).toHaveLength(10);
      const replaces = soul.calls
        .map((call, position) => ({ call, position }))
        .filter(({ call }) => call.member === "Symbol.replace" && call.args.some((a) => a.t === "function"));
      expect(replaces).toHaveLength(1);
      const callbacks = soul.calls.filter((call) => call.kind === "callback");
      expect(callbacks).toHaveLength(2);
      for (const callback of callbacks) expect(callback.duringCall).toBe(replaces[0]?.position);
    });

    test("a good revival passes the advisory and every check", () => {
      const { status, stdout, report } = checkRecorded("url-regex-good");
      expect(status, stdout).toBe(0);
      expect(stdout).toContain("10 of 10 calls match. Verdict: pass");
      expect(report.verdict).toBe("pass");
      expect(report.advisories[0]?.status).toBe("pass");
      expect(report.advisories[0]?.attackTimings?.[0]?.newMs).toBeLessThan(100);
    }, 300_000);

    test("the unchanged old package fails the advisory and the exit code is 1", () => {
      const { status, stdout, report } = checkRecorded("url-regex-old");
      expect(status, stdout).toBe(1);
      expect(report.verdict).toBe("fail");
      expect(report.advisories[0]?.status).toBe("fail");
      // The `{ strict: false }` entry is what fails it: well over the 100 ms bound on any machine.
      expect(report.advisories[0]?.attackTimings?.[0]?.newMs).toBeGreaterThanOrEqual(100);
    }, 300_000);
  });

  test("a missing --new is a usage error", () => {
    const { status, stderr } = run(process.env, "check", "url-regex", "--cwd", project);
    expect(status).toBe(2);
    expect(stderr).toContain("Usage: lich-cli check <package> --new <dir>");
  });
});

