# Implementation Plan: soul-spec

## Overview

This plan builds `packages/soul-spec` (`@lich/soul-spec`) in small steps. Task 1 sets up the package and the root edits. The sub-tasks in 2 and 3 each own their own files, so sub-tasks in the same group can run in parallel. Task 4 wires everything into `soulToSpec`. Task 5 adds the fixture soul, the expected files and the one end-to-end test. Task 6 runs the full root suite.

All code is TypeScript. Until task 6, each task ends with the checks scoped to this package, and all three must pass:

- typecheck: `npx tsc -b packages/soul-spec/tsconfig.json`
- lint: `npx eslint packages/soul-spec`
- build: `npx tsc -b packages/soul-spec/tsconfig.build.json`

The root `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` run at most twice in this spec: once in task 6, and once more only if task 6 needs a fix.

All tasks run on the branch `p2/soul-spec`. Each top-level task ends with one commit, with a short imperative subject and no AI credit line, and `git push -u origin p2/soul-spec`. No pull request is opened in this spec.

## Tasks

- [ ] 1. Set up `@lich/soul-spec` and the root edits
  - Create `packages/soul-spec/package.json` by copying `packages/scanner/package.json`: name `@lich/soul-spec`, private, `type: module`, the `exports` entry with the `@lich/source` condition, and `typecheck` and `build` scripts that call `tsc -b`. The only dependency is `@lich/core`.
  - Create `packages/soul-spec/tsconfig.json` (src, test and scripts, no emit) and `packages/soul-spec/tsconfig.build.json` (src only, to `dist`), following `packages/scanner`. Both reference `../core`.
  - Write `src/index.ts` with `SoulInput`, `AdvisoryDetail`, `SoulToSpecInput`, `SpecFiles`, `SpecOutput` and the `soulToSpec` signature exactly as the design's "index.ts" section gives them. The body throws "not implemented" until task 4.
  - Add one reference, `./packages/soul-spec`, to the root `tsconfig.json`.
  - Add a block for `packages/soul-spec/src/**` to `eslint.config.js` with the scanner's `no-restricted-imports` rule for `node:` and the message "The soul-spec source must not depend on Node built-ins." Leave the scanner block as it is.
  - Run `npm install` so `package-lock.json` gets the new workspace. Check that no other lockfile entry changed. The other team member reviews the root edits.
  - Owns: `packages/soul-spec/package.json`, `packages/soul-spec/tsconfig.json`, `packages/soul-spec/tsconfig.build.json`, `packages/soul-spec/src/index.ts`, root `tsconfig.json`, `eslint.config.js`, `package-lock.json`.
  - Run the scoped checks, then commit ("Add the soul-spec package scaffold") and push.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.8_

- [ ] 2. Write the modules that build clauses from souls
  - [ ] 2.1 Write `src/render.ts`
    - `renderValue`, `renderArgs` and `renderOutcome` as in the design's "render.ts" section and its table, one fixed form per kind.
    - Read the Tagged_Value fields only, never `decode`. Resolve a `tableRef` through the soul's Value_Table, and render a missing key as `tableRef(<first 12 chars of key>)`.
    - Cut strings, RegExp sources and error messages at 80 characters with the length suffix.
    - Owns: `packages/soul-spec/src/render.ts`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ] 2.2 Write `src/ears.ts`
    - `Clause`, `current`, `expected`, `unchanged` and `oneLine` as in the design's "ears.ts" section.
    - `oneLine` turns every run of whitespace, newlines included, into one space and trims the result.
    - Owns: `packages/soul-spec/src/ears.ts`.
    - _Requirements: 5.3_

  - [ ] 2.3 Write `src/group.ts`
    - `CallGroup` and `groupCalls` as in the design's "group.ts" section.
    - Pass 1 builds the `instanceId` index keyed by `<soul position>:<instanceId>`, first creating call wins. Pass 2 computes the Group_Key from the design's table and counts each call in exactly one group, in order of first appearance.
    - Write an empty `exportPath` as `default`. An unknown `instanceId` gives `<kind> #<member>`.
    - Owns: `packages/soul-spec/src/group.ts`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [ ] 2.4 Check and commit group 2
    - Run the scoped checks, then commit ("Add soul-spec grouping, rendering and clauses") and push.

- [ ] 3. Write the reason rules and the file writers
  - [ ] 3.1 Write `src/reason.ts`
    - `reasonClauses` walks `deadReasons` once in list order and returns the Current and Expected clauses from the design's "reason.ts" table. `replaceable` adds none.
    - `isSlowInput` is true for `CWE-1333`, or for `CWE-400` when some call in any soul has a top-level argument or result that is a `regexp` after `tableRef` lookup.
    - The attack text falls back from Bad_Inputs (joined with `"; "`) to the Advisory_Details summary to the Advisory id. The label adds `, also <aliases>`. Pass every input text through `oneLine`.
    - Owns: `packages/soul-spec/src/reason.ts`.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7_

  - [ ] 3.2 Write `src/write.ts`
    - `packagePart`, `writeConfig`, `writeBugfix`, `writeDesign`, `writeTasks` and `ClauseCounts` as in the design's "write.ts" section and the "Generated file outlines".
    - Number the clauses `1.n`, `2.n` and `3.n`. Write an empty clause-number list as `none`. Use `revivalDir(packageName)` from `@lich/core` for the revival folder.
    - Build each file as an array of lines and return `lines.join("\n") + "\n"`. The config text is exactly the text in Requirement 2.2. No `tasks.meta.json` and no `## Task Dependency Graph` section in the generated `tasks.md`.
    - Owns: `packages/soul-spec/src/write.ts`.
    - _Requirements: 2.1, 2.2, 2.4, 5.1, 5.2, 5.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 8.2_

  - [ ] 3.3 Check and commit group 3
    - Run the scoped checks, then commit ("Add soul-spec reason rules and file writers") and push.

- [ ] 4. Wire `soulToSpec` in `src/index.ts`
  - Follow the design's "Data flow": check input, folder name, group, Unchanged clauses for the first 30 Call_Groups plus the Pointer_Clause when there are more, reason clauses, then the four files.
  - Throw a `TypeError` for an empty `souls` list and for an empty Package_Part, with the messages in the design's "Error Handling". Let `revivalDir` errors through unchanged.
  - Default the spec id to `globalThis.crypto.randomUUID()`.
  - Confirm no file under `src/` contains the text `url-regex`.
  - Owns: `packages/soul-spec/src/index.ts`.
  - Run the scoped checks, then commit ("Wire soulToSpec") and push.
  - _Requirements: 1.2, 1.3, 1.4, 1.6, 1.7, 2.3, 5.4, 5.5, 8.1_

- [ ] 5. Add the fixture soul, the expected files and the end-to-end test
  - [ ] 5.1 Write `scripts/make-url-regex-soul.ts` and commit its soul
    - Follow the design's "Fixture script" steps 1 to 6: load `url-regex` from `fixtures/capture/node_modules` with `createRequire`, run the six fixed calls, encode with `encode` from `packages/core/dist`, take the integrity from `fixtures/capture/package-lock.json`, intern large values, set the checksum with `soulChecksum`, and stop unless `validateSoul` accepts the soul.
    - Build core first if `packages/core/dist` is out of date (`npx tsc -b packages/core/tsconfig.build.json`). Run the script once with `node --experimental-strip-types packages/soul-spec/scripts/make-url-regex-soul.ts`.
    - Owns: `packages/soul-spec/scripts/make-url-regex-soul.ts`, `packages/soul-spec/test/fixtures/url-regex.soul.json`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [ ] 5.2 Write `scripts/write-expected.ts` and commit the expected files
    - Call `soulToSpec` from `packages/soul-spec/dist` with the input in the design's "Testing Strategy" and write the four files under `test/fixtures/expected/`. Run it once after the scoped build.
    - Read the four files by hand against the format rules: the sections and their order, the clause forms, exactly 3 Unchanged clauses (`call default`, `method default#test`, `method default#match`), the Validates lines, `\n` line endings with one final `\n`, and the exact `.config.kiro` text.
    - Owns: `packages/soul-spec/scripts/write-expected.ts`, `packages/soul-spec/test/fixtures/expected/.config.kiro`, `packages/soul-spec/test/fixtures/expected/bugfix.md`, `packages/soul-spec/test/fixtures/expected/design.md`, `packages/soul-spec/test/fixtures/expected/tasks.md`.
    - _Requirements: 7.1, 7.2, 7.7, 8.2_

  - [ ] 5.3 Write `test/soul-spec.e2e.test.ts`
    - Read the committed soul, replace `globalThis.fetch` with a function that throws, and call `soulToSpec` with the fixed input and the spec id `00000000-0000-4000-8000-000000000000`.
    - Check the six points in the design's "Testing Strategy" with plain fixed values: the folder name, `===` against each expected file, the Bug Analysis headings, clause forms and 3 Unchanged clauses, the two properties, the parsed `.config.kiro`, and the same text on a second call.
    - Run it alone with `npx vitest run packages/soul-spec`.
    - Owns: `packages/soul-spec/test/soul-spec.e2e.test.ts`.
    - _Requirements: 8.1, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [ ] 5.4 Check and commit group 5
    - Run the scoped checks, then commit ("Add the soul-spec end-to-end test") and push.

- [ ] 6. Final checkpoint
  - Run the root `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. If one fails, fix it and run the four once more. This is the last root run.
  - Tick every task in this file, commit ("Tick the soul-spec tasks") and push. Stop here. Do not open a pull request.

## Notes

- No unit tests and no property-based tests, as `testing.md` requires. The generated revival `design.md` keeps its two properties because `lich-cli check` checks them.
- Never edit the committed soul or the expected files to make the test pass. Fix the code, then regenerate the expected files with `write-expected.ts` and review the diff.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["2.4"] },
    { "id": 3, "tasks": ["3.1", "3.2"] },
    { "id": 4, "tasks": ["3.3"] },
    { "id": 5, "tasks": ["4"] },
    { "id": 6, "tasks": ["5.1"] },
    { "id": 7, "tasks": ["5.2"] },
    { "id": 8, "tasks": ["5.3"] },
    { "id": 9, "tasks": ["5.4"] },
    { "id": 10, "tasks": ["6"] }
  ]
}
```
