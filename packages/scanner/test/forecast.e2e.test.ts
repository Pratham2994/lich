import { scan } from "@lich/scanner";
import { expect, it } from "vitest";

it("forecasts eligible packages and skips those without enough history or already retired", async () => {
  const names = ["mature", "young", "deprecated", "archived", "missing", "future", "tie-a", "tie-b"];
  const lockfile = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])) },
      ...Object.fromEntries(names.map((name) => [`node_modules/${name}`, { version: "1.0.0" }])),
    },
  });
  const history = {
    created: "2026-09-01T00:00:00.000Z",
    "1.0.0": "2026-09-01T00:00:00.000Z",
    "1.0.1": "2026-11-01T00:00:00.000Z",
  };
  const first = "2020-01-01T00:00:00.000Z";
  const sameTime = "2026-04-15T00:00:00.000Z";
  const times = new Map<string, Record<string, string>>([
    ["young", { ...history, created: "2026-09-02T00:00:00.000Z", "1.0.0": "2026-09-02T00:00:00.000Z" }],
    ["future", { "1.0.1": "2026-12-01T00:00:00.000Z" }],
    ["tie-a", { created: first, "1.0.0": first, "2.0.0": sameTime, "9.0.0": sameTime }],
    ["tie-b", { created: first, "1.0.0": first, "9.0.0": sameTime, "2.0.0": sameTime }],
  ]);
  const deprecated = { deprecated: "Use another-package instead." };
  const fetch: typeof globalThis.fetch = (input) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.hostname === "api.osv.dev") {
      return Promise.resolve(Response.json({ results: names.map(() => ({})) }));
    }
    if (url.hostname === "api.github.com") {
      return Promise.resolve(Response.json({
        data: { r0: { isArchived: true, archivedAt: "2026-11-15T00:00:00.000Z" } },
      }));
    }

    const name = url.pathname.slice(1);
    if (url.hostname !== "registry.npmjs.org" || !names.includes(name)) {
      throw new Error(`Unexpected request to ${url.href}`);
    }
    const latest = name.startsWith("tie-") ? "9.0.0" : "1.0.1";
    return Promise.resolve(Response.json({
      "dist-tags": { latest },
      versions: {
        "1.0.0": name === "archived" ? {} : deprecated,
        [latest]: name === "deprecated" ? deprecated : {},
      },
      ...(name === "archived" ? { repository: "example/archived" } : {}),
      time: name === "missing" ? undefined : times.get(name) ?? history,
    }));
  };

  const result = await scan(lockfile, {
    fetch,
    githubToken: "test-token-placeholder",
    now: new Date("2026-11-30T00:00:00.000Z"),
    validate: true,
  });

  expect(result.notChecked).toEqual([]);
  expect(result.dead.map((entry) => entry.name).sort()).toEqual([...names].sort());
  expect(result.dead.find((entry) => entry.name === "tie-b")?.forecast).toEqual(
    result.dead.find((entry) => entry.name === "tie-a")?.forecast,
  );
  expect(result.dead.filter((entry) => entry.forecast !== undefined).map((entry) => entry.name).sort()).toEqual([
    "mature", "tie-a", "tie-b",
  ]);
});
