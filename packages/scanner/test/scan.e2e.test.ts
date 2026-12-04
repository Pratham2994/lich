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

// Sorted by group, then by Pulse: dead first, fine last.
const EXPECTED_DEAD: ScanResult["dead"] = [
  {
    "name": "url-regex",
    "versions": [
      "5.0.0"
    ],
    "direct": true,
    "reasons": [
      {
        "kind": "advisory",
        "advisories": [
          {
            "id": "GHSA-v4rh-8p82-6h5w",
            "aliases": [
              "CVE-2020-7661"
            ],
            "severity": "HIGH",
            "range": ">=0 <=5.0.0",
            "fixed": "none"
          }
        ]
      },
      {
        "kind": "stale",
        "lastRelease": "2019-04-21T13:40:03.628Z",
        "lastCommit": "2019-04-21T13:38:27Z"
      }
    ],
    "tier": "dead",
    "pulse": 55,
    "pulseBreakdown": [
      {
        "points": 30,
        "label": "High-risk security hole, no fix",
        "source": "https://osv.dev/vulnerability/GHSA-v4rh-8p82-6h5w"
      },
      {
        "points": 15,
        "label": "No release since Apr 2019",
        "source": "https://www.npmjs.com/package/url-regex"
      }
    ],
    "recommended": {
      "fix": "revive",
      "reason": "A known security hole (GHSA-v4rh-8p82-6h5w) has no fix, and nobody maintains the package. Lich can revive it and prove the fix on your calls."
    },
    "revival": {
      "exists": false
    }
  },
  {
    "name": "uuid",
    "versions": [
      "3.4.0"
    ],
    "direct": true,
    "reasons": [
      {
        "kind": "advisory",
        "advisories": [
          {
            "id": "GHSA-w5hq-g745-h8pq",
            "aliases": [
              "CVE-2026-41907",
              "CVE-2026-41988"
            ],
            "severity": "MODERATE",
            "range": ">=0 <11.1.1",
            "fixed": "11.1.1"
          }
        ]
      },
      {
        "kind": "deprecated",
        "versions": [
          {
            "version": "3.4.0",
            "message": "uuid@10 and below is no longer supported.  For ESM codebases, update to uuid@latest.  For CommonJS codebases, use uuid@11 (but be aware this version will likely be deprecated in 2028)."
          }
        ]
      },
      {
        "kind": "replaceable",
        "replacements": [
          "crypto.randomUUID"
        ],
        "source": "replacements"
      }
    ],
    "tier": "plan",
    "pulse": 70,
    "pulseBreakdown": [
      {
        "points": 10,
        "label": "Medium-risk security hole, fixed in 11.1.1",
        "source": "https://osv.dev/vulnerability/GHSA-w5hq-g745-h8pq"
      },
      {
        "points": 15,
        "label": "Version 3.4.0 is deprecated on npm",
        "source": "https://www.npmjs.com/package/uuid"
      },
      {
        "points": 5,
        "label": "crypto.randomUUID can do the same job"
      }
    ],
    "recommended": {
      "fix": "remove",
      "reason": "A known security hole (GHSA-w5hq-g745-h8pq) is fixed only in 11.1.1, a new major version. crypto.randomUUID does the same job, so the package can go instead."
    },
    "revival": {
      "exists": false
    }
  },
  {
    "name": "is-number",
    "versions": [
      "7.0.0"
    ],
    "direct": true,
    "reasons": [
      {
        "kind": "stale",
        "lastRelease": "2018-07-04T15:08:58.238Z",
        "lastCommit": "2018-07-04T15:08:51Z"
      },
      {
        "kind": "replaceable",
        "replacements": [
          "snippet::is-number"
        ],
        "source": "replacements"
      }
    ],
    "tier": "plan",
    "pulse": 80,
    "pulseBreakdown": [
      {
        "points": 15,
        "label": "No release since Jul 2018",
        "source": "https://www.npmjs.com/package/is-number"
      },
      {
        "points": 5,
        "label": "a one-line snippet can do the same job"
      }
    ],
    "recommended": {
      "fix": "remove",
      "reason": "No release since Jul 2018. Use a one-line snippet instead, so the package can go."
    },
    "revival": {
      "exists": false
    }
  },
  {
    "name": "devtools-detect",
    "versions": [
      "4.0.2"
    ],
    "direct": true,
    "reasons": [
      {
        "kind": "archived",
        "repoUrl": "https://github.com/sindresorhus/devtools-detect",
        "archivedAt": "2026-05-12T14:33:11Z"
      },
      {
        "kind": "stale",
        "lastRelease": "2024-04-23T14:56:34.568Z",
        "lastCommit": "2024-04-23T14:50:38Z"
      }
    ],
    "tier": "fine",
    "pulse": 65,
    "pulseBreakdown": [
      {
        "points": 25,
        "label": "Source repo archived",
        "source": "https://github.com/sindresorhus/devtools-detect"
      },
      {
        "points": 10,
        "label": "No release since Apr 2024",
        "source": "https://www.npmjs.com/package/devtools-detect"
      }
    ],
    "recommended": {
      "fix": "watch",
      "reason": "The source repo is archived, so no more fixes will come. It works today; Lich can revive it if it breaks."
    },
    "revival": {
      "exists": false
    }
  }
];

const FETCHED_AT = "2026-11-28T00:00:00.000Z";

// Forecast's numbers change with every retrain, so they are checked for shape and range here,
// and the rest of the result is compared exactly.
function withoutForecast(result: ScanResult): ScanResult {
  for (const d of result.dead) {
    if (d.forecast !== undefined) {
      expect(d.forecast.probability).toBeGreaterThanOrEqual(0);
      expect(d.forecast.probability).toBeLessThanOrEqual(1);
      expect(d.forecast.modelVersion).toMatch(/^forecast-/);
    }
  }
  expect(result.forecastModel?.version).toMatch(/^forecast-/);
  // The heartbeat is the release history from the saved npm documents: one point per quarter
  // with a release, dated on the quarter's first day, in order, each counting at least one.
  for (const d of result.dead) {
    const points = d.heartbeat?.points ?? [];
    for (const p of points) {
      expect(p.date).toMatch(/^\d{4}-(01|04|07|10)-01$/);
      expect(p.count).toBeGreaterThan(0);
    }
    expect(points.map((p) => p.date)).toEqual([...points.map((p) => p.date)].sort());
  }
  const rest: ScanResult = { ...result, dead: result.dead.map((d) => ({ ...d })) };
  delete rest.forecastModel;
  delete rest.watch;
  for (const d of rest.dead) {
    delete d.forecast;
    delete d.heartbeat;
  }
  return rest;
}

const expected = (lockfileVersion: string): ScanResult => ({
  formatVersion: 2,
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
  { name: "url-regex", versions: ["5.0.0"], direct: true },
  { name: "uuid", versions: ["3.4.0"], direct: true },
  { name: "is-number", versions: ["7.0.0"], direct: true },
  { name: "devtools-detect", versions: ["4.0.2"], direct: true },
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
    expect(withoutForecast(result)).toEqual(expected(lockfileVersion));
  });

  it("takes the direct names from package.json for a version 1 lockfile", async () => {
    const result = await run(V1, false, readLockfile(PACKAGE_JSON));

    expect(result.dead.map(({ name, direct }) => ({ name, direct }))).toEqual([
      { name: "url-regex", direct: true },
      { name: "uuid", direct: true },
      { name: "is-number", direct: true },
      { name: "devtools-detect", direct: true },
    ]);
    expect(withoutForecast(result)).toEqual(expected("1"));
    await expect(scan(readLockfile(V1), { packageJsonText: "{" })).rejects.toThrow("package.json is not valid JSON");
  });

  it("marks npm not answered and drops npm reasons when every npm request fails", async () => {
    const result = await run(V3, true);

    expect(result.sources.find((s) => s.source === "npm")?.answered).toBe(false);
    const kinds = result.dead.flatMap((d) => d.reasons.map((r) => r.kind));
    expect(kinds).not.toContain("deprecated");
    expect(kinds).not.toContain("stale");
  });

  it("scans the affected copy of a dependency in an npm workspace", async () => {
    const rootDevDependencies: Record<string, string> = { lint: "1.0.0" };
    const lockfile = {
      lockfileVersion: 3,
      packages: {
        "": { workspaces: ["packages/*"], devDependencies: rootDevDependencies },
        "node_modules/lint": { version: "1.0.0", dev: true, dependencies: { minimatch: "^11.0.8" } },
        "node_modules/minimatch": { version: "11.0.8", dev: true },
        "node_modules/@workspace/tools": { link: true, resolved: "packages/tools" },
        "packages/tools": {
          name: "@workspace/tools",
          version: "1.0.0",
          devDependencies: { glob: "^10.0.0", cssesc: "3.0.0" },
        },
        "packages/tools/node_modules/glob": { version: "10.5.0", dev: true, dependencies: { minimatch: "^9.0.4" } },
        "packages/tools/node_modules/minimatch": { version: "9.0.9", dev: true },
        "node_modules/cssesc": { version: "3.0.0", dev: true },
      },
    };
    const id = "GHSA-c859-jr93-m5j4";
    const npmNames = new Set<string>();
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      if (url.hostname === "registry.npmjs.org") {
        npmNames.add(url.pathname.slice(1));
        const document = url.pathname === "/cssesc"
          ? { versions: { "3.0.0": { deprecated: "This version has been deprecated." } } }
          : {};
        return Promise.resolve(Response.json(document));
      }
      if (url.pathname === "/v1/querybatch" && typeof init?.body === "string") {
        const { queries } = JSON.parse(init.body) as { queries: { package: { name: string }; version: string }[] };
        return Promise.resolve(Response.json({
          results: queries.map(({ package: { name }, version }) =>
            name === "minimatch" && version === "9.0.9" ? { vulns: [{ id }] } : {},
          ),
        }));
      }
      if (url.pathname === `/v1/vulns/${id}`) {
        return Promise.resolve(Response.json({
          database_specific: { severity: "MODERATE" },
          affected: [{
            package: { ecosystem: "npm", name: "minimatch" },
            ranges: [{ type: "SEMVER", events: [{ introduced: "7.4.0" }, { fixed: "11.0.8" }] }],
          }],
        }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    };

    const result = await scan(JSON.stringify(lockfile), { fetch, validate: true });
    const minimatch = result.dead.find((entry) => entry.name === "minimatch");

    expect(result.totalPackages).toBe(5);
    expect([...npmNames].sort()).toEqual(["cssesc", "glob", "lint", "minimatch"]);
    expect(result.dead.find((entry) => entry.name === "cssesc")?.path).toEqual(["@workspace/tools", "cssesc"]);
    expect(minimatch?.path).toEqual(["@workspace/tools", "glob", "minimatch"]);
    expect(minimatch?.recommended.fix).toBe("override");
    expect(minimatch?.recommended.command).toBeUndefined();

    rootDevDependencies.minimatch = "^11.0.8";
    const rootCopyResult = await scan(JSON.stringify(lockfile), { fetch, validate: true });
    const rootCopy = rootCopyResult.dead.find((entry) => entry.name === "minimatch");
    expect(rootCopy?.direct).toBe(true);
    expect(rootCopy?.recommended.fix).toBe("override");
    expect(rootCopy?.recommended.command).toBeUndefined();
  });

  it("lists every installed copy with each package that requires it", async () => {
    const lockfile = {
      lockfileVersion: 3,
      packages: {
        "": { devDependencies: { borp: "1.0.0", jest: "1.0.0" } },
        "node_modules/borp": { version: "1.0.0", dev: true, dependencies: { glob: "^10.0.0", "test-exclude": "1.0.0" } },
        "node_modules/test-exclude": { version: "1.0.0", dev: true, dependencies: { glob: "^10.0.0" } },
        "node_modules/glob": { version: "10.5.0", dev: true },
        "node_modules/jest": { version: "1.0.0", dev: true, dependencies: { "jest-config": "1.0.0", "jest-runtime": "1.0.0" } },
        "node_modules/jest-config": { version: "1.0.0", dev: true, dependencies: { glob: "^13.0.0" } },
        "node_modules/jest-config/node_modules/glob": { version: "13.0.6", dev: true },
        "node_modules/jest-runtime": { version: "1.0.0", dev: true, dependencies: { glob: "^13.0.0" } },
        "node_modules/jest-runtime/node_modules/glob": { version: "13.0.6", dev: true },
      },
    };
    const id = "GHSA-3g3m-2fjr-6pw4";
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      if (url.hostname === "registry.npmjs.org") return Promise.resolve(Response.json({}));
      if (url.pathname === "/v1/querybatch" && typeof init?.body === "string") {
        const { queries } = JSON.parse(init.body) as { queries: { package: { name: string } }[] };
        return Promise.resolve(Response.json({ results: queries.map(({ package: { name } }) => (name === "glob" ? { vulns: [{ id }] } : {})) }));
      }
      if (url.pathname === `/v1/vulns/${id}`) {
        return Promise.resolve(Response.json({
          database_specific: { severity: "MODERATE" },
          affected: [{ package: { ecosystem: "npm", name: "glob" }, ranges: [{ type: "SEMVER", events: [{ introduced: "10.2.0" }, { fixed: "13.0.7" }] }] }],
        }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    };

    const result = await scan(JSON.stringify(lockfile), { fetch, validate: true });
    const glob = result.dead.find((entry) => entry.name === "glob");
    // Three lockfile entries in two versions; the root copy is shared by borp and test-exclude.
    expect(glob?.versions).toEqual(["10.5.0", "13.0.6"]);
    expect(glob?.copies).toEqual([
      { version: "10.5.0", path: ["borp", "glob"], parents: ["borp", "test-exclude"] },
      { version: "13.0.6", path: ["jest", "jest-config", "glob"], parents: ["jest-config"] },
      { version: "13.0.6", path: ["jest", "jest-runtime", "glob"], parents: ["jest-runtime"] },
    ]);
  });

  it("recommends a release outside all known advisory ranges", async () => {
    const lockfile = {
      lockfileVersion: 3,
      packages: {
        "": {
          dependencies: {
            "format-leaf": "^1.0.0",
            "format-parent": "1.0.0",
            "format-legacy": "1.0.0",
            "format-limited": "1.0.0",
            "format-local": "npm:format-alias@^1.0.0",
            "format-reintroduced": "^1.0.0",
          },
        },
        "node_modules/format-leaf": { version: "1.0.0" },
        "node_modules/format-parent": { version: "1.0.0", dependencies: { "format-adapter": "^1.0.0" } },
        "node_modules/format-adapter": { version: "1.0.0" },
        "node_modules/format-legacy": { version: "1.0.0" },
        "node_modules/format-limited": { version: "1.0.0" },
        "node_modules/format-local": { name: "format-alias", version: "1.0.0" },
        "node_modules/format-reintroduced": { version: "1.0.0" },
      },
    };
    const scope = (name: string, events: Record<string, string>[]) => ({
      package: { ecosystem: "npm", name },
      ranges: [{ type: "SEMVER", events }],
    });
    const shared = ["format-leaf", "format-adapter"];
    const records = new Map([
      ["OSV-TEST-1", {
        affected: shared.map((name) => scope(name, [
          { introduced: "1.0.0" }, { fixed: "1.1.0" }, { introduced: "1.2.0" }, { fixed: "1.4.0" },
        ])),
      }],
      ["OSV-TEST-2", {
        affected: shared.map((name) => scope(name, [{ introduced: "1.0.0" }, { fixed: "1.3.0" }])),
      }],
      ["OSV-TEST-3", {
        affected: [
          { package: { ecosystem: "npm", name: "format-legacy" }, versions: ["1.0.0"] },
          scope("format-legacy", [{ introduced: "2.0.0" }, { fixed: "2.1.0" }]),
        ],
      }],
      ["OSV-TEST-4", {
        affected: [scope("format-limited", [{ limit: "1.1.0" }, { introduced: "0" }, { limit: "1.0.1" }])],
      }],
      ["OSV-TEST-5", {
        affected: [scope("format-alias", [{ introduced: "0" }, { fixed: "1.1.0" }])],
      }],
      ["OSV-TEST-6", {
        affected: [scope("format-reintroduced", [
          { introduced: "0" }, { fixed: "1.1.0" }, { introduced: "1.4.0" }, { fixed: "1.5.0" },
        ])],
      }],
    ]);
    const ids = new Map([
      ["format-leaf", ["OSV-TEST-1", "OSV-TEST-2"]],
      ["format-adapter", ["OSV-TEST-1", "OSV-TEST-2"]],
      ["format-legacy", ["OSV-TEST-3"]],
      ["format-limited", ["OSV-TEST-4"]],
      ["format-alias", ["OSV-TEST-5"]],
      ["format-reintroduced", ["OSV-TEST-6"]],
    ]);
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      if (url.hostname === "registry.npmjs.org") return Promise.resolve(Response.json({}));
      if (url.pathname === "/v1/querybatch" && typeof init?.body === "string") {
        const { queries } = JSON.parse(init.body) as { queries: { package: { name: string } }[] };
        return Promise.resolve(Response.json({
          results: queries.map(({ package: { name } }) => ({
            vulns: (ids.get(name) ?? []).map((id) => ({ id })),
          })),
        }));
      }
      const record = records.get(url.pathname.split("/").at(-1) ?? "");
      return Promise.resolve(record ? Response.json(record) : new Response(null, { status: 404 }));
    };

    const result = await scan(JSON.stringify(lockfile), { fetch, validate: true });
    for (const name of shared) {
      const finding = result.dead.find((entry) => entry.name === name);
      expect(finding?.recommended).toMatchObject({
        fix: "update",
        target: { name, version: "1.4.0" },
      });
    }
    const legacy = result.dead.find((entry) => entry.name === "format-legacy");
    expect(legacy?.reasons).toEqual([
      { kind: "advisory", advisories: [{ id: "OSV-TEST-3", aliases: [], range: "1.0.0", fixed: "none", severity: "unknown" }] },
    ]);
    expect(legacy?.recommended.command).toBeUndefined();
    expect(result.dead.find((entry) => entry.name === "format-limited")?.reasons).toEqual([
      { kind: "advisory", advisories: [{ id: "OSV-TEST-4", aliases: [], range: ">=0 <1.1.0", fixed: "none", severity: "unknown" }] },
    ]);
    const alias = result.dead.find((entry) => entry.name === "format-alias");
    expect(alias?.direct).toBe(true);
    expect(alias?.recommended.reason).toContain("format-local");
    expect(alias?.recommended.command).toBeUndefined();
    const aliasInV1 = await scan(JSON.stringify({
      lockfileVersion: 1,
      dependencies: { "format-local": { version: "npm:format-alias@1.0.0" } },
    }), { fetch, validate: true });
    expect(aliasInV1.dead[0]?.recommended).toEqual(alias?.recommended);
    const reintroduced = result.dead.find((entry) => entry.name === "format-reintroduced");
    expect(reintroduced?.recommended.command).toBe("npm install --save-exact format-reintroduced@1.1.0");
  });

  it("checks parent ranges before suggesting an update for a deprecated version", async () => {
    const lockfile = {
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { "format-parent": "1.0.0" } },
        "node_modules/format-parent": {
          version: "1.0.0",
          dependencies: { "format-pinned": "1.0.0", "format-flexible": "^1.0.0" },
        },
        "node_modules/format-pinned": { version: "1.0.0" },
        "node_modules/format-flexible": { version: "1.0.0" },
      },
    };
    const fetch: typeof globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      if (url.hostname === "registry.npmjs.org") {
        const doc = url.pathname === "/format-parent" ? {} : {
          "dist-tags": { latest: "1.1.0" },
          versions: { "1.0.0": { deprecated: "This version has been deprecated." }, "1.1.0": {} },
        };
        return Promise.resolve(Response.json(doc));
      }
      if (url.pathname === "/v1/querybatch" && typeof init?.body === "string") {
        const { queries } = JSON.parse(init.body) as { queries: unknown[] };
        return Promise.resolve(Response.json({ results: queries.map(() => ({})) }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    };

    const result = await scan(JSON.stringify(lockfile), { fetch, validate: true });
    const pinned = result.dead.find((entry) => entry.name === "format-pinned");
    expect(pinned?.recommended.fix).toBe("override");
    expect(pinned?.recommended.reason).toContain("format-parent");
    expect(pinned?.recommended.command).toBeUndefined();
    const flexible = result.dead.find((entry) => entry.name === "format-flexible");
    expect(flexible?.recommended.command).toBe("npm update format-flexible");
  });
});
