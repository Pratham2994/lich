# Implementation Plan: Sign-in

## Overview

Build the sign-in routes under apps/web/api in small steps. The shared helpers come first, then the routes, then one end-to-end test file. Each task lists the files it owns. Tasks in the same wave of the dependency graph touch different files and can run in parallel.

Package checks for apps/web only. The web package has only a build script, so typecheck and lint use the root tools scoped to the package:

- `npx tsc -b apps/web/tsconfig.json`
- `npx eslint apps/web`
- `npm run build --workspace @lich/web`

The root checks are `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. They run once in task 7.2, and a second time only if a fix is needed.

Each top-level task ends with a commit and `git push -u origin p2/sign-in`. Stage only the files that task owns, so parallel work stays in its own commit. Each check-and-push step has its own wave, so two never run at once. The commit subject is short, imperative and under about 60 characters, with no AI credit or co-author trailer. Stay on the current branch and open no pull request. Do not change apps/web/src/, add dependencies or write probe scripts.

## Tasks

- [x] 1. Shared helpers for config and HTTP
  - [x] 1.1 Write the environment reader
    - Owns apps/web/api/_lib/env.ts
    - Env, ConfigError and readEnv as in the design: names the missing variable without its value, needs COOKIE_SECRET of at least 32 characters, needs PUBLIC_BASE_URL to be an https origin with no path (http only for localhost and 127.0.0.1), stores the origin
    - Also exports the Deps interface (fetch, now, env) used by every route
    - _Requirements: 1.2, 1.3, 1.4, 1.5_
  - [x] 1.2 Write the HTTP helpers
    - Owns apps/web/api/_lib/http.ts
    - errorResponse, methodNotAllowed, redirect (302, cookies appended one per Set-Cookie header), serialiseCookie with HttpOnly, Secure, SameSite=Lax and Path=/, clearCookie, readCookie
    - _Requirements: 1.6, 1.7, 1.8_
  - [x] 1.3 Add the example environment file
    - Owns apps/web/.env.example
    - The eight variable names with empty values
    - _Requirements: 1.9_
  - [x] 1.4 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add env and HTTP helpers for sign-in", and push
    - _Requirements: 1.10_

- [x] 2. Session and GitHub client helpers
  - [x] 2.1 Write the GitHub client
    - Owns apps/web/api/_lib/github.ts
    - GitHubError, githubHeaders, githubGet, githubGetPages (per_page=100, Link next only on https://api.github.com, at most 10 pages), exchangeCode (non-200 or an error field throws), and the TokenAnswer type
    - _Requirements: 2.2, 5.4, 5.5, 1.8_
  - [x] 2.2 Write the session helpers
    - Owns apps/web/api/_lib/session.ts
    - Cookie names, cookieKey by HKDF, sealSession and openSession with AES-256-GCM (12-byte IV, 16-byte tag, base64url), newState, sessionFromTokens, and loadSession with the refresh flow from the design (within 60 seconds of expiry, one try, no refresh without expiry or refresh token)
    - Depends on 2.1 for TokenAnswer
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - [x] 2.3 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add session cookie and GitHub client helpers", and push

- [x] 3. GitHub App authentication (parallel with 2.2)
  - [x] 3.1 Write the app JWT and installation token helper
    - Owns apps/web/api/_lib/github-app.ts
    - appJwt turns literal `\n` into newlines, reads the key with createPrivateKey, signs RS256 with iat 60 seconds in the past, exp iat plus 600 and iss GITHUB_APP_ID
    - installationToken POSTs to /app/installations/{id}/access_tokens with the JWT and returns the token
    - Uses env.ts from task 1 and githubHeaders from task 2.1
    - _Requirements: 7.1, 7.2, 7.3_
  - [x] 3.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add GitHub App JWT and installation token", and push

- [ ] 4. Auth routes
  - [~] 4.1 Write the login route
    - Owns apps/web/api/auth/login.ts
    - createLogin and default export; GET only; state cookie with Max-Age 600; redirect to the GitHub authorise address
    - _Requirements: 1.1, 2.1_
  - [~] 4.2 Write the callback route
    - Owns apps/web/api/auth/callback.ts
    - createCallback and default export; clears the state cookie on every answer; 400 for an error parameter, no code or bad state (timingSafeEqual after a length check); 502 when the exchange or /user fails; session cookie and redirect to /repos on success
    - _Requirements: 1.1, 2.2, 2.3, 2.4, 2.5, 3.2_
  - [~] 4.3 Write the me route
    - Owns apps/web/api/auth/me.ts
    - createMe and default export; 200 with login and avatarUrl, 401 when signed out, 401 with the sign-in-again step and cleared cookie when refresh fails, passes on a new session cookie
    - _Requirements: 1.1, 4.1, 4.2, 3.4, 3.5_
  - [~] 4.4 Write the logout route
    - Owns apps/web/api/auth/logout.ts
    - createLogout and default export; POST only; exact Origin match clears the session and answers 204, otherwise 403 with no Set-Cookie
    - _Requirements: 1.1, 4.3, 4.4_
  - [~] 4.5 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add GitHub sign-in auth routes", and push

- [ ] 5. Repository list route (parallel with 4)
  - [~] 5.1 Write the repos route
    - Owns apps/web/api/repos.ts
    - createRepos and default export; loadSession as in me; pages installations and each installation's repositories; answers `{ repos, installUrl }`; GitHub 401 clears the session and answers 401 with the sign-in-again step; other GitHub failures answer 502
    - _Requirements: 1.1, 5.1, 5.2, 5.3, 5.6_
  - [~] 5.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add repository list route", and push

- [ ] 6. Webhook route (depends only on 1, parallel with 2.1)
  - [x] 6.1 Write the webhook route
    - Owns apps/web/api/webhooks/github.ts
    - createWebhook and default export; POST only; raw body by request.text(); HMAC SHA-256 compared in constant time after a length check; 401 when missing or wrong; 204 for every signed event; stores and logs nothing
    - _Requirements: 1.1, 6.1, 6.2, 6.3, 6.4_
  - [-] 6.2 Check and push
    - Run the three package checks for apps/web
    - Commit, for example "Add signed GitHub webhook route", and push

- [ ] 7. End-to-end test and final checks
  - [~] 7.1 Write the end-to-end test file
    - Owns apps/web/test/sign-in.test.ts
    - Builds each route from its factory with a fixed now, a test env and a fake fetch that serves fixed JSON for the token endpoint, /user, /user/installations, the repositories endpoint (with one Link next page) and the access-token endpoint, and records calls
    - Cases: login, callback, me, repos, logout, then me 401; wrong state answers 400 with no session cookie; expired token refreshed exactly once; webhook 401 for a bad signature and 204 for a good one; app JWT verified with the public key of a generateKeyPairSync PKCS#1 pair stored with literal `\n`, decoded claims checked, and the installation-token call answered by the fake GitHub
    - Expected values are fixed literals, such as `{ login: "octocat", avatarUrl: "https://avatars.example/octocat" }`
    - Run only this file with `npx vitest run apps/web/test/sign-in.test.ts`; fix route code, not expected values, if a case fails
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_
  - [~] 7.2 Run the root checks and push
    - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` once; run them a second time only after a fix
    - Do not loop the test suite; a test that only times out on this machine is load, not a failure of this feature
    - Tick the tasks in this file, commit, for example "Add end-to-end test for GitHub sign-in", and push

## Notes

- There are no unit tests and no property-based tests. The only test is apps/web/test/sign-in.test.ts.
- Files under api/_lib do not become routes because of the underscore prefix.
- Imports between api files use the `.js` suffix, and indexed reads are checked for undefined.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["1.4"] },
    { "id": 2, "tasks": ["2.1", "6.1"] },
    { "id": 3, "tasks": ["2.2", "3.1"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3.2"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["4.1", "4.2", "4.3", "4.4", "5.1"] },
    { "id": 8, "tasks": ["4.5"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["7.1"] },
    { "id": 11, "tasks": ["7.2"] }
  ]
}
```
