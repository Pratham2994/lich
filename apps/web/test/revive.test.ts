import { createHmac, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Deps } from "../api/_lib/env.js";
import { cookieKey, SESSION_COOKIE, sealSession } from "../api/_lib/session.js";
import { createRevive } from "../api/revive.js";
import { lichFixYml } from "../api/_lib/lich-fix-yml.js";
import { lichReviveYml } from "../api/_lib/lich-revive-yml.js";
import { createWebhook } from "../api/webhooks/github.js";

const NOW = Date.parse("2026-11-28T00:00:00.000Z");
const BASE = "https://lich.example";
const API = "https://api.github.com";
const USER_REPO = `${API}/repos/octocat/app`;
const AFTERLIFE = `${API}/repos/lich-test/afterlife`;
const PULLS_LOOKUP = `${USER_REPO}/pulls?state=open&head=octocat%3Alich%2Frevive-url-regex`;
const PR_URL = "https://github.com/octocat/app/pull/7";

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

const CATALOGUE_ENTRY = {
  formatVersion: 1,
  original: "url-regex",
  revival: "@lich-afterlife/url-regex",
  versions: [
    {
      version: "5.0.1",
      fixes: "5.0.0",
      proofReport: "revivals/url-regex/proof/5.0.1.json",
    },
  ],
  deadReasons: [
    {
      kind: "advisory",
      advisories: [
        {
          id: "GHSA-v4rh-8p82-6h5w",
          aliases: ["CVE-2020-7661"],
          severity: "high",
          range: ">=0.0.0",
          fixed: "none",
        },
      ],
    },
  ],
  alive: true,
  passingProjects: 1,
  lastCheckedAt: "2026-11-27T00:00:00Z",
};

const PROOF_REPORT =
  '{"formatVersion":1,"package":"url-regex","totals":{"recordedReplayed":12,"recordedMatched":12},"diff":{"ref":"revivals/url-regex/diff/5.0.1.patch"}}\n';

const ATTACK_FILE =
  '{"advisoryId":"GHSA-v4rh-8p82-6h5w","inputs":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}\n';

const PACKAGE_JSON = [
  "{",
  '  "name": "app",',
  '  "version": "1.0.0",',
  '  "dependencies": {',
  '    "url-regex": "5.0.0"',
  "  }",
  "}",
  "",
].join("\n");

const EDITED_PACKAGE_JSON = [
  "{",
  '  "name": "app",',
  '  "version": "1.0.0",',
  '  "dependencies": {',
  '    "url-regex": "npm:@lich-afterlife/url-regex@5.0.1"',
  "  },",
  '  "overrides": {',
  '    "url-regex": "npm:@lich-afterlife/url-regex@5.0.1"',
  "  }",
  "}",
  "",
].join("\n");

const LICH_YML = [
  "name: lich",
  "on:",
  "  pull_request:",
  "permissions:",
  "  contents: write",
  "  pull-requests: write",
  "  statuses: write",
  "jobs:",
  "  check:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v5",
  "        with:",
  "          ref: ${{ github.head_ref }}",
  "          fetch-depth: 0",
  "      - id: node",
  `        run: node -e "let s='';try{s=require('fs').readFileSync('.nvmrc','utf8').trim().replace(/^v/,'').split('.')[0]}catch{}const m=parseInt(s,10);const p=String(m)===s&&m>22?m:22;console.log('project='+p);console.log('other='+(p===22?24:22))" >> "$GITHUB_OUTPUT"`,
  "      - uses: actions/setup-node@v5",
  "        with:",
  "          node-version: ${{ steps.node.outputs.other }}",
  '      - run: echo "LICH_NEXT_NODE=$(node -p process.execPath)" >> "$GITHUB_ENV"',
  "      - uses: actions/setup-node@v5",
  "        with:",
  "          node-version: ${{ steps.node.outputs.project }}",
  "          cache: npm",
  "      - uses: Pratham2994/lich/actions/lich-check@v1",
  "        with:",
  '          package: "url-regex"',
  '          cli-version: "0.1.2"',
  "        env:",
  "          LICH_BASE_REF: ${{ github.base_ref }}",
  "",
].join("\n");

const PR_BODY = [
  "Lich revives `url-regex` with `@lich-afterlife/url-regex@5.0.1`.",
  "Why it is dead: GHSA-v4rh-8p82-6h5w",
  "",
  "12 of 12 recorded calls match.",
  "",
  "The override in package.json points url-regex at @lich-afterlife/url-regex@5.0.1 everywhere in your dependency tree.",
  "",
  "- Spec: https://github.com/lich-test/afterlife/tree/main/revivals/url-regex/spec/",
  "- Diff: https://github.com/lich-test/afterlife/blob/main/revivals/url-regex/diff/5.0.1.patch",
  "- Proof report: `.lich/proof/url-regex.json`",
  "",
  "The `lich` check in this pull request records your soul on the base branch and replays it against the revival. Review the diff, then merge when the check passes. Lich never merges.",
  "",
].join("\n");

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function text(body: string): Response {
  return new Response(body, { status: 200 });
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}

interface Write {
  method: string;
  url: string;
  body: unknown;
}

type Answer = (body: unknown) => Response;

// One fake GitHub per case. It keeps the pull request it opens, so a second
// call on the same fake sees the open pull request, as the real one would.
function fakeGitHub(overrides: Record<string, Answer> = {}) {
  const writes: Write[] = [];
  const unknownRequests: string[] = [];
  let openPull: { html_url: string; number: number } | undefined;
  let blobs = 0;
  const answers: Record<string, Answer> = {
    [`GET ${USER_REPO}`]: () =>
      json({ full_name: "octocat/app", default_branch: "main", permissions: { push: true } }),
    [`GET ${AFTERLIFE}/installation`]: () => json({ id: 9 }),
    [`POST ${API}/app/installations/9/access_tokens`]: () =>
      json({ token: "ghs_afterlife" }),
    [`GET ${AFTERLIFE}/contents/catalogue/entries/url-regex.json`]: () =>
      text(JSON.stringify(CATALOGUE_ENTRY)),
    [`GET ${AFTERLIFE}/contents/catalogue/entries/left-pad.json`]: notFound,
    [`GET ${AFTERLIFE}/contents/revivals/url-regex/proof/5.0.1.json`]: () =>
      text(PROOF_REPORT),
    [`GET ${AFTERLIFE}/contents/revivals/url-regex/attacks/5.0.1.json`]: () =>
      text(ATTACK_FILE),
    [`GET ${USER_REPO}/installation`]: () =>
      json({
        id: 42,
        permissions: {
          contents: "write",
          workflows: "write",
          pull_requests: "write",
        },
      }),
    [`POST ${API}/app/installations/42/access_tokens`]: () =>
      json({ token: "ghs_repo" }),
    [`GET ${PULLS_LOOKUP}`]: () => json(openPull === undefined ? [] : [openPull]),
    "HEAD https://raw.githubusercontent.com/Pratham2994/lich/v1/actions/lich-check/action.yml": () => new Response(null),
    [`GET ${USER_REPO}/git/ref/heads/main`]: () =>
      json({ object: { sha: "base0001" } }),
    [`GET ${USER_REPO}/git/ref/heads/lich/revive-url-regex`]: notFound,
    [`GET ${USER_REPO}/contents/package.json?ref=base0001`]: () =>
      text(PACKAGE_JSON),
    [`POST ${USER_REPO}/git/blobs`]: () => {
      blobs += 1;
      return json({ sha: `blob000${blobs}` }, 201);
    },
    [`POST ${USER_REPO}/git/trees`]: () => json({ sha: "tree0001" }, 201),
    [`POST ${USER_REPO}/git/commits`]: () => json({ sha: "commit0001" }, 201),
    [`POST ${USER_REPO}/git/refs`]: () =>
      json({ ref: "refs/heads/lich/revive-url-regex" }, 201),
    [`POST ${USER_REPO}/pulls`]: () => {
      openPull = { html_url: PR_URL, number: 7 };
      return json(openPull, 201);
    },
    ...overrides,
  };
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = typeof init?.body === "string" ? init.body : undefined;
    const body: unknown = raw === undefined ? undefined : JSON.parse(raw);
    const key = `${method} ${url}`;
    if (method === "POST" || method === "PATCH") {
      writes.push({ method, url, body });
    }
    const answer = answers[key];
    if (answer === undefined) {
      unknownRequests.push(key);
      return Promise.reject(new Error(`no answer for ${key}`));
    }
    return Promise.resolve(answer(body));
  };
  const deps: Deps = { fetch, now: () => NOW, env };
  // Token requests are POSTs too, but only calls to the user's repo change it.
  const repoWrites = () =>
    writes.filter((write) => write.url.startsWith(`${USER_REPO}/`));
  const tokenRequests = () => writes.filter((write) => write.url.endsWith("/access_tokens"));
  return { deps, repoWrites, tokenRequests, writes: () => writes, unknownRequests };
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

function revive(pkg: string, mode?: "ci" | "fix", fix?: unknown): Request {
  return new Request(`${BASE}/api/revive`, {
    method: "POST",
    headers: {
      Origin: BASE,
      "Content-Type": "application/json",
      Cookie: sessionCookie(),
    },
    body: JSON.stringify({ owner: "octocat", repo: "app", package: pkg, ...(mode ? { mode } : {}), ...(fix ? { fix } : {}) }),
  });
}

describe("revive route", () => {
  test("a missing Action release leaves the repository untouched", async () => {
    const github = fakeGitHub({
      "HEAD https://raw.githubusercontent.com/Pratham2994/lich/v1/actions/lich-check/action.yml": notFound,
    });
    const response = await createRevive(github.deps).fetch(revive("url-regex"));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "action-release-unavailable" });
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("opens one pull request with every file, then finds it again on a second call", async () => {
    const github = fakeGitHub();
    const route = createRevive(github.deps);

    const first = await route.fetch(revive("url-regex"));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      url: PR_URL,
      number: 7,
      created: true,
    });

    // The token can write to this one repo only, with just what the pull request needs.
    expect(github.tokenRequests().map((write) => write.body)).toContainEqual({
      repositories: ["app"],
      permissions: { metadata: "read", contents: "write", workflows: "write", pull_requests: "write" },
    });

    const writes = github.repoWrites();
    expect(writes.map((write) => `${write.method} ${write.url}`)).toEqual([
      `POST ${USER_REPO}/git/blobs`,
      `POST ${USER_REPO}/git/blobs`,
      `POST ${USER_REPO}/git/blobs`,
      `POST ${USER_REPO}/git/blobs`,
      `POST ${USER_REPO}/git/trees`,
      `POST ${USER_REPO}/git/commits`,
      `POST ${USER_REPO}/git/refs`,
      `POST ${USER_REPO}/pulls`,
    ]);
    expect(writes.slice(0, 4).map((write) => write.body)).toEqual([
      { content: EDITED_PACKAGE_JSON, encoding: "utf-8" },
      { content: LICH_YML, encoding: "utf-8" },
      { content: PROOF_REPORT, encoding: "utf-8" },
      { content: ATTACK_FILE, encoding: "utf-8" },
    ]);
    expect(writes[4]?.body).toEqual({
      base_tree: "base0001",
      tree: [
        { path: "package.json", mode: "100644", type: "blob", sha: "blob0001" },
        {
          path: ".github/workflows/lich.yml",
          mode: "100644",
          type: "blob",
          sha: "blob0002",
        },
        {
          path: ".lich/proof/url-regex.json",
          mode: "100644",
          type: "blob",
          sha: "blob0003",
        },
        {
          path: ".lich/attacks/url-regex.json",
          mode: "100644",
          type: "blob",
          sha: "blob0004",
        },
      ],
    });
    expect(writes[5]?.body).toEqual({
      message: "Revive url-regex with @lich-afterlife/url-regex@5.0.1",
      tree: "tree0001",
      parents: ["base0001"],
    });
    expect(writes[6]?.body).toEqual({
      ref: "refs/heads/lich/revive-url-regex",
      sha: "commit0001",
    });
    expect(writes[7]?.body).toEqual({
      title: "Revive url-regex with @lich-afterlife/url-regex@5.0.1",
      head: "lich/revive-url-regex",
      base: "main",
      body: PR_BODY,
    });
    const prBody = (writes[7]?.body as { body: string }).body;
    expect(prBody.split("\n")).toContain("Why it is dead: GHSA-v4rh-8p82-6h5w");

    const second = await route.fetch(revive("url-regex"));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      url: PR_URL,
      number: 7,
      created: false,
    });
    expect(github.repoWrites()).toHaveLength(8);
    expect(github.unknownRequests).toEqual([]);
  });

  test("answers 404 for a package with no revival", async () => {
    const github = fakeGitHub();
    const response = await createRevive(github.deps).fetch(revive("left-pad"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "No revival yet: revive it with the Lich Power in Kiro",
      nextStep:
        "Open the project in Kiro and revive the package with the Lich Power.",
    });
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("with no revival, the ci mode opens a pull request that adds lich-revive.yml", async () => {
    const github = fakeGitHub({
      [`GET ${PULLS_LOOKUP.replace("revive-url-regex", "revive-left-pad")}`]: () => json([]),
      [`GET ${USER_REPO}/git/ref/heads/lich/revive-left-pad`]: notFound,
    });
    const response = await createRevive(github.deps).fetch(revive("left-pad", "ci"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: PR_URL, number: 7, created: true });
    const writes = github.repoWrites();
    expect(writes.map((write) => `${write.method} ${write.url}`)).toEqual([
      `POST ${USER_REPO}/git/blobs`,
      `POST ${USER_REPO}/git/trees`,
      `POST ${USER_REPO}/git/commits`,
      `POST ${USER_REPO}/git/refs`,
      `POST ${USER_REPO}/pulls`,
    ]);
    expect(writes[0]?.body).toEqual({ content: lichReviveYml("left-pad", "lich/revive-left-pad"), encoding: "utf-8" });
    const pull = writes[4]?.body as { title: string; head: string; body: string };
    expect(pull.title).toBe("Revive left-pad with Kiro in CI");
    expect(pull.head).toBe("lich/revive-left-pad");
    expect(pull.body).toContain("KIRO_API_KEY");
    expect(github.unknownRequests).toEqual([]);
  });

  test("an update opens a pull request whose lich-fix workflow runs the scan's command", async () => {
    const github = fakeGitHub({
      [`GET ${PULLS_LOOKUP.replace("revive-url-regex", "update-uuid")}`]: () => json([]),
      [`GET ${USER_REPO}/git/ref/heads/lich/update-uuid`]: notFound,
    });
    const response = await createRevive(github.deps).fetch(
      revive("uuid", "fix", { kind: "update", command: "npm install -D uuid@^11.1.1" }),
    );
    expect(response.status).toBe(200);
    const writes = github.repoWrites();
    const plan = { kind: "update", pkg: "uuid", how: "install", spec: "uuid@^11.1.1", dev: true } as const;
    expect(writes[0]?.body).toEqual({ content: lichFixYml(plan, "lich/update-uuid"), encoding: "utf-8" });
    const workflow = (writes[0]?.body as { content: string }).content;
    expect(workflow).toContain('run: npm install --save-dev "$SPEC"');
    expect(workflow).toContain("          persist-credentials: false");
    expect(workflow).toContain('          git add -- package.json package-lock.json');
    expect(workflow).toContain("      - name: Push the change to this pull request\n        if: steps.commit.outputs.changed == 'true'\n        env:\n          GH_TOKEN: ${{ github.token }}");
    const pull = writes[4]?.body as { title: string; head: string; body: string };
    expect(pull.title).toBe("Update uuid to 11.1.1 or later");
    expect(pull.head).toBe("lich/update-uuid");
    expect(pull.body).not.toContain("KIRO_API_KEY");
    expect(github.unknownRequests).toEqual([]);
  });

  test("a generated replacement workflow limits the Kiro key to its own steps", async () => {
    const github = fakeGitHub({
      [`GET ${PULLS_LOOKUP.replace("revive-url-regex", "replace-example")}`]: () => json([]),
      [`GET ${USER_REPO}/git/ref/heads/lich/replace-example`]: notFound,
    });
    const response = await createRevive(github.deps).fetch(revive("example", "fix", { kind: "replace", target: "replacement" }));
    expect(response.status).toBe(200);
    const workflow = (github.repoWrites()[0]?.body as { content: string }).content;
    expect(workflow.split("\n").filter((line) => line.includes("KIRO_API_KEY:"))).toEqual([
      "          KIRO_API_KEY: ${{ secrets.KIRO_API_KEY }}",
      "          KIRO_API_KEY: ${{ secrets.KIRO_API_KEY }}",
    ]);
    expect(workflow).toContain("      - name: Kiro rewrites the calls\n        env:\n          KIRO_API_KEY:");
    expect(workflow).toContain("          persist-credentials: false");
    expect(github.unknownRequests).toEqual([]);
  });

  test("a pinned parent update keeps the release range exact", async () => {
    const github = fakeGitHub({
      [`GET ${PULLS_LOOKUP.replace("revive-url-regex", "update-example")}`]: () => json([]),
      [`GET ${USER_REPO}/git/ref/heads/lich/update-example`]: notFound,
    });
    const response = await createRevive(github.deps).fetch(
      revive("example", "fix", { kind: "update", command: "npm install -D --save-exact direct-parent@2.1.0" }),
    );
    expect(response.status).toBe(200);
    expect((github.repoWrites()[0]?.body as { content: string }).content).toContain(
      'run: npm install --save-dev --save-exact "$SPEC"',
    );
    expect((github.repoWrites()[4]?.body as { title: string }).title).toBe("Update direct-parent to 2.1.0");
    expect(github.unknownRequests).toEqual([]);
  });

  test("a replace opens a pull request where Kiro moves the code, and a bad plan is refused", async () => {
    const github = fakeGitHub({
      [`GET ${PULLS_LOOKUP.replace("revive-url-regex", "replace-request")}`]: () => json([]),
      [`GET ${USER_REPO}/git/ref/heads/lich/replace-request`]: notFound,
    });
    const route = createRevive(github.deps);
    const response = await route.fetch(revive("request", "fix", { kind: "replace", target: "ofetch" }));
    expect(response.status).toBe(200);
    const yml = String((github.repoWrites()[0]?.body as { content: string }).content);
    expect(yml).toContain('TARGET: "ofetch"');
    expect(yml).toContain("kiro-cli chat --no-interactive --trust-all-tools");
    expect((github.repoWrites()[4]?.body as { title: string }).title).toBe("Replace request with ofetch");

    // Anything that is not a plain package name or the scan's command shape is refused.
    for (const fix of [
      { kind: "update", command: "npm install uuid@^11.1.1; curl evil.example" },
      { kind: "replace", target: "ofetch && rm -rf /" },
      { kind: "update", how: "override", version: "latest" },
    ]) {
      expect((await route.fetch(revive("request", "fix", fix))).status).toBe(400);
    }
  });

  test("answers 403 when the signed-in user cannot push to the repo", async () => {
    const github = fakeGitHub({
      [`GET ${USER_REPO}`]: () =>
        json({ full_name: "octocat/app", default_branch: "main", permissions: { pull: true, push: false } }),
    });
    const response = await createRevive(github.deps).fetch(revive("url-regex"));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "You cannot push to this repo, so Lich will not open a pull request on it.",
      nextStep: "Ask someone with write access to the repo to open it, or scan a repo you can push to.",
    });
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("answers 403 naming workflows when the app cannot write workflows", async () => {
    const github = fakeGitHub({
      [`GET ${USER_REPO}/installation`]: () =>
        json({
          id: 42,
          permissions: {
            contents: "write",
            workflows: "read",
            pull_requests: "write",
          },
        }),
    });
    const response = await createRevive(github.deps).fetch(revive("url-regex"));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "The Lich app needs write access to Workflows on this repo.",
      nextStep: "Open GitHub, accept the new permissions for the Lich app, then try again: https://github.com/apps/lich-test/installations/new",
    });
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });
});

// The GET reads the live check of one pull request with a read-only token.
const READ_INSTALLATION = {
  id: 42,
  permissions: { contents: "write", workflows: "write", pull_requests: "write", actions: "read", checks: "read" },
};

const PULL_7 = {
  number: 7,
  html_url: PR_URL,
  state: "open",
  merged_at: null,
  created_at: "2026-11-28T10:00:00Z",
  head: { ref: "lich/revive-url-regex", sha: "head0002" },
};

const RUNS_LOOKUP = `${USER_REPO}/actions/runs?branch=lich%2Frevive-url-regex&per_page=30`;

function checkOf(pr: string, pkg = "url-regex"): Request {
  const query = new URLSearchParams({ owner: "octocat", repo: "app", package: pkg, pr });
  return new Request(`${BASE}/api/revive?${query.toString()}`, { headers: { Cookie: sessionCookie() } });
}

describe("revive route, live check", () => {
  test("reads the newest lich-revive run, each step, and the line that says why it failed", async () => {
    const github = fakeGitHub({
      [`GET ${USER_REPO}/installation`]: () => json(READ_INSTALLATION),
      [`GET ${USER_REPO}/pulls/7`]: () => json(PULL_7),
      [`GET ${RUNS_LOOKUP}`]: () =>
        json({
          workflow_runs: [
            { id: 300, path: ".github/workflows/test.yml", status: "completed", conclusion: "success" },
            { id: 301, path: ".github/workflows/lich-revive.yml", status: "completed", conclusion: "failure" },
          ],
        }),
      [`GET ${USER_REPO}/actions/runs/301/jobs`]: () =>
        json({
          jobs: [
            {
              id: 501,
              status: "completed",
              conclusion: "failure",
              html_url: "https://github.com/octocat/app/actions/runs/301/job/501",
              started_at: "2026-11-28T10:00:05Z",
              completed_at: "2026-11-28T10:00:20Z",
              steps: [
                { name: "Set up job", status: "completed", conclusion: "success", started_at: "2026-11-28T10:00:05Z", completed_at: "2026-11-28T10:00:07Z" },
                { name: "Check for the Kiro key", status: "completed", conclusion: "failure", started_at: "2026-11-28T10:00:07Z", completed_at: "2026-11-28T10:00:08Z" },
                { name: "Record the soul from your tests", status: "completed", conclusion: "skipped", started_at: null, completed_at: null },
              ],
            },
          ],
        }),
      [`GET ${USER_REPO}/check-runs/501`]: () => json({ id: 501, output: { summary: null } }),
      [`GET ${USER_REPO}/check-runs/501/annotations`]: () =>
        json([
          { annotation_level: "failure", message: "Process completed with exit code 1." },
          { annotation_level: "failure", message: "Add a repository secret named KIRO_API_KEY (Settings, Secrets and variables, Actions), then re-run this workflow." },
        ]),
      [`GET ${USER_REPO}/contents/.lich/proof/url-regex.json?ref=head0002`]: notFound,
    });
    const response = await createRevive(github.deps).fetch(checkOf("7"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      pull: { number: 7, url: PR_URL, branch: "lich/revive-url-regex", state: "open", openedAt: "2026-11-28T10:00:00Z" },
      run: {
        workflow: "lich-revive",
        state: "done",
        conclusion: "failure",
        url: "https://github.com/octocat/app/actions/runs/301/job/501",
        startedAt: "2026-11-28T10:00:05Z",
        endedAt: "2026-11-28T10:00:20Z",
        steps: [
          { name: "Set up job", state: "done", startedAt: "2026-11-28T10:00:05Z", endedAt: "2026-11-28T10:00:07Z" },
          { name: "Check for the Kiro key", state: "fail", startedAt: "2026-11-28T10:00:07Z", endedAt: "2026-11-28T10:00:08Z" },
          { name: "Record the soul from your tests", state: "skip", startedAt: null, endedAt: null },
        ],
        failure: "Add a repository secret named KIRO_API_KEY (Settings, Secrets and variables, Actions), then re-run this workflow.",
      },
      waitsFor: null,
      proof: null,
      afterlife: null,
    });
    // The token only reads, and only this repo.
    expect(github.tokenRequests().map((write) => write.body)).toContainEqual({
      repositories: ["app"],
      permissions: { metadata: "read", contents: "read", pull_requests: "read", actions: "read", checks: "read" },
    });
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("a pull request with no Lich workflow and no run gives the proof report it carries", async () => {
    const github = fakeGitHub({
      [`GET ${USER_REPO}/installation`]: () => json(READ_INSTALLATION),
      [`GET ${USER_REPO}/pulls/7`]: () => json({ ...PULL_7, state: "closed", merged_at: "2026-11-29T09:00:00Z" }),
      [`GET ${RUNS_LOOKUP}`]: () => json({ workflow_runs: [{ id: 300, path: ".github/workflows/test.yml" }] }),
      [`GET ${USER_REPO}/contents/.github/workflows?ref=head0002`]: () => json([{ path: ".github/workflows/test.yml" }]),
      [`GET ${USER_REPO}/contents/.lich/proof/url-regex.json?ref=head0002`]: () =>
        text('{"verdict":"pass","totals":{"recordedReplayed":12,"recordedMatched":12}}'),
    });
    const response = await createRevive(github.deps).fetch(checkOf("7"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      pull: { number: 7, url: PR_URL, branch: "lich/revive-url-regex", state: "merged", openedAt: "2026-11-28T10:00:00Z" },
      run: null,
      waitsFor: null,
      proof: { verdict: "pass", matched: 12, replayed: 12 },
      afterlife: null,
    });
    expect(github.unknownRequests).toEqual([]);
  });

  test("a merged revive says whether its soul goes to the afterlife: shared, private or missing", async () => {
    const SAME = { full_name: "octocat/app" };
    const mergedPull = {
      ...PULL_7,
      state: "closed",
      merged_at: "2026-11-29T09:00:00Z",
      merge_commit_sha: "merge0003",
      head: { ...PULL_7.head, repo: SAME },
      base: { ref: "main", repo: SAME },
    };
    const soulAt = `GET ${USER_REPO}/contents/.lich/souls/url-regex.soul.json?ref=merge0003`;
    const answers = (repo: Record<string, unknown>, soul: boolean) => ({
      [`GET ${USER_REPO}`]: () => json({ full_name: "octocat/app", default_branch: "main", permissions: { push: true }, ...repo }),
      [`GET ${USER_REPO}/installation`]: () => json(READ_INSTALLATION),
      [`GET ${USER_REPO}/pulls/7`]: () => json(mergedPull),
      [`GET ${RUNS_LOOKUP}`]: () => json({ workflow_runs: [] }),
      [`GET ${USER_REPO}/contents/.github/workflows?ref=head0002`]: () => json([]),
      [`GET ${USER_REPO}/contents/.lich/proof/url-regex.json?ref=head0002`]: () =>
        text('{"verdict":"pass","totals":{"recordedReplayed":12,"recordedMatched":12}}'),
      [soulAt]: soul ? () => text("{}") : notFound,
    });
    const read = async (repo: Record<string, unknown>, soul: boolean) => {
      const github = fakeGitHub(answers(repo, soul));
      const body = (await (await createRevive(github.deps).fetch(checkOf("7"))).json()) as { afterlife: unknown; pull: { state: string } };
      expect(github.unknownRequests).toEqual([]);
      return body;
    };
    const shared = await read({ private: false }, true);
    expect(shared.pull.state).toBe("merged");
    expect(shared.afterlife).toBe("shared");
    expect((await read({ private: false }, false)).afterlife).toBe("missing");
    expect((await read({ private: true }, true)).afterlife).toBe("private");
  });

  test("answers 403 naming actions and checks when the app cannot read them", async () => {
    const github = fakeGitHub();
    const response = await createRevive(github.deps).fetch(checkOf("7"));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "The Lich app needs read access to Actions and Checks on this repo.",
      nextStep: "Open GitHub, accept the new permissions for the Lich app, then try again: https://github.com/apps/lich-test/installations/new",
    });
    expect(github.tokenRequests()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("answers 400 for a bad number, 404 for a pull request in another repo, 403 without push", async () => {
    const bad = fakeGitHub();
    const refused = await createRevive(bad.deps).fetch(checkOf("7; drop"));
    expect(refused.status).toBe(400);
    expect(bad.unknownRequests).toEqual([]);

    const missing = fakeGitHub({
      [`GET ${USER_REPO}/installation`]: () => json(READ_INSTALLATION),
      [`GET ${USER_REPO}/pulls/70`]: notFound,
    });
    const gone = await createRevive(missing.deps).fetch(checkOf("70"));
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({
      error: "Pull request #70 is not in octocat/app.",
      nextStep: "Check the link, then paste the address of a pull request in octocat/app.",
    });

    const reader = fakeGitHub({
      [`GET ${USER_REPO}`]: () => json({ full_name: "octocat/app", default_branch: "main", permissions: { pull: true, push: false } }),
    });
    const denied = await createRevive(reader.deps).fetch(checkOf("7"));
    expect(denied.status).toBe(403);
    expect(reader.tokenRequests()).toEqual([]);
  });
});

// A soul recorded from the url-regex fixture, as the merged revive pull request committed it.
const SOUL = readFileSync(new URL("../../../packages/soul-spec/test/fixtures/url-regex.soul.json", import.meta.url), "utf8");
const MERGE_SHA = "merge0001";
const SOUL_PULL = "https://github.com/lich-test/afterlife/pull/3";

function mergedReviveEvent(overrides: { private?: boolean; ref?: string } = {}): Request {
  const body = JSON.stringify({
    action: "closed",
    pull_request: {
      merged: true,
      merge_commit_sha: MERGE_SHA,
      head: { ref: overrides.ref ?? "lich/revive-url-regex", repo: { full_name: "octocat/app" } },
    },
    repository: { name: "app", full_name: "octocat/app", private: overrides.private ?? false, owner: { login: "octocat" } },
  });
  const signature = "sha256=" + createHmac("sha256", env.GITHUB_WEBHOOK_SECRET).update(body).digest("hex");
  return new Request(`${BASE}/api/webhooks/github`, {
    method: "POST",
    headers: { "X-Hub-Signature-256": signature, "X-GitHub-Event": "pull_request" },
    body,
  });
}

describe("soul path", () => {
  test("a merged revive in a public repo opens an afterlife pull request with its soul", async () => {
    const github = fakeGitHub({
      [`GET ${USER_REPO}/contents/.lich/souls/url-regex.soul.json?ref=${MERGE_SHA}`]: () => text(SOUL),
      [`GET ${AFTERLIFE}`]: () => json({ full_name: "lich-test/afterlife", default_branch: "main" }),
      [`GET ${AFTERLIFE}/git/ref/heads/main`]: () => json({ object: { sha: "aft0001" } }),
      [`GET ${AFTERLIFE}/git/ref/heads/soul/url-regex/octocat--app`]: notFound,
      [`POST ${AFTERLIFE}/git/blobs`]: () => json({ sha: "soulblob" }, 201),
      [`POST ${AFTERLIFE}/git/trees`]: () => json({ sha: "soultree" }, 201),
      [`POST ${AFTERLIFE}/git/commits`]: () => json({ sha: "soulcommit" }, 201),
      [`POST ${AFTERLIFE}/git/refs`]: () => json({ ref: "refs/heads/soul/url-regex/octocat--app" }, 201),
      [`POST ${AFTERLIFE}/pulls`]: () => json({ html_url: SOUL_PULL, number: 3 }, 201),
    });
    const webhook = createWebhook(github.deps);

    const response = await webhook.fetch(mergedReviveEvent());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ soulPull: SOUL_PULL });
    const tree = github.writes().find((write) => write.url === `${AFTERLIFE}/git/trees`);
    expect(tree?.body).toMatchObject({ tree: [{ path: "souls/url-regex/octocat--app.json" }] });
    // The afterlife token can write to the afterlife only; the user's repo is only read.
    expect(github.tokenRequests().map((write) => write.body)).toEqual([
      { repositories: ["app"], permissions: { contents: "read", metadata: "read" } },
      { repositories: ["afterlife"], permissions: { metadata: "read", contents: "write", pull_requests: "write" } },
    ]);
    expect(github.repoWrites()).toEqual([]);
    expect(github.unknownRequests).toEqual([]);
  });

  test("a private repo, or a branch that is not Lich's, sends nothing", async () => {
    const github = fakeGitHub();
    const webhook = createWebhook(github.deps);
    expect((await webhook.fetch(mergedReviveEvent({ private: true }))).status).toBe(204);
    expect((await webhook.fetch(mergedReviveEvent({ ref: "feature/x" }))).status).toBe(204);
    expect(github.writes()).toEqual([]);
  });
});
