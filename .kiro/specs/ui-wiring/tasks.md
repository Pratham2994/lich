# Implementation Plan: UI wiring

## Overview

The work goes in six steps. First the request helper, cache and hook. Then the Data_Module functions. Then the screens, the sign-in and sign-out, the public scan box and the stamp rule. Last, two end-to-end flow tests and a checkpoint. All code is TypeScript in `apps/web`.

Each task ends with `npm run typecheck`, `npm run lint` and `npm run build` from the repo root. Tick the task when it is done.

## Tasks

- [x] 1. Add the request helper, cache and hook
  - In `apps/web/src/lib/api.ts` add `ApiError` with `retryAfter`, `call` (a 204 resolves to `undefined`) and `cached`. A rejected promise leaves the cache. Add `evictSession()` and the evict helper for one scan.
  - Add `sample: boolean` to the view types in `apps/web/src/lib/view.ts`. Make the fields that can be missing nullable: `callSites`, the two other fix lines, `note`, `lastRelease`, `forecast`, `souls`, `calls`, `revivedOn`, `releasedOn`, `fix` and `retiredBy`.
  - Add `useAsync` to `apps/web/src/shell/hooks.ts`. It starts `ready` when the cache holds a value, and ignores a result that arrives after the screen has left.
  - Check that the Vite dev server proxies `/api` in `apps/web/vite.config.ts`, and add it only if it is missing.
  - _Requirements: 1.1, 1.2, 6.1, 6.6, 7.1, 7.2, 7.3, 7.4_

- [x] 2. Wire user, repos and scan in the Data_Module
  - [x] 2.1 Wire the user, sign-out, repos and `findRepo`
    - Make `currentUser`, `listRepos` and `findRepo` async. A 401 from `me` resolves to `null`. A real user gets only real repos.
    - Add `signOutRemote()`: `POST /api/auth/logout` for a real user, then `evictSession()`. A sample user sends nothing.
    - Fill the RepoView fields as in the design.
    - _Requirements: 2.1, 2.2, 2.4, 2.6, 3.1_

  - [x] 2.2 Wire `scanFor` and the DeadView mapping
    - Answer `acme/linkboard` from the sample with no network, with `sample: true`.
    - For any other repo, post to `/api/scan` for a signed-in user, else to `/api/scan-public` with `{ url }`. A 422 for a missing lockfile marks the repo `no-lockfile`.
    - Map each dead entry as in the design. Fields the scan does not give are `null`; never read sample tables for a real scan.
    - _Requirements: 1.4, 3.2, 3.3, 8.1, 8.2_

- [x] 3. Wire the catalogue and revivals in the Data_Module
  - [x] 3.1 Wire `revivals`, `revivalFor` and `afterlifeTotals`
    - Read the index, then every entry in parallel, and cache the result under `catalogue`.
    - Fill the fields as in the design. Derive the totals from the entries. On a Sample_Site (`VITE_SAMPLE_SITE === "1"`) return the sample tables with `sample: true` and make no request.
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 8.1, 8.2_

  - [x] 3.2 Fill the revival fields of a DeadView from the catalogue
    - In the real DeadView mapping, look up `revival.name` in the catalogue and set name, version and passing project count. Use `null` when it is not there.
    - _Requirements: 5.6_

- [x] 4. Wire the screens, sign-in, public scan box and stamp rule
  - [x] 4.1 Wire Scanning, Result and the 429 copy
    - Read the scan with `useAsync`. Map the status with `failureOf` as in the design. Show the Error_Body text and the existing Loading_State. Send a `null` scan to the unknown route. Evict the scan key when a scan starts on purpose.
    - In `ScanFailed.tsx`, replace "GitHub needs a rest." with "Too many scans from this address." and "Try again in N s.", with the countdown starting at `retryAfter` and the label "You can scan again in". Use the Error_Body `nextStep` when `retryAfter` is `null`. The sample `?state=rate-limited` uses N = 120.
      - _Requirements: 3.3, 4.3, 6.2, 6.3, 7.1, 8.1_

  - [x] 4.2 Wire Repos with its load-failure state
    - Read the repos with `useAsync`. Add the smallest failure state, with existing tokens and classes, showing `error` and `nextStep`.
    - _Requirements: 3.1, 6.4, 7.1_

  - [x] 4.3 Wire sign-in, sign-out and the account menu
    - In `SignIn.tsx` point the button at `/api/auth/login`, and at `/auth/callback` when `VITE_SAMPLE_SITE === "1"`.
    - In `app-state.tsx` call `signIn()` once when `currentUser()` resolves to a real user. In `AccountMenu.tsx` read the user with `useAsync`, await `signOutRemote()`, then call `signOut()`, replace the route with `/` and show the Toast. On an `ApiError` show a Toast and stay signed in.
    - In `apps/web/playwright.config.ts` run `npm run build` then `npm run preview` with `VITE_SAMPLE_SITE=1` in the `webServer` env, so the existing flow tests keep their sample paths.
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6, 9.1_

  - [x] 4.4 Add the public scan box on the landing page
    - Add `apps/web/src/screens/landing/PublicScan.tsx` with one text field and one button, "Scan a public repo", in the prototype's style. Place it in the hero below the existing buttons, which stay as they are.
    - Reject text that is not a `https://github.com/owner/repo` address with a short inline note and no request. Otherwise go to `/repo/<owner>/<repo>/scanning`.
    - _Requirements: 4.1, 4.2, 4.4_

  - [x] 4.5 Wire the other screens, the router and the stamp rule
    - Read revivals, revival detail, repo and user with `useAsync` in Afterlife, Landing, Revival, Package, Revive, Proof, Soul, EdgeStrip and LiftPanel. Show a Toast on failure.
    - Remove the synchronous `findRepo` check from `router.ts`. A screen sends a `null` repo or revival to the unknown route.
    - Render `SampleStamp` only when the data shown is sample, as in the design. Landing keeps its stamps.
    - Add the "No revivals yet." state to `Afterlife.tsx`, with a "How it works" link to `/how-it-works`, using the existing `ar-none` classes.
    - _Requirements: 5.4, 6.5, 7.1, 8.3, 8.4_

- [ ] 5. Add the two end-to-end flow tests
  - [~] 5.1 Add the public scan flow test
    - Add `apps/web/e2e/fixtures/scan-demo.json` with one fixed dead package. Add `apps/web/e2e/flows/public-scan.spec.ts`: use `page.route()` for `POST /api/scan-public`, paste `https://github.com/acme/demo`, press "Scan a public repo", and check the fixed package and that no Sample_Stamp shows.
    - _Requirements: 9.2, 9.4, 9.5_

  - [~] 5.2 Add the account flow test
    - Add `apps/web/e2e/fixtures/me.json` and `repos.json`. Add `apps/web/e2e/flows/account.spec.ts`: use `page.route()` for `GET /api/auth/me` and `GET /api/repos`, open the Account_Menu and check the login, then open `/repos` and check the fixed repo.
    - _Requirements: 9.3, 9.4, 9.5_

- [~] 6. Final checkpoint
  - Run typecheck, lint, build and `npm run test:e2e` from the repo root. Ensure the old and new flow tests pass, ask the user if questions arise.

## Notes

- No unit tests, no property tests, no screenshot or performance tasks.
- Requirement 8.5 (British English, no em dashes) applies to every task that adds UI text.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["4.1", "4.2", "4.3", "4.4"] },
    { "id": 6, "tasks": ["4.5"] },
    { "id": 7, "tasks": ["5.1", "5.2"] },
    { "id": 8, "tasks": ["6"] }
  ]
}
```
