# Requirements Document

## Introduction

This spec adds three backend routes to the web app. A signed-in user scans a repo where the GitHub App is installed. Anyone can scan a public GitHub repo by its URL, with size and rate limits. A catalogue route returns the afterlife catalogue, so pages and scans can show which dead packages already have a revival. Each scan route reads `package-lock.json` and `package.json` text, runs the scanner and returns its scan result. The server never runs user code. This spec adds no page and changes nothing in the scanner, the core package or the web app's front-end source.

## Glossary

- **Scan_API**: the route `POST /api/scan`, for signed-in users.
- **Public_Scan_API**: the route `POST /api/scan-public`, open to anyone.
- **Catalogue_API**: the route `GET /api/catalogue`.
- **Afterlife_Reader**: the shared helper that reads catalogue files from the afterlife repo and builds the revival lookup.
- **Afterlife_Repo**: the repo named by the `AFTERLIFE_REPO` variable, for example `VarnikaBajpai4/lich-afterlife`.
- **Scanner**: the `scan` function of the internal scanner package.
- **Scan_Result**: the scan result format from the core package.
- **Catalogue_Index**: the file `catalogue/index.json` in the Afterlife_Repo.
- **Catalogue_Entry**: the file at the path that core's `catalogueEntryPath` gives for one package name.
- **Installation_Token**: a GitHub App installation token from the existing `installationToken` helper.
- **User_Token**: the GitHub App user token held in the session.
- **Lockfile_Error**: an error thrown by the Scanner whose message starts with "lockfile " or "package.json ".
- **Route_Factory**: a function that builds one route from its fetch, clock and environment. The default export wires the real ones.
- **Error_Body**: the shared JSON body `{ error, nextStep }`.
- **Install_Link**: the GitHub App's install page, `https://github.com/apps/<app slug>/installations/new`.
- **Client_Ip**: the first value of the `x-forwarded-for` header, trimmed.
- **Package_Count**: the number of keys in the lockfile's `packages` object, not counting the root key "".

## Requirements

### Requirement 1: Shared route rules

**User Story:** As the maintainer, I want the new routes built like the existing ones, so that they can be tested end to end with a fake fetch.

#### Acceptance Criteria

1. THE Scan_API, Public_Scan_API and Catalogue_API SHALL each export a Route_Factory and a default export wired to the real fetch, clock and environment.
2. THE environment reader SHALL read `AFTERLIFE_REPO` as a value the Catalogue_API requires and `GITHUB_SCAN_TOKEN` as an optional value.
3. THE Scan_API, Public_Scan_API and Catalogue_API SHALL send every error as an Error_Body.
4. THE Scan_API, Public_Scan_API and Catalogue_API SHALL keep tokens out of URLs, log lines and response bodies.
5. WHEN the Scan_API or Public_Scan_API answers 200, THE route SHALL send the header `Cache-Control: no-store`.
6. IF the Scanner throws a Lockfile_Error, THEN THE Scan_API and Public_Scan_API SHALL answer 422 with the Lockfile_Error message as the error.
7. IF a GitHub call fails with a network error or an unexpected status, THEN THE route SHALL answer 502.
8. IF any other error occurs, THEN THE route SHALL answer 500 with a generic Error_Body.

### Requirement 2: Scan a signed-in user's repo

**User Story:** As a signed-in user, I want to scan a repo I picked, so that I see its dead packages.

#### Acceptance Criteria

1. WHEN `POST /api/scan` is received, THE Scan_API SHALL load the session with the existing session loader, which refreshes the User_Token when needed.
2. IF there is no session, THEN THE Scan_API SHALL answer 401.
3. IF the session refresh fails or GitHub answers 401, THEN THE Scan_API SHALL answer 401 and clear the session cookie.
4. IF the body is not JSON, or `owner` or `repo` is not a string that matches GitHub's name rules, THEN THE Scan_API SHALL answer 400.
5. WHEN the body is valid, THE Scan_API SHALL call `GET /repos/{owner}/{repo}` with the User_Token to check that the user may see the repo.
6. IF that access check answers 404, THEN THE Scan_API SHALL answer 404 with the Install_Link as the next step.
7. WHEN the access check passes, THE Scan_API SHALL get the repo's installation with the app JWT and then an Installation_Token for that installation.
8. THE Scan_API SHALL read `package-lock.json` and `package.json` from the default branch with the Installation_Token and the `application/vnd.github.raw+json` media type.
9. IF GitHub answers 404 for `package-lock.json`, THEN THE Scan_API SHALL answer 422 with the next step "commit a package-lock.json; yarn and pnpm lockfiles are not supported yet".
10. IF GitHub answers 404 for `package.json`, THEN THE Scan_API SHALL run the Scanner without package.json text.
11. WHEN both reads are done, THE Scan_API SHALL run the Scanner with the lockfile text, the package.json text, the Installation_Token as the GitHub token, the revival lookup and `validate: true`, and answer 200 with the Scan_Result.
12. WHEN the session was refreshed, THE Scan_API SHALL send the new session cookie with the answer.

### Requirement 3: Scan a public repo

**User Story:** As a visitor, I want to scan a public repo without signing in, so that I can try Lich first.

#### Acceptance Criteria

1. IF the body is not JSON, or `url` is not `https://github.com/<owner>/<repo>` with an optional `.git` ending or trailing slash, THEN THE Public_Scan_API SHALL answer 400.
2. WHEN the URL is valid, THE Public_Scan_API SHALL read `package-lock.json` and `package.json` from `https://raw.githubusercontent.com/<owner>/<repo>/HEAD/<file>` with no token.
3. IF the read of `package-lock.json` answers 404, THEN THE Public_Scan_API SHALL answer 422 with an error saying the lockfile was not found or the repo is not public, and the same next step as the Scan_API.
4. IF the read of `package.json` answers 404, THEN THE Public_Scan_API SHALL run the Scanner without package.json text.
5. IF the lockfile text is longer than 5 MB, THEN THE Public_Scan_API SHALL answer 413 with a next step before parsing the lockfile text.
6. IF the Package_Count is greater than 3,000, THEN THE Public_Scan_API SHALL answer 413 with a next step without running the Scanner.
7. IF one Client_Ip has made 10 public scans within the last 60 seconds, THEN THE Public_Scan_API SHALL answer 429 with a Retry-After header.
8. THE Public_Scan_API SHALL keep the rate limit record in the memory of one Route_Factory instance.
9. WHEN the checks pass, THE Public_Scan_API SHALL run the Scanner with the same options as the Scan_API, and answer 200 with the Scan_Result.
10. WHERE `GITHUB_SCAN_TOKEN` is set, THE Public_Scan_API SHALL pass `GITHUB_SCAN_TOKEN` to the Scanner as its GitHub token.

### Requirement 4: Catalogue

**User Story:** As a user, I want to see which revivals exist, so that I know what Lich can already fix.

#### Acceptance Criteria

1. WHEN `GET /api/catalogue` is received, THE Catalogue_API SHALL read the Catalogue_Index from the Afterlife_Repo through the GitHub App's installation on the Afterlife_Repo.
2. WHERE the query has `package=<name>`, THE Catalogue_API SHALL read the Catalogue_Entry for that name instead of the Catalogue_Index.
3. THE Catalogue_API SHALL check the Catalogue_Index with core's `validateCatalogueIndex` and the Catalogue_Entry with core's `validateCatalogueEntry` before answering.
4. IF the file fails that check, THEN THE Catalogue_API SHALL answer 502.
5. IF the Catalogue_Index does not exist, THEN THE Catalogue_API SHALL answer 200 with an empty index.
6. IF the Catalogue_Entry for the named package does not exist, THEN THE Catalogue_API SHALL answer 404.
7. WHEN the Catalogue_API answers 200, THE Catalogue_API SHALL send the header `Cache-Control: public, s-maxage=300`.
8. THE Catalogue_API SHALL answer without a session.

### Requirement 5: Revival lookup during a scan

**User Story:** As a user, I want each dead package marked when a revival exists, so that I can choose Revive.

#### Acceptance Criteria

1. WHEN a scan starts, THE Afterlife_Reader SHALL read the Catalogue_Index once and answer every revival lookup of that scan from that one read.
2. IF the Catalogue_Index cannot be read, THEN THE Afterlife_Reader SHALL answer that no revival exists for every lookup, and the scan SHALL continue.

### Requirement 6: Deployment and dependencies

**User Story:** As the maintainer, I want the routes to deploy on Vercel, so that the scanner is bundled and has time to finish.

#### Acceptance Criteria

1. THE Vercel config SHALL set a build command that builds `@lich/core`, then `@lich/scanner`, then the web app.
2. THE Vercel config SHALL set `maxDuration` to 300 seconds for the Scan_API and the Public_Scan_API.
3. THE web app package SHALL add `"@lich/scanner": "0.0.0"` as its only new dependency.

### Requirement 7: End-to-end tests

**User Story:** As the maintainer, I want one end-to-end test file, so that the routes are checked against fixed data with no network.

#### Acceptance Criteria

1. THE test file SHALL call each route's fetch with real `Request` objects, in the style of the existing sign-in test.
2. THE test file SHALL use a fake fetch that answers OSV, npm and GitHub GraphQL from the scanner package's `test/fixtures/responses.json`, and answers GitHub and raw.githubusercontent.com requests with fixed answers that include the lockfile from `fixtures/scan-project/v3/`.
3. THE test file SHALL seal the session cookie with `sealSession` and a test key.
4. THE test file SHALL check that a signed-in scan answers 200 with a Scan_Result that `validateScanResult` accepts, with `url-regex@5.0.0` dead and fix `revive`.
5. THE test file SHALL check that a scan with no session answers 401, a repo the user cannot see answers 404, and a repo with no lockfile answers 422.
6. THE test file SHALL check that a public URL answers 200 with a valid Scan_Result, a URL that is not a GitHub repo answers 400, a repo with no lockfile answers 422, and an oversized lockfile answers 413.
7. THE test file SHALL check that the Catalogue_API answers a fixed fixture index, and an empty index when the Catalogue_Index does not exist.
8. THE test file SHALL compare answers with plain fixed values.
