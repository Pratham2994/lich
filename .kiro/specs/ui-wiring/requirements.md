# Requirements Document

## Introduction

The web screens read sample data from `apps/web/src/lib/api.ts`. This feature wires the sign-in state, the repo list, scans, the revival catalogue and revival details to the real API in `apps/web/api`. It adds a public scan box to the landing page, a real sign-in and sign-out, and a clear line between real data and sample data. The sample patient `acme/linkboard` stays exactly as it is, with no network. No endpoints are added.

## Glossary

- **Data_Module**: `apps/web/src/lib/api.ts`, the only file through which screens call the backend.
- **API**: the serverless functions in `apps/web/api`.
- **Wired_Data**: the user, the repo list, the scan of one repo, the revival catalogue and the revival detail.
- **Sample_Patient**: the repo `acme/linkboard`, with its soul, proof, package sheets and sample revivals, held in memory in the Data_Module.
- **Error_Body**: the JSON body `{ error, nextStep }` that the API returns for every failure.
- **Scanning_Screen**, **Repos_Screen**, **Result_Screen**, **Afterlife_Screen**, **Landing_Screen**, **Sign_In_Screen**: the existing screens of those names.
- **Other_Screen**: any screen except the Scanning_Screen and the Repos_Screen.
- **Public_Scan_Box**: the landing form with one text field and one button, "Scan a public repo".
- **Account_Menu**: the paper menu opened by the lift panel's Account button.
- **Sample_Stamp**: the "SAMPLE DATA" stamp drawn by `SampleStamp.tsx`.
- **Sample_Site**: a build made with `VITE_SAMPLE_SITE=1`. It has no API behind it, so the Sign_In_Screen button goes to the sample callback and the Afterlife_Screen lists the sample revivals.
- **Not_Provable_Label**: the text "not provable yet".
- **Toast**: the existing short message shown by the shell.
- **Loading_State**: the existing wait display of a screen.

## Requirements

### Requirement 1: One data module
**User Story:** As a developer, I want one data module, so that the backend can change without touching screens.

#### Acceptance Criteria

1. THE Data_Module SHALL be the only code in `apps/web/src` that calls the API.
2. THE Data_Module SHALL return Wired_Data as asynchronous functions that resolve to the view types.
3. WHEN a screen asks for the soul, proof, package sheet, replay sample, Kiro prompt, skeleton or live steps, THE Data_Module SHALL return the in-memory sample without a network request.

### Requirement 2: Sign in and sign out
**User Story:** As a user, I want to sign in with GitHub and sign out again, so that my own repos and account show.

#### Acceptance Criteria

1. WHEN the page loads, THE Data_Module SHALL request the signed-in user from `GET /api/auth/me` and THE Account_Menu SHALL show the login it returns.
2. IF `GET /api/auth/me` answers 401, THEN THE Data_Module SHALL resolve to the signed-out state.
3. WHEN a visitor presses "Sign in with GitHub" on the Sign_In_Screen, THE browser SHALL load `/api/auth/login` as a full page load.
4. WHEN a visitor presses "Sign out" in the Account_Menu, THE Data_Module SHALL send `POST /api/auth/logout`, and WHEN it answers 204, THE Data_Module SHALL evict the cached user, repos and scans.
5. IF `POST /api/auth/logout` fails, THEN THE Account_Menu SHALL show a Toast with the `error` and `nextStep` text and keep the visitor signed in.
6. WHERE the build is a Sample_Site, THE Sign_In_Screen button SHALL go to `/auth/callback` and the sample sign-out SHALL send no request.

### Requirement 3: Repos and scan
**User Story:** As a user, I want a scan to run against the real API, so that the dead packages I see are my own.

#### Acceptance Criteria

1. WHEN the Repos_Screen asks for repos, THE Data_Module SHALL request `GET /api/repos` and resolve to the repo views.
2. WHEN the Scanning_Screen asks for the scan of a repo other than the Sample_Patient, THE Data_Module SHALL request it from `POST /api/scan` for a signed-in user, and from `POST /api/scan-public` otherwise.
3. THE Data_Module SHALL map each dead package of the scan to the dead view, with the fields that the API returns.

### Requirement 4: Public scan box
**User Story:** As a visitor, I want to scan a public repo from the front page without signing in, so that I can try Lich at once.

#### Acceptance Criteria

1. THE Landing_Screen SHALL show the Public_Scan_Box in the prototype's style, below the existing buttons, which stay unchanged.
2. WHEN a visitor submits a GitHub repo address in the Public_Scan_Box, THE Landing_Screen SHALL go to the Scanning_Screen of that repo, and the Data_Module SHALL post `{ url }` to `/api/scan-public`.
3. WHEN the public scan succeeds, THE Scanning_Screen SHALL go to the Result_Screen of that repo.
4. IF the submitted text is not a `https://github.com/owner/repo` address, THEN THE Public_Scan_Box SHALL show a short message with a next step and send no request.

### Requirement 5: Catalogue and revivals
**User Story:** As a visitor, I want the revival catalogue to be real, so that the afterlife shows what exists.

#### Acceptance Criteria

1. WHEN a screen asks for the revivals, THE Data_Module SHALL request `GET /api/catalogue`, then each entry, and resolve to the revival views.
2. WHEN a screen asks for one revival by package name, THE Data_Module SHALL resolve to its detail from the catalogue, or to null when the catalogue has none.
3. THE Data_Module SHALL derive the afterlife totals from the catalogue entries it received.
4. WHEN the real catalogue has no entries, THE Afterlife_Screen SHALL show a "No revivals yet" state in the screen's style, with a link to "How it works".
5. WHERE the build is a Sample_Site, THE Data_Module SHALL return the sample revivals without a network request.
6. WHERE the dead view of a real scan names a revival, THE Data_Module SHALL fill the revival name, version and passing project count from the catalogue.

### Requirement 6: Errors
**User Story:** As a user, I want a clear message when something fails, so that I know what to do next.

#### Acceptance Criteria

1. WHEN the API returns an Error_Body, THE Data_Module SHALL reject with an error that carries `error`, `nextStep`, the HTTP status and the `Retry-After` seconds when the header is present.
2. IF the API returns an Error_Body while the Scanning_Screen loads, THEN THE Scanning_Screen SHALL show it in its existing failure state.
3. IF the API returns status 429 with a `Retry-After` header, THEN THE Scanning_Screen SHALL show "Too many scans from this address. Try again in N s." with N taken from the header.
4. IF the API returns an Error_Body while the Repos_Screen loads, THEN THE Repos_Screen SHALL show it in a failure state.
5. IF the API returns an Error_Body while an Other_Screen loads, THEN THE Other_Screen SHALL show a Toast with the `error` and `nextStep` text.
6. IF the network request fails with no response, THEN THE Data_Module SHALL reject with an error whose text says the server could not be reached and gives a next step.

### Requirement 7: Loading
**User Story:** As a user, I want each screen to wait cleanly for its data, so that nothing flashes or shows stale values.

#### Acceptance Criteria

1. WHILE the Wired_Data of a screen is loading, THE screen SHALL show its Loading_State.
2. WHEN a screen leaves before its request ends, THE screen SHALL ignore the late result.
3. WHEN a screen shows the same data again within one page load, THE Data_Module SHALL return the cached value without a second request.
4. WHEN the browser Back button returns to a loaded screen, THE screen SHALL render from the cache with no new request.

### Requirement 8: Real data and sample data
**User Story:** As a reader, I want real repos to show only what was proven, so that I am never told something that was not.

#### Acceptance Criteria

1. WHERE a field of a real dead view or real revival has no counterpart in the API response, THE Data_Module SHALL set the field to null and THE screen SHALL show the Not_Provable_Label or nothing.
2. THE Data_Module SHALL use sample values only for the Sample_Patient and the Sample_Site's sample revivals.
3. WHEN a screen shows data from the API, THE screen SHALL show no Sample_Stamp.
4. WHEN a screen shows the Sample_Patient or a sample revival, THE screen SHALL show the Sample_Stamp.
5. THE screens SHALL write UI copy in British English with no em dashes.

### Requirement 9: Flow tests
**User Story:** As a maintainer, I want small end-to-end checks on the new flows, so that the wiring is proven without touching the old tests.

#### Acceptance Criteria

1. THE project SHALL keep the scan, revive, Back and afterlife flow tests unchanged and passing.
2. THE project SHALL have one flow test in which a visitor pastes `https://github.com/acme/demo` in the Public_Scan_Box, passes the Scanning_Screen, and sees the fixed dead package on the Result_Screen with no Sample_Stamp.
3. THE project SHALL have one flow test in which `/api/auth/me` returns a login, the Account_Menu shows it, and the Repos_Screen lists the fixed repo.
4. THE new flow tests SHALL answer the API with `page.route()` and fixed JSON under `apps/web/e2e/fixtures`, and compare against plain fixed values.
5. THE project SHALL have no unit tests and no property tests for this feature.
