# Design Document

## Overview

This spec adds three serverless routes to `apps/web/api/`: `POST /api/scan` for signed-in users, `POST /api/scan-public` for anyone, and `GET /api/catalogue`. The two scan routes fetch `package-lock.json` and `package.json` as text, run the scanner's `scan()` and answer with its scan result. The catalogue route returns the afterlife catalogue index or one entry. No route runs user code, and none writes logs.

The routes follow the pattern of `api/repos.ts`. Each file exports a route factory that takes `Deps` (`fetch`, `now`, `env`) and a default export wired to the real ones. `scan()` accepts `fetch` and `now` options, so the factory passes `deps.fetch` and `new Date(deps.now())` straight through. The test can therefore answer every request, including OSV, npm and GitHub GraphQL calls made inside the scanner, from one fake fetch with no network.

## Architecture

### Module layout

| File | Status | Purpose |
| --- | --- | --- |
| `apps/web/api/scan.ts` | new | `createScan(deps)`: the signed-in scan route |
| `apps/web/api/scan-public.ts` | new | `createScanPublic(deps)`: the public scan route, with the size and rate limits |
| `apps/web/api/catalogue.ts` | new | `createCatalogue(deps)`: the catalogue route |
| `apps/web/api/_lib/afterlife.ts` | new | Reads catalogue files from the afterlife repo and builds the revival lookup |
| `apps/web/api/_lib/scan-run.ts` | new | Runs `scan()` with the shared options and maps its errors to answers |
| `apps/web/api/_lib/env.ts` | edit | Reads `AFTERLIFE_REPO` and `GITHUB_SCAN_TOKEN` |
| `apps/web/api/_lib/github.ts` | edit | Adds `githubGetRaw` for file text through the contents API |
| `apps/web/api/_lib/github-app.ts` | edit | Adds `repoInstallationToken` for one repo's installation |
| `apps/web/vercel.json` | edit | Adds `buildCommand` and `maxDuration` for the two scan routes |
| `apps/web/package.json` | edit | Adds `"@lich/scanner": "0.0.0"` |
| `apps/web/test/scan-backend.test.ts` | new | The end-to-end test for all three routes |

### Dependencies

```mermaid
graph TD
  scan[api/scan.ts] --> run[_lib/scan-run.ts]
  pub[api/scan-public.ts] --> run
  cat[api/catalogue.ts] --> aft[_lib/afterlife.ts]
  run --> aft
  run --> scanner["@lich/scanner scan()"]
  aft --> core["@lich/core validators and paths"]
  aft --> app[_lib/github-app.ts]
  aft --> gh[_lib/github.ts]
  scan --> app
  scan --> gh
  scan --> sess[_lib/session.ts]
```

The web backend uses only `scanner` and `core`, as `structure.md` allows. Nothing in `packages/` changes.

## Components and Interfaces

### `_lib/env.ts`

`Env` gains two optional fields. `readEnv` sets them only when the variable is a non-empty string, so the sign-in routes keep working without them.

```ts
export interface Env {
  // existing fields unchanged
  /** "owner/repo"; the catalogue route requires it, scans treat it as optional. */
  afterlifeRepo?: string;
  /** Optional token the public scan passes to the scanner for GitHub GraphQL. */
  scanToken?: string;
}
```

`readEnv` does not check the `owner/repo` shape. `afterlife.ts` does that when it needs the value and throws `ConfigError("AFTERLIFE_REPO must be owner/repo")`, so a bad value cannot break sign-in.

### `_lib/github.ts`: `githubGetRaw`

```ts
/** File text, or undefined when GitHub answers 404. Throws GitHubError on any other non-2xx. */
export async function githubGetRaw(deps: Deps, path: string, token: string): Promise<string | undefined>;
```

It sends `GET https://api.github.com${path}` with the headers from `githubHeaders(token)`, then replaces `Accept` with `application/vnd.github.raw+json`. The other headers are `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: lich` and `Authorization: Bearer <token>`. A fetch that throws passes its `TypeError` up unchanged.

### `_lib/github-app.ts`: `repoInstallationToken`

```ts
export async function repoInstallationToken(deps: Deps, env: Env, owner: string, repo: string): Promise<string>;
```

1. `GET https://api.github.com/repos/{owner}/{repo}/installation` through `githubGet`, with `appJwt(env, deps.now())` as the bearer token. The answer must have a positive integer `id`, or it throws `GitHubError(200)`.
2. `installationToken(deps, env, id)`, which sends `POST https://api.github.com/app/installations/{id}/access_tokens` with the same app JWT.

A 404 from step 1 reaches the caller as `GitHubError(404)`. `owner` and `repo` are passed through `encodeURIComponent` after the caller has checked them against the name rules.

### `_lib/afterlife.ts`

```ts
export function afterlifeRepo(env: Env): { owner: string; repo: string }; // throws ConfigError
export async function readCatalogueFile(deps: Deps, env: Env, path: string): Promise<unknown | undefined>;
export async function revivalLookup(deps: Deps, env: Env): Promise<RevivalLookup>;
```

`readCatalogueFile` gets a token from `repoInstallationToken` for the afterlife repo, then calls `githubGetRaw` on `/repos/{owner}/{repo}/contents/{path}`. Each `/`-separated part of `path` is passed through `encodeURIComponent`. It returns `undefined` on 404 and the parsed JSON otherwise. Text that is not JSON throws `CatalogueError`, a local error class that `catalogue.ts` maps to 502.

`revivalLookup` reads `catalogueIndexPath()` once and checks it with `validateCatalogueIndex`. It builds a `Map` from `original` to `revival` for every item with `alive: true`, and returns `(name) => ({ exists: true, name: revival })` for names in the map and `{ exists: false }` for the rest. Any failure gives a lookup that always answers `{ exists: false }`. Failures include a missing `AFTERLIFE_REPO`, a GitHub error, a missing index and an index that fails validation.

### `_lib/scan-run.ts`

```ts
export const LOCKFILE_NEXT_STEP = "commit a package-lock.json; yarn and pnpm lockfiles are not supported yet";
export const GITHUB_FAILED: ErrorBody; // same text as repos.ts
export const SERVER_ERROR: ErrorBody;  // same text as repos.ts

export async function runScan(
  deps: Deps,
  env: Env,
  input: { lockfileText: string; packageJsonText?: string; githubToken?: string },
): Promise<Response>;
```

`runScan` starts `revivalLookup(deps, env)` and awaits it before calling the scanner, so the index is read once per scan. It then calls:

```ts
scan(input.lockfileText, {
  fetch: deps.fetch,
  now: new Date(deps.now()),
  validate: true,
  revivalLookup: lookup,
  ...(input.packageJsonText === undefined ? {} : { packageJsonText: input.packageJsonText }),
  ...(input.githubToken === undefined ? {} : { githubToken: input.githubToken }),
});
```

On success it answers 200 with the scan result and `Cache-Control: no-store`. If `scan()` throws an `Error` whose message starts with `"lockfile "` or `"package.json "`, it answers 422 with that message as `error`. Any other error is thrown again, and the route's outer `catch` answers 500. A failed `validate: true` check therefore gives 500, because its message starts with `"scan result "`. The route adds the session cookie to the headers of the returned `Response` when one is needed.

### `api/scan.ts`: request flow

1. Any method other than POST gives 405 with `Allow: POST`, as in `repos.ts`.
2. `readEnv(deps.env)`, then `loadSession(request, deps, env)`. Signed out gives 401. A failed refresh gives 401 and clears the session cookie.
3. Parse the body with `request.json()`. `owner` must match `^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`. `repo` must match `^[A-Za-z0-9._-]{1,100}$` and must not be `.` or `..`. Anything else gives 400.
4. `GET https://api.github.com/repos/{owner}/{repo}` through `githubGet` with the user token. A 404 gives 404 with the install link. A 401 gives 401 and clears the cookie.
5. `repoInstallationToken(deps, env, owner, repo)`. A 404 here also gives 404 with the install link, because it means the app is not installed on that repo.
6. `githubGetRaw` on `/repos/{owner}/{repo}/contents/package-lock.json` with the installation token. With no `ref`, GitHub reads the default branch. `undefined` gives 422 with `LOCKFILE_NEXT_STEP`.
7. `githubGetRaw` on `/repos/{owner}/{repo}/contents/package.json`. `undefined` means no package.json text.
8. `runScan` with the lockfile text, the package.json text and the installation token as `githubToken`.

Any other `GitHubError`, or a `TypeError` from fetch, gives 502. When the session was refreshed, every answer after step 2 carries the new `Set-Cookie`, as `repos.ts` does.

### `api/scan-public.ts`: request flow

The factory holds `const seen = new Map<string, number[]>()`.

1. Any method other than POST gives 405 with `Allow: POST`.
2. Rate limit. The client IP is the first `x-forwarded-for` value, trimmed, or `"unknown"` when the header is absent. The route drops timestamps older than `deps.now() - 60_000` and deletes the key when none are left. If 10 remain, it answers 429 with `Retry-After` set to the whole seconds until the oldest one leaves the window, at least 1. Otherwise it records `deps.now()`.
3. `readEnv(deps.env)`.
4. Parse the body. `url` must match `^https://github\.com/([^/?#]+)/([^/?#]+?)(?:\.git)?/?$`, and both parts must pass the same name rules as `scan.ts`. Anything else gives 400.
5. `GET https://raw.githubusercontent.com/{owner}/{repo}/HEAD/package-lock.json` with only `User-Agent: lich`, no token. A 404 gives 422. Another non-2xx or a thrown fetch gives 502. If `Content-Length` is present and above 5,242,880, the route answers 413 before reading the body.
6. If the text is longer than 5,242,880 characters, answer 413.
7. `JSON.parse` the text. A parse failure gives 422 with `"lockfile is not valid JSON"`, the scanner's own message. Count the keys of `packages`, minus `""`. Over 3,000 gives 413.
8. `GET https://raw.githubusercontent.com/{owner}/{repo}/HEAD/package.json`. A 404 means no package.json text.
9. `runScan` with `githubToken: env.scanToken` when it is set.

### `api/catalogue.ts`: request flow

1. Any method other than GET gives 405 with `Allow: GET`.
2. `readEnv(deps.env)` and `afterlifeRepo(env)`. A `ConfigError` gives 500.
3. With no `package` query value, read `catalogueIndexPath()`. A missing file gives `{ "formatVersion": 1, "items": [] }`.
4. With `?package=<name>`, call `catalogueEntryPath(name)`. An `InvalidNameError` from core gives 400. A missing file gives 404.
5. Check the file with `validateCatalogueIndex` or `validateCatalogueEntry`. A failed check gives 502.
6. Answer 200 with the JSON and `Cache-Control: public, s-maxage=300`.

GitHub errors, a thrown fetch and `CatalogueError` give 502. The route never reads a session.

## Data Models

The routes add no new formats. They use these existing ones:

- **Request bodies**: `{ owner: string, repo: string }` for `/api/scan` and `{ url: string }` for `/api/scan-public`.
- **200 answers**: core's `ScanResult` for both scan routes, and core's `CatalogueIndex` or `CatalogueEntry` for the catalogue route.
- **Error answers**: the existing `ErrorBody` `{ error, nextStep }` from `_lib/http.ts`, sent with `errorResponse`. A 405 answer has an empty body, as in `health.ts` and `repos.ts`.

## Error Handling

`<install link>` is `https://github.com/apps/<GITHUB_APP_SLUG>/installations/new`.

| Route | Status | `error` | `nextStep` |
| --- | --- | --- | --- |
| all | 405 | (empty body, `Allow` header) | (none) |
| scan | 401 | You are not signed in. | Sign in with GitHub at /api/auth/login. |
| scan | 401 | Your GitHub sign-in has ended. (cookie cleared) | Sign in again at /api/auth/login. |
| scan | 400 | The request body must be JSON with a GitHub owner and repo name. | Send `{ "owner": "...", "repo": "..." }`. |
| scan | 404 | Lich cannot see this repo. | Install the Lich GitHub App on it: `<install link>` |
| scan | 422 | package-lock.json was not found in this repo. | commit a package-lock.json; yarn and pnpm lockfiles are not supported yet |
| scan-public | 400 | The url must be a GitHub repo address, such as https://github.com/owner/repo. | Check the address and try again. |
| scan-public | 422 | package-lock.json was not found, or the repo is not public. | commit a package-lock.json; yarn and pnpm lockfiles are not supported yet |
| scan-public | 413 | The lockfile is larger than 5 MB. | Run npx lich-cli scan in the project instead. |
| scan-public | 413 | The lockfile has more than 3,000 packages. | Run npx lich-cli scan in the project instead. |
| scan-public | 429 | Too many scans from this address. (`Retry-After` set) | Wait a minute, then try again. |
| both scans | 422 | the scanner's message, for example "lockfile version 4 is not supported" | Fix the file in the repo, then scan again. |
| catalogue | 400 | That is not a valid npm package name. | Check the name in the package query. |
| catalogue | 404 | There is no catalogue entry for this package. | See /api/catalogue for every revival. |
| catalogue | 502 | The afterlife catalogue could not be read. | Try again in a few minutes. |
| both scans | 502 | GitHub did not answer as expected. | Try again in a few minutes. |
| all | 500 | The server is not set up correctly. | Try again later. |

Error bodies never contain a token, a GitHub response body or a value read from the environment.

## Environment variables

| Variable | Used by | Required |
| --- | --- | --- |
| `AFTERLIFE_REPO` | catalogue (required), both scans (for the revival lookup) | Required for the catalogue route; without it scans report no revivals |
| `GITHUB_SCAN_TOKEN` | scan-public | Optional; without it the scanner skips the repo-host source |
| existing GitHub App and cookie variables | all three routes | As today, through `readEnv` |

`apps/web/.env.example` gains the two new names with empty values and a one-line comment each.

## Deployment

The web package is named `@lich/web`. Vercel runs commands from `apps/web`, which is why the existing `installCommand` is `cd ../.. && npm ci`. The build command follows the same pattern:

```json
"buildCommand": "cd ../.. && npm run build --workspace @lich/core && npm run build --workspace @lich/scanner && npm run build --workspace @lich/web"
```

The functions resolve `@lich/scanner` and `@lich/core` through the `default` export condition, which points at `dist/`, so both packages must be built before Vercel bundles the functions. The web build still writes `apps/web/dist`, which is where the Vite preset looks.

Two keys are added under `functions`, next to the existing `api/**/*.ts` key, which stays as it is:

```json
"api/scan.ts": { "maxDuration": 300 },
"api/scan-public.ts": { "maxDuration": 300 }
```

300 seconds is the Hobby plan's maximum duration with fluid compute ([Vercel Functions limits](https://vercel.com/docs/functions/limitations)). Vercel's `vercel.json` docs show a specific path and a wider glob side by side under `functions`, so the overlap with `api/**/*.ts` is allowed. The same limits page caps a response body at 4.5 MB. A scan result for 3,000 packages lists only dead ones, so it stays well under that.

## Testing Strategy

There is one end-to-end test file, `apps/web/test/scan-backend.test.ts`, which the root `vitest.config.ts` already includes. It has no unit tests and no property tests.

**Fixed inputs.**

- `NOW = Date.parse("2026-11-28T00:00:00.000Z")`, the `now` saved in `packages/scanner/test/fixtures/responses.json`. Every factory gets `now: () => NOW`, so `scan()` receives the same date the responses were saved with.
- An app key pair is made with `generateKeyPairSync("rsa", { modulusLength: 2048, ... })`, as in `sign-in.test.ts`. The private key goes into `GITHUB_APP_PRIVATE_KEY` with literal `\n`.
- The env object is the sign-in test's, plus `AFTERLIFE_REPO: "lich-test/afterlife"`.
- The lockfile is read from `fixtures/scan-project/v3/package-lock.json`.
- `PACKAGE_JSON` is a string in the test file. It lists the same five dependencies as the lockfile root (`ansi-regex`, `devtools-detect`, `is-number`, `url-regex`, `uuid`), so the scanner makes the same OSV, npm and GraphQL requests as the saved run.
- `INDEX` is a fixed catalogue index in the test file, with one item for `url-regex` (`revival: "@lich-afterlife/url-regex"`, `alive: true`).
- The session cookie is `sealSession({ token: "ghu_test", login: "octocat", avatarUrl: "..." }, cookieKey(env.COOKIE_SECRET))`. It has no `expiresAt`, so no refresh call happens.

**Fake fetch.** It reads the method and URL, and the body when it is a string. It looks up `"METHOD URL"` (plus `"\n" + body` when there is one) first in the saved scanner responses, then in a local table of fixed answers. An unknown key is pushed to `unknownRequests` and rejected, and each test checks that `unknownRequests` is empty. The local table holds:

| Key | Answer |
| --- | --- |
| `GET https://api.github.com/repos/octocat/app` | 200 `{ "full_name": "octocat/app" }` |
| `GET https://api.github.com/repos/octocat/hidden` | 404 |
| `GET https://api.github.com/repos/octocat/app/installation` (and `octocat/empty`) | 200 `{ "id": 42 }` |
| `POST https://api.github.com/app/installations/42/access_tokens` | 200 `{ "token": "ghs_repo" }` |
| `GET https://api.github.com/repos/octocat/app/contents/package-lock.json` | 200, v3 lockfile text |
| `GET https://api.github.com/repos/octocat/app/contents/package.json` | 200, `PACKAGE_JSON` |
| `GET https://api.github.com/repos/octocat/empty/contents/package-lock.json` | 404 |
| `GET https://api.github.com/repos/lich-test/afterlife/installation` | 200 `{ "id": 7 }` |
| `POST https://api.github.com/app/installations/7/access_tokens` | 200 `{ "token": "ghs_afterlife" }` |
| `GET https://api.github.com/repos/lich-test/afterlife/contents/catalogue/index.json` | 200 `INDEX`, or 404 in the empty-index case |
| `GET https://raw.githubusercontent.com/octocat/app/HEAD/package-lock.json` | 200, v3 lockfile text |
| `GET https://raw.githubusercontent.com/octocat/app/HEAD/package.json` | 200, `PACKAGE_JSON` |
| `GET https://raw.githubusercontent.com/octocat/empty/HEAD/package-lock.json` | 404 |
| `GET https://raw.githubusercontent.com/octocat/huge/HEAD/package-lock.json` | 200, `"x".repeat(5_242_881)` |

**Cases.** Each case builds a real `Request` and calls the factory's `fetch`. Answers are compared with plain fixed values.

- Signed-in scan of `octocat/app` gives 200 and `Cache-Control: no-store`. `validateScanResult(body).valid` is `true`. The `dead` entry named `url-regex` has `versions` `["5.0.0"]`, `recommended.fix` `"revive"` and `revival` `{ exists: true, name: "@lich-afterlife/url-regex" }`.
- Scan with no cookie gives 401. Scan of `octocat/hidden` gives 404 and a `nextStep` with the install link. Scan of `octocat/empty` gives 422 with `LOCKFILE_NEXT_STEP`.
- Public scan of `https://github.com/octocat/app` gives 200 with a valid scan result. `https://gitlab.com/a/b` gives 400. `octocat/empty` gives 422. `octocat/huge` gives 413.
- Catalogue gives 200, `Cache-Control: public, s-maxage=300` and a body equal to `INDEX`. With the index answering 404, it gives 200 and `{ formatVersion: 1, items: [] }`.

Between tasks, checks are the root `typecheck`, `lint` and `build` scripts. The test runs with the root `test` script at the milestone.

## Decisions

1. The archive date is shown as "last push". The data is unchanged and the page labels it "archived, last push <date>", so nothing in this spec changes.
2. There is no scan cache. Every scan is fresh, and only the catalogue route is cached (`public, s-maxage=300`), because catalogue data is public and the same for everyone.
3. Only `package-lock.json` is supported, with a clear 422, because the scanner parses only npm lockfiles.
4. Scanner lockfile errors are plain `Error`s. Messages starting `"lockfile "` or `"package.json "` map to 422 with the message, so the scanner stays unchanged.
5. `package.json` is optional, and a 404 means scan without it, because the scanner can take direct names from the lockfile root.
6. Public limits: 5 MB is checked on the raw text length before parsing. The package count is the keys of `packages` minus `""`, and over 3,000 gives 413. Both keep one public scan inside the time limit.
7. The rate limit is a `Map<ip, timestamps[]>` inside the factory, keyed by the first `x-forwarded-for` value, with a 60 s window, a cap of 10 and a 429 with `Retry-After`. It is best effort and needs no storage, since there is no database.
8. The Vercel `buildCommand` builds `@lich/core` and `@lich/scanner` before the web build, and both scan routes get `maxDuration` 300, because the functions import the built `dist/` and 300 s is the Hobby maximum.
9. Catalogue reads go through the app installation on `AFTERLIFE_REPO` with the raw media type. A missing index gives an empty index, a failed check gives 502 and a missing entry for `?package=` gives 404. This works for a private afterlife repo too and keeps the JSON body limits out of the way.
10. The revival lookup reads the index once per scan, and any failure means no revivals, because a missing revival marker must never fail a scan.
11. The test `package.json` is defined inline in the test file and fixtures are not edited. The inline text lists the same dependencies as the lockfile root, so the saved scanner responses still match.
12. Raw file reads are a new `githubGetRaw` in `_lib/github.ts`, and the repo installation lookup is a new `repoInstallationToken` in `_lib/github-app.ts`, because scan and catalogue both need them next to the helpers they build on.
13. Only index items with `alive: true` count as an existing revival, because a revival counts as alive only while enough souls pass, and the scan should not suggest one that fails.
14. A 404 from `/repos/{owner}/{repo}/installation` also answers 404 with the install link, because the user can see the repo but the app is not installed on it.
15. The installation token is not narrowed to one repo, because the existing `installationToken` helper sends no body and stays unchanged. The token still has only the app's granted permissions.
16. The public route also answers 413 when `Content-Length` is over 5 MB, so an oversized file is not read into memory first.
17. A missing `x-forwarded-for` header shares the key `"unknown"`, because Vercel always sets the header and a local run needs no limit per client.
18. A public request counts towards the rate limit once it passes the rate check, including requests that later fail with 400 or 422, so bad requests cannot be used to probe without limit.
19. An index that is not JSON, or a missing `AFTERLIFE_REPO`, during a catalogue request gives 502 and 500 respectively, because the first is the afterlife repo failing and the second is server setup.
20. Route-level GitHub reads add no extra timeout, to match the existing helpers. The scanner keeps its own 10 s timeout per request and the 300 s limit bounds the rest.
21. The catalogue fixture index is defined inline in the test file, because there is no catalogue fixture in `fixtures/` and fixtures are not edited.

## Changes outside this spec's own files

- `apps/web/vercel.json` is shared with Pratham. The edit adds `buildCommand` and two `functions` keys. It leaves `framework`, `installCommand`, the `api/**/*.ts` key and the rewrites unchanged.
- `apps/web/package.json` is shared with Pratham. The edit adds one dependency line, `"@lich/scanner": "0.0.0"`, and changes no script.
- `apps/web/api/_lib/github.ts` and `_lib/github-app.ts` gain one export each. The existing exports and their behaviour stay unchanged. These files came from the sign-in spec on this team member's side.
- `apps/web/.env.example` gains two variable names.
- No change to `packages/scanner`, `packages/core`, core formats, `fixtures/` or the front-end source in `apps/web/src`.
- The root `package-lock.json` changes when `npm install` records the new workspace dependency.
