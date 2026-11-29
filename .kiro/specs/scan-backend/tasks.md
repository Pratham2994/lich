# Implementation Plan: Scan backend

## Overview

Build three routes under apps/web/api: `POST /api/scan`, `POST /api/scan-public` and `GET /api/catalogue`. Task 1 adds config and the small GitHub helpers. Task 2 adds the two shared readers. Tasks 3, 4 and 5 each own one route and can run in parallel. Task 6 writes the one end-to-end test file and runs the full checks.

Every route copies the pattern of `api/repos.ts`: a factory `createX(deps: Deps)` that returns `{ fetch(request) }`, and a default export wired to `globalThis.fetch`, `Date.now` and `process.env`. Errors go out through `errorResponse(status, { error, nextStep })` from `_lib/http.ts`, and 405 through `methodNotAllowed`. No route writes logs. No error body may hold a token, a GitHub response body or a value read from the environment. A fetch that throws a `TypeError` counts as GitHub failing.

Package checks, for apps/web only:

- `npx tsc -b apps/web/tsconfig.json`
- `npx eslint apps/web`
- `npm run build --workspace @lich/web`

The root checks are `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. They run in task 6.2, and a second time only if a fix is needed. Run `npm test` once per attempt and never in a loop. A test that only times out is machine load, not a bug.

Each top-level task ends with a commit and `git push -u origin p2/scan-backend`. Stage only the files that task owns, plus this file with the task ticked. The commit subject is short, imperative and under about 60 characters, with no AI credit or co-author trailer. Stay on the current branch and open no pull request.

Do not change packages/scanner, packages/core, apps/web/src or fixtures/. Write no probe scripts in the repo. If a choice cannot be settled from the docs, try it in a scratch project outside the repo and never commit it.

## Tasks

- [x] 1. Config, deployment and GitHub helpers
  - [x] 1.1 Read the two new variables
    - Owns apps/web/api/_lib/env.ts and apps/web/.env.example
    - Add to `Env`: `afterlifeRepo?: string` (from `AFTERLIFE_REPO`, "owner/repo") and `scanToken?: string` (from `GITHUB_SCAN_TOKEN`)
    - `readEnv` sets each field only when the variable is a non-empty string, and never throws for them, so sign-in keeps working without them. It does not check the owner/repo shape
    - `.env.example` gains `AFTERLIFE_REPO=` and `GITHUB_SCAN_TOKEN=`, each under a one-line comment (for example "The afterlife repo as owner/repo." and "Optional token for public scans to read GitHub repo data.")
    - _Requirements: 1.2_
  - [x] 1.2 Add the scanner dependency and Vercel settings
    - Owns apps/web/package.json, apps/web/vercel.json and the root package-lock.json
    - package.json: add only `"@lich/scanner": "0.0.0"` to `dependencies`, in alphabetical order after `@lich/core`. Change no script
    - Run `npm install` from the repo root so the lockfile records the dependency
    - vercel.json: add `"buildCommand": "cd ../.. && npm run build --workspace @lich/core && npm run build --workspace @lich/scanner && npm run build --workspace @lich/web"`
    - Under `functions`, keep the `api/**/*.ts` key as it is and add `"api/scan.ts": { "maxDuration": 300 }` and `"api/scan-public.ts": { "maxDuration": 300 }`
    - Leave `framework`, `installCommand` and `rewrites` unchanged
    - _Requirements: 6.1, 6.2, 6.3_
  - [x] 1.3 Add `githubGetRaw`
    - Owns apps/web/api/_lib/github.ts
    - `export async function githubGetRaw(deps: Deps, path: string, token: string): Promise<string | undefined>`
    - Sends `GET https://api.github.com${path}` with `githubHeaders(token)`, then sets `Accept` to `application/vnd.github.raw+json`
    - Returns the body text on 2xx, `undefined` on 404, and throws `GitHubError(status)` on any other status. A thrown fetch error passes up unchanged
    - Existing exports stay as they are
    - _Requirements: 2.8_
  - [x] 1.4 Add `repoInstallationToken`
    - Owns apps/web/api/_lib/github-app.ts
    - `export async function repoInstallationToken(deps: Deps, env: Env, owner: string, repo: string): Promise<string>`
    - Step 1: `githubGet(deps, "/repos/{owner}/{repo}/installation", appJwt(env, deps.now()))`, with both names through `encodeURIComponent`. The answer must have a positive safe integer `id`, or it throws `GitHubError(200)`. A 404 reaches the caller as `GitHubError(404)`
    - Step 2: return `installationToken(deps, env, id)`
    - Uses only the existing `githubGet`, `appJwt` and `installationToken`, so it does not wait for 1.3. Existing exports stay as they are
    - _Requirements: 2.7, 4.1_
  - [x] 1.5 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add scan config and GitHub raw file helpers", and push

- [x] 2. Shared afterlife reader and scan runner
  - [x] 2.1 Write the afterlife reader
    - Owns apps/web/api/_lib/afterlife.ts
    - `afterlifeRepo(env)` returns `{ owner, repo }` from `env.afterlifeRepo`. A missing value or one that is not exactly two non-empty parts split by `/` throws `ConfigError("AFTERLIFE_REPO must be owner/repo")`
    - `export class CatalogueError extends Error` with name `"CatalogueError"`
    - `readCatalogueFile(deps, env, path): Promise<unknown | undefined>`: gets a token with `repoInstallationToken` for the afterlife repo, then `githubGetRaw` on `/repos/{owner}/{repo}/contents/{path}`, with each `/`-separated part of `path` through `encodeURIComponent`. Returns `undefined` on 404 and the parsed JSON otherwise. Text that is not JSON throws `CatalogueError`
    - `revivalLookup(deps, env): Promise<RevivalLookup>` (type from `@lich/scanner`): reads `catalogueIndexPath()` from `@lich/core` once and checks it with `validateCatalogueIndex`. Builds a `Map` from `original` to `revival` for items with `alive: true`. Answers `{ exists: true, name: revival }` for names in the map and `{ exists: false }` otherwise
    - Any failure in `revivalLookup` (missing `AFTERLIFE_REPO`, GitHub error, thrown fetch, missing index, failed check, bad JSON) gives a lookup that always answers `{ exists: false }`. It never throws
    - _Requirements: 4.1, 5.1, 5.2_
  - [x] 2.2 Write the scan runner
    - Owns apps/web/api/_lib/scan-run.ts
    - Exports `LOCKFILE_NEXT_STEP = "commit a package-lock.json; yarn and pnpm lockfiles are not supported yet"`
    - Exports `SERVER_ERROR` (`"The server is not set up correctly."`, `"Try again later."`), `GITHUB_FAILED` (`"GitHub did not answer as expected."`, `"Try again in a few minutes."`), and the name rules: `OWNER_RULE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/`, `REPO_RULE = /^[A-Za-z0-9._-]{1,100}$/` and `validRepoName(owner, repo)`, which also rejects a repo of `.` or `..`
    - `runScan(deps, env, { lockfileText, packageJsonText?, githubToken? }): Promise<Response>` awaits `revivalLookup(deps, env)` first, then calls `scan(lockfileText, { fetch: deps.fetch, now: new Date(deps.now()), validate: true, revivalLookup: lookup })`, adding `packageJsonText` and `githubToken` only when defined
    - Success: 200 with the scan result as JSON and `Cache-Control: no-store`, in a mutable `Headers` so the caller can append `Set-Cookie`
    - A thrown `Error` whose message starts with `"lockfile "` or `"package.json "` gives 422 with `{ error: message, nextStep: "Fix the file in the repo, then scan again." }`. Any other error is thrown again for the route's outer catch (500). A failed `validate: true` check therefore gives 500
    - _Requirements: 1.5, 1.6, 1.8, 2.11, 3.9, 5.1_
  - [x] 2.3 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add afterlife reader and shared scan runner", and push

- [x] 3. Catalogue route
  - [x] 3.1 Write `api/catalogue.ts`
    - Owns apps/web/api/catalogue.ts
    - Exports `createCatalogue(deps)` and the wired default export. Never reads a session
    - Any method other than GET gives `methodNotAllowed("GET")`
    - `readEnv(deps.env)` and `afterlifeRepo(env)`. A `ConfigError` gives 500 with `SERVER_ERROR`
    - No `package` query value: read `catalogueIndexPath()` with `readCatalogueFile`. A missing file gives `{ "formatVersion": 1, "items": [] }`. Otherwise check with `validateCatalogueIndex`
    - `?package=<name>`: call `catalogueEntryPath(name)`. Core's `InvalidNameError` gives 400 `{ "That is not a valid npm package name.", "Check the name in the package query." }`. A missing file gives 404 `{ "There is no catalogue entry for this package.", "See /api/catalogue for every revival." }`. Otherwise check with `validateCatalogueEntry`
    - A failed check, a `GitHubError`, a thrown fetch or a `CatalogueError` gives 502 `{ "The afterlife catalogue could not be read.", "Try again in a few minutes." }`
    - Success: 200 with the JSON and `Cache-Control: public, s-maxage=300`
    - Any other error gives 500 with `SERVER_ERROR`
    - _Requirements: 1.1, 1.3, 1.7, 1.8, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_
  - [x] 3.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add the afterlife catalogue route", and push

- [x] 4. Signed-in scan route
  - [x] 4.1 Write `api/scan.ts`
    - Owns apps/web/api/scan.ts
    - Exports `createScan(deps)` and the wired default export
    - Any method other than POST gives `methodNotAllowed("POST")`
    - `readEnv`, then `loadSession`. Signed out gives 401 `{ "You are not signed in.", "Sign in with GitHub at /api/auth/login." }`. A failed refresh gives 401 `{ "Your GitHub sign-in has ended.", "Sign in again at /api/auth/login." }` with `Set-Cookie: clearCookie(SESSION_COOKIE)`
    - Body from `request.json()`. A parse failure, or `owner` and `repo` that are not strings passing `validRepoName`, gives 400 `{ "The request body must be JSON with a GitHub owner and repo name.", 'Send { "owner": "...", "repo": "..." }.' }`
    - `githubGet` on `/repos/{owner}/{repo}` with the user token. 404 gives 404 `{ "Lich cannot see this repo.", "Install the Lich GitHub App on it: https://github.com/apps/<slug>/installations/new" }`, with the slug through `encodeURIComponent`. 401 gives the "sign-in has ended" 401 and clears the cookie
    - `repoInstallationToken(deps, env, owner, repo)`. A 404 gives the same 404 with the install link
    - `githubGetRaw` on `/repos/{owner}/{repo}/contents/package-lock.json` with the installation token. `undefined` gives 422 `{ "package-lock.json was not found in this repo.", LOCKFILE_NEXT_STEP }`
    - `githubGetRaw` on `/repos/{owner}/{repo}/contents/package.json`. `undefined` means no package.json text
    - `runScan` with the lockfile text, the package.json text and the installation token as `githubToken`
    - Any other `GitHubError` or a `TypeError` gives 502 with `GITHUB_FAILED`. Any other error gives 500 with `SERVER_ERROR`
    - When `loaded.setCookie` is set, every answer after the session step appends it as `Set-Cookie`, as `repos.ts` does
    - _Requirements: 1.1, 1.3, 1.4, 1.7, 1.8, 2.1 to 2.12_
  - [x] 4.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add the signed-in scan route", and push

- [ ] 5. Public scan route
  - [x] 5.1 Write `api/scan-public.ts`
    - Owns apps/web/api/scan-public.ts
    - Exports `createScanPublic(deps)` and the wired default export. The factory holds `const seen = new Map<string, number[]>()`
    - Any method other than POST gives `methodNotAllowed("POST")`
    - Rate limit, before anything else: the key is the first `x-forwarded-for` value, trimmed, or `"unknown"` when the header is absent. Drop timestamps older than `deps.now() - 60_000`, and delete the key when none are left. If 10 remain, answer 429 `{ "Too many scans from this address.", "Wait a minute, then try again." }` with `Retry-After` set to the whole seconds until the oldest leaves the window, at least 1. Otherwise record `deps.now()`. A request counts once it passes this check, even if it later fails
    - `readEnv(deps.env)`
    - Body from `request.json()`. `url` must be a string matching `^https://github\.com/([^/?#]+)/([^/?#]+?)(?:\.git)?/?$`, and both parts must pass `validRepoName`. Anything else gives 400 `{ "The url must be a GitHub repo address, such as https://github.com/owner/repo.", "Check the address and try again." }`
    - `GET https://raw.githubusercontent.com/{owner}/{repo}/HEAD/package-lock.json` with only the header `User-Agent: lich`, no token. 404 gives 422 `{ "package-lock.json was not found, or the repo is not public.", LOCKFILE_NEXT_STEP }`. Another non-2xx or a thrown fetch gives 502 with `GITHUB_FAILED`
    - Size: a `Content-Length` above 5,242,880 gives 413 before reading the body. Text longer than 5,242,880 characters gives 413. Both use `{ "The lockfile is larger than 5 MB.", "Run npx lich-cli scan in the project instead." }`
    - `JSON.parse` the text. A failure gives 422 `{ "lockfile is not valid JSON", "Fix the file in the repo, then scan again." }`. Count the keys of `packages`, not counting `""`. Over 3,000 gives 413 `{ "The lockfile has more than 3,000 packages.", "Run npx lich-cli scan in the project instead." }`
    - `GET https://raw.githubusercontent.com/{owner}/{repo}/HEAD/package.json` the same way. 404 means no package.json text. Other failures give 502
    - `runScan` with `githubToken: env.scanToken` only when it is set. Any other error gives 500 with `SERVER_ERROR`
    - _Requirements: 1.1, 1.3, 1.4, 1.7, 1.8, 3.1 to 3.10_
  - [~] 5.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add the public scan route with limits", and push

- [ ] 6. End-to-end test and full checks
  - [~] 6.1 Write the end-to-end test
    - Owns apps/web/test/scan-backend.test.ts. The root vitest config already includes it
    - Style of `apps/web/test/sign-in.test.ts`: real `Request` objects passed to each factory's `fetch`, with no network
    - `NOW = Date.parse("2026-11-28T00:00:00.000Z")`, the `now` in `packages/scanner/test/fixtures/responses.json`. Every factory gets `now: () => NOW`
    - App key from `generateKeyPairSync("rsa", { modulusLength: 2048, ... })`, PEM in `GITHUB_APP_PRIVATE_KEY` with literal `\n`. Env as in the sign-in test plus `AFTERLIFE_REPO: "lich-test/afterlife"`
    - Lockfile text from `fixtures/scan-project/v3/package-lock.json`. `PACKAGE_JSON` is an inline string with the same five dependencies as the lockfile root: `ansi-regex`, `devtools-detect`, `is-number`, `url-regex`, `uuid`
    - `INDEX` is an inline catalogue index with one item for `url-regex`, `revival: "@lich-afterlife/url-regex"`, `alive: true`, that `validateCatalogueIndex` accepts
    - Cookie: `sealSession({ token: "ghu_test", login: "octocat", avatarUrl: "https://avatars.githubusercontent.com/u/1" }, cookieKey(env.COOKIE_SECRET))`, with no `expiresAt`
    - Fake fetch: key `"METHOD URL"`, plus `"\n" + body` when the body is a string. Look it up first in the saved scanner responses, then in the table below. An unknown key is pushed to `unknownRequests` and rejected. Every case checks that `unknownRequests` is empty
    - Table: `GET https://api.github.com/repos/octocat/app` 200 `{ "full_name": "octocat/app" }`; `GET .../repos/octocat/hidden` 404; `GET .../repos/octocat/app/installation` and `.../octocat/empty/installation` 200 `{ "id": 42 }`; `POST .../app/installations/42/access_tokens` 200 `{ "token": "ghs_repo" }`; `GET .../repos/octocat/app/contents/package-lock.json` 200 lockfile text; `GET .../repos/octocat/app/contents/package.json` 200 `PACKAGE_JSON`; `GET .../repos/octocat/empty/contents/package-lock.json` 404; `GET .../repos/lich-test/afterlife/installation` 200 `{ "id": 7 }`; `POST .../app/installations/7/access_tokens` 200 `{ "token": "ghs_afterlife" }`; `GET .../repos/lich-test/afterlife/contents/catalogue/index.json` 200 `INDEX`, or 404 for the empty-index case; `GET https://raw.githubusercontent.com/octocat/app/HEAD/package-lock.json` 200 lockfile text; `.../octocat/app/HEAD/package.json` 200 `PACKAGE_JSON`; `.../octocat/empty/HEAD/package-lock.json` 404; `.../octocat/huge/HEAD/package-lock.json` 200 `"x".repeat(5_242_881)`. `...` stands for `https://api.github.com`
    - Case: signed-in scan of `octocat/app` gives 200 and `Cache-Control: no-store`; `validateScanResult(body).valid` is `true`; the `dead` entry for `url-regex` has `versions` `["5.0.0"]`, `recommended.fix` `"revive"` and `revival` `{ exists: true, name: "@lich-afterlife/url-regex" }`
    - Cases: no cookie gives 401; `octocat/hidden` gives 404 with a `nextStep` containing `https://github.com/apps/<slug>/installations/new`; `octocat/empty` gives 422 with `nextStep` equal to the lockfile next step text
    - Cases: public scan of `https://github.com/octocat/app` gives 200 and a valid scan result; `https://gitlab.com/a/b` gives 400; `https://github.com/octocat/empty` gives 422; `https://github.com/octocat/huge` gives 413
    - Cases: catalogue gives 200, `Cache-Control: public, s-maxage=300` and a body equal to `INDEX`; with the index answering 404 it gives 200 and `{ formatVersion: 1, items: [] }`
    - Expected values are plain fixed values written in the test with `expect(...).toEqual(...)` or `toBe`. Never use Node comparison functions such as `util.isDeepStrictEqual`
    - _Requirements: 7.1 to 7.8_
  - [~] 6.2 Run the full checks and push
    - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the root, once each
    - If a check fails, fix the route or test code (never the scanner fixtures or packages), then run the root checks a second and last time
    - Commit, for example "Add end-to-end test for the scan routes", and push

## Notes

- Requirement 1.4 (no tokens in URLs, logs or bodies) is met in every route task by the rules in the overview.
- Tasks 3, 4 and 5 only read the files from tasks 1 and 2. Their check-and-push steps run in separate waves so two commits never race on the same index or on this file.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4"] },
    { "id": 1, "tasks": ["1.5"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3.1", "4.1", "5.1"] },
    { "id": 6, "tasks": ["3.2"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["5.2"] },
    { "id": 9, "tasks": ["6.1"] },
    { "id": 10, "tasks": ["6.2"] }
  ]
}
```
