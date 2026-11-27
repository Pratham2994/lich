# Implementation Plan: Repo Skeleton

## Overview

This plan builds the Lich monorepo skeleton in the order the design sets out. Each file's content is copied exactly from `design.md` (Components and Interfaces). Root settings come first, then the TypeScript configs, the core workspace, the lint and test configs, the lockfile, a run of the four root scripts, CI, the README and the final checks.

The implementation language is TypeScript (`~6.0.3`) on Node 22.12 or later. The only development tools are the Allowed_Tools: TypeScript, ESLint, `@eslint/js`, typescript-eslint, Vitest and `@types/node`. The design states that no correctness properties apply, so this plan has no property-based test tasks. The one committed test is the core test from the design.

Requirement 12.3 names one Skeleton_PR, so all tasks land on one branch and in one pull request. Name the branch by the `AGENTS.md` rules (for example `p1/repo-skeleton`). Pushing, opening the pull request and squash-merging are the user's actions and are not tasks here.

## Tasks

- [x] 1. Add the root manifest and the Git and editor settings
  - [x] 1.1 Create the root `package.json` and `.nvmrc`
    - Copy the Root_Manifest from the design exactly: `"private": true`, `"type": "module"`, workspaces `packages/*`, `apps/*`, `actions/*` in that order, `engines.node` `">=22.12"`, the four scripts and the six dev dependencies with the design's ranges (TypeScript `~6.0.3`)
    - Create `.nvmrc` holding `22`
    - Do not add any other dependency or script
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7, 8.1, 8.2_

  - [x] 1.2 Create `.gitignore`, `.gitattributes` and `.editorconfig`
    - Copy each file from the design exactly; keep `!.env.example` after `.env.*` in `.gitignore`
    - `.gitattributes` holds the single line `* text=auto eol=lf`
    - Do not ignore `.kiro/` or `package-lock.json`
    - `LICENSE` is LF in the index and CRLF in the working tree. If `git status` lists `LICENSE` after `.gitattributes` exists, the committed content is still unchanged; do not stage or commit `LICENSE`
    - _Requirements: 8.3, 8.4, 10.1, 10.2, 10.3, 10.4, 10.6, 11.5_

- [x] 2. Add the shared TypeScript configuration
  - [x] 2.1 Create `tsconfig.base.json`
    - Copy the Base_TSConfig from the design exactly, including `strict`, `nodenext`, `customConditions: ["@lich/source"]`, `types: ["node"]` and `verbatimModuleSyntax`
    - No `rootDir` or `outDir` in this file
    - _Requirements: 3.1, 3.2_

  - [x] 2.2 Create the root solution config `tsconfig.json` and `tsconfig.root-files.json`
    - `tsconfig.json` has `"files": []` and references `./tsconfig.root-files.json` and `./packages/core`
    - `tsconfig.root-files.json` extends the base, sets `noEmit` and `composite`, and includes only `vitest.config.ts` (not `eslint.config.js`)
    - Typecheck runs for the first time in task 7, once `vitest.config.ts` and the core workspace exist
    - _Requirements: 3.3, 3.6, 7.4_

- [x] 3. Add the placeholder core workspace
  - [x] 3.1 Create `packages/core/package.json`, `packages/core/tsconfig.json` and `packages/core/tsconfig.build.json`
    - Copy all three from the design exactly: name `@lich/core`, version `0.0.0`, `"private": true`, `"type": "module"`, the `exports` block with the `@lich/source` condition, and the `typecheck` and `build` scripts
    - `tsconfig.json` extends `../../tsconfig.base.json` with `noEmit` and `composite`, including `src` and `test`
    - `tsconfig.build.json` extends the base with `composite`, `rootDir: "src"`, `outDir: "dist"`, `tsBuildInfoFile: "dist/.tsbuildinfo"`, including `src` only
    - No dependencies of any kind in this `package.json`
    - _Requirements: 2.1, 2.2, 2.5, 3.2, 5.1, 5.2, 5.3_

  - [x] 3.2 Create `packages/core/src/index.ts`
    - The file holds only `export {};`
    - _Requirements: 2.3, 2.7_

  - [x] 3.3 Create the one core test `packages/core/test/index.test.ts`
    - Copy the test from the design exactly: it imports `../src/index.js` as a namespace and expects `Object.keys(core)` to equal `[]`
    - This is the only test file in the skeleton
    - _Requirements: 2.3, 2.4_

- [x] 4. Create the Lint_Config `eslint.config.js`
  - Copy the config from the design exactly: `// @ts-check`, `globalIgnores` for `**/dist/`, `**/coverage/` and `**/*.tsbuildinfo`, and the four layers (base type-checked layer with `projectService: true`, JavaScript layer with `disableTypeChecked` and Node globals, `.cjs` layer with `sourceType: "commonjs"`, `.cts` layer setting `allowAsImport: true` on `@typescript-eslint/no-require-imports`)
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 7.1_

- [x] 5. Create the Test_Config `vitest.config.ts`
  - Copy the config from the design exactly: `ssr.resolve.conditions` set to `["@lich/source", "module", "node", "development|production"]` and `test.include` set to `["{packages,apps,actions}/*/test/**/*.test.ts"]`
  - Do not add fast-check or a `projects` array
  - _Requirements: 6.1, 6.2, 6.6, 7.2_

- [x] 6. Install dependencies and commit the lockfile
  - Run `npm install` from the repo root to create `package-lock.json`
  - Run `npm ls --depth=0` and confirm TypeScript resolved to a 6.0.x release and the only root dev dependencies are the six Allowed_Tools
  - Confirm `package-lock.json` records the `packages/core` workspace and that `node_modules/@lich/core` links to it
  - Run `git check-ignore package-lock.json` and confirm it prints nothing
  - Stage the new files by name (not `LICENSE`) and commit with a subject such as `Add root configs, core workspace and lockfile`. No AI credit line or co-author trailer
  - _Requirements: 1.6, 1.7, 10.4_

- [x] 7. Run the four root scripts
  - [x] 7.1 Run `npm run typecheck` and check the source folders are unchanged
    - Expect exit code 0
    - Run `git status --porcelain` afterwards and expect no new or changed files (the `.tsbuildinfo` files are ignored)
    - If a script fails, find the root cause against the design. Do not change a design file's content; raise any needed change through the spec process
    - _Requirements: 3.3, 3.5, 3.6_

  - [x] 7.2 Run `npm run lint`
    - Expect exit code 0 and no "not found by the project service" error
    - _Requirements: 4.3, 4.6, 8.5_

  - [x] 7.3 Run `npm test`
    - Expect one test file, one passing test, exit code 0, and the process ending with no watch mode
    - _Requirements: 2.4, 6.2, 6.3, 6.5_

  - [x] 7.4 Run `npm run build` twice and compare the output
    - Expect exit code 0 and `packages/core/dist/` to hold `index.js`, `index.d.ts` and their maps, with no file from `test/`
    - Hash every file under each `dist/` (for example with `Get-FileHash`), run `npm run build` again, hash again and confirm the two sets match
    - Run `npm run lint` again with `dist/` present and confirm it still exits 0 and reports no `dist/` file
    - _Requirements: 4.4, 5.1, 5.2, 5.3, 5.5, 5.6_

  - [x]* 7.5 Run the failure checks and revert them
    - Add a type error to `packages/core/src/index.ts`, then to `packages/core/test/index.test.ts`, then to `vitest.config.ts`; each time confirm `npm run typecheck` exits non-zero with a `file(line,col)` message, and `npm run build` fails for the source error
    - Add a rule break (for example an unused variable) and confirm `npm run lint` exits non-zero with the file, line and rule
    - Break the core test and confirm `npm test` prints the test name and exits non-zero
    - Optionally add a scratch `.cts` file under `packages/core/src` that uses `import x = require("node:path")` and `export =`, and confirm typecheck, lint and build pass and `dist/` gets a `.cjs` file
    - Revert every change and confirm `git status --porcelain` is empty
    - _Requirements: 3.4, 4.5, 5.4, 6.4_

- [x] 8. Checkpoint: ensure all four root scripts pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Create the CI_Workflow `.github/workflows/ci.yml`
  - Copy the workflow from the design exactly: triggers on `pull_request` and on `push` to `main`, top-level `permissions: contents: read`, the per-ref `concurrency` group with `cancel-in-progress: true`, one `check` job on `ubuntu-latest` with matrix `node: [22, 24]` and `fail-fast: false`
  - Steps in order: `actions/checkout@v5`, `actions/setup-node@v5` with `cache: npm`, `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
  - No secrets anywhere in the file
  - _Requirements: 7.3, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10_

- [x] 10. Write the README
  - Create `README.md` from the design outline: one paragraph on what Lich is, consistent with `.kiro/steering/product.md`; Node 22.12 or later as a prerequisite with a pointer to `.nvmrc`; install with `npm ci`; the four root scripts with one line each; a pointer to `.kiro/steering/structure.md`; the MIT licence with a pointer to `LICENSE`
  - British English, plain short sentences, no em dashes
  - Run `node "$env:USERPROFILE\.kiro\skills\plain-writing\scripts\slop.js" README.md` and fix what it flags
  - Leave `LICENSE` unchanged
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

- [x] 11. Run the final checks and prepare the pull request
  - [x] 11.1 Run the clean-install check on Windows
    - From the repo root on this Windows machine, run `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`, and record `node --version` and each exit code
    - Every command must exit 0
    - _Requirements: 1.6, 8.1, 8.5, 12.1_

  - [x] 11.2 Check the ignore rules
    - Run `git check-ignore -v` on `node_modules/x`, `packages/core/dist/index.js`, `packages/core/tsconfig.tsbuildinfo`, `coverage/x`, `a.log`, `.env`, `.env.local` and `apps/web/.env.production`, and confirm each is ignored
    - Run `git check-ignore -v` on `package-lock.json`, `.env.example` and `apps/web/.env.example`, and confirm each prints nothing
    - Run `git ls-files .kiro | git check-ignore --stdin` and confirm it prints nothing
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [x] 11.3 Check the fixed facts in the diff
    - Run `git diff --exit-code origin/main -- LICENSE` and confirm no change
    - Run `npm query .workspace` and confirm `@lich/core` is the only workspace, with no dependencies
    - Read every `scripts` entry in both `package.json` files and confirm none uses `rm`, `cp`, `export` or shell variable syntax
    - Run `git ls-files --eol` and confirm every new file is LF in the index
    - Run `git diff --name-only origin/main` and confirm the diff holds only the Skeleton files from the design's file tree plus the spec files under `.kiro/specs/repo-skeleton/`
    - _Requirements: 1.7, 2.5, 2.6, 2.7, 8.2, 8.3, 8.5, 11.5_

  - [x] 11.4 Prepare the Skeleton_PR description text
    - Write the text in the task report, not as a file in the repo
    - Title: a short imperative sentence such as `Add the monorepo skeleton`. No AI credit line, co-author trailer or emojis
    - State the Windows results from task 11.1 (Node version and the exit code of each command)
    - Add a macOS section with the same commands and empty result lines. This Windows machine cannot run macOS, so a team member runs `npm ci` and the four root scripts on macOS by hand and fills it in before merge
    - List the manual checks for the reviewer: the scratch `.cts` check from the design, and the 9.10 check (push two commits in quick succession and confirm the first CI run is cancelled)
    - Note that CI runs on Ubuntu only while the repo is private (D2)
    - _Requirements: 9.10, 12.2, 12.3, 12.4_

  - [x] 11.5 Tick the tasks and commit
    - Tick the finished tasks in this `tasks.md`, as `AGENTS.md` requires for the same pull request
    - Check the staged diff for secrets and `.env` files, stage files by name (not `LICENSE`) and commit with a subject such as `Add CI workflow and README`
    - Do not push, open the pull request or merge
    - _Requirements: 12.3_

- [x] 12. Final checkpoint: ensure all checks pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster first pass.
- There are no property-based test tasks, because the design's Correctness Properties section states that none apply.
- Each task references requirement clauses for traceability. Fixed-content criteria are covered by copying the design's files exactly and by the reads in task 11.3.
- CI passing on the Skeleton_PR (12.3), the 9.10 cancel check and the macOS run (12.2) happen after the user pushes the branch. Task 11.4 prepares the text for them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4", "5"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7.1"] },
    { "id": 6, "tasks": ["7.2"] },
    { "id": 7, "tasks": ["7.3"] },
    { "id": 8, "tasks": ["7.4"] },
    { "id": 9, "tasks": ["7.5"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9", "10"] },
    { "id": 12, "tasks": ["11.1"] },
    { "id": 13, "tasks": ["11.2", "11.3"] },
    { "id": 14, "tasks": ["11.4"] },
    { "id": 15, "tasks": ["11.5"] },
    { "id": 16, "tasks": ["12"] }
  ]
}
```
