// End-to-end test for `lich-cli check`: runs the built dist/bin.js as a child process on the
// checker's saved fixtures. The tarball cache means no network.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prepare, repoRoot } from "./prepare.js";

const checkerFixtures = path.join(repoRoot, "fixtures", "checker");
const soulFile = path.join(checkerFixtures, "souls", `url-regex@5.0.0.node${process.versions.node.split(".")[0] ?? ""}.json`);
const cache = path.join(checkerFixtures, "cache");

let binPath = "";
let project = "";

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function check(revival: string) {
  return run("check", "url-regex", "--new", path.join(checkerFixtures, "revivals", revival), "--soul", soulFile, "--tarball-cache", cache, "--cwd", project);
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
    expect(stdout).toContain("15 of 15 calls match. Verdict: fail (safety checks not run yet)");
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

  test("a missing --new is a usage error", () => {
    const { status, stderr } = run("check", "url-regex", "--cwd", project);
    expect(status).toBe(2);
    expect(stderr).toContain("Usage: lich-cli check <package> --new <dir>");
  });
});

