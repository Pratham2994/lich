// End-to-end tests for the Kiro Power: the MCP server, the guard hook, init and doctor, revive and
// the Power files. Each runs the built dist/bin.js or a hook script as a child process on a temp
// copy of a fixture. The tarball cache and a saved soul mean no network and no recording.
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prepare, recorderFixture, repoRoot } from "./prepare.js";

const checkerFixtures = path.join(repoRoot, "fixtures", "checker");
const major = process.versions.node.split(".")[0] ?? "";
const soulFixture = path.join(checkerFixtures, "souls", `url-regex@5.0.0.node${major}.json`);
const cache = path.join(checkerFixtures, "cache");
const goodRevival = path.join(checkerFixtures, "revivals", "url-regex-good");
const powerDir = path.join(repoRoot, "packages", "lich-power");
const guardScript = path.join(powerDir, "templates", "hooks", "guard.mjs");

// Without a Next_Node the verdict cannot be pass. CI must set LICH_NEXT_NODE; a local run without
// it skips the two tests that need it, as the check tests do.
const nextNode = process.env["LICH_NEXT_NODE"] ?? "";
const needsNextNode = nextNode === "" && process.env["CI"] === undefined;
if (needsNextNode) console.warn("LICH_NEXT_NODE is not set: skipping the MCP and revive tests.");

let binPath = "";
const temps: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

// A copy of the recorder fixture with the saved soul in place, so open_case skips recording.
function fixtureProject(withSoul = true): string {
  const dir = tempDir("lich-power-e2e-");
  // The recorder tests write .lich into the fixture itself while they run, so it is left out.
  const skip = path.join(recorderFixture, ".lich");
  cpSync(recorderFixture, dir, { recursive: true, filter: (src) => src !== skip && !src.startsWith(skip + path.sep) });
  if (withSoul) {
    mkdirSync(path.join(dir, ".lich", "souls"), { recursive: true });
    copyFileSync(soulFixture, path.join(dir, ".lich", "souls", "url-regex.soul.json"));
  }
  return dir;
}

// The spawned CLI gets the Next_Node path explicitly, so no test depends on the lookup.
function cliEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== "KIRO_API_KEY" && key !== "LICH_KIRO_BIN") env[key] = value;
  }
  if (nextNode === "") throw new Error("LICH_NEXT_NODE must be the path of a Node binary of the other major version");
  env["LICH_NEXT_NODE"] = nextNode;
  env["LICH_TARBALL_CACHE"] = cache;
  return env;
}

function runCli(args: string[], env?: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false, env: env ?? process.env, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function textOf(result: unknown): string {
  const content = (result as { content: { type: string; text?: string }[] }).content;
  return content.map((c) => c.text ?? "").join("\n");
}

beforeAll(() => {
  binPath = prepare();
}, 600_000);

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("the Lich Power", () => {
  test("warns when the test command fails after capturing calls", async () => {
    const project = fixtureProject(false);
    const manifestPath = path.join(project, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { scripts: { test: string } };
    manifest.scripts.test = "node incomplete-test.cjs";
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writeFileSync(path.join(project, "incomplete-test.cjs"), `
      require("url-regex")({ exact: true });
      process.exitCode = 7;
    `);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [binPath, "mcp", "--cwd", project],
      env: { LICH_TARBALL_CACHE: cache },
      stderr: "ignore",
    });
    const client = new Client({ name: "lich-record-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const recorded = await client.callTool({ name: "record", arguments: { package: "url-regex" } });
      expect(recorded.isError, textOf(recorded)).not.toBe(true);
      expect(textOf(recorded)).toContain("url-regex.soul.json");
      expect(textOf(recorded)).toContain("The test command exited with code 7.");

      const opened = await client.callTool({ name: "open_case", arguments: { package: "url-regex" } });
      expect(opened.isError, textOf(opened)).not.toBe(true);
      expect(textOf(opened)).toContain("The test command exited with code 7.");
    } finally {
      await client.close();
    }
  });

  test.skipIf(needsNextNode)("the MCP server, started in the Power's folder, opens a case and passes a good revival in the project", async () => {
    const project = fixtureProject();
    // A hand-formatted package.json: install must change only the url-regex lines.
    const manifestPath = path.join(project, "package.json");
    const manifestBefore = [
      "{",
      '  "name": "lich-fixture-cjs-node-test",',
      '  "private": true,',
      '  "type": "commonjs",',
      '  "scripts": { "test": "node --test" },',
      '  "dependencies": {',
      '    "url-regex": "5.0.0"',
      "  }",
      "}",
      "",
    ].join("\n");
    writeFileSync(manifestPath, manifestBefore);
    // Kiro starts a Power's server in the Power's own folder, which has no package.json.
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [binPath, "mcp"],
      cwd: powerDir,
      env: cliEnv(),
      stderr: "pipe",
    });
    const client = new Client({ name: "lich-power-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(["advisories", "check", "init", "install", "open_case", "record", "report"]);

      // Without project the tool says what to pass instead of looking in the Power's folder.
      const noProject = await client.callTool({ name: "check", arguments: { package: "url-regex" } });
      expect(noProject.isError).toBe(true);
      expect(textOf(noProject)).toContain("Argument project: missing");

      const init = await client.callTool({ name: "init", arguments: { project } });
      expect(init.isError, textOf(init)).not.toBe(true);
      expect(textOf(init)).toContain("Second Node major for the node-versions check:");
      // Kiro registers agents when a chat starts, so the answer says this chat cannot use the new ones.
      expect(textOf(init)).toContain("this chat cannot use the investigator and surgeon agents");
      expect(existsSync(path.join(project, ".kiro", "agents", "surgeon.json"))).toBe(true);

      const attackInputs = JSON.parse(readFileSync(path.join(checkerFixtures, "attacks", "url-regex@5.0.0.json"), "utf8")) as Record<string, string[]>;
      const opened = await client.callTool({ name: "open_case", arguments: { project, package: "url-regex", attackInputs } });
      expect(opened.isError, textOf(opened)).not.toBe(true);
      const caseDir = path.join(project, ".lich", "cases", "url-regex");
      expect(existsSync(path.join(caseDir, "revival", "package.json"))).toBe(true);
      expect(existsSync(path.join(caseDir, "pins.json"))).toBe(true);
      expect(existsSync(path.join(caseDir, "attacks.json"))).toBe(true);
      expect(existsSync(path.join(project, ".kiro", "specs", "revive-url-regex"))).toBe(true);

      // One more byte in the soul after the case opened: the check refuses, then runs once restored.
      const soulPath = path.join(project, ".lich", "souls", "url-regex.soul.json");
      const soulBytes = readFileSync(soulPath);
      writeFileSync(soulPath, Buffer.concat([soulBytes, Buffer.from(" ")]));
      const tampered = await client.callTool({ name: "check", arguments: { project, package: "url-regex" } });
      expect(tampered.isError).toBe(true);
      expect(textOf(tampered)).toBe(
        "The soul, pins or attack file changed after the case was opened, so this check would not prove anything\n" +
          "Next step: Delete .lich/cases/url-regex/open, record again with `lich-cli record url-regex`, and open the case again",
      );
      writeFileSync(soulPath, soulBytes);

      // The unfixed copy fails, and the answer says which advisory failed and how slow each side was.
      const unfixed = await client.callTool({ name: "check", arguments: { project, package: "url-regex" } });
      const unfixedText = textOf(unfixed);
      expect(unfixedText).toContain("Verdict: fail");
      expect(unfixedText).toContain("Advisory GHSA-v4rh-8p82-6h5w failed: 0 of ");
      expect(unfixedText).toMatch(/input ".*" \(\d+ chars\): old \d+ ms \(\w+\), new \d+ ms \(\w+\)/);

      cpSync(goodRevival, path.join(caseDir, "revival"), { recursive: true });
      const checked = await client.callTool({ name: "check", arguments: { project, package: "url-regex", aiCredits: 3.5 } });
      const text = textOf(checked);
      expect(text).toContain("Verdict: pass");
      expect(text).toContain("15 of 15 calls match");

      expect(text).toContain("Call check again with sabotage: true");

      // The sabotage check plants one bug at a time and writes the count into the proof.
      // One check per planted bug takes longer than the client's 60 s default; Kiro allows a day.
      const sabotaged = await client.callTool(
        { name: "check", arguments: { project, package: "url-regex", aiCredits: 3.5, sabotage: true } },
        undefined,
        { timeout: 400_000 },
      );
      expect(textOf(sabotaged)).toMatch(/Sabotage: \d+ of 10 planted bugs caught/);
      const proofReport = JSON.parse(readFileSync(path.join(project, ".lich", "reports", "url-regex.json"), "utf8")) as { verdict: string; mutation: { status: string; mutantsRun: number } };
      expect(proofReport.verdict).toBe("pass");
      expect(proofReport.mutation).toMatchObject({ status: "run", mutantsRun: 10 });

      const report = await client.callTool({ name: "report", arguments: { project, package: "url-regex" } });
      expect(textOf(report)).toContain("AI credits: 3.5");
      expect(textOf(report)).toContain("Attack inputs (given to open_case):");
      // No Kiro here, so no hook wrote the audit log, and the report says so instead of 0.
      expect(textOf(report)).toContain("Audit log: none. Kiro's hooks did not run");

      // A passing revival goes into the project with one override, the attack inputs and lich.yml.
      const installed = await client.callTool({ name: "install", arguments: { project, package: "url-regex" } });
      expect(installed.isError, textOf(installed)).not.toBe(true);
      expect(existsSync(path.join(project, ".lich", "revivals", "url-regex", "package.json"))).toBe(true);
      expect(existsSync(path.join(project, ".lich", "proof", "url-regex.json"))).toBe(true);
      expect(readFileSync(path.join(project, ".lich", "attacks", "url-regex.json"))).toEqual(readFileSync(path.join(caseDir, "attacks.json")));
      expect(readFileSync(manifestPath, "utf8")).toBe(
        manifestBefore
          .replace('"url-regex": "5.0.0"', '"url-regex": "file:./.lich/revivals/url-regex"')
          .replace("\n  }\n}", '\n  },\n  "overrides": {\n    "url-regex": "file:./.lich/revivals/url-regex"\n  }\n}'),
      );
      // Same workflow as the web revive writes, apart from the pinned lich-cli version.
      const pinless = (yml: string): string => yml.replace(/cli-version: ".*"/, 'cli-version: "x"');
      // Loaded by path: the web app is another TypeScript project.
      const web = (await import(path.join(repoRoot, "apps", "web", "api", "_lib", "lich-yml.ts"))) as { lichYml: (name: string) => string };
      const webLichYml = web.lichYml;
      const yml = readFileSync(path.join(project, ".github", "workflows", "lich.yml"), "utf8");
      expect(pinless(yml)).toBe(pinless(webLichYml("url-regex")));
      expect(yml).toContain(`cli-version: "${(JSON.parse(readFileSync(path.join(repoRoot, "packages", "cli", "package.json"), "utf8")) as { version: string }).version}"`);
      expect(readFileSync(path.join(project, ".lich", ".gitattributes"), "utf8")).toContain("* -text");

      // verify ties the committed revival to its proof, and notices a changed file.
      const verified = runCli(["verify", "--cwd", project]);
      expect(verified.status, verified.stdout + verified.stderr).toBe(0);
      expect(verified.stdout).toContain("url-regex: verified");
      expect(verified.stdout).toContain("has the sha256 in the proof");
      expect(verified.stdout).toMatch(/sabotage: \d+ of 10 planted bugs caught/);
      writeFileSync(path.join(project, ".lich", "revivals", "url-regex", "index.js"), "module.exports = () => /x/;\n");
      const changed = runCli(["verify", "url-regex", "--cwd", project]);
      expect(changed.status).toBe(1);
      expect(changed.stdout).toContain("url-regex: not verified");
      expect(changed.stdout).toContain("changed after the check");
    } finally {
      await client.close();
    }
  }, 600_000);

  test("open_case shows a long attack input cut in the case spec", async () => {
    const project = fixtureProject();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [binPath, "mcp", "--cwd", project],
      env: { ...process.env, LICH_TARBALL_CACHE: cache },
      stderr: "ignore",
    });
    const client = new Client({ name: "lich-spec-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const long = `${"a".repeat(5000)}!`;
      const opened = await client.callTool({
        name: "open_case",
        arguments: { project, package: "url-regex", attackInputs: { "GHSA-v4rh-8p82-6h5w": [long] } },
      });
      expect(opened.isError, textOf(opened)).not.toBe(true);
      const spec = path.join(project, ".kiro", "specs", "revive-url-regex");
      for (const file of ["bugfix.md", "design.md"]) {
        const md = readFileSync(path.join(spec, file), "utf8");
        expect(md).not.toContain("a".repeat(81));
      }
      expect(readFileSync(path.join(spec, "bugfix.md"), "utf8")).toContain(`${"a".repeat(80)}... (5001 characters, in full in .lich/cases/url-regex/attacks.json)`);
    } finally {
      await client.close();
    }
  }, 120_000);

  test("the guard blocks a soul write only while a case is open", () => {
    const project = tempDir("lich-guard-e2e-");
    const marker = path.join(project, ".lich", "cases", "url-regex", "open");
    mkdirSync(path.dirname(marker), { recursive: true });
    const guard = (target: string) => {
      const event = { cwd: project, tool_name: "fs_write", tool_input: { path: target } };
      const result = spawnSync(process.execPath, [guardScript], { input: JSON.stringify(event), encoding: "utf8", shell: false });
      return { status: result.status, stderr: result.stderr };
    };
    const soul = ".lich/souls/url-regex.soul.json";

    writeFileSync(marker, "");
    const blocked = guard(soul);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain(soul);
    expect(blocked.stderr).toContain(".lich/cases/url-regex/open");

    rmSync(marker);
    expect(guard(soul).status).toBe(0);

    writeFileSync(marker, "");
    expect(guard(".lich/cases/url-regex/revival/index.js").status).toBe(0);

    // A shell command blocks only when it may write: reads and test runs pass while the case is open.
    const shell = (command: string) => {
      const event = { cwd: project, tool_name: "execute_bash", tool_input: { command } };
      return spawnSync(process.execPath, [guardScript], { input: JSON.stringify(event), encoding: "utf8", shell: false }).status;
    };
    for (const command of ["node --test test/", "Get-Content .lich\\souls\\url-regex.soul.json", "cat .lich/souls/url-regex.soul.json | jq .calls", "npm test 2>&1", "git diff -- test/"]) {
      expect(shell(command), command).toBe(0);
    }
    for (const command of ["echo x > test/a.test.js", "rm -rf test", "sed -i s/a/b/ test/a.js", "node -e \"require('fs').writeFileSync('test/x.js', '')\"", "cp x .lich/souls/url-regex.soul.json"]) {
      expect(shell(command), command).toBe(2);
    }
  });

  test("init copies six files, a second init changes nothing, and doctor prints a next node line", () => {
    const project = tempDir("lich-init-e2e-");
    const files = [
      ".kiro/agents/investigator.json",
      ".kiro/agents/surgeon.json",
      ".kiro/hooks/audit.mjs",
      ".kiro/hooks/guard.mjs",
      ".kiro/hooks/lich.json",
      ".kiro/workflows/revive.workflow.json",
    ];
    const first = runCli(["init", "--cwd", project]);
    expect(first.status).toBe(0);
    expect(first.stdout.split("\n").filter((l) => l.startsWith("created ")).sort()).toEqual(files.map((f) => `created ${f}`));
    const bytes = files.map((f) => readFileSync(path.join(project, f), "utf8"));

    const second = runCli(["init", "--cwd", project]);
    expect(second.status).toBe(0);
    expect(second.stdout.split("\n").filter((l) => l.startsWith("unchanged ")).sort()).toEqual(files.map((f) => `unchanged ${f}`));
    expect(files.map((f) => readFileSync(path.join(project, f), "utf8"))).toEqual(bytes);

    // The exit code depends on this machine (git, gh), so only the next node line is checked.
    const doctor = runCli(["doctor", "--cwd", project]);
    const lines = doctor.stdout.split("\n").filter((l) => /^(ok|warn) /.test(l) && l.includes("next node"));
    expect(lines.length).toBe(1);
  });

  test.skipIf(needsNextNode)("revive runs a fake Kiro that writes the good revival, and the check passes", () => {
    const project = fixtureProject();
    const fakeKiro = path.join(tempDir("lich-fake-kiro-"), "fake-kiro.mjs");
    // Stands in for the surgeon: copies the known good fix into the revival folder of its cwd.
    writeFileSync(
      fakeKiro,
      [
        'import { cpSync } from "node:fs";',
        `cpSync(${JSON.stringify(goodRevival)}, ".lich/cases/url-regex/revival", { recursive: true });`,
        "",
      ].join("\n"),
    );
    const result = runCli(["revive", "url-regex", "--cwd", project], { ...cliEnv(), LICH_KIRO_BIN: fakeKiro });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain("Verdict: pass");
  }, 300_000);

  test("the Power files parse and the agent templates pass Kiro's validator", () => {
    const plugin = JSON.parse(readFileSync(path.join(powerDir, "plugin.json"), "utf8")) as { $schema: string };
    const mcp = JSON.parse(readFileSync(path.join(powerDir, "mcp.json"), "utf8")) as { $schema: string };
    expect(plugin.$schema).toBe("https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    expect(mcp.$schema).toBe("https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");

    // `shell: true` so kiro-cli starts on Windows too. The command is a fixed string.
    const hasKiro = spawnSync("kiro-cli --version", { shell: true, encoding: "utf8" }).status === 0;
    if (!hasKiro) {
      console.warn("kiro-cli is not on the path: skipping agent validation.");
      return;
    }
    for (const name of ["investigator", "surgeon"]) {
      const file = path.join(powerDir, "templates", "agents", `${name}.json`);
      const result = spawnSync(`kiro-cli agent validate --path "${file}"`, { shell: true, encoding: "utf8" });
      expect(result.status, `${name}: ${result.stdout}\n${result.stderr}`).toBe(0);
    }
  }, 60_000);
});
