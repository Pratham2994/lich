# Design Document

## Overview

`apps/web/src/lib/api.ts` keeps its name. Wired_Data functions become async and call the API with `fetch`. Sample functions (soul, proof, package sheet, replay, Kiro prompt, skeleton, live steps) stay synchronous. Screens read Wired_Data through one hook.

Two boundaries run through the design. The Sample_Patient `acme/linkboard` is answered from memory with no network, and its views carry `sample: true`. Everything else comes from the API, and a field the API does not give is `null`, never a sample value.

## Architecture

No endpoint is added.

| Need | Endpoint | Failure statuses |
|---|---|---|
| User | `GET /api/auth/me` | 401 signed out |
| Sign in | full page load of `/api/auth/login` | none in the app |
| Sign out | `POST /api/auth/logout` | 403, 405, 500 |
| Repos | `GET /api/repos` | 401, 502 |
| Scan, signed in | `POST /api/scan` with `{ owner, repo }` | 401, 404, 422, 502, 500 |
| Scan, signed out | `POST /api/scan-public` with `{ url }` | 400, 413, 422, 429, 502, 500 |
| Catalogue | `GET /api/catalogue`, `?package=<name>` | 400, 404, 502 |

Checked against the handlers: every failure body is `{ error, nextStep }` from `_lib/http.ts`. Only `scan-public` returns 429 (10 scans a minute per address) with `Retry-After` in whole seconds. Logout answers 204 with no body, and only when the `Origin` header equals the site's base URL, which a browser sets on a same-origin POST.

## Components and Interfaces

### Request helper and cache

`ApiError` carries `status` (0 when there was no response), `error`, `nextStep` and `retryAfter` (seconds or `null`). `call<T>(path, init)` wraps `fetch` with `credentials: "same-origin"`. A thrown fetch becomes status 0 with "Lich could not reach the server." and a next step. A non-2xx answer uses the body's `error` and `nextStep`, else fixed fallback text. A 204 resolves to `undefined`. A bad `Retry-After` gives `null`.

A module-level `Map` lives for one page load. `cached(key, load)` returns the stored promise or starts `load`; a rejected promise is removed. Keys: `user`, `repos`, `scan:<owner>/<name>`, `catalogue`. A deliberate new scan evicts its scan key. `evictSession()` removes `user`, `repos` and every `scan:` key. 

### Screen hook

`useAsync<T>(key, load)` returns `loading`, `ready` with a value, or `error` with an `ApiError`. It starts `ready` when the cache holds a value, and ignores a late result.

- `error` on the Scanning_Screen: `failureOf` maps 422 to `no-lockfile`, 401 and 404 to `access-lost`, 429 to `rate-limited`, anything else to `error`, with the Error_Body text.
- `error` on the Repos_Screen: a new failure state.
- `error` elsewhere: a Toast with `error` and `nextStep`.

### 429 copy

`ScanFailed.tsx` says "GitHub needs a rest." with a fixed two-minute countdown. That is wrong, because the limit is Lich's. The title becomes "Too many scans from this address." and the body "Try again in N s.", with N from `retryAfter`. The countdown starts at N and its label reads "You can scan again in". When `retryAfter` is `null`, the body shows the Error_Body `nextStep`. The sample `?state=rate-limited` uses 120.

### Sign in and sign out

- `SignIn.tsx` renders the button as a plain `<a href="/api/auth/login">`, a full page load. When `import.meta.env.VITE_SAMPLE_SITE === "1"` the `href` stays `/auth/callback`, which the existing flow tests click through.
- `app-state.tsx` calls `signIn()` once when `currentUser()` resolves to a real user, so the lift panel shows the Account button.
- `signOutRemote()` sends `POST /api/auth/logout` for a real user, then `evictSession()`. `AccountMenu` awaits it, calls `signOut()`, replaces the route with `/` and shows the "Discharged." Toast. On an `ApiError` it shows a Toast and stays signed in. A sample user sends nothing.

### Public scan box

`apps/web/src/screens/landing/PublicScan.tsx` sits in the hero under the two existing buttons and uses existing `field` and `btn` classes. On submit it matches the text with the handler's rule (`https://github.com/<owner>/<repo>`, optional `.git` and trailing slash). A mismatch shows "Use an address like https://github.com/owner/repo." and sends nothing. A match navigates to `/repo/<owner>/<repo>/scanning`. The Scanning_Screen reads the scan with `useAsync`; a signed-out visitor goes to `/api/scan-public` with the URL rebuilt from `owner` and `repo`. On success it navigates to `/repo/<owner>/<repo>`, which reads the same cache entry. Both screens take the repo name from the scan, since a public repo is not in the repo list.

### Router

`router.ts` stops calling `findRepo`. A screen navigates to the unknown route when its loaded repo, scan or revival is `null`.

## Data Models

Each view gets `sample: boolean`, true only for Sample_Patient views and the Sample_Site's sample revivals.

### Sample stamp

`SampleStamp` is unchanged. A screen renders it only when its data is sample: the Result, Package, Revive, Live, Soul and Proof screens for `acme/linkboard`; the Repos_Screen for the sample list; the Afterlife and Revival screens for sample revivals. The Landing_Screen keeps its stamps.

### User and repos

`UserView`: `login` and `name` from the API, `initials` the first two characters in upper case, `sample: false`. `RepoView`: `owner`, `name`, `slug`, `visibility` from the API. `lastScan`, `packages` and `dead` come from a scan made in this page load, else `null`, 0 and `null`. `failed` is `"no-lockfile"` after a 422 in this page load. A real user sees only real repos.

### ScanView and DeadView

| Field | Real scan source |
|---|---|
| `total`, step counts | `totalPackages`, advisories, deprecated, archived, replacements known, as exact numbers. A source with `answered: false` says so |
| `id`, `version`, `pulse`, `direct`, `parent` | `name`, `versions[0]`, `pulse`, `direct`, second to last of `path` |
| `reasons`, `reasonText` | `reasons[]`, text built from the evidence |
| advised fix line | `recommended.fix` and `recommended.reason` |
| other two fix lines, `callSites` | `null`, shown as the Not_Provable_Label |
| `beat` | `heartbeat.points` scaled, padded to 52; empty when absent |
| `forecast`, `lastRelease`, `note` | from `forecast.probability` and `stale.lastRelease`; else `null`, shown as nothing |
| `revival` | name, latest version, `passingProjects` from the catalogue, else `null` |

For the Sample_Patient the existing sample values fill every field, as now.

### RevivalView and RevivalDetail

`revivals()` reads the index, then every entry in parallel, because `passingProjects` and `deadReasons` are only in entries. A failed entry is left out and one Toast reports it. The result is cached under `catalogue`.

| Field | Real source |
|---|---|
| `pkg`, `version`, `projects`, `status` | entry `original`, latest version, `passingProjects`, `alive` |
| `name`, `original`, `cause` | entry `revival`, `versions[last].fixes`, text from `deadReasons` |
| `souls`, `calls` | `null`, shown as the Not_Provable_Label |
| `revivedOn`, `releasedOn`, `fix`, `retiredBy`, `diff` | `null` or empty, shown as nothing |
| totals | entry count, and the sum of `passingProjects` |
| alive threshold | the sample `ALIVE_AT` until the soul pile spec sets one |

On a Sample_Site, `revivals()`, `revivalFor()` and `afterlifeTotals()` return the sample tables with no request, so the Afterlife_Screen shows the same six revivals as now.

### Afterlife empty state

With no real entries, the Afterlife_Screen shows the existing `ar-none` markup with the heading "No revivals yet.", the line "A film goes on this wall once a revival passes its proof." and a "How it works" link to `/how-it-works`. Search and filters are hidden.

## Error Handling

A 401 from `me` is not an error: `currentUser()` resolves to `null`. A failed logout leaves the session as it is.

## Testing Strategy

Per `testing.md`: no unit tests and no property tests. The existing scan, revive, Back and afterlife flow tests stay as they are and run on a Sample_Site build: the Playwright `webServer` runs `npm run build` then `npm run preview` with `VITE_SAMPLE_SITE=1`.

Two new flow tests in `apps/web/e2e/flows` use `page.route()` and fixed JSON in `apps/web/e2e/fixtures`:

- `public-scan.spec.ts`: paste `https://github.com/acme/demo` in the Public_Scan_Box. `POST /api/scan-public` answers `scan-demo.json`. The test sees the Scanning_Screen, then the Result_Screen with the fixed dead package and no Sample_Stamp.
- `account.spec.ts`: `GET /api/auth/me` answers `me.json` and `GET /api/repos` answers `repos.json`. The test opens the Account_Menu and checks the login, then opens `/repos` and checks the fixed repo.


