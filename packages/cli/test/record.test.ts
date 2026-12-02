// End-to-end test for `lich-cli record`: runs the built dist/bin.js as a child process on the
// recorder's CommonJS node:test fixture. No network.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { validateSoul } from "@lich/core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prepare, recorderFixture } from "./prepare.js";

let binPath = "";

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

beforeAll(() => {
  binPath = prepare();
}, 600_000);

afterAll(() => {
  rmSync(path.join(recorderFixture, ".lich"), { recursive: true, force: true });
});

describe("lich-cli record", () => {
  test("records url-regex from the node:test fixture, then prints the result as JSON", () => {
    const first = run("record", "url-regex", "--cwd", recorderFixture);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("Recorded 10 calls into");

    const soulPath = path.join(recorderFixture, ".lich", "souls", "url-regex.soul.json");
    expect(existsSync(soulPath)).toBe(true);
    const soul = JSON.parse(readFileSync(soulPath, "utf8")) as {
      calls: unknown[];
      package: string;
      version: string;
      notProvable: unknown[];
    };
    expect(soul.calls.length).toBe(10);
    expect(soul.package).toBe("url-regex");
    expect(soul.version).toBe("5.0.0");
    expect(validateSoul(soul).valid).toBe(true);
    expect(soul.notProvable.length).toBe(0);

    const second = run(
      "record", "url-regex", "--cwd", recorderFixture, "--json",
      "--command", `npm test && node -e "process.stdout.write('tests complete')"`,
    );
    expect(second.status).toBe(0);
    const lines = second.stdout.split("\n").filter((line) => line.trim() !== "");
    expect(lines).toContain("tests complete");
    const result = JSON.parse(lines[lines.length - 1] as string) as { calls: number; notProvable: number };
    expect(result.calls).toBe(10);
    expect(result.notProvable).toBe(0);
  });
});

