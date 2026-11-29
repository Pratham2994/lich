// End-to-end tests for `lich-cli scan`: in-process runs with a saved-response fetch,
// and child-process runs of the built dist/bin.js.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateScanResult } from "@lich/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createScanCommand } from "../src/commands/scan.js";
import type { CommandContext } from "../src/commands/types.js";
import type { CommandResult } from "../src/output.js";
import { buildCli } from "./build-cli.js";

const ROOT = new URL("../../../", import.meta.url);
const V3 = fileURLToPath(new URL("fixtures/scan-project/v3", ROOT));
const V1 = fileURLToPath(new URL("fixtures/scan-project/v1", ROOT));
const URL_REGEX_LINE =
  "url-regex@5.0.0  direct  advisory GHSA-v4rh-8p82-6h5w, no fix; no release since 2019-04-21  dead: revive  Pulse 55";

const SAVED = JSON.parse(
  readFileSync(new URL("../../scanner/test/fixtures/responses.json", import.meta.url), "utf8"),
) as { responses: Record<string, { status: number; body: unknown }> };

let unknownRequests: string[] = [];

// Same key as the scanner's own end-to-end test: `METHOD URL`, then a newline and the body when there is one.
const fakeFetch: typeof globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  const key = body === "" ? `${method} ${url}` : `${method} ${url}\n${body}`;
  const saved = SAVED.responses[key];
  if (!saved) {
    unknownRequests.push(key);
    return Promise.reject(new Error(`no saved response for ${key}`));
  }
  const text = saved.body === null ? "" : JSON.stringify(saved.body);
  return Promise.resolve(new Response(text, { status: saved.status, headers: { "Content-Type": "application/json" } }));
};

async function runScan(
  cwd: string,
  token: string | undefined,
  opts: { json?: boolean; options?: Record<string, unknown> } = {},
) {
  unknownRequests = [];
  const results: CommandResult[] = [];
  const ctx: CommandContext = {
    globals: { cwd, json: opts.json ?? false, verbose: false },
    options: opts.options ?? {},
    output: { result: (r) => void results.push(r) },
  };
  const code = await createScanCommand({ fetch: fakeFetch, getToken: () => Promise.resolve(token) }).run(ctx);
  expect(unknownRequests).toEqual([]);
  expect(results).toHaveLength(1);
  return { code, result: results[0] as CommandResult };
}

// A private build, so this file does not race cli.test.ts, which cleans and rebuilds dist.
const buildDir = mkdtempSync(path.join(tmpdir(), "lich-scan-build-"));
const binPath = path.join(buildDir, "bin.js");

function runBin(...args: string[]) {
  const r = spawnSync(process.execPath, [binPath, ...args], { encoding: "utf8", shell: false });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const emptyDir = mkdtempSync(path.join(tmpdir(), "lich-scan-"));

beforeAll(() => {
  buildCli(buildDir);
}, 60_000);

afterAll(() => {
  rmSync(emptyDir, { recursive: true, force: true });
  rmSync(buildDir, { recursive: true, force: true });
});

describe("lich-cli scan", () => {
  it.each([
    ["v3", V3],
    ["v1", V1],
  ])("prints the url-regex line for the %s lockfile", async (_name, dir) => {
    const { code, result } = await runScan(dir, "test-token-placeholder");
    expect(code).toBe(0);
    expect(result.status).toBe("ok");
    const lines = result.message.split("\n");
    expect(lines).toContain(URL_REGEX_LINE);
    expect(lines.filter((l) => l.includes("did not answer"))).toEqual([]);
    expect(result.message).not.toContain("test-token-placeholder");
  });

  it("--json carries a valid scan result in data", async () => {
    const { result } = await runScan(V3, "test-token-placeholder", { json: true });
    const printed = JSON.parse(JSON.stringify(result)) as { data: unknown };
    expect(validateScanResult(printed.data)).toEqual({ valid: true, errors: [] });
  });

  it("--fail-on-dead exits with 1 when a package is dead", async () => {
    const { code, result } = await runScan(V3, "test-token-placeholder", { options: { failOnDead: true } });
    expect(code).toBe(1);
    expect(result.status).toBe("failed");
  });

  it("says so when there is no GitHub token", async () => {
    const { result } = await runScan(V3, undefined);
    expect(result.message).toContain("set GITHUB_TOKEN or run gh auth login");
    expect(result.message).toContain("repo-host did not answer");
  });

  it("scan --help shows the description and --fail-on-dead", () => {
    const { status, stdout } = runBin("scan", "--help");
    expect(status).toBe(0);
    const text = stdout.replace(/\s+/g, " ");
    expect(text).toContain("Find dead packages in this project and show their Pulse.");
    expect(text).toContain("--fail-on-dead");
  });

  it("exits with 2 when package-lock.json is missing", () => {
    const { status, stdout, stderr } = runBin("scan", "--cwd", emptyDir);
    expect(status).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("run npm install first");
  });
});
