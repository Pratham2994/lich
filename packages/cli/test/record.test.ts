// End-to-end test for `lich-cli record`: runs the built dist/bin.js as a child process on the
// recorder's CommonJS node:test fixture. No network.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateSoul, verifyChecksum, type SoulDocument } from "@lich/core";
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

  test("keeps overlapping recordings of one package separate", async () => {
    const project = mkdtempSync(path.join(tmpdir(), "lich-record-overlap-"));
    const originalSoulDir = path.join(recorderFixture, ".lich");
    const children: ReturnType<typeof spawn>[] = [];
    function start(name: string) {
      const child = spawn(process.execPath, [binPath, "record", "url-regex",
        "--cwd", project, "--command", `node overlap.cjs ${name}`], { timeout: 15_000 });
      children.push(child);
      const finished = once(child, "close");
      const ready = once(child.stdout, "data", { signal: AbortSignal.timeout(10_000) });
      return { child, finished, ready };
    }
    function recordedArguments(): unknown[] {
      const file = path.join(project, ".lich", "souls", "url-regex.soul.json");
      const soul = JSON.parse(readFileSync(file, "utf8")) as SoulDocument;
      expect(verifyChecksum(soul)).toBe(true);
      return soul.calls.filter((call) => call.member === "test").map((call) => call.args?.[0]);
    }

    try {
      cpSync(recorderFixture, project, { recursive: true, filter: (source) => source !== originalSoulDir });
      writeFileSync(path.join(project, "overlap.cjs"), `
        const urlRegex = require("url-regex");
        const name = process.argv[2];
        const regex = urlRegex({ exact: true });
        regex.test(name);
        process.stdin.on("end", () => {
          if (name === "first") regex.test("first again");
        });
        process.stdin.resume();
        console.log("ready");
      `);
      const first = start("first");
      await first.ready;
      const second = start("second");
      await second.ready;
      first.child.stdin.end();
      expect((await first.finished)[0]).toBe(0);
      expect(recordedArguments()).toEqual([{ t: "string", v: "first" }, { t: "string", v: "first again" }]);
      second.child.stdin.end();
      expect((await second.finished)[0]).toBe(0);
      expect(recordedArguments()).toEqual([{ t: "string", v: "second" }]);
    } finally {
      for (const child of children) child.stdin?.end();
      await Promise.all(children.filter((child) => child.exitCode === null && child.signalCode === null)
        .map((child) => once(child, "close")));
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("removes the event directory when nothing was recorded", () => {
    const project = mkdtempSync(path.join(tmpdir(), "lich-record-empty-"));
    try {
      const originalSoulDir = path.join(recorderFixture, ".lich");
      cpSync(recorderFixture, project, { recursive: true, filter: (source) => source !== originalSoulDir });
      const result = run("record", "url-regex", "--cwd", project, "--command", `node -e "process.exitCode = 7"`);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("exited with code 7 before the package loaded");
      expect(readdirSync(path.join(project, ".lich", "souls"))).toEqual([]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});

