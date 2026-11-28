# Design Document

## Overview

Sign-in with GitHub is a set of backend routes under apps/web/api. Each route is built by a factory that takes its fetch, clock and environment, so the end-to-end test can drive it with a fake GitHub. Shared code lives in apps/web/api/_lib. Vercel does not turn files in folders that start with an underscore into routes, so _lib holds helpers only. Cryptography uses node:crypto and no dependency is added.

## Architecture

### File layout

```
apps/web/
  .env.example              variable names, no values
  api/
    _lib/
      env.ts                readEnv(source) -> Env
      http.ts               errorResponse, methodNotAllowed, redirect, cookie helpers
      session.ts            seal/open session, state cookie, refresh
      github.ts             GitHub REST client with paging
      github-app.ts         app JWT and installation token
    auth/
      login.ts              GET  /api/auth/login
      callback.ts           GET  /api/auth/callback
      me.ts                 GET  /api/auth/me
      logout.ts             POST /api/auth/logout
    repos.ts                GET  /api/repos
    webhooks/github.ts      POST /api/webhooks/github
  test/sign-in.test.ts      the single end-to-end test file
```

Imports between these files use the `.js` suffix because the project resolves modules with nodenext. The tsconfig sets noUncheckedIndexedAccess, so indexed reads (headers, query values, array items, split results) must be checked for undefined.

### Route factory shape

Each route keeps the style of health.ts: a default export object with `fetch(request)`. The factory is a named export.

```ts
export interface Deps {
  fetch: typeof globalThis.fetch;
  now: () => number;                       // milliseconds, like Date.now
  env: Record<string, string | undefined>; // read on every request
}

export function createLogin(deps: Deps): { fetch(request: Request): Promise<Response> };

export default createLogin({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
```

The same pattern gives createCallback, createMe, createLogout, createRepos and createWebhook. Inside `fetch`, a route checks the method first (405 with Allow), then calls `readEnv(deps.env)` inside a try block. A config error becomes a 500 with a generic Error_Body; the variable name goes only into the thrown error message, which is not sent to the client.

## Components and Interfaces

### _lib/env.ts

```ts
export interface Env {
  appId: string; appSlug: string; appPrivateKey: string;
  clientId: string; clientSecret: string; webhookSecret: string;
  cookieSecret: string; baseUrl: string; // origin, no trailing slash
}
export class ConfigError extends Error {}
export function readEnv(source: Record<string, string | undefined>): Env;
```

readEnv throws ConfigError with messages like `Missing GITHUB_CLIENT_ID` or `COOKIE_SECRET must be at least 32 characters`, never the value. PUBLIC_BASE_URL is parsed with `new URL`; it must have protocol https (or http when the hostname is localhost or 127.0.0.1), pathname `/`, and no search or hash. The stored value is `url.origin`.

### _lib/http.ts

```ts
export interface ErrorBody { error: string; nextStep: string }
export function errorResponse(status: number, body: ErrorBody, headers?: HeadersInit): Response;
export function methodNotAllowed(allow: "GET" | "POST"): Response;
export function redirect(location: string, cookies: string[]): Response; // 302
export function serialiseCookie(name: string, value: string, maxAge?: number): string;
export function clearCookie(name: string): string;  // empty value, Max-Age=0
export function readCookie(request: Request, name: string): string | undefined;
```

serialiseCookie always adds `HttpOnly; Secure; SameSite=Lax; Path=/`. Several cookies go out as separate Set-Cookie headers through `headers.append`. redirect targets are either the fixed GitHub authorise address or the fixed path `/repos`; no route reads a redirect target from the request.

### _lib/session.ts

Cookie names: `__Host-lich_session` and `__Host-lich_state`.

```ts
export interface Session {
  token: string;
  expiresAt?: number;      // ms since epoch; absent when GitHub sent no expires_in
  refreshToken?: string;
  login: string;
  avatarUrl: string;
}
export function cookieKey(secret: string): Buffer;
export function sealSession(session: Session, key: Buffer): string;
export function openSession(value: string, key: Buffer): Session | undefined;
export function newState(): string;   // randomBytes(32) as base64url
export function sessionFromTokens(t: TokenAnswer, user: { login: string; avatar_url: string }, now: number): Session;
export async function loadSession(request: Request, deps: Deps, env: Env):
  Promise<{ session: Session; setCookie?: string } | { signedOut: true } | { refreshFailed: true }>;
```

Encoding: the key is `hkdfSync("sha256", COOKIE_SECRET, "", "lich session cookie v1", 32)`. sealSession takes a fresh 12-byte IV, encrypts `JSON.stringify(session)` with `aes-256-gcm`, and writes `base64url(iv || ciphertext || tag)` with a 16-byte tag. openSession reverses this and returns undefined on any failure (bad base64url, too short, tag mismatch, bad JSON, missing login or token). An undefined result counts as signed out.

Session Max-Age is `refresh_token_expires_in` when GitHub sends it. Without it the cookie has no Max-Age and lasts until the browser closes.

Refresh flow inside loadSession:

1. Read and open the session cookie. Missing or invalid gives `signedOut`.
2. If `expiresAt` or `refreshToken` is absent, return the session unchanged (no refresh).
3. If `now() < expiresAt - 60_000`, return the session unchanged.
4. Otherwise POST once to `https://github.com/login/oauth/access_token` with `grant_type=refresh_token`, the refresh token, client ID and secret, and `Accept: application/json`. There is no retry, so a request refreshes at most once.
5. On a non-200 answer, a body with `error`, or a fetch throw, return `refreshFailed`. The route clears the session cookie and answers 401 with nextStep telling the user to sign in again at /api/auth/login.
6. On success, build a new Session (keeping login and avatar) and return it with the new Set-Cookie value.

### _lib/github.ts

```ts
export class GitHubError extends Error { constructor(readonly status: number) }
export function githubHeaders(token: string): Headers;
export async function githubGet<T>(deps: Deps, path: string, token: string): Promise<T>;
export async function githubGetPages<T>(deps: Deps, path: string, token: string,
  pick: (page: unknown) => T[]): Promise<T[]>;
export async function exchangeCode(deps: Deps, env: Env, code: string): Promise<TokenAnswer>;
```

Every API call sends `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: lich` and `Authorization: Bearer <token>`. githubGetPages adds `per_page=100`, then reads the Link header for `rel="next"`. It follows the next address only when `new URL(next).origin === "https://api.github.com"`, and stops after 10 pages. A non-2xx answer throws GitHubError with the status. The token never appears in a URL.

exchangeCode POSTs form fields client_id, client_secret, code and redirect_uri to `https://github.com/login/oauth/access_token` with `Accept: application/json`. GitHub can answer 200 with an `error` field, so both a non-200 status and an `error` field throw GitHubError.

### _lib/github-app.ts

```ts
export function appJwt(env: Env, nowMs: number): string;
export async function installationToken(deps: Deps, env: Env, installationId: number): Promise<string>;
```

appJwt replaces each literal `\n` in GITHUB_APP_PRIVATE_KEY with a newline, then calls `createPrivateKey(pem)`, which reads both PKCS#1 (`BEGIN RSA PRIVATE KEY`) and PKCS#8. The header is `{"alg":"RS256","typ":"JWT"}`. The payload is `{ iat, exp, iss }` with `iat = floor(now / 1000) - 60`, `exp = iat + 600` and `iss = GITHUB_APP_ID`. The signature is `createSign("RSA-SHA256")` over `base64url(header).base64url(payload)`. installationToken POSTs to `https://api.github.com/app/installations/{id}/access_tokens` with the JWT as Bearer and the standard GitHub headers, and returns `token` from the JSON answer. No route calls it yet; F4 and F5 will.

### Routes

**login (GET).** Make a state, set the state cookie with Max-Age 600, and redirect 302 to `https://github.com/login/oauth/authorize?client_id=…&redirect_uri=<base>/api/auth/callback&state=…`.

**callback (GET).** Every answer clears the state cookie. If the query has `error`, or `code` is missing, or `state` is missing or differs from the state cookie (compared with timingSafeEqual after a length check), answer 400. Otherwise exchange the code, then GET `/user`. Any GitHub failure answers 502. On success set the session cookie and redirect 302 to `/repos`.

**me (GET).** loadSession. Signed out answers 401. Refresh failure answers 401 with the sign-in-again step and clears the cookie. Otherwise answer 200 `{ login, avatarUrl }` with no GitHub call except a refresh when one is due, and pass on any new Set-Cookie.

**logout (POST).** If the Origin header equals `env.baseUrl` exactly, clear the session cookie and answer 204. Otherwise answer 403 and send no Set-Cookie.

**repos (GET).** loadSession as in me. Then page GET `/user/installations` (picking `installations`) and, for each installation, page GET `/user/installations/{id}/repositories` (picking `repositories`). Answer 200:

```ts
interface ReposAnswer {
  repos: { owner: string; name: string; fullName: string; private: boolean;
           defaultBranch: string; installationId: number }[];
  installUrl: string; // https://github.com/apps/{GITHUB_APP_SLUG}/installations/new
}
```

installUrl is present even when repos is empty. A GitHubError with status 401 clears the session cookie and answers 401 with the sign-in-again step. Any other GitHub failure answers 502.

**webhooks/github (POST).** Read the raw body with `request.text()`. Compute `"sha256=" + hex(HMAC-SHA256(GITHUB_WEBHOOK_SECRET, body))` and compare it with X-Hub-Signature-256 using timingSafeEqual after a length check. Missing or mismatched answers 401. A match answers 204 for any event name, including installation, installation_repositories and ping. Nothing is stored or logged.

## Data Models

TokenAnswer is the parsed JSON from the access-token endpoint:

```ts
interface TokenAnswer {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}
```

Session is defined above. Fields that GitHub omits stay absent in the session rather than being set to zero.

## Error Handling

| Case | Status | Cookies |
|---|---|---|
| Wrong method | 405, Allow header | none |
| Config invalid or missing | 500, generic body | none |
| Callback: error param, no code, bad state | 400 | clear state |
| Callback: code exchange or /user fails | 502 | clear state |
| No valid session (me, repos) | 401 | none |
| Refresh fails, or GitHub 401 in repos | 401, sign in again | clear session |
| Other GitHub failure in repos | 502 | none |
| Logout with missing or wrong Origin | 403 | none |
| Webhook signature missing or wrong | 401 | none |

Every error body is `{ error, nextStep }` with short fixed text. Messages never include tokens, secrets, codes or GitHub response bodies. Unexpected throws are caught at the top of each route and answer 500 with the generic body.

## Testing Strategy

There is one end-to-end test file, apps/web/test/sign-in.test.ts, written after the routes. It builds each route with its factory, a fixed `now`, a test env object and a fake fetch. The fake fetch matches on method and URL and serves fixed JSON answers for the token endpoint, `/user`, `/user/installations`, `/user/installations/{id}/repositories` (with one Link next page) and `/app/installations/{id}/access_tokens`. It also records calls so the test can count refreshes. Requests are real `Request` objects. Cookies are carried between steps by reading Set-Cookie from one answer and sending a Cookie header on the next.

The file covers these cases:

1. Login, callback, me, repos, logout, then me answering 401.
2. A callback with a wrong state answers 400 and sets no session cookie.
3. An expired user token is refreshed exactly once.
4. The webhook answers 401 for a bad signature and 204 for a good one.
5. The app JWT and installation-token call, using a PKCS#1 key pair from `generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" } })`, with the PEM stored using literal `\n`. The test verifies the signature with the public key and checks the decoded claims.

Expected values are fixed literals written in the test, such as `{ login: "octocat", avatarUrl: "https://avatars.example/octocat" }`. The test does not compute expected values with a general deep-equality helper used as an oracle. There are no property-based or unit tests for this feature.

## Decisions

- Sign-in works only on the production address set by PUBLIC_BASE_URL (review item 1, accepted), because GitHub allows a fixed callback address and preview builds have changing hosts.
- Read-only install is left to F5 (review item 2), because this feature only needs the user flow and the app token helper.
- The me route was added (review item 3), so the front end can show who is signed in without its own GitHub call.
- No new dependencies and node:crypto only, because AES-GCM, HKDF, HMAC and RS256 are all built in.
- The cookie key comes from HKDF over COOKIE_SECRET and the secret must be at least 32 characters, so a short or reused secret cannot weaken the cookie key.
- Cookie names use the __Host- prefix, so the browser rejects them unless they are Secure, on Path=/ and have no Domain.
- The state cookie lasts 10 minutes and is cleared on every callback answer, so a state value is used once whatever the outcome.
- The avatar URL is kept in the session, so me answers without calling GitHub.
- Session Max-Age equals refresh_token_expires_in, so the cookie lives as long as the token that can renew it.
- Refresh happens within 60 seconds of expiry and at most once per request; a failure clears the cookie and answers 401 with a sign-in-again step, so a dead session never loops.
- No expires_in means no refresh, because a token without expiry has no refresh token to use.
- The environment is read on every request, so tests can change it and a fixed config error is not cached.
- A missing variable is named in the thrown error but the response is a generic 500, so logs help the maintainer and clients learn nothing about the setup.
- Unknown methods answer 405 with Allow, matching health.ts.
- Callback input problems answer 400 and GitHub failures answer 502, so the status shows whether the client or GitHub was at fault.
- Logout needs an exact Origin match, a missing Origin answers 403 and success answers 204, which blocks cross-site logout without a CSRF token.
- PUBLIC_BASE_URL must be an https origin with no path, with http allowed only for localhost, so cookies marked Secure and the callback address always line up.
- Repos always returns `{ repos, installUrl }`, so the front end can offer the install link even when the list is empty.
- Paging follows Link next only on api.github.com and stops at 10 pages, so a bad Link header cannot send the user token elsewhere or loop.
- The webhook reads the raw body with request.text(), answers 401 for a bad signature and 204 for every signed event, because the signature covers the exact bytes and nothing is stored yet.
- Literal `\n` in the private key becomes a newline, because hosting dashboards often store multi-line keys on one line.
- The JWT test uses a PKCS#1 key pair from generateKeyPairSync, because GitHub issues PKCS#1 keys and the test must not ship a real key.

## Notes

- The brief refers to a testing steering file (testing.md). It is not in the repo, so this design follows the testing approach stated in the brief.
- vercel.json matches `api/**/*.ts` for function settings; files under api/_lib still do not become routes because of the underscore prefix.
