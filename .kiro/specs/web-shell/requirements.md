# Requirements Document

## Introduction

This spec adds `apps/web` as an empty frame for the Lich website. The frame is a Vite + React + TypeScript single-page app with one placeholder page, one serverless function and the Vercel config that deploys both. It gives Varnika's backend in `apps/web/api/` a home and gives the later UI specs a working app to build on. Pratham owns this spec.

The UI is not decided yet. The look, the page list, the layout, the design tokens and the animation libraries stay open until the UI work starts (block U1). This spec adds none of them.

The spec builds on the merged `repo-skeleton` spec. It follows `.kiro/steering/tech.md` (Vite + React single-page app, serverless functions in `apps/web/api/` on Vercel, Vitest, root scripts only), `.kiro/steering/structure.md` (`apps/web` with `api/` functions) and `.kiro/steering/ui.md` (keyboard access, visible focus, `prefers-reduced-motion`, no styling choices before the UI spec). The shell needs nothing from `@lich/core`.

The spec is done when:

- `npm run dev` in `apps/web` serves `/`, and `/` shows "Lich".
- The Playwright test passes in CI.
- The pull request shows a working Vercel preview, including `/api/health`.
- The pull request is squash-merged to `main`.

### Preconditions

These are manual steps outside the code. No requirement below makes code do them.

- **P1.** The Vercel project exists on Pratham's account at https://lich-teal.vercel.app and is connected to the GitHub repo, so that Vercel builds a preview for every pull request.
- **P2.** Before the Web_PR is opened, Pratham sets the Vercel project's Root Directory to `apps/web` in the Vercel dashboard. Until then the Root Directory is the repo root, and deploys of `main` keep failing until the Web_PR is merged, as they do now.
- **P3.** The Vercel project lets the build read files outside the Root Directory, so that the install can use the root `package-lock.json` and the npm workspaces.
- **P4.** Before the Web_PR is opened, Pratham sets the Vercel project's Node.js Version to 22.x in the Vercel dashboard. The root `engines.node` stays `>=22.12`, because CI also runs on Node 24 and a narrower range would warn there.

### Decisions

The brief leaves these choices open. The team confirmed each one in review. The requirements mark each use with the decision number.

- **D1. How the end-to-end test runs (confirmed).** A new root script, `test:e2e`, runs the Playwright tests. `npm test` stays a Vitest-only run, so it needs no browser. CI installs one browser (Chromium) and runs `test:e2e` as a new step after the Build, against the built app. The skeleton's CI step order (`repo-skeleton` Requirement 9.3) gains one step at the end. Used in Requirements 7 and 8.
- **D2. Other HTTP methods on `/api/health` (confirmed).** A request with any method other than GET gets status 405 and an `Allow: GET` header. The brief names only GET. Used in Requirement 3.
- **D3. Build tool for the Web_App (confirmed).** Vite builds the Web_App, as `tech.md` names it. The `repo-skeleton` decision D3 says plain `tsc` builds every internal package, and its Requirements 5.1 and 5.2 say every Workspace compiles with `tsc` and writes type declarations. This spec reads those as covering the `packages/*` libraries only. The Web_App is an app with no importers, so it writes no type declarations. The root Typecheck still checks the Web_App (Requirement 6.1), so the `repo-skeleton` spec needs no amendment. Used in Requirement 6.

## Glossary

- **Web_App**: the Workspace at `apps/web`, named `@lich/web`. It holds the single-page app, the Health_Function and the Vercel_Config.
- **Workspace**: a folder matched by one of the npm workspace patterns `packages/*`, `apps/*` or `actions/*` that holds its own `package.json`, as in the `repo-skeleton` spec.
- **Placeholder_Page**: the page the Web_App serves at `/`.
- **Health_Function**: the serverless function in `apps/web/api/health.ts` that answers `/api/health`.
- **Vercel_Config**: the Vercel configuration file inside `apps/web`.
- **Vercel_Project**: the Vercel project at https://lich-teal.vercel.app (P1).
- **Vercel_Build**: the install and build that Vercel runs for the Vercel_Project.
- **Preview_Deployment**: the deployment Vercel makes from a pull request branch, with its own URL.
- **Dev_Server**: the local server started by `npm run dev` in `apps/web`.
- **Root_Lockfile**: the `package-lock.json` file at the repo root.
- **Root_Scripts**: the scripts in the root `package.json`: `typecheck`, `lint`, `test`, `build` and, under D1, `test:e2e`.
- **Typecheck**: the `npm run typecheck` command run from the repo root.
- **Lint**: the `npm run lint` command run from the repo root.
- **Test_Run**: the `npm test` command run from the repo root.
- **Build**: the `npm run build` command run from the repo root.
- **E2E_Run**: the `npm run test:e2e` command run from the repo root (D1).
- **E2E_Test**: the one Playwright test that opens `/` and looks for "Lich".
- **Health_Test**: the Vitest test that calls the Health_Function's handler directly with a `new Request(...)` and checks the returned `Response`.
- **Design_Document**: the `design.md` file of this spec.
- **CI_Workflow**: the GitHub Actions workflow at `.github/workflows/ci.yml`.
- **Git_Settings**: the `.gitignore` and `.gitattributes` files at the repo root.
- **Web_PR**: the pull request that adds this spec's work to `main`.
- **Web_Tools**: the packages this spec adds: Vite, Vite's official React plugin, React, React DOM, the React and React DOM type packages, the Playwright test runner, and fast-check for the Health_Test's property tests.
- **Team**: Pratham (Pratham2994) and Varnika (VarnikaBajpai4).
- **Trial_Project**: a small throwaway project built to settle one choice that the docs and the existing code cannot settle.

## Requirements

### Requirement 1: Web workspace

**User Story:** As a Lich developer, I want `apps/web` to be a Workspace like the others, so that it installs, checks and builds from the repo root.

#### Acceptance Criteria

1. THE Web_App SHALL contain a `package.json` with the name `@lich/web`, `"private": true` and `"type": "module"`.
2. THE Web_App SHALL declare every Web_Tool it uses in its own `package.json`.
3. THE Web_App SHALL use only the Web_Tools as its dependencies.
4. THE Web_App SHALL have no dependency on any other Workspace, including `@lich/core`.
5. THE Root_Lockfile SHALL record the Web_App and every Web_Tool, so that `npm ci` at the repo root installs the Web_App.
6. THE Web_App SHALL contain a `tsconfig.json` that extends the root `tsconfig.base.json`.
7. THE Web_App `package.json` SHALL contain no `engines` field, so that the root `engines.node` range `>=22.12` covers the Web_App on Node 22 and Node 24.
8. THE Design_Document SHALL name the exact major version of Vite, `@vitejs/plugin-react`, React, React DOM and Playwright, checked against each tool's current docs (Context7) at design time.
9. THE Design_Document SHALL state that each version named under criterion 8 supports Node 22.12 and Node 24.

Note on criterion 3: a later spec may add packages to the Web_App when its own design gives the reason. Later pages import from `@lich/core` for types only.

### Requirement 2: Placeholder page

**User Story:** As a Lich developer, I want one plain page at `/`, so that we can see the app runs and deploys before any UI is designed.

#### Acceptance Criteria

1. WHEN a browser opens `/`, THE Placeholder_Page SHALL show the text "Lich" as its only visible content.
2. THE Placeholder_Page SHALL render with the browser's default styles only, with no stylesheet, no inline styles, no font files and no images.
3. THE Placeholder_Page SHALL set the document language to `en-GB` and the document title to "Lich".
4. THE Placeholder_Page SHALL run with no animation, so that it respects `prefers-reduced-motion`.
5. THE Web_App SHALL render the Placeholder_Page with React and no client-side router library.

Note on criterion 1: the ui.md rules on keyboard access and visible focus hold with nothing to add, because the page has no interactive element and keeps the browser's default focus styles.

### Requirement 3: Health function

**User Story:** As the backend developer, I want a working `/api/health` function, so that I know serverless functions in `apps/web/api/` build and deploy.

#### Acceptance Criteria

1. WHEN the Health_Function receives a GET request to `/api/health`, THE Health_Function SHALL respond with status 200 and the JSON body `{ "ok": true }`.
2. WHEN the Health_Function responds to a GET request, THE Health_Function SHALL set the `Content-Type` header to `application/json`.
3. WHEN the Health_Function receives a GET request to `/api/health` with a query string, THE Health_Function SHALL respond with status 200 and the JSON body `{ "ok": true }`.
4. IF the Health_Function receives a request with a method other than GET, THEN THE Health_Function SHALL respond with status 405 and the header `Allow: GET` (D2).
5. THE Health_Function SHALL be written in TypeScript.
6. THE Health_Function SHALL import nothing from the single-page app's source in `apps/web/src/`.
7. THE Health_Function SHALL be a handler that takes a Web standard `Request` object and returns a Web standard `Response` object.
8. THE Health_Function SHALL have no dependency on `@vercel/node`.
9. THE Health_Function SHALL decide the 405 response of criterion 4 in its own handler code.
10. THE Vercel_Config SHALL contain no rule that matches on the request method.

Note on criteria 7 to 10: Vercel functions accept the Web standard handler form, so the Health_Test can call the handler directly and cover the 405 logic.

### Requirement 4: Vercel routing and build

**User Story:** As a Lich developer, I want Vercel to send API paths to the functions and every other path to the app, so that one deployment serves both.

#### Acceptance Criteria

1. WHEN a request path starts with `/api/` and matches a function in `apps/web/api/`, THE Vercel_Config SHALL route the request to that function.
2. IF a request path starts with `/api/` and matches no function, THEN THE Vercel_Config SHALL return status 404 and leave the Placeholder_Page out of the response.
3. WHEN a request path matches a file in the Web_App's build output, THE Vercel_Config SHALL serve that file.
4. WHEN a request path does not start with `/api/` and matches no file in the build output, THE Vercel_Config SHALL serve the single-page app's `index.html` with status 200.
5. WHEN the Vercel_Build installs dependencies, THE Vercel_Build SHALL install from the repo root with the Root_Lockfile.
6. IF the Root_Lockfile is out of date with any Workspace `package.json`, THEN THE Vercel_Build SHALL fail before building the Web_App.
7. THE Vercel_Build SHALL build the Web_App and the Health_Function on Node 22, as set by P4.
8. THE Vercel_Config SHALL use no stored secrets and no environment variables.

Note on criterion 4: this is the client-side route fallback. A later UI spec can add pages without touching the Vercel_Config.

### Requirement 5: Local development

**User Story:** As a Lich developer, I want to run the app on my machine with one command, so that I can work on pages without deploying.

#### Acceptance Criteria

1. WHEN a developer runs `npm run dev` in `apps/web` after `npm ci` at the repo root, THE Dev_Server SHALL start and print a local URL.
2. WHILE the Dev_Server runs, THE Dev_Server SHALL serve the Placeholder_Page at `/` of the printed URL.
3. WHILE the Dev_Server runs, THE Dev_Server SHALL reload the Placeholder_Page in the browser when a file under `apps/web/src/` changes.
4. THE `dev` script SHALL run under both `cmd.exe` on Windows and `sh` on macOS with the same result.

Note: the Dev_Server serves the single-page app only. `/api/*` runs only on Vercel, and the Health_Test covers the Health_Function locally.

### Requirement 6: Root scripts include the web app

**User Story:** As a Lich developer, I want the root scripts to check the Web_App with everything else, so that one set of commands covers the whole repo.

#### Acceptance Criteria

1. WHEN a developer runs the Typecheck, THE Typecheck SHALL check every TypeScript file in the Web_App: the page source, the files in `apps/web/api/`, the tests and the TypeScript config files.
2. IF any checked file in the Web_App has a type error, THEN THE Typecheck SHALL print the file, line and error and exit with a non-zero code.
3. WHEN a developer runs the Lint, THE Lint SHALL apply the recommended typescript-eslint rules to every `.ts` and `.tsx` file in the Web_App.
4. IF any checked file in the Web_App breaks a rule set to error level, THEN THE Lint SHALL print the file, line and rule and exit with a non-zero code.
5. WHEN a developer runs the Build, THE Build SHALL build the single-page app with Vite into `apps/web/dist/` (D3).
6. IF the Web_App fails to build, THEN THE Build SHALL print the error and exit with a non-zero code.
7. THE Build SHALL leave test files and the files in `apps/web/api/` out of `apps/web/dist/`.
8. WHEN a developer runs the Test_Run, THE Test_Run SHALL run the Health_Test together with the tests of every other Workspace in one Vitest run.
9. WHEN a developer runs the Test_Run, THE Test_Run SHALL leave the E2E_Test out of the run.
10. THE Web_App scripts and the Root_Scripts SHALL call only Node-based commands installed by npm, with no shell-specific commands such as `rm`, `cp`, `export` or environment variable syntax tied to one shell.
11. WHEN the Web_App joins the Root_Scripts, THE Typecheck, Lint, Test_Run and Build SHALL keep checking `packages/core` with the same results as before.
12. THE Typecheck SHALL check the page source in `apps/web/src/` with the browser (DOM) types and without the Node types.
13. THE Typecheck SHALL check the files in `apps/web/api/`, the tests and the TypeScript config files in the Web_App with the Node types.
14. IF a file in `apps/web/src/` uses a Node API, THEN THE Typecheck SHALL print the file, line and error and exit with a non-zero code.
15. IF a file in `apps/web/api/` uses a DOM global, THEN THE Typecheck SHALL print the file, line and error and exit with a non-zero code.

Note on criterion 3: the Lint adds no React lint plugins now. The UI spec can add them.

Note on criterion 15: a DOM global here means a name that only the DOM types declare, such as `window` or `document`. `Request` and `Response` are declared by both the DOM types and the Node types, so the Health_Function can use them.

### Requirement 7: Tests

**User Story:** As a Lich developer, I want one browser test and one function test, so that we know the page and the API work before a deploy.

#### Acceptance Criteria

1. THE E2E_Test SHALL open `/` in a browser and pass only when the page shows the text "Lich".
2. THE Web_App SHALL contain exactly one E2E_Test.
3. WHEN a developer runs the E2E_Run, THE E2E_Run SHALL serve the built Web_App, run the E2E_Test in Chromium, stop the server and exit (D1).
4. IF the E2E_Test fails, THEN THE E2E_Run SHALL print the failing test name and exit with a non-zero code.
5. WHEN the E2E_Test passes, THE E2E_Run SHALL exit with code 0.
6. THE Health_Test SHALL call the Health_Function's handler directly with a GET `Request` built with `new Request(...)` and pass only when the returned `Response` has status 200 and the JSON body `{ "ok": true }`.
7. THE Health_Test SHALL also call the handler with one `Request` whose method is not GET and pass only when the returned `Response` has status 405 and the header `Allow: GET` (D2).
8. THE Health_Test SHALL run with no network access and no Vercel account.

### Requirement 8: Continuous integration

**User Story:** As a Lich developer, I want CI to run the browser test on every pull request, so that a broken page cannot be merged unseen.

#### Acceptance Criteria

1. WHEN the CI_Workflow runs, THE CI_Workflow SHALL run these steps in this order: `npm ci`, Typecheck, Lint, Test_Run, Build, Chromium install, E2E_Run (D1).
2. IF any step fails, THEN THE CI_Workflow SHALL stop that job and report the job as failed.
3. THE CI_Workflow SHALL run every step on Node 22 and Node 24, as set by the `repo-skeleton` spec.
4. THE CI_Workflow SHALL keep the triggers, the read-only `contents` permission, the npm cache and the per-ref cancel rule set by the `repo-skeleton` spec.
5. THE CI_Workflow SHALL use no stored secrets and no Vercel token.

### Requirement 9: Git ignore rules

**User Story:** As a Lich developer, I want Git to ignore the files the web tools write, so that commits hold only source.

#### Acceptance Criteria

1. THE Git_Settings SHALL ignore the Playwright test output folders and report folders.
2. THE Git_Settings SHALL ignore the local `.vercel` folder.
3. THE Lint SHALL skip the Playwright output folders and the `.vercel` folder.
4. THE Git_Settings SHALL keep every rule set by the `repo-skeleton` spec, including the tracked `.kiro/` folder and the ignored `.env` files.

### Requirement 10: Scope

**User Story:** As the owner of the web pages, I want this spec to add only the frame, so that the UI spec makes every look and layout choice.

#### Acceptance Criteria

1. THE Web_App SHALL contain exactly one page, the Placeholder_Page.
2. THE Web_App SHALL contain exactly one serverless function, the Health_Function.
3. THE Web_App SHALL contain no design tokens, fonts, colours, layout components, page list or animation libraries.
4. THE Web_App SHALL contain no `src/lib/api.ts` file, because the Placeholder_Page calls no backend.
5. WHERE a choice cannot be settled from the docs or the existing code, THE Team SHALL settle the choice with one Trial_Project that holds one package and tests one question.
6. WHEN a Trial_Project has settled its choice, THE Team SHALL delete the Trial_Project or keep the Trial_Project outside the repo, so that no commit contains a Trial_Project.

Note on criterion 4: `ui.md` says pages call the backend only through `src/lib/api.ts`. The first page that calls the backend adds that file.

### Requirement 11: Done check

**User Story:** As the team, I want a clear finish line for the web shell, so that the backend and UI specs start from a known good state.

#### Acceptance Criteria

1. WHEN the Web_PR is opened, THE CI_Workflow SHALL pass on every job, including the E2E_Run.
2. WHEN the Web_PR is opened, THE Preview_Deployment SHALL serve the Placeholder_Page at `/` showing "Lich".
3. WHEN the Web_PR is opened, THE Preview_Deployment SHALL answer a GET request to `/api/health` with status 200 and the JSON body `{ "ok": true }`.
4. THE Web_PR SHALL state the Preview_Deployment URL and the results of the checks in criteria 2 and 3, checked by hand.
5. WHEN a developer runs `npm ci` and then the Root_Scripts from the repo root on Windows and on macOS with Node 22.12 or later, THE Root_Scripts SHALL each exit with code 0.
6. WHILE CI runs on Ubuntu only (`repo-skeleton` decision D2), THE Web_PR SHALL state the Windows and macOS results from criterion 5 and from `npm run dev` in `apps/web`, checked by hand.

Note on criteria 2 and 3: if Vercel's preview protection is on, the person who checks the Preview_Deployment signs in to Vercel first.
