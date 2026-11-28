# Implementation Plan: checker-core

## Overview

This plan builds `packages/checker` (`@lich/checker`) in small steps, one module per task. Task 1 sets up the package and writes the shared types. Task 2 writes the fixtures, so later tasks can read real souls while they write the code. Tasks 3 to 9 write the Network_Guard, the Installer, the Worker, the Side_Controller, the Replay_Engine, the Report_Builder and the Check_Function, in that order, and task 9 wires them together behind `check`.

All code is TypeScript. The team's testing rules apply: there are no unit tests and no property-based tests. Every task before the end-to-end tests ends with `npm run typecheck`, `npm run lint` and `npm run build`, the root scripts in `package.json`. Task 11 writes and first runs the E2E_Tests, and task 12 runs every check once more. Task 13 blocks IPC from package code and adds the forge test. Task 14 merges `main` and runs every check. Task 15 answers the two review notes on PR #7: the "network blocked by a guard" wording and the refusal of tarball paths that differ only in case.

Each task has a "Files" line with the files it creates or changes. `src/worker.cts` (tasks 5.1 and 5.2) and `src/side.ts` (tasks 6.1 and 6.2) have two owners because each is too large for one small task. `src/protocol.ts` (tasks 1 and 9), `src/replay.ts` (tasks 7 and 9) and `src/report.ts` (tasks 8 and 9) have two owners because task 9 also changes how the First_Difference is chosen. Those tasks say what each one adds, and they run in different waves.

No file in `packages/checker/src/` names a particular package or branches on one (Requirement 20.1).

## Tasks

- [x] 1. Set up the `@lich/checker` package and its shared types
  - Files: `packages/checker/package.json`, `packages/checker/tsconfig.json`, `packages/checker/tsconfig.build.json`, `packages/checker/src/protocol.ts`, `packages/checker/src/errors.ts`, `tsconfig.json`, `eslint.config.js`, `.gitattributes`, `package-lock.json`
  - Run every task in this plan on the existing branch `p1/checker-core`, and create no other branches. This spec uses one branch and one pull request, an exception to the one-task-per-branch rule in `AGENTS.md`, because each task builds on the one before.
  - Write `package.json` as the design's "Package layout" gives it: `@lich/checker`, private, `"type": "module"`, the `exports` map with the `@lich/source`, `types` and `default` conditions, the `typecheck` and `build` scripts, and `"dependencies": { "@lich/core": "*" }` with no other runtime dependency. Run `npm install` at the root so `package-lock.json` gains the workspace.
  - Write `tsconfig.json` (src and test, a reference to `../core`) and `tsconfig.build.json` (src to dist, `"customConditions": []`, a reference to `../core/tsconfig.build.json`), following `packages/core`. Check that `.cts` files emit `.cjs` files in `dist`.
  - Add `{ "path": "./packages/checker" }` to the root `tsconfig.json` references. Add `fixtures/checker/` to the global ignores in `eslint.config.js`, next to `fixtures/capture/`. Add `fixtures/checker/cache/** binary` to `.gitattributes`.
  - In `src/protocol.ts`, write types only: `CallOutcome`, `OutcomeParts`, `Restriction`, `NotRunReason`, `Invocation`, every parent and Worker message from the design's "Messages" table, `CheckInput`, `OldPackage`, `DependencyPin`, `Limits`, `CheckResult`, `ReportResult`, `FirstDifference`, `EnvironmentMismatchResult`, `SoulReplay`, `ReplayedCall`, `InstalledSides`, `SideFolder`, and the Extension hook types `Extension`, `ExtensionContext`, `ExtensionReplayOptions`, `ExtensionResult` and `ReportPatch`. `InstalledSides` holds the Work_Folder, the shared dependency folder and one `SideFolder` per side. A `SideFolder` holds the side's folder, the package name, the version and the parsed `package.json`.
  - In `src/errors.ts`, write the `CheckError` class with `code`, a one-line `message` and optional `details`, and the `CheckErrorCode` union with every code in the design's "Error Handling" table. `CheckError` sits in its own file because the Installer, the Side_Controller and the Check_Function all throw it, and a shared file avoids an import cycle with `check.ts`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.1, 1.2, 1.5, 12.7, 19.7, 20.1, 20.4_

- [x] 2. Write the fixtures in `fixtures/checker/`
  - [x] 2.1 Write the fixture packages, the revivals and the pins
    - Files: `fixtures/checker/package.json`, `fixtures/checker/package-lock.json`, `fixtures/checker/async-fixture/**`, `fixtures/checker/revivals/**`, `fixtures/checker/pins/url-regex@5.0.0.json`, `fixtures/checker/pins/lich-async-fixture@1.0.0.json`
    - Write `package.json` as a folder that is not a workspace, following `fixtures/capture/package.json`, with `url-regex` pinned at exactly `5.0.0`. Run `npm install` in that folder to write its own `package-lock.json`.
    - Write `async-fixture/` as the CommonJS package `lich-async-fixture` 1.0.0 with no dependencies, exporting `each(items, fn)`, `later(value, fail)` and `range(n)` as the design's "Fixtures" section describes.
    - Write `revivals/url-regex-good/` from the url-regex 5.0.0 source with its `host` and `domain` pieces replaced by the two patterns in Requirement 21.3, and with the package's MIT licence file. Its `package.json` takes the name that core's `revivalName` gives for `url-regex`, written as a fixed string, and version `5.0.1`. It keeps the same `dependencies` as url-regex 5.0.0.
    - Write `revivals/url-regex-wrong/` as a copy of the good revival with the `host` piece's `[-_]+` changed to `[-]+`.
    - Write `revivals/url-regex-hang/` as a copy of the good revival with a loop that never ends when the options are exactly `{ exact: true, strict: false }`.
    - Write `revivals/async-good/` as a copy of `async-fixture/` with version `1.0.1` and the name that `revivalName` gives for `lich-async-fixture`.
    - Write `pins/url-regex@5.0.0.json` with the name, version and `integrity` of each dependency of url-regex 5.0.0 as `package-lock.json` gives them (the design expects `ip-regex` 4.3.0 and `tlds` 1.261.0). Write `pins/lich-async-fixture@1.0.0.json` as `[]`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 21.3, 21.4, 21.5, 21.6, 21.8_
  - [x] 2.2 Write the Fixture_Script and record the souls and the Tarball_Cache
    - Files: `fixtures/checker/record.ts`, `fixtures/checker/souls/*.json`, `fixtures/checker/cache/**`
    - Write `record.ts` following `fixtures/capture/capture.ts`. It runs from its own folder after `npm ci`, with the built `@lich/core` from `packages/core/dist`.
    - For each registry package (url-regex 5.0.0 and each pin), run `npm pack <name>@<version>`, check the bytes against the lockfile `integrity`, and write the tarball to `cache/<name>/-/<base>-<version>.tgz`.
    - Pack `async-fixture/` into `cache/lich-async-fixture/-/lich-async-fixture-1.0.0.tgz` only when that file is missing, and otherwise read the existing file. Take the soul's `integrity` as the sha512 of that file. npm on Node 22 and npm on Node 24 can pack different bytes, so both souls must share one tarball.
    - Record the 15 url-regex calls from the design's table, one Instance_Id per live RegExp, with `lastIndex` as `stateBefore` and `stateAfter` on the method calls on `i0`. Record calls 12 and 13 by calling `regex[Symbol.match]` and `regex[Symbol.replace]`, with the members written `Symbol.match` and `Symbol.replace`.
    - Record the 7 async calls from the design's table, with the three `callback` calls at `duringCall` 0 and each promise settlement and iterator yield completed with `completePending` at the Settlement_Position the design gives.
    - Encode each argument and each result with its own `encode` call, with an empty `idPrefix`. Fill `env` from the running process, set `checksum` with `soulChecksum`, and run `validateSoul` on each soul before it is written.
    - Write each soul to `souls/<name>@<version>.node<major>.json` for the running Node major. Run the script once on the local Node 24, and once on Node 22 through `npx -y node@22`, which runs Node 22 without installing it. If Node 22 cannot run that way, record only the Node 24 souls here and record the Node 22 souls in a CI job instead. The task then says so in its result, and the E2E tests for Node 22 wait for those souls. Commit the souls and the cache that were recorded.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 21.1, 21.2, 21.6, 21.9, 21.10_

- [x] 3. Write the Network_Guard
  - Files: `packages/checker/src/guard.cts`
  - Replace `net.Socket.prototype.connect`, `dns.lookup`, every `dns.resolve*` function, the same functions on `dns.promises`, the methods of `dns.Resolver.prototype` and `dns.promises.Resolver.prototype`, and `dgram.createSocket`.
  - Each replacement logs `{ api, target }` and throws an `Error` with `code: "ERR_LICH_NETWORK_BLOCKED"`.
  - Export `takeAttempts()`, which returns the attempts logged since the last call and empties the log.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 5.6, 13.1, 13.2_

- [x] 4. Write the Installer
  - Files: `packages/checker/src/install.ts`
  - Write `prepareSides(pkg, newDir, souls)` and `prepareNewSide(sides, dir)` as the design's "Installer" section gives them.
  - Create the Work_Folder with `fs.mkdtemp` under `os.tmpdir()` and take its `fs.realpath`. Use the layout `node_modules/`, `old/node_modules/<name>/` and `new/node_modules/<name>/`.
  - Read each tarball from the Tarball_Cache path `<cache>/<name>/-/<base>-<version>.tgz`, or else download it from the Registry with the global `fetch` and a 30 s `AbortSignal.timeout`. All requests run in the parent. Write a downloaded tarball that passes its integrity check to the cache through a temporary file and a rename. No tarball from either source gives `fetch-failed`.
  - Check each tarball with `node:crypto` against every token that applies: each soul's `integrity` for the old version, the pin's token for a dependency. Accept `sha1`, `sha256`, `sha384` and `sha512`. A mismatch gives `integrity-mismatch` naming the package, the version and the algorithm.
  - Write the small tar reader: `zlib.gunzipSync` with a 512 MB `maxOutputLength`, ustar headers, regular files, folders, pax `x` and `g` headers, and GNU long names. Drop the first path segment. Any other entry type, an absolute path, a drive letter or a `..` segment (with `/` and `\` both read as separators) gives `unsafe-tarball`. Check every entry before writing any file.
  - Walk `dependencies` from the old `package.json` and the New_Dir's `package.json` through each extracted dependency. A name with no pin gives `missing-pin` naming the package and the side. Two pins for one name with different versions give `pin-conflict`. Extract each reached pin once into the shared `node_modules`.
  - Check that the New_Dir has a `package.json` with a valid `name` and a string `version`, else `bad-new-dir`. Copy it with `fs.cp` (`recursive`, `dereference`, and a filter that leaves out the top-level `node_modules`).
  - `prepareNewSide` copies another folder, such as a mutant, into a fresh side folder inside the same Work_Folder with the same checks.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 19.2, 20.3_

- [x] 5. Write the Worker
  - [x] 5.1 Write the Worker's load, call and encode path
    - Files: `packages/checker/src/worker.cts` (this task creates the file and writes the load, the call loop, the argument and result walks, Instance_State and the Sandbox_Block classification)
    - Load `@lich/core` with `require` from the absolute path the parent passes as an argument. Use `import type` for core's types.
    - On `load`, load the package with `createRequire(<side folder>/index.cjs)(packageName)`. On `ERR_REQUIRE_ESM`, `ERR_REQUIRE_ASYNC_MODULE` or `ERR_PACKAGE_PATH_NOT_EXPORTED`, resolve the root export with the `node`, `import` and `default` conditions (or `module` and `main`) and load it with `import(pathToFileURL(file))`. Reply `ready` with the Node version, locale and time zone from `Intl.DateTimeFormat().resolvedOptions()`, or `load-failed`.
    - Resolve the target of each `call`, `construct`, `method`, `get` and `set`, including the empty path, the `default` rule for a module value with no own `default`, `this` for a `call` on a member, and `Symbol.<name>` members. A missing live object gives `not-run` with `missing-instance`.
    - Decode each argument with `decode`, the soul's Value_Table, `util.types.isProxy` and `Buffer.prototype`. Write the side-by-side substitution walk that puts each kept live object in place by Instance_Id, reading own data properties only and keyed by the decoded object so a shared `ref` gets one substitute.
    - Walk the recorded result against the live result to keep each live object under its Instance_Id. Encode the live value with `instanceIdFor`, `callbackIdFor` (placeholders renumbered to `cb0`, `cb1` and so on in document order, skipping ids already held), `isProxy` and `bufferPrototype`.
    - Read `stateBefore` and `stateAfter` members as own data properties, encode each, and write `undefined` for a missing member.
    - Classify a thrown Sandbox_Block by the design's table into `file-access`, `process`, `code-generation` or `network`, dropping a leading `\\?\` from a `resource` path. Add the guard's `takeAttempts()` to every outcome.
    - Handle `run` with `single: false` (one `ran` reply) and `single: true` (a `running` message first). Measure each call with `performance.now()`. Use one run function for both modes.
    - Exit with code 70 on an uncaught exception or unhandled rejection from the package, and 71 on a broken parent message.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 5.9, 6.1, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 9.1, 9.2, 9.3, 11.2, 11.5, 12.1, 13.1, 13.2, 20.3_
  - [x] 5.2 Add callbacks, promises, iterators and the rebuild messages to the Worker
    - Files: `packages/checker/src/worker.cts` (this task adds the Callback_Stand_In, the Started counter, the settlement waits, `finish`, `rebuild` and `resume`)
    - Extend the argument walk to put the Callback_Stand_In for each `function` node's Callback_Id in place, one stand-in per Callback_Id per Side_Process.
    - Invocation k of Callback_Id c answers from the k-th recorded `callback` call for c. Log `{ callbackId, index, args, during }`, with each argument encoded by its own `encode` call. An invocation past the recorded count logs `extra: true` and throws an `Error` naming the Callback_Id.
    - Keep the Started counter. Attach handlers to each live promise at once and call `completePending` with `at` set to Started when it settles.
    - Before call p, wait for at most the Per_Call_Limit for every promise whose recorded settlement has `at` of p or less. Pull every recorded iterator yield with `at` of p or less, and end the iterator the recorded way (`return`, `throw`, `early` or `unfinished`).
    - On `finish`, do the same for the settlements at the call count or later, and reply `finished` with the invocations and each changed value. Leave a promise that is still pending as pending. Add `updates` to each `ran` reply.
    - Handle `rebuild` through the same run function, with `rebuilt` replies, stand-ins that answer from the callback calls whose `duringCall` is the Rebuild_Call's position, and no logged invocations. Handle `resume` by setting Started to `next` and each invocation counter from `callbackCounts`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 10.6, 10.7_

- [x] 6. Write the Side_Controller
  - [x] 6.1 Start, time, kill and restart one Side_Process
    - Files: `packages/checker/src/side.ts` (this task creates the file and writes `runSide` with every call sent one at a time)
    - Write `SideOptions` and `runSide(options, plan)` as the design gives them. Add one option field for a shared set of live Side_Processes, so the Check_Function can stop every process it started.
    - For a `nodePath` other than `process.execPath`, run `<nodePath> --version` once and cache it. Pick `--permission` for 22.13 and later and `--experimental-permission` for 22.12. Below 22.12 gives `worker-failed`.
    - Build the read list from real paths: the side's folder, the shared `node_modules`, the checker's `dist`, core's folder, and the folder of each runtime dependency named in core's `package.json`. Find the Worker with `new URL("../dist/worker.cjs", import.meta.url)`.
    - Fork with the full `execArgv` from the design (`--max-old-space-size`, `--disallow-code-generation-from-strings`, the permission flag, `--allow-fs-read` per path, `--require` for `dist/guard.cjs`), no other `--allow-*` flag, `env` with only `TZ`, `LANG`, `LC_ALL` and on Windows `SystemRoot`, `cwd` set to the side's folder, `stdio` `["ignore", "ignore", "pipe", "ipc"]` and JSON serialisation. Keep the last 4 KB of stderr.
    - Send `load`, read `ready` or `load-failed`, and return the live env. A broken start or protocol gives `worker-failed` naming the side and the last stderr line.
    - Send each call with `single: true`. Start the Per_Call_Limit timer on `running` and a guard timer of twice the limit from the send. On either timer, send `SIGKILL` and give the call `timeout` with the limit. An exit during a call gives `crashed` with the exit code or signal, and `heapOverflow` when stderr holds `heap out of memory`.
    - After a kill or an exit, wait for `exit`, fork a new process for that side only, and check its `ready` env again. Send `finish` at the end and stop the process, waiting for `exit`.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 10.1, 10.2, 10.3, 10.4, 10.5, 19.6, 20.3_
  - [x] 6.2 Add batches, the Run_Log and the State_Rebuild
    - Files: `packages/checker/src/side.ts` (this task adds batching, the Run_Log, the State_Rebuild and `rebuild-failed`)
    - Send runnable calls in Batches of at most Batch_Size with a Batch_Limit timer. When the timer fires or the process exits during a Batch, kill, restart with a State_Rebuild, and send that Batch one call at a time. When a reply shows a run time above the Per_Call_Limit for call p, drop the outcomes from p on, restart with a State_Rebuild, and send p and the rest of the Batch one at a time. Then go on batching.
    - Keep one Run_Log per side per soul, adding an entry each time an outcome is kept, as the design's "Run_Log" section says.
    - After each restart, send every logged call whose kind is not `timeout` or `crashed` as `rebuild` messages through the same batch path, then send `resume` with the next position and the live invocation count per Callback_Id. A fall-back inside a rebuild rebuilds the part before the failed Batch first.
    - A Rebuild_Call that times out or crashes in one-at-a-time mode stops that side for this soul and gives every later call on that side `not-run` with `rebuild-failed`, without sending it.
    - Run `npm run typecheck`, `npm run lint` and `npm run build`.
    - _Requirements: 10.6, 10.7, 10.8, 11.1, 11.3, 11.4, 11.5_

- [x] 7. Write the Replay_Engine
  - Files: `packages/checker/src/replay.ts`
  - Write `replaySoul(soul, sides, limits, options)` and `compareOutcomes(a, b, context)`. `ReplayOptions` holds `againstRecording`, the shared process set, and the Extension overrides `limits`, `nodePath` and `newSide`.
  - Build the call plan: the excluded, orphan, nested, callback and runnable groups, as the design gives them. Excluded calls with no Unsupported_Marker and no Redacted_Marker in their arguments still run. Each orphan adds a Not_Provable_Entry with the same reason, naming both Call_Positions. Nested calls get `not-run` with `nested-call`.
  - Call `runSide` for both sides at the same time with fresh Side_Processes. Compare each `ready` env's Node major, locale and time zone with the soul's `env`, leaving `platform` out. A difference returns an Environment_Mismatch_Result listing each field. A new side that fails to load gives every Replayed_Call `not-run` with `load-failed`. An old side that fails to load gives `old-load-failed`.
  - Give each recorded `callback` call the k-th live invocation of its Callback_Id, or `not-run` with `missing-callback`. Charge each `extra` invocation to the call named by its `during`.
  - With `againstRecording: true`, walk the Replayed_Calls in order after both sides finish. An old `blocked` outcome or network attempt gives `sandbox-blocked` with the checksum, the Call_Position and the restriction. An old outcome that differs from the Recorded_Outcome returns an Environment_Mismatch_Result with the call, and the limit reached for a `timeout` or a `crashed` outcome.
  - Write `compareOutcomes` with the six rules in the design: kind, `equalTagged` after `setSourceAside` with the soul's Value_Table, `behaviourIdsOf` plus the `flags` and `lastIndex` walk for RegExp parts, Instance_State, no extra invocations, and callback arguments compared one by one. Keep every rule symmetric.
  - Apply Behaviour_Match in one pass from the last Call_Position to the first. Return a `SoulReplay` with one `ReplayedCall` per Call_Position and the added Not_Provable_Entries.
  - With `againstRecording: false`, skip both checks against the recording and read each `result` as a template only.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 5.10, 6.2, 7.4, 7.5, 7.6, 7.7, 10.7, 12.2, 12.3, 12.4, 12.5, 12.6, 13.3, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 15.1, 15.2, 15.3, 15.5, 19.3_

- [x] 8. Write the Report_Builder
  - Files: `packages/checker/src/report.ts`
  - Write `buildReport(args)` with every field in the design's table: the format version, package, versions, `fix` from the New_Side's `package.json`, one `SoulUsage` per replayed soul in input order, the totals, the empty lists, `mutation`, `seed` with the sha256 of the empty string, the seven `safety` entries as `not run`, `aiCredits`, the times and `stepMs`. Leave `diff`, `specRef` and `nodeCompat` absent.
  - Set `allMatched` true only when the soul has at least one Replayed_Call and all matched.
  - Copy each soul's Not_Provable_Entries, the `mocked` entries and the orphan entries into `notProvable`, each detail starting with `<checksum>: `.
  - Apply each Extension patch in list order, a later patch of a field winning and `safety` entries merging by `name`.
  - Build one `FailureEntry` per unmatched Replayed_Call, with `input`, `oldOutcome` and `newOutcome` as the design's "Failures" section gives them. Inline every `tableRef` from the soul's Value_Table, and shift each joined part's `id` and `ref` numbers past those already used. Sort by soul place, then Call_Position, then Extension entries. Keep at most Failure_Limit entries.
  - Write `firstDifference(replays)` with the same order.
  - Set the verdict by the four rules in the design's "Verdict" section, after all patches.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 15.4, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.11, 16.12, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 18.1, 18.2, 18.3, 18.4, 18.5, 19.4, 19.5_

- [x] 9. Write the Check_Function and the public API
  - Files: `packages/checker/src/check.ts`, `packages/checker/src/index.ts`, `packages/checker/src/protocol.ts` (`ReplayedCall` gains `ownMatched` and the optional `failedThrough`), `packages/checker/src/replay.ts` (the Behaviour_Match pass sets both), `packages/checker/src/report.ts` (`firstDifference` and the failure entries use them)
  - Make the First_Difference name the first call whose own outcomes differ, as the design's "Behaviour_Match", "Failures" and Decisions sections give it. In `protocol.ts`, add `ownMatched: boolean` and `failedThrough?: number` to `ReplayedCall`. In `replay.ts`, keep the raw match as `ownMatched`, and in the Behaviour_Match pass set `failedThrough` on each call it turns unmatched: the smallest Call_Position over the later unmatched calls on its ids, taking each such call itself when its `ownMatched` is false and its `failedThrough` otherwise. In `report.ts`, make `firstDifference` pick the first replayed call with `ownMatched` false, and add `failedThrough` to the `input` of each entry that has it. Behaviour_Match, the counts and the verdict stay as they are.
  - Write `check(input)` with the seven steps of the design's "Check_Function" section, in order: the input checks (`bad-input`), the Limits merge and check (`bad-limits`), soul intake (`invalid-soul`, `checksum-mismatch`, `package-mismatch`, `mocked` entries, duplicate checksums, `no-usable-soul`), install, replay, Extensions and report.
  - Return an Environment_Mismatch_Result from the replay at once. Wrap an Extension's throw as `extension-failed`. Run `validateProofReport` on the built report and reject with `invalid-report` and the validator's errors when it fails.
  - Build the `ExtensionContext` from the installed sides, the Limits and the replays, with `replay` through `replaySoul` and `againstRecording: false`, `prepareNewSide` and `compare`.
  - Take `startedAt` before step 1 and `endedAt` after step 7. Time `install`, `replay`, each `ext:<name>` and `report` into `stepMs`.
  - In a `finally` block, kill every Side_Process in the shared set, wait for each `exit`, then remove the Work_Folder.
  - Return a Report_Result with the report and the First_Difference.
  - In `index.ts`, export `check`, `CheckError` and every type from `protocol.ts` and `errors.ts`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 12.7, 14.6, 16.9, 16.10, 17.6, 17.7, 19.1, 19.2, 19.3, 19.7_

- [x] 10. Checkpoint
  - Ensure `npm run typecheck`, `npm run lint` and `npm run build` pass, ask the user if questions arise.

- [x] 11. Write and run the E2E_Tests
  - Files: `packages/checker/test/check.test.ts`
  - In `beforeAll` with a 120 s timeout, build the checker with `tsc -b packages/checker/tsconfig.build.json` through `process.execPath` and the `typescript` package's `bin/tsc`.
  - Pick each soul from `fixtures/checker/souls/` for the major of `process.versions.node`. Read its pins from `fixtures/checker/pins/`. Set `tarballCache` to `fixtures/checker/cache` and `registry` to `https://registry.invalid`.
  - Write one test per outcome, each with plain fixed values written in the test:
    - Good revival: a Report_Result, `validateProofReport` valid, `recordedReplayed` 15, `recordedMatched` 15, `failures` empty, one `SoulUsage` with `allMatched` true, no First_Difference and the verdict `fail`.
    - Wrong revival: the First_Difference at call 6, `recordedReplayed` 15 and `recordedMatched` 13. The first two `FailureEntry` items are calls 5 and 6, with call 5's `input` holding `failedThrough` 6, and both entries' `input`, `oldOutcome` and `newOutcome` written out in full.
    - Hanging revival with `perCallMs` 500: the entry for the hanging call (the design expects call 10) has `newOutcome.outcome` `timeout` and `limitMs` 500, and `recordedMatched` is 14.
    - Changed recording: a copy of the url-regex soul with call 7's result changed to the Tagged_Value for `true`, its checksum set with `soulChecksum`, gives an Environment_Mismatch_Result at call 7.
    - Changed Node: a copy with `env.node` set to `"99.0.0"`, its checksum set with `soulChecksum`, gives an Environment_Mismatch_Result whose `fields` name `node`.
    - Async: the async soul and `revivals/async-good` give `recordedReplayed` 7, `recordedMatched` 7 and `failures` empty.
  - Make each changed soul in the test and leave the fixture files unchanged. Use `toBe` and `toEqual` only, and no Node comparison function such as `util.isDeepStrictEqual`.
  - Run `npm test` and fix the checker, not the fixtures or the expected values, until every test passes.
  - _Requirements: 21.7, 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 23.1, 23.2, 23.4, 23.6, 23.7_

- [x] 12. Final checkpoint
  - Ensure `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` all pass, ask the user if questions arise.
  - _Requirements: 23.5_

- [x] 13. Block IPC from the package and add the forge fixture and test
  - Files: `packages/checker/src/worker.cts`, `fixtures/checker/revivals/url-regex-forge/**`, `packages/checker/test/check.test.ts`
  - In the Worker, before it handles any message, keep a private bound copy of `process.send` in a local variable and send every reply through it. Then delete `process.send` and `process.channel` (and `process._channel` when it exists) before the package loads, as the design's "IPC channel" paragraph says.
  - Write `revivals/url-regex-forge/` as a copy of `revivals/url-regex-good/`. When it loads and on each call, it tries `process.send` with a fake `ran` reply that claims every call passed, inside a `try` and `catch`. It also changes one result, so a genuine run differs.
  - Add one test to the existing E2E file for the forge revival, with plain fixed expected values: a Report_Result, the forge revival not counted as matching, and the First_Difference at the call whose result the revival changes. Write that call's position and `recordedMatched` as fixed numbers once a real run gives them.
  - Run `npm run typecheck`, `npm run lint`, `npm run build` and `npm test`.
  - _Requirements: 5.11, 21.11, 22.8, 23.6, 23.7_

- [x] 14. Merge main and run every check
  - Files: `tsconfig.json`, `package-lock.json`, `.kiro/steering/testing.md`, and any other file git reports in conflict
  - Merge `origin/main` into `p1/checker-core`.
  - For `.kiro/steering/testing.md`, take main's version.
  - In the root `tsconfig.json` and `package-lock.json`, keep every entry from both sides. Regenerate `package-lock.json` with `npm install` if needed, so it stays valid.
  - Resolve any other conflict by keeping the intent of both sides, and report each one.
  - Run `npm run typecheck`, `npm run lint`, `npm run build` and `npm test`.
  - Make no commit inside this task. The orchestrator commits.
  - _Requirements: 23.5, 22.7_

- [x] 15. Address review notes on the guard wording and tarball case clashes
  - Files: `packages/checker/src/install.ts`, `packages/checker/src/guard.cts`, `packages/checker/src/report.ts`, `packages/checker/src/replay.ts` (only where the wording needs it), `packages/checker/test/check.test.ts` (only if an existing check can be extended with a case-clash tarball)
  - Use the wording "network blocked by a guard" in every report text and error message that describes the network check, because the Network_Guard is in-process JavaScript and not a hard boundary. Check the `no-network` safety entry in `report.ts`, the `sandbox-blocked` message in `replay.ts` for the `network` restriction, and the error message and the comments in `guard.cts`. Do not call the network "blocked", "denied" or "sandboxed" without naming the guard.
  - In the tarball reader in `install.ts`, add a case-insensitive clash check next to the file and folder clash check. Lower-case each file and folder path, folders that a path implies included. When a second, different spelling of the same lower-cased path appears, throw `unsafe-tarball` with a message that names both paths. Run the check over every entry before any file is written.
  - Task 11 holds no tarball test, so add no new test file and no unit test. Only if a tarball or installer check already exists in `check.test.ts` when this task runs, extend it with one tarball that holds `lib/A.js` and `lib/a.js`, built in the test, and expect `unsafe-tarball`.
  - Run `npm run typecheck`, `npm run lint`, `npm run build` and `npm test`.
  - Make no commit inside this task. The orchestrator commits.
  - _Requirements: 3.8, 3.10, 5.6, 13.3, 13.4, 16.7, 20.3, 23.5_

## Notes

- No task has optional sub-tasks, and there are no unit tests or property-based tests (Requirement 23.1).
- Requirements 11.5 and 14.10 have no test of their own. Tasks 5.1, 6.2 and 7 give them by design: one run function for both batch modes, and symmetric comparison rules.
- The fixture tasks come early so later tasks can read real souls. They need only the built `@lich/core`.
- Task 2.2 records the Node 24 souls on the local Node and the Node 22 souls through `npx -y node@22`. If that fails, the Node 22 souls are recorded on CI.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3", "4", "5.1", "8"] },
    { "id": 2, "tasks": ["2.2", "5.2", "6.1"] },
    { "id": 3, "tasks": ["6.2"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["9"] },
    { "id": 6, "tasks": ["10"] },
    { "id": 7, "tasks": ["11"] },
    { "id": 8, "tasks": ["12"] },
    { "id": 9, "tasks": ["13"] },
    { "id": 10, "tasks": ["14"] },
    { "id": 11, "tasks": ["15"] }
  ]
}
```
