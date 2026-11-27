# Implementation Plan: Web Shell

## Overview

This plan adds `apps/web` in the order the design sets out. Each file's content is copied exactly from `design.md` (Components and Interfaces). The workspace manifest and the lockfile come first, then the two TypeScript projects, the page, the Health_Function and its test, the Vercel_Config, the lint and Git edits, the Playwright test and the root `test:e2e` script. After a checkpoint come the verification steps, the CI change, the Vercel preconditions, the final checks and the by-hand Preview_Deployment checks.

The implementation language is TypeScript, using the root `typescript` `~6.0.3`. The Web_App adds only the Web_Tools from the design's version table. The design has a Correctness Properties section with two properties, both for the Health_Function, so this plan has two property test tasks inside the Health_Test. The only other tests are the plain GET example in the Health_Test and the one Playwright E2E_Test. No other unit tests are added.

Requirement 11 names one Web_PR, so all tasks land on one branch and in one pull request. Pratham drives this spec, so the branch uses the `p1/` prefix from `AGENTS.md` (for example `p1/web-shell`). Branch from the latest `origin/main`, and merge `main` into the branch before opening the pull request. Pushing, opening the pull request and squash-merging are the user's actions and are not tasks here.

## Tasks

- [x] 1. Add the web workspace manifest and install it
  - [x] 1.1 Create `apps/web/package.json`
    - Copy the Web_App manifest from the design exactly: name `@lich/web`, version `0.0.0`, `"private": true`, `"type": "module"`, the scripts `dev`, `build`, `preview` and `test:e2e`, React and React DOM as dependencies, and the six dev dependencies with the design's ranges
    - No `engines` field and no dependency on any other workspace, including `@lich/core`
    - No dependency beyond the Web_Tools, and no `@vercel/node`
    - Every script is a Node command from `node_modules/.bin` with no shell-specific syntax
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.7, 3.8, 5.4, 6.10_

  - [x] 1.2 Install from the root and commit the lockfile
    - Run `npm install` from the repo root
    - Run `npm ls --workspace @lich/web --depth=0` and confirm each Web_Tool resolved to the major in the design's version table: Vite 8, `@vitejs/plugin-react` 6, React 19, React DOM 19, `@types/react` 19, `@types/react-dom` 19, `@playwright/test` 1, fast-check 4
    - Confirm `package-lock.json` records `apps/web` and every Web_Tool, and that `node_modules/@lich/web` links to `apps/web`
    - Confirm the root `package.json` dev dependencies are unchanged
    - Stage `apps/web/package.json` and `package-lock.json` by name and commit with a subject such as `Add the web workspace manifest`. No AI credit line or co-author trailer
    - _Requirements: 1.5, 1.8, 1.9_

- [x] 2. Add the two TypeScript projects
  - [x] 2.1 Create `apps/web/tsconfig.src.json` and `apps/web/tsconfig.json`
    - Copy both from the design exactly
    - `tsconfig.src.json` (browser project) extends `../../tsconfig.base.json` with `noEmit`, `composite`, `tsBuildInfoFile: "./tsconfig.src.tsbuildinfo"`, `lib: ["es2024", "dom", "dom.iterable"]`, `types: []`, `module: "preserve"`, `moduleResolution: "bundler"` and `jsx: "react-jsx"`, and includes `src` only
    - `tsconfig.json` (Node project) extends the base with `noEmit` and `composite` only, and includes `api`, `test`, `e2e`, `vite.config.ts` and `playwright.config.ts`
    - `apps/web/tsconfig.json` has no `references` and does not include `src`, because Vercel reads it to compile the Health_Function
    - _Requirements: 1.6, 6.1, 6.12, 6.13_

  - [x] 2.2 Add the two web references to the root `tsconfig.json`
    - Add `{ "path": "./apps/web" }` and `{ "path": "./apps/web/tsconfig.src.json" }` after the existing two references, as in the design's root solution config
    - Do not change `tsconfig.base.json` or `tsconfig.root-files.json`
    - Typecheck runs for the first time in task 8, once every included file exists
    - _Requirements: 6.1, 6.11_

- [x] 3. Add the Placeholder_Page and the Vite config
  - Create `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`, `apps/web/src/vite-env.d.ts` and `apps/web/vite.config.ts`, each copied exactly from the design
  - `index.html` sets `lang="en-GB"` and `<title>Lich</title>` and loads `/src/main.tsx`
  - `App.tsx` renders only a `<main>` with an `<h1>Lich</h1>`
  - `main.tsx` mounts `App` with `createRoot` inside `StrictMode`, and throws if `#root` is missing
  - `vite.config.ts` uses the React plugin and fixes the preview port to 4173 with `strictPort`
  - No stylesheet, inline style, font, image, animation, router library, design token, layout component or `src/lib/api.ts`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 6.5, 6.7, 10.1, 10.3, 10.4_

- [x] 4. Add the Health_Function and the Health_Test
  - [x] 4.1 Create `apps/web/api/health.ts`
    - Copy the handler from the design exactly: a default-export object with a `fetch(request: Request): Response` method
    - A non-GET request returns `new Response(null, { status: 405, headers: { Allow: "GET" } })`; a GET returns `Response.json({ ok: true })`
    - The file imports nothing, so it imports nothing from `src/` and does not use `@vercel/node`
    - This is the only file in `apps/web/api/`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 10.2_

  - [x] 4.2 Create `apps/web/test/health.test.ts` with the plain GET example
    - Import `fc` from `fast-check`, `expect` and `test` from `vitest`, and `health` from `../api/health.js`, and set `base` to `https://lich.test/api/health`, as in the design
    - Add the test "a plain GET answers 200 with the JSON body { ok: true }" exactly as in the design
    - Run `npm test` and confirm the core test and this test pass with no network access
    - _Requirements: 3.1, 7.6, 7.8_

  - [x] 4.3 Write the property test for GET with any query string
    - **Property 1: A GET answers 200 with the ok body, whatever the query string**
    - Add the test tagged `Feature: web-shell, Property 1: ...` from the design: `fc.webQueryParameters()` builds the query string, and each response must have status 200 and `content-type` `application/json`, at `numRuns: 100`
    - **Validates: Requirements 3.1, 3.2, 3.3, 7.6**

  - [x] 4.4 Write the property test for any non-GET method
    - **Property 2: Any non-GET method answers 405 with an Allow header of GET**
    - Add the `excluded` set and the `nonGetMethod` generator from the design: `fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,11}$/)` filtered to drop any token that is `GET`, `CONNECT`, `TRACE` or `TRACK` when upper-cased, with the design's comment on why
    - Add the test tagged `Feature: web-shell, Property 2: ...`: each response must have status 405 and an `allow` header of `GET`, at `numRuns: 100`
    - Run `npm test` and confirm all three Health_Test tests pass. An `UNDICI-FETCH-patch` warning from Node does not fail the run
    - **Validates: Requirements 3.4, 7.7**

- [x] 5. Create the Vercel_Config `apps/web/vercel.json`
  - Copy the config from the design exactly: `$schema`, `framework: "vite"`, top-level `installCommand: "cd ../.. && npm ci"`, a `functions` entry for `api/**/*.ts` that sets only `installCommand: "cd ../.. && npm ci"`, and one rewrite `{ "source": "/((?!api/).*)", "destination": "/index.html" }`
  - No `buildCommand`, no `outputDirectory`, no rule that matches on the request method, no secret and no environment variable
  - _Requirements: 3.10, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 10.2_

- [x] 6. Edit the Lint_Config `eslint.config.js`
  - Add `tsx` to the TypeScript file glob: `**/*.{js,mjs,cjs,ts,mts,cts,tsx}`
  - Add `**/test-results/`, `**/playwright-report/`, `**/blob-report/`, `**/playwright/.cache/` and `**/.vercel/` to the existing `globalIgnores`, keeping the three entries already there
  - Add the block from the design straight after the main TypeScript block: `files: ["apps/web/src/**/*.{ts,tsx}"]` with `projectService: false` and `project: "./apps/web/tsconfig.src.json"`
  - Add no React lint plugin
  - _Requirements: 6.3, 6.4, 6.12, 9.3_

- [x] 7. Add the Git ignore rules to `.gitignore`
  - Add `test-results/`, `playwright-report/`, `blob-report/`, `**/playwright/.cache/` and `.vercel`, as in the design
  - Keep every existing rule. Do not ignore `.kiro/` and keep `!.env.example` after `.env.*`
  - Do not change `.gitattributes` or `.editorconfig`
  - _Requirements: 9.1, 9.2, 9.4_

- [x] 8. Add the E2E_Test and the root `test:e2e` script
  - [x] 8.1 Create `apps/web/playwright.config.ts` and `apps/web/e2e/home.spec.ts`
    - Copy both from the design exactly
    - The config sets `testDir: "e2e"`, `forbidOnly` and `reuseExistingServer` from `process.env.CI`, `retries: 0`, the `list` reporter, one `chromium` project, and a `webServer` that runs `npm run preview` on `http://localhost:4173`
    - The spec file holds exactly one test, "the home page shows Lich", which checks the "Lich" heading and the page title
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

  - [x] 8.2 Add the `test:e2e` script to the root `package.json`
    - Add `"test:e2e": "npm run test:e2e --workspace @lich/web"`, as in the design
    - Leave `typecheck`, `lint`, `test` and `build` unchanged, so `npm test` stays a Vitest-only run
    - _Requirements: 6.8, 6.9, 6.10, 7.3_

- [x] 9. Checkpoint: ensure the root scripts pass
  - Run `npx playwright install chromium` once on this machine if Chromium is not installed yet
  - Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e` from the repo root and expect each to exit 0
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Verify the root scripts cover the Web_App
  - [x] 10.1 Check what each root script covers
    - Run `npm run typecheck` and then `git status --porcelain`, and expect no new or changed tracked files (the `.tsbuildinfo` files are ignored)
    - Run `npm test` and confirm the run lists the core test file and `apps/web/test/health.test.ts`, and no file from `apps/web/e2e/`
    - Run `npm run build` and confirm `apps/web/dist/` holds `index.html` and files under `assets/` only, with nothing from `test/`, `e2e/` or `api/`
    - Confirm `packages/core/dist/` still holds `index.js`, `index.d.ts` and their maps, and the core test still passes
    - If a script fails, find the root cause against the design. Do not change a design file's content; raise any needed change through the spec process
    - _Requirements: 6.1, 6.5, 6.7, 6.8, 6.9, 6.11_

  - [x] 10.2 Run the type-environment checks and revert them
    - Add `export const v = process.env.X;` to `apps/web/src/App.tsx`, run `npm run typecheck`, and confirm it exits non-zero with a `file(line,col)` message such as `TS2591: Cannot find name 'process'`
    - Remove that line. Add `export const w = window;` to `apps/web/api/health.ts`, run `npm run typecheck`, and confirm it exits non-zero with a located `TS2304` error for `window`
    - Replace that line with `export const d = document;`, run `npm run typecheck`, and confirm it exits non-zero with a located error for `document`
    - Revert every change, run `npm run typecheck` again to confirm exit 0, and confirm `git status --porcelain` shows no change to these files
    - _Requirements: 6.2, 6.12, 6.13, 6.14, 6.15_

  - [x] 10.3 Run Step L1: Lint uses the browser project for `src/`
    - Run `npm run lint` on a clean tree. It must exit 0. `src/main.tsx` uses `document.getElementById` and must pass the type-aware rules such as `@typescript-eslint/no-unsafe-call` and `@typescript-eslint/no-unsafe-assignment`
    - Confirm the Lint output contains no "was not found by the project service" message
    - Add `export const v: string = process.env.X ?? "";` to `apps/web/src/App.tsx` and run `npm run lint` again. It must exit non-zero with `@typescript-eslint/no-unsafe-member-access` on that line, which shows `src/` was linted without the Node types
    - Remove the line, run `npm run lint` to confirm exit 0, and confirm `git status --porcelain` shows no change to `App.tsx`
    - _Requirements: 6.3, 6.4, 6.12_

  - [x] 10.4 Run the other failure checks and revert them
    - Add an unused variable to `apps/web/src/App.tsx` and confirm `npm run lint` exits non-zero with the file, line and rule
    - Add a syntax error to `apps/web/src/main.tsx` and confirm `npm run build` prints the error and exits non-zero
    - Change the expected status in the plain GET example in `apps/web/test/health.test.ts` and confirm `npm test` prints the test name and exits non-zero
    - Change the heading text in `apps/web/src/App.tsx`, run `npm run build` and `npm run test:e2e`, and confirm the E2E_Run prints the failing test name and exits non-zero
    - Revert every change, rebuild, and confirm `git status --porcelain` shows no change to these files
    - _Requirements: 6.4, 6.6, 7.4_

- [x] 11. Edit the CI_Workflow `.github/workflows/ci.yml`
  - Add two steps after `npm run build`: `npx playwright install --with-deps chromium`, then `npm run test:e2e`, as in the design
  - Keep the triggers, `permissions: contents: read`, the per-ref `concurrency` group with `cancel-in-progress: true`, the `node: [22, 24]` matrix with `fail-fast: false`, and `cache: npm`
  - No secret and no Vercel token anywhere in the file
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

- [x] 12. Checkpoint: Vercel preconditions before the Web_PR
  - These are human steps in the Vercel dashboard. Pratham does them; no code does them
  - P1: the Vercel_Project at https://lich-teal.vercel.app exists and is connected to the GitHub repo, so every pull request gets a Preview_Deployment
  - P2: the Root Directory is set to `apps/web`
  - P3: the setting that lets the build read files outside the Root Directory is on
  - P4: the Node.js Version is set to 22.x
  - In Build and Deployment settings, the Build Command and Output Directory override toggles are off, so the Vite preset's `vite build` and `dist` apply
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Run the final checks and prepare the Web_PR
  - [x] 13.1 Run the clean-install check on Windows
    - From the repo root on this Windows machine, run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e`, and record `node --version` and each exit code
    - Every command must exit 0
    - _Requirements: 1.5, 11.5_

  - [x] 13.2 Check the ignore rules
    - Run `git check-ignore -v` on `apps/web/test-results/x`, `apps/web/playwright-report/x`, `apps/web/blob-report/x`, `apps/web/playwright/.cache/x`, `apps/web/.vercel/x`, `apps/web/dist/index.html` and `apps/web/tsconfig.src.tsbuildinfo`, and confirm each is ignored
    - Run `git check-ignore -v` on `.env`, `.env.local` and `apps/web/.env.production` and confirm each is still ignored. Run it on `.env.example` and `package-lock.json` and confirm each prints nothing
    - Run `git ls-files .kiro | git check-ignore --stdin` and confirm it prints nothing
    - _Requirements: 9.1, 9.2, 9.4_

  - [x] 13.3 Check the fixed facts in the diff
    - Run `npm query .workspace` and confirm `@lich/web` lists no other workspace as a dependency and `@lich/core` is unchanged
    - Read `apps/web/package.json` and confirm it has no `engines` field, only the Web_Tools as dependencies, and no `@vercel/node`
    - Read every `scripts` entry in the root and web `package.json` files and confirm none uses `rm`, `cp`, `export` or shell variable syntax
    - Read `apps/web/vercel.json` and confirm it has no method rule, no environment variable and no secret. Read `ci.yml` and confirm it has no secret and no Vercel token
    - Confirm `apps/web/src/` holds only `main.tsx`, `App.tsx` and `vite-env.d.ts`, that `apps/web/api/` holds only `health.ts`, and that no `src/lib/api.ts` exists
    - Run `git ls-files --eol` and confirm every new file is LF in the index
    - Run `git diff --name-only origin/main` and confirm the diff holds only the files in the design's file tree, the root files the design lists as changing, `package-lock.json`, and the spec files under `.kiro/specs/web-shell/`. No Trial_Project file is in the diff
    - _Requirements: 1.3, 1.4, 1.7, 3.8, 3.10, 4.8, 6.10, 8.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [x] 13.4 Prepare the Web_PR description text
    - Write the text in the task report, not as a file in the repo
    - Title: a short imperative sentence such as `Add the web app shell`. No AI credit line, co-author trailer or emojis
    - State the Windows results from task 13.1 (Node version and the exit code of each command)
    - Add a Windows `npm run dev` section with empty result lines: in `apps/web`, the Dev_Server prints a local URL, `/` shows "Lich", and editing `src/App.tsx` reloads the page. The developer runs this by hand in their own terminal, because it is a long-running process
    - Add a macOS section with the same root commands, `npm run test:e2e` and the `npm run dev` checks, with empty result lines. This Windows machine cannot run macOS, so a team member fills it in before merge
    - Add a Preview_Deployment section with an empty URL line and the empty result lines from task 14
    - Note that CI runs on Ubuntu only (`repo-skeleton` decision D2)
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 11.4, 11.6_

  - [x] 13.5 Tick the tasks and commit
    - Tick the finished tasks in this `tasks.md`, as `AGENTS.md` requires for the same pull request
    - Check the staged diff for secrets and `.env` files, stage files by name and commit with a subject such as `Add the web app shell and its tests`. No AI credit line or co-author trailer
    - Do not push, open the pull request or merge
    - _Requirements: 11.1_

- [~] 14. Checkpoint: by-hand Preview_Deployment checks on the Web_PR
  - These run after the user pushes the branch and opens the Web_PR. If Vercel's preview protection is on, sign in to Vercel first
  - CI passes on both Node 22 and Node 24 jobs, including the Chromium install and the E2E_Run
  - The build log shows the Framework Preset as Vite, shows ``Running "install" command: `cd ../.. && npm ci` `` twice (once for the app, once for the function), and shows no plain `npm install`
  - The build log shows `vite build` writing `dist/`, and shows `api/health.ts` compiled with no TypeScript error
  - Opening `/` on the Preview_Deployment shows "Lich"
  - A GET to `/api/health` answers status 200 with the body `{"ok":true}`
  - A path such as `/some/page` answers 200 with the single-page app, and a path such as `/api/missing` answers 404 with no page HTML
  - Add the preview URL and each result to the Web_PR description, then tick tasks 14 and 15 in a follow-up commit on the same branch
  - If any check fails, fix it in a follow-up through the spec process. Do not fix it by changing `tsconfig.base.json`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 11.1, 11.2, 11.3, 11.4_

- [~] 15. Final checkpoint: ensure all checks pass
  - Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:e2e` from the repo root and expect each to exit 0
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster first pass. Task 10.4 is the only optional task.
- The Health_Test tasks (4.2, 4.3, 4.4) are not optional, because Requirements 7.6 and 7.7 require the GET and non-GET checks. Each property from the design has its own task, tagged with its property number.
- The type-environment checks (10.2) and Step L1 (10.3) are not optional, because the design names them as the checks for Requirements 6.3 and 6.12 to 6.15.
- Requirements 1.8 and 1.9 are met by the design's version table. Task 1.2 confirms the installed majors match it.
- Requirements 4.1 to 4.7, 11.2 and 11.3 depend on Vercel, so they are checked by hand on the Preview_Deployment in task 14. Requirements 5.1 to 5.3 and 11.6 need `npm run dev` and macOS, so task 13.4 prepares the lines a person fills in.
- Each task references requirement clauses for traceability. Fixed-content criteria are covered by copying the design's files exactly and by the reads in task 13.3.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "2.2"] },
    { "id": 3, "tasks": ["3", "4.1", "5", "6", "7", "8.1", "8.2"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["4.3"] },
    { "id": 6, "tasks": ["4.4"] },
    { "id": 7, "tasks": ["9"] },
    { "id": 8, "tasks": ["10.1"] },
    { "id": 9, "tasks": ["10.2"] },
    { "id": 10, "tasks": ["10.3"] },
    { "id": 11, "tasks": ["10.4"] },
    { "id": 12, "tasks": ["11"] },
    { "id": 13, "tasks": ["12"] },
    { "id": 14, "tasks": ["13.1"] },
    { "id": 15, "tasks": ["13.2", "13.3"] },
    { "id": 16, "tasks": ["13.4"] },
    { "id": 17, "tasks": ["13.5"] },
    { "id": 18, "tasks": ["14"] },
    { "id": 19, "tasks": ["15"] }
  ]
}
```
