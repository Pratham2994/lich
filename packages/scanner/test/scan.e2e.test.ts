import { readFileSync } from "node:fs";
import { validateScanResult } from "@lich/core";
import type { ScanResult } from "@lich/core";
import { scan } from "@lich/scanner";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../../", import.meta.url);
const V1 = "fixtures/scan-project/v1/package-lock.json";
const V3 = "fixtures/scan-project/v3/package-lock.json";
const PACKAGE_JSON = "fixtures/scan-project/package.json";
const SAVED = JSON.parse(readFileSync(new URL("fixtures/responses.json", import.meta.url), "utf8")) as {
  now: string;
  responses: Record<string, { status: number; body: unknown }>;
};
const TOKEN = "test-token-placeholder";

const readLockfile = (file: string): string => readFileSync(new URL(file, ROOT), "utf8");

// The scanner turns a rejected fetch into a Not_Checked_Entry, so unknown requests are also
// collected here and the test fails on any of them.
let unknownRequests: string[] = [];

// Same key as the save script: `METHOD URL`, then a newline and the body when there is one.
// npm abbreviated and full documents share one saved body, so the Accept header is ignored.
function fakeFetch(failNpm = false): typeof globalThis.fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    if (failNpm && url.startsWith("https://registry.npmjs.org/")) {
      return Promise.reject(new TypeError("fetch failed"));
    }
    const key = body === "" ? `${method} ${url}` : `${method} ${url}\n${body}`;
    const saved = SAVED.responses[key];
    if (!saved) {
      unknownRequests.push(key);
      return Promise.reject(new Error(`no saved response for ${key}`));
    }
    const text = saved.body === null ? "" : JSON.stringify(saved.body);
    return Promise.resolve(new Response(text, { status: saved.status, headers: { "Content-Type": "application/json" } }));
  };
}

async function run(file: string, failNpm = false, packageJsonText?: string): Promise<ScanResult> {
  unknownRequests = [];
  const result = await scan(readLockfile(file), {
    ...(packageJsonText === undefined ? {} : { packageJsonText }),
    fetch: fakeFetch(failNpm),
    githubToken: TOKEN,
    now: new Date(SAVED.now),
    validate: true,
  });
  expect(unknownRequests).toEqual([]);
  return result;
}

const EXPECTED_DEAD: ScanResult["dead"] = [
  {
    name: "devtools-detect",
    versions: ["4.0.2"],
    direct: true,
    reasons: [
      {
        kind: "archived",
        repoUrl: "https://github.com/sindresorhus/devtools-detect",
        archivedAt: "2026-05-12T14:33:11Z",
      },
      {
        kind: "stale",
        lastRelease: "2024-04-23T14:56:34.568Z",
        lastCommit: "2024-04-23T14:50:38Z",
      },
    ],
    pulse: 40,
    recommended: {
      fix: "revive",
      reason: "source repo https://github.com/sindresorhus/devtools-detect is archived",
    },
    revival: {
      exists: false,
    },
  },
  {
    name: "is-number",
    versions: ["7.0.0"],
    direct: true,
    reasons: [
      {
        kind: "stale",
        lastRelease: "2018-07-04T15:08:58.238Z",
        lastCommit: "2018-07-04T15:08:51Z",
      },
      {
        kind: "replaceable",
        replacements: ["snippet::is-number"],
        source: "replacements",
      },
    ],
    pulse: 25,
    recommended: {
      fix: "remove",
      reason: "use snippet::is-number instead",
    },
    revival: {
      exists: false,
    },
  },
  {
    name: "url-regex",
    versions: ["5.0.0"],
    direct: true,
    reasons: [
      {
        kind: "advisory",
        advisories: [
          {
            id: "GHSA-v4rh-8p82-6h5w",
            aliases: ["CVE-2020-7661"],
            severity: "HIGH",
            range: ">=0 <=5.0.0",
            fixed: "none",
          },
        ],
      },
      {
        kind: "stale",
        lastRelease: "2019-04-21T13:40:03.628Z",
        lastCommit: "2019-04-21T13:38:27Z",
      },
    ],
    pulse: 60,
    recommended: {
      fix: "revive",
      reason: "advisory GHSA-v4rh-8p82-6h5w has no fixed version",
    },
    revival: {
      exists: false,
    },
  },
  {
    name: "uuid",
    versions: ["3.4.0"],
    direct: true,
    reasons: [
      {
        kind: "advisory",
        advisories: [
          {
            id: "GHSA-w5hq-g745-h8pq",
            aliases: ["CVE-2026-41907", "CVE-2026-41988"],
            severity: "MODERATE",
            range: ">=0 <11.1.1",
            fixed: "11.1.1",
          },
        ],
      },
      {
        kind: "deprecated",
        versions: [
          {
            version: "3.4.0",
            message: "uuid@10 and below is no longer supported.  For ESM codebases, update to uuid@latest.  For CommonJS codebases, use uuid@11 (but be aware this version will likely be deprecated in 2028).",
          },
        ],
      },
      {
        kind: "replaceable",
        replacements: ["crypto.randomUUID"],
        source: "replacements",
      },
    ],
    pulse: 75,
    recommended: {
      fix: "replace",
      reason: "upgrade to 11.1.1",
    },
    revival: {
      exists: false,
    },
  },
];

const FETCHED_AT = "2026-11-28T00:00:00.000Z";

const expected = (lockfileVersion: string): ScanResult => ({
  formatVersion: 1,
  scannedAt: FETCHED_AT,
  lockfile: { type: "package-lock", version: lockfileVersion },
  totalPackages: 7,
  dead: EXPECTED_DEAD,
  sources: [
    { source: "advisories", fetchedAt: FETCHED_AT, answered: true },
    { source: "npm", fetchedAt: FETCHED_AT, answered: true },
    { source: "repo-host", fetchedAt: FETCHED_AT, answered: true },
    { source: "replacements", fetchedAt: FETCHED_AT, answered: true },
  ],
  notChecked: [],
});

// The direct flags matter here: version 1 files have no root manifest (Decision 17).
const EXPECTED_SHAPE = [
  { name: "devtools-detect", versions: ["4.0.2"], direct: true },
  { name: "is-number", versions: ["7.0.0"], direct: true },
  { name: "url-regex", versions: ["5.0.0"], direct: true },
  { name: "uuid", versions: ["3.4.0"], direct: true },
];

describe("scan end to end", () => {
  it.each([
    [V1, "1"],
    [V3, "3"],
  ])("scans %s against the saved responses", async (file, lockfileVersion) => {
    const result = await run(file);

    expect(validateScanResult(result)).toEqual({ valid: true, errors: [] });

    const urlRegex = result.dead.find((d) => d.name === "url-regex");
    expect(urlRegex?.recommended.fix).toBe("revive");
    const advisory = urlRegex?.reasons.find((r) => r.kind === "advisory");
    expect(advisory?.kind === "advisory" ? advisory.advisories.map((a) => a.fixed) : []).toEqual(["none"]);

    expect(result.dead.map(({ name, versions, direct }) => ({ name, versions, direct }))).toEqual(EXPECTED_SHAPE);
    expect(result).toEqual(expected(lockfileVersion));
  });

  it("takes the direct names from package.json for a version 1 lockfile", async () => {
    const result = await run(V1, false, readLockfile(PACKAGE_JSON));

    expect(result.dead.map(({ name, direct }) => ({ name, direct }))).toEqual([
      { name: "devtools-detect", direct: true },
      { name: "is-number", direct: true },
      { name: "url-regex", direct: true },
      { name: "uuid", direct: true },
    ]);
    expect(result).toEqual(expected("1"));
    await expect(scan(readLockfile(V1), { packageJsonText: "{" })).rejects.toThrow("package.json is not valid JSON");
  });

  it("marks npm not answered and drops npm reasons when every npm request fails", async () => {
    const result = await run(V3, true);

    expect(result.sources.find((s) => s.source === "npm")?.answered).toBe(false);
    const kinds = result.dead.flatMap((d) => d.reasons.map((r) => r.kind));
    expect(kinds).not.toContain("deprecated");
    expect(kinds).not.toContain("stale");
  });
});
