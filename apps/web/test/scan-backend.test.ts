import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { validateCatalogueIndex, validateScanResult } from "@lich/core";
import { describe, expect, test } from "vitest";
import type { Deps } from "../api/_lib/env.js";
import { LOCKFILE_NEXT_STEP } from "../api/_lib/scan-run.js";
import { cookieKey, SESSION_COOKIE, sealSession } from "../api/_lib/session.js";
import { createCatalogue } from "../api/catalogue.js";
import { createScan } from "../api/scan.js";
import { createScanPublic } from "../api/scan-public.js";

const NOW = Date.parse("2026-11-28T00:00:00.000Z");
const BASE = "https://lich.example";
const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});

const env = {
  COOKIE_SECRET: "a-made-up-cookie-secret-of-40-chars-long",
  PUBLIC_BASE_URL: BASE,
  GITHUB_CLIENT_ID: "Iv1.madeupclientid",
  GITHUB_CLIENT_SECRET: "made-up-client-secret",
  GITHUB_WEBHOOK_SECRET: "made-up-webhook-secret",
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "lich-test",
  GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
  AFTERLIFE_REPO: "lich-test/afterlife",
};

const ROOT = new URL("../../../", import.meta.url);
const LOCKFILE = readFileSync(
  new URL("fixtures/scan-project/v3/package-lock.json", ROOT),
  "utf8",
);
const SAVED = JSON.parse(
  readFileSync(
    new URL("packages/scanner/test/fixtures/responses.json", ROOT),
    "utf8",
  ),
) as { responses: Record<string, { status: number; body: unknown }> };

const PACKAGE_JSON = JSON.stringify({
  name: "lich-fixture-scan-project",
  version: "0.0.0",
  dependencies: {
    "ansi-regex": "6.6.0",
    "devtools-detect": "4.0.2",
    "is-number": "7.0.0",
    "url-regex": "5.0.0",
    uuid: "3.4.0",
  },
});

const INDEX = {
  formatVersion: 1,
  items: [
    {
      original: "url-regex",
      revival: "@lich-afterlife/url-regex",
      latestVersion: "5.0.1",
      alive: true,
      entry: "catalogue/url-regex.json",
    },
  ],
};

const INDEX_URL = `${API}/repos/lich-test/afterlife/contents/catalogue/index.json`;

function text(body: string, status = 200): Response {
  return new Response(body, { status });
}

function jsonBody(body: unknown): Response {
  return Response.json(body, { status: 200 });
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}

// The token request names the one repo and asks only to read its files.
const tokenFor = (id: number, repo: string): string =>
  `POST ${API}/app/installations/${id}/access_tokens\n${JSON.stringify({
    repositories: [repo],
    permissions: { contents: "read", metadata: "read" },
  })}`;

function table(): Record<string, () => Response> {
  return {
    [`GET ${API}/repos/octocat/app`]: () => jsonBody({ full_name: "octocat/app" }),
    [`GET ${API}/repos/octocat/empty`]: () =>
      jsonBody({ full_name: "octocat/empty" }),
    [`GET ${API}/repos/octocat/hidden`]: notFound,
    [`GET ${API}/repos/octocat/app/installation`]: () => jsonBody({ id: 42 }),
    [`GET ${API}/repos/octocat/empty/installation`]: () => jsonBody({ id: 42 }),
    [tokenFor(42, "app")]: () => jsonBody({ token: "ghs_repo" }),
    [tokenFor(42, "empty")]: () => jsonBody({ token: "ghs_repo" }),
    [`GET ${API}/repos/octocat/app/contents/package-lock.json`]: () =>
      text(LOCKFILE),
    [`GET ${API}/repos/octocat/app/contents/package.json`]: () =>
      text(PACKAGE_JSON),
    [`GET ${API}/repos/octocat/empty/contents/package-lock.json`]: notFound,
    [`GET ${API}/repos/octocat/empty/contents`]: () => jsonBody([{ name: "package.json" }]),
    [`GET ${API}/repos/octocat/pnpm/contents`]: () => jsonBody([{ name: "pnpm-lock.yaml" }]),
    [`GET ${API}/repos/octocat/hidden/contents`]: notFound,
    [`GET ${API}/repos/lich-test/afterlife/installation`]: () =>
      jsonBody({ id: 7 }),
    [tokenFor(7, "afterlife")]: () => jsonBody({ token: "ghs_afterlife" }),
    [`GET ${INDEX_URL}`]: () => text(JSON.stringify(INDEX)),
    [`GET ${RAW}/octocat/app/HEAD/package-lock.json`]: () => text(LOCKFILE),
    [`GET ${RAW}/octocat/app/HEAD/package.json`]: () => text(PACKAGE_JSON),
    [`GET ${RAW}/octocat/empty/HEAD/package-lock.json`]: notFound,
    [`GET ${RAW}/octocat/pnpm/HEAD/package-lock.json`]: notFound,
    [`GET ${RAW}/octocat/hidden/HEAD/package-lock.json`]: notFound,
    [`GET ${RAW}/octocat/broken/HEAD/package-lock.json`]: () => text('{"lockfileVersion":3}'),
    [`GET ${RAW}/octocat/broken/HEAD/package.json`]: () => text(PACKAGE_JSON),
    [`GET ${RAW}/octocat/zero/HEAD/package-lock.json`]: () => text('{"lockfileVersion":3,"packages":{"":{"name":"zero","version":"1.0.0"}}}'),
    [`GET ${RAW}/octocat/zero/HEAD/package.json`]: () => text('{"name":"zero","version":"1.0.0"}'),
    [`GET ${RAW}/octocat/huge/HEAD/package-lock.json`]: () =>
      text("x".repeat(5_242_881)),
  };
}

function fakeGitHub(overrides: Record<string, () => Response> = {}) {
  const unknownRequests: string[] = [];
  const answers = { ...table(), ...overrides };
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    const key = body === "" ? `${method} ${url}` : `${method} ${url}\n${body}`;
    const saved = SAVED.responses[key];
    if (saved !== undefined) {
      const raw = saved.body === null ? "" : JSON.stringify(saved.body);
      return Promise.resolve(
        new Response(raw, {
          status: saved.status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    const answer = answers[key];
    if (answer !== undefined) {
      return Promise.resolve(answer());
    }
    unknownRequests.push(key);
    return Promise.reject(new Error(`no answer for ${key}`));
  };
  const deps: Deps = { fetch, now: () => NOW, env };
  return { deps, unknownRequests };
}

function sessionCookie(): string {
  const value = sealSession(
    {
      token: "ghu_test",
      login: "octocat",
      avatarUrl: "https://avatars.githubusercontent.com/u/1",
    },
    cookieKey(env.COOKIE_SECRET),
  );
  return `${SESSION_COOKIE}=${value}`;
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("scan backend", () => {
  test("a signed-in scan marks url-regex as revivable", async () => {
    const github = fakeGitHub();
    const response = await createScan(github.deps).fetch(
      post(
        "/api/scan",
        { owner: "octocat", repo: "app" },
        { Cookie: sessionCookie() },
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as {
      dead: {
        name: string;
        versions: string[];
        recommended: { fix: string };
        revival?: { exists: boolean; name?: string };
      }[];
    };
    expect(validateScanResult(body).valid).toBe(true);
    const entry = body.dead.find((d) => d.name === "url-regex");
    expect(entry?.versions).toEqual(["5.0.0"]);
    expect(entry?.recommended.fix).toBe("use-revival");
    expect(entry?.revival).toEqual({
      exists: true,
      name: "@lich-afterlife/url-regex",
    });
    expect(github.unknownRequests).toEqual([]);
  });

  test("a signed-in scan answers 401, 404 and 422 for the usual faults", async () => {
    const github = fakeGitHub();
    const scan = createScan(github.deps);

    const signedOut = await scan.fetch(
      post("/api/scan", { owner: "octocat", repo: "app" }),
    );
    expect(signedOut.status).toBe(401);

    const hidden = await scan.fetch(
      post(
        "/api/scan",
        { owner: "octocat", repo: "hidden" },
        { Cookie: sessionCookie() },
      ),
    );
    expect(hidden.status).toBe(404);
    const hiddenBody = (await hidden.json()) as { nextStep: string };
    expect(hiddenBody.nextStep).toContain(
      "https://github.com/apps/lich-test/installations/new",
    );

    const empty = await scan.fetch(
      post(
        "/api/scan",
        { owner: "octocat", repo: "empty" },
        { Cookie: sessionCookie() },
      ),
    );
    expect(empty.status).toBe(422);
    expect(((await empty.json()) as { nextStep: string }).nextStep).toBe(
      LOCKFILE_NEXT_STEP,
    );
    expect(github.unknownRequests).toEqual([]);
  });

  test("a public scan works for a good address and refuses bad ones", async () => {
    const github = fakeGitHub();
    const scan = createScanPublic(github.deps);
    const send = (url: string) => scan.fetch(post("/api/scan-public", { url }));

    const good = await send("https://github.com/octocat/app");
    expect(good.status).toBe(200);
    expect(validateScanResult(await good.json()).valid).toBe(true);

    expect((await send("https://gitlab.com/a/b")).status).toBe(400);
    expect((await send("https://github.com/octocat/empty")).status).toBe(422);
    const pnpm = await send("https://github.com/octocat/pnpm");
    expect(pnpm.status).toBe(422);
    expect(await pnpm.json()).toMatchObject({ code: "unsupported-lockfile", error: "This repo uses pnpm." });
    expect((await send("https://github.com/octocat/hidden")).status).toBe(404);
    expect((await send("https://github.com/octocat/huge")).status).toBe(413);
    const broken = await send("https://github.com/octocat/broken");
    expect(broken.status).toBe(422);
    expect(await broken.json()).toMatchObject({ code: "invalid-project" });
    const zero = await send("https://github.com/octocat/zero");
    expect(zero.status).toBe(200);
    expect(await zero.json()).toMatchObject({ totalPackages: 0 });
    expect(github.unknownRequests).toEqual([]);
  });

  test("the catalogue answers with the index, or an empty one when there is none", async () => {
    const github = fakeGitHub();
    const response = await createCatalogue(github.deps).fetch(
      new Request(`${BASE}/api/catalogue`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=300, stale-while-revalidate=86400");
    const body = await response.json();
    expect(validateCatalogueIndex(body).valid).toBe(true);
    expect(body).toEqual(INDEX);
    expect(github.unknownRequests).toEqual([]);

    const none = fakeGitHub({ [`GET ${INDEX_URL}`]: notFound });
    const empty = await createCatalogue(none.deps).fetch(
      new Request(`${BASE}/api/catalogue`),
    );
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ formatVersion: 1, items: [] });
    expect(none.unknownRequests).toEqual([]);
  });
});
