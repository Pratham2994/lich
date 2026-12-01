import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, test } from "vitest";
import { appJwt, installationToken } from "../api/_lib/github-app.js";
import { readEnv, type Deps } from "../api/_lib/env.js";
import { createCallback } from "../api/auth/callback.js";
import { createInstall } from "../api/auth/install.js";
import { createLogin } from "../api/auth/login.js";
import { createLogout } from "../api/auth/logout.js";
import { createMe } from "../api/auth/me.js";
import { createRepos } from "../api/repos.js";
import { createWebhook } from "../api/webhooks/github.js";

const NOW = 1_800_000_000_000;
const BASE = "https://lich.example";
const WEBHOOK_SECRET = "made-up-webhook-secret";

// Made by the test, so no real key is ever used.
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});

const env = {
  COOKIE_SECRET: "a-made-up-cookie-secret-of-40-chars-long",
  PUBLIC_BASE_URL: BASE,
  GITHUB_CLIENT_ID: "Iv1.madeupclientid",
  GITHUB_CLIENT_SECRET: "made-up-client-secret",
  GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
  GITHUB_APP_ID: "123456",
  GITHUB_APP_SLUG: "lich-test",
  // Stored on one line with literal \n, as hosting dashboards do.
  GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
};

const REPOS_URL =
  "https://api.github.com/user/installations/42/repositories?per_page=100";
const REPOS_PAGE_2 = `${REPOS_URL}&page=2`;

function json(body: unknown, headers?: Record<string, string>): Response {
  return Response.json(body, { status: 200, headers });
}

function fakeGitHub() {
  const calls: { method: string; url: string }[] = [];
  let refreshes = 0;
  let clock = NOW;
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    let answer: Response;
    if (url === "https://github.com/login/oauth/access_token") {
      // The token routes always send the form as a string.
      const form = new URLSearchParams(
        typeof init?.body === "string" ? init.body : "",
      );
      if (form.get("grant_type") === "refresh_token") {
        refreshes += 1;
        answer = json({
          access_token: "gho_second",
          expires_in: 28800,
          refresh_token: "ghr_second",
          refresh_token_expires_in: 15897600,
        });
      } else {
        answer = json({
          access_token: "gho_first",
          expires_in: 28800,
          refresh_token: "ghr_first",
          refresh_token_expires_in: 15897600,
        });
      }
    } else if (url === "https://api.github.com/user") {
      answer = json({
        login: "octocat",
        avatar_url: "https://avatars.example/octocat",
      });
    } else if (url === "https://api.github.com/user/installations?per_page=100") {
      answer = json({ installations: [{ id: 42 }] });
    } else if (url === REPOS_URL) {
      answer = json(
        {
          repositories: [
            {
              owner: { login: "octocat" },
              name: "hello",
              full_name: "octocat/hello",
              private: false,
              default_branch: "main",
              pushed_at: "2023-04-05T06:07:08Z",
              language: "TypeScript",
              archived: false,
            },
          ],
        },
        { Link: `<${REPOS_PAGE_2}>; rel="next"` },
      );
    } else if (url === REPOS_PAGE_2) {
      answer = json({
        repositories: [
          {
            owner: { login: "octocat" },
            name: "secret",
            full_name: "octocat/secret",
            private: true,
            default_branch: "trunk",
          },
        ],
      });
    } else if (
      url === "https://api.github.com/app/installations/42/access_tokens"
    ) {
      answer = json({ token: "ghs_installation" });
    } else {
      answer = new Response(null, { status: 404 });
    }
    return Promise.resolve(answer);
  };
  const deps: Deps = { fetch, now: () => clock, env };
  return {
    deps,
    calls,
    refreshCount: () => refreshes,
    setClock: (ms: number) => {
      clock = ms;
    },
  };
}

/** The name=value part of each Set-Cookie header. */
function cookies(response: Response): string[] {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0] ?? "");
}

function cookieNamed(response: Response, name: string): string {
  const found = cookies(response).find((c) => c.startsWith(`${name}=`));
  if (found === undefined) {
    throw new Error(`No ${name} cookie`);
  }
  return found;
}

async function signIn(deps: Deps): Promise<{ callback: Response }> {
  const login = await createLogin(deps).fetch(
    new Request(`${BASE}/api/auth/login`),
  );
  const stateCookie = cookieNamed(login, "__Host-lich_state");
  const state = stateCookie.slice("__Host-lich_state=".length);
  const callback = await createCallback(deps).fetch(
    new Request(`${BASE}/api/auth/callback?code=abc&state=${state}`, {
      headers: { Cookie: stateCookie },
    }),
  );
  return { callback };
}

describe("sign-in", () => {
  test("login, callback, me, repos, logout, then me says signed out", async () => {
    const github = fakeGitHub();
    const { deps } = github;

    const login = await createLogin(deps).fetch(
      new Request(`${BASE}/api/auth/login`),
    );
    expect(login.status).toBe(302);
    const location = new URL(login.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe("Iv1.madeupclientid");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://lich.example/api/auth/callback",
    );
    const stateCookie = cookieNamed(login, "__Host-lich_state");
    const state = stateCookie.slice("__Host-lich_state=".length);
    expect(location.searchParams.get("state")).toBe(state);
    expect(login.headers.getSetCookie()[0]).toBe(
      `${stateCookie}; Max-Age=600; HttpOnly; Secure; SameSite=Lax; Path=/`,
    );

    const callback = await createCallback(deps).fetch(
      new Request(`${BASE}/api/auth/callback?code=abc&state=${state}`, {
        headers: { Cookie: stateCookie },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("Location")).toBe("/repos");
    expect(cookies(callback)[0]).toBe("__Host-lich_state=");
    const session = cookieNamed(callback, "__Host-lich_session");
    expect(session.length).toBeGreaterThan("__Host-lich_session=".length);

    const me = await createMe(deps).fetch(
      new Request(`${BASE}/api/auth/me`, { headers: { Cookie: session } }),
    );
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      signedIn: true,
      login: "octocat",
      avatarUrl: "https://avatars.example/octocat",
    });

    const repos = await createRepos(deps).fetch(
      new Request(`${BASE}/api/repos`, { headers: { Cookie: session } }),
    );
    expect(repos.status).toBe(200);
    expect(await repos.json()).toEqual({
      repos: [
        {
          owner: "octocat",
          name: "hello",
          fullName: "octocat/hello",
          private: false,
          defaultBranch: "main",
          installationId: 42,
          pushedAt: "2023-04-05T06:07:08Z",
          language: "TypeScript",
          archived: false,
        },
        {
          owner: "octocat",
          name: "secret",
          fullName: "octocat/secret",
          private: true,
          defaultBranch: "trunk",
          installationId: 42,
          pushedAt: null,
          language: null,
          archived: false,
        },
      ],
      installUrl: "https://github.com/apps/lich-test/installations/new",
    });

    const logout = await createLogout(deps).fetch(
      new Request(`${BASE}/api/auth/logout`, {
        method: "POST",
        headers: { Origin: BASE, Cookie: session },
      }),
    );
    expect(logout.status).toBe(204);
    expect(logout.headers.getSetCookie()).toEqual([
      "__Host-lich_session=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/",
    ]);

    const after = await createMe(deps).fetch(
      new Request(`${BASE}/api/auth/me`, {
        headers: { Cookie: cookieNamed(logout, "__Host-lich_session") },
      }),
    );
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ signedIn: false });
    expect(github.refreshCount()).toBe(0);
  });

  test("sign-in from a page returns to that page, and only to a page on this site", async () => {
    const { deps } = fakeGitHub();
    const back = async (to: string): Promise<string | null> => {
      const login = await createLogin(deps).fetch(
        new Request(`${BASE}/api/auth/login?to=${encodeURIComponent(to)}`),
      );
      const stateCookie = cookieNamed(login, "__Host-lich_state");
      const state = stateCookie.slice("__Host-lich_state=".length);
      const jar = cookies(login).join("; ");
      const callback = await createCallback(deps).fetch(
        new Request(`${BASE}/api/auth/callback?code=abc&state=${state}`, {
          headers: { Cookie: jar },
        }),
      );
      return callback.headers.get("Location");
    };
    expect(await back("/repo/me/app/request")).toBe("/repo/me/app/request");
    expect(await back("/repo/me/app/%40rollup%2Fplugin-json?fix=replace")).toBe("/repo/me/app/%40rollup%2Fplugin-json?fix=replace");
    for (const bad of ["//evil.example", "/\\evil.example","https://evil.example", "/api/auth/logout"]) {
      expect(await back(bad)).toBe("/repos");
    }
  });

  test("a callback with a wrong state goes to the sign-in error, or on to the repos when signed in", async () => {
    const github = fakeGitHub();
    const response = await createCallback(github.deps).fetch(
      new Request(`${BASE}/api/auth/callback?code=abc&state=wrong`, {
        headers: { Cookie: "__Host-lich_state=right" },
      }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/sign-in?state=error");
    expect(cookies(response)).toEqual(["__Host-lich_state="]);
    expect(github.calls).toEqual([]);

    // Back from the repos after a sign-in: the used state comes again with a live session.
    const { callback } = await signIn(github.deps);
    const session = cookieNamed(callback, "__Host-lich_session");
    const again = await createCallback(github.deps).fetch(
      new Request(`${BASE}/api/auth/callback?code=abc&state=used`, { headers: { Cookie: session } }),
    );
    expect(again.status).toBe(302);
    expect(again.headers.get("Location")).toBe("/repos");
  });

  test("a callback after an install bounces to login, unless GitHub sent an error", async () => {
    const github = fakeGitHub();
    const callback = createCallback(github.deps);

    const bounce = await callback.fetch(
      new Request(
        `${BASE}/api/auth/callback?code=abc&installation_id=1&setup_action=install`,
      ),
    );
    expect(bounce.status).toBe(302);
    expect(bounce.headers.get("Location")).toBe("/api/auth/login");
    expect(cookies(bounce)).toEqual(["__Host-lich_state="]);

    const cancelled = await callback.fetch(
      new Request(
        `${BASE}/api/auth/callback?code=abc&installation_id=1&setup_action=install&error=access_denied`,
      ),
    );
    expect(cancelled.status).toBe(302);
    expect(cancelled.headers.get("Location")).toBe("/sign-in?state=cancelled");
    expect(cookies(cancelled)).toEqual(["__Host-lich_state="]);
    expect(github.calls).toEqual([]);
  });

  test("install redirects to the app's install page", async () => {
    const github = fakeGitHub();
    const install = createInstall(github.deps);

    const response = await install.fetch(
      new Request(`${BASE}/api/auth/install`),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "https://github.com/apps/lich-test/installations/new",
    );

    const post = await install.fetch(
      new Request(`${BASE}/api/auth/install`, { method: "POST" }),
    );
    expect(post.status).toBe(405);
    expect(github.calls).toEqual([]);
  });

  test("an expired user token is refreshed once", async () => {
    const github = fakeGitHub();
    const { callback } = await signIn(github.deps);
    const session = cookieNamed(callback, "__Host-lich_session");

    // Eight hours later the token from the callback has expired.
    github.setClock(NOW + 28_800_000);
    const me = await createMe(github.deps).fetch(
      new Request(`${BASE}/api/auth/me`, { headers: { Cookie: session } }),
    );
    expect(me.status).toBe(200);
    expect(github.refreshCount()).toBe(1);
    const renewed = cookieNamed(me, "__Host-lich_session");
    expect(renewed).not.toBe(session);
    expect(me.headers.getSetCookie()[0]).toBe(
      `${renewed}; Max-Age=15897600; HttpOnly; Secure; SameSite=Lax; Path=/`,
    );

    const again = await createMe(github.deps).fetch(
      new Request(`${BASE}/api/auth/me`, { headers: { Cookie: renewed } }),
    );
    expect(again.status).toBe(200);
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(github.refreshCount()).toBe(1);
  });

  test("the webhook answers 401 for a bad signature and 204 for a good one", async () => {
    const github = fakeGitHub();
    const webhook = createWebhook(github.deps);
    const body = '{"action":"created"}';

    const bad = await webhook.fetch(
      new Request(`${BASE}/api/webhooks/github`, {
        method: "POST",
        headers: { "X-Hub-Signature-256": "sha256=" + "0".repeat(64) },
        body,
      }),
    );
    expect(bad.status).toBe(401);

    const signature =
      "sha256=" +
      createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
    const good = await webhook.fetch(
      new Request(`${BASE}/api/webhooks/github`, {
        method: "POST",
        headers: { "X-Hub-Signature-256": signature },
        body,
      }),
    );
    expect(good.status).toBe(204);
  });

  test("the app JWT is signed with the app key and gets an installation token", async () => {
    const github = fakeGitHub();
    const parsed = readEnv(env);
    const jwt = appJwt(parsed, NOW);
    const [header = "", payload = "", signature = ""] = jwt.split(".");

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    verifier.end();
    expect(verifier.verify(publicKey, signature, "base64url")).toBe(true);

    expect(Buffer.from(header, "base64url").toString("utf8")).toBe(
      '{"alg":"RS256","typ":"JWT"}',
    );
    expect(Buffer.from(payload, "base64url").toString("utf8")).toBe(
      '{"iat":1799999940,"exp":1800000540,"iss":"123456"}',
    );

    const token = await installationToken(github.deps, parsed, 42);
    expect(token).toBe("ghs_installation");
    expect(github.calls).toEqual([
      {
        method: "POST",
        url: "https://api.github.com/app/installations/42/access_tokens",
      },
    ]);
  });
});
