// End-to-end tests: build lich-cli, then run dist/bin.js as a child process.
import { spawnSync } from "node:child_process";
import { beforeAll, describe, expect, test } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { binPath, buildCli } from "./build-cli.js";

const COMMANDS = [
  ["scan", "Find dead packages in this project and show their Pulse."],
  ["record", "Run this project's tests and record the soul of a dead package."],
  ["check", "Replay a soul against the old and new versions and write the proof report."],
  ["revive", "Fix a dead package and check the fix against its soul."],
  ["verify", "Check a revival's provenance and proof report."],
  ["doctor", "Check that this machine and project can run Lich."],
  ["init", "Add lich.yml and the Lich setup to this project."],
  ["mcp", "Start the MCP server that Kiro and other tools use."],
] as const;

const STUBS = COMMANDS.filter(([name]) => name !== "scan" && name !== "record" && name !== "check");

const HINT = "Run lich-cli --help to see the commands and options.";

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// commander wraps long help lines to the terminal width, so compare with spaces collapsed.
function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

beforeAll(() => {
  buildCli();
}, 60_000);

describe("lich-cli", () => {
  test("--help lists every command, the tools group and the global options", () => {
    const { status, stdout } = run("--help");
    expect(status).toBe(0);
    const text = flat(stdout);
    // Commander adds "[options]" after a command name once the command has options of its own,
    // and the declared argument after that.
    const USAGE: Record<string, string> = { scan: "scan [options]", record: "record [options] <package>", check: "check [options] <package>" };
    for (const [name, description] of COMMANDS) {
      expect(text).toContain(`${USAGE[name] ?? name} ${description}`);
    }
    expect(text.indexOf("init Add")).toBeLessThan(text.indexOf("For tools:"));
    expect(text.indexOf("For tools:")).toBeLessThan(text.indexOf("mcp Start"));
    expect(text).toContain("--cwd <path> Run as if started in this folder (default: the current folder)");
    expect(text).toContain("--json Print the result as JSON");
    expect(text).toContain("--verbose Print extra detail, including stack traces");
  });

  test.each(COMMANDS)("%s --help shows its description", (name, description) => {
    const { status, stdout } = run(name, "--help");
    expect(status).toBe(0);
    expect(flat(stdout)).toContain(description);
  });

  test("--version prints the package version", () => {
    expect(run("--version")).toEqual({ status: 0, stdout: `${pkg.version}\n`, stderr: "" });
  });

  test.each(STUBS)("%s is a stub that exits with 3", (name) => {
    expect(run(name)).toEqual({ status: 3, stdout: `${name} is not built yet\n`, stderr: "" });
  });

  test.each([["doctor", "--json"], ["--json", "doctor"]])("%s %s prints JSON", (...args) => {
    const { status, stdout } = run(...args);
    expect(status).toBe(3);
    expect(JSON.parse(stdout)).toEqual({ command: "doctor", status: "not-built", message: "doctor is not built yet" });
  });

  test.each([
    [["frobnicate"], "error: unknown command 'frobnicate'"],
    [["doctor", "--nope"], "error: unknown option '--nope'"],
    [["doctor", "--cwd"], "error: option '--cwd <path>' argument missing"],
  ])("%j is a usage error that exits with 2", (args, message) => {
    const { status, stdout, stderr } = run(...args);
    expect(status).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe(`${message}\n${HINT}\n`);
  });
});
