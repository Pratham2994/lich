# Implementation Plan: recorder

## Overview

This plan builds `packages/recorder` (`@lich/recorder`) in TypeScript, in the order the parts depend on each other. It starts with the package and the fixture projects. Then come the per-process event writer and the environment reader, the call recording, the module hooks, the Jest setup file, the merge and, last, the `record` function. The end-to-end tests come at the end, one per fixture run, as `.kiro/steering/testing.md` sets. Until then each task ends with `npm run typecheck`, `npm run lint` and `npm run build` from the repo root, and writes or runs no tests.

The design puts all call recording in `src/wrap.ts`. This plan keeps `src/wrap.ts` as that entry and splits the work into sibling modules, so each task owns its own files: `context.ts` (the call context and the caller check), `recording.ts` (per-thread state, ids and the routine every entry point uses), `callbacks.ts`, `builtins.ts`, `promises.ts` and `iterators.ts`. None of them imports `wrap.ts`. Where a helper must pass a value back through the result rules, `wrap.ts` hands its result function in as an argument, so there is no import cycle. The behaviour is the design's. Only the file layout under `src/` is finer.

Each task has an "Owns" line that lists the files it creates or changes. Each file has one owner, with one exception: task 1 writes the Recorder's `package.json`, and task 6.3 adds the bundle step to its `build` script.

CI needs no change. The existing workflow already runs `npm test` on Node 22 and Node 24. The Vitest global setup from task 10.1 builds `@lich/core` and `@lich/recorder` and installs the fixtures before the suite starts, so the order of `npm test` and `npm run build` in CI does not matter.

## Tasks

- [x] 1. Set up the `@lich/recorder` workspace
  - Create `packages/recorder/package.json` with the name `@lich/recorder`, version `0.0.0`, `"private": true` and `"type": "module"`. Copy the `exports` shape of `@lich/core`, pointing `"@lich/source"` at `./src/run.ts`, `"types"` at `./dist/run.d.ts` and `"default"` at `./dist/run.js`.
  - Add the dependencies `@lich/core` at `0.0.0` and `es-module-lexer` at exactly `2.3.2`, the version already in the root lockfile. Add the dev dependency `rolldown` at exactly `1.3.3`, the version Vite already brings in. Install with npm workspaces, so only the root `package-lock.json` changes. Add no other internal workspace.
  - Add the scripts `typecheck` (`tsc -b tsconfig.json`) and `build` (`tsc -b tsconfig.build.json`), as in `packages/core`. Task 6.3 adds the bundle step to `build`.
  - Create `tsconfig.json` (no emit, composite, includes `src` and `test`) and `tsconfig.build.json` (`rootDir` `src`, `outDir` `dist`), both extending `tsconfig.base.json` as in `packages/core`. Add `./packages/recorder` to the references in the root `tsconfig.json`.
  - Add `fixtures/recorder/` to `globalIgnores` in `eslint.config.js`, next to `fixtures/capture/`. The fixtures are plain projects with their own runner globals and no tsconfig.
  - Write `src/segment.ts` with `pathSegment(pkg)` as the design's "`segment.ts`" section gives it.
  - No file under `packages/recorder` may name a fixture's package or any other specific Target.
  - Run `npm run typecheck`, `npm run lint` and `npm run build` from the repo root.
  - Owns: `packages/recorder/package.json`, `packages/recorder/tsconfig.json`, `packages/recorder/tsconfig.build.json`, `packages/recorder/src/segment.ts`, `tsconfig.json`, `eslint.config.js`, `package-lock.json`
  - _Requirements: 1.1, 1.2, 1.4, 13.6_

- [x] 2. Create the fixture projects under `fixtures/recorder/`
  - [x] 2.1 Create the CommonJS fixture tested with `node --test`
    - Create the folder `fixtures/recorder/cjs node-test é/`. The space and the `é` in its name make the end-to-end test cover a Project path that holds both.
    - Its `package.json` has `"type": "commonjs"`, `url-regex` at exactly `5.0.0`, and a `test` script that runs `node --test` with the `junit` reporter written to `test-results.xml`. The end-to-end test runs it through the default `npm test` and reads that file. Add a `.gitignore` that lists `test-results.xml`.
    - Write `src/links.js`, which `require`s `url-regex` and exports three helpers: one that checks a string with `urlRegex({ exact: true }).test`, one that lists the URLs in a text with `String.prototype.match` and `urlRegex()`, and one that wraps each URL with `String.prototype.replace`, `urlRegex()` and a replacer function.
    - Write two test files under `test/`, so `node --test` runs two Test_Processes. One test checks that `"not-a-url"` is not a URL.
    - Follow the fixture rules in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: every file under `fixtures/recorder/cjs node-test é/`
    - _Requirements: 2.4, 2.9, 3.1, 7.2, 7.4, 7.6, 18.2_

  - [x] 2.2 Create the ESM fixture tested with Vitest
    - Create `fixtures/recorder/esm-vitest/` with `"type": "module"`, `url-regex` at exactly `5.0.0`, `vitest` at exactly `5.1.2` and a `test` script of `vitest run`.
    - Give it a `vitest.config.js` of its own, so the inner Vitest never reads the repo's root config. Set no pool there; the end-to-end test picks the pool on the command line.
    - Write `src/links.js`, which imports the default export of `url-regex` from ESM and calls `test` and `exec` on the RegExps it returns.
    - Write two test files, so each pool runs more than one worker.
    - Follow the fixture rules in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: every file under `fixtures/recorder/esm-vitest/`
    - _Requirements: 3.2, 18.2, 18.4_

  - [x] 2.3 Create the Jest fixture
    - Create `fixtures/recorder/jest/` as a CommonJS project with `url-regex` at exactly `5.0.0` and `jest` at exactly `30.5.2`, and a `test` script of `jest`.
    - Put the Jest config in `package.json`, with `testEnvironment` `node` and a `setupFiles` list that holds one setup file of the project's own, `test/setup.js`. That file sets a global flag and one test checks it, which shows the project's setup file still runs once the Jest_Setup is added after it.
    - Write `src/links.js`, which `require`s `url-regex`, and two test files that use it.
    - Follow the fixture rules in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: every file under `fixtures/recorder/jest/`
    - _Requirements: 4.2, 4.3, 18.2_

  - [x] 2.4 Write the ESM Target package for the mocha fixture
    - Create `fixtures/recorder/esm-target/` with a `package.json` named `lich-fixture-target`, version `1.0.0`, `"type": "module"`, `"exports": "./index.js"` and no dependencies.
    - Write `index.js` with these exports: a class with a private field and two methods, such as a counter with `add(n)` and `total()`; an async function that waits on a timer and resolves to a new instance of that class; a generator function that yields a few numbers; and a default export function.
    - Run the root typecheck, lint and build scripts.
    - Owns: every file under `fixtures/recorder/esm-target/`
    - _Requirements: 3.3, 18.3, 18.6_

  - [x] 2.5 Create the mocha fixture with the packed ESM Target
    - Run `npm pack` in `fixtures/recorder/esm-target/` and commit the tarball as `fixtures/recorder/mocha-esm/vendor/lich-fixture-target-1.0.0.tgz`. Depend on it as `file:vendor/lich-fixture-target-1.0.0.tgz`, so the fixture's `package-lock.json` holds the tarball's `sha512` integrity. Check that the lockfile entry has an `integrity` field before you commit.
    - Add `*.tgz binary` to the root `.gitattributes`, so git never changes the tarball's bytes and with them its hash.
    - The project has `"type": "module"`, `mocha` at one exact version, and a `test` script of `mocha`.
    - Write `src/app.js`, which imports the named exports and the default export, and `lib/load.cjs`, which loads the same Target with `require`.
    - Write tests that call both methods of a class instance, await the async function and call a method on the instance it resolves to, take every value from the generator, and call the Target once through `lib/load.cjs`.
    - Follow the fixture rules in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: every file under `fixtures/recorder/mocha-esm/`, `.gitattributes`
    - _Requirements: 3.3, 3.4, 9.6, 9.10, 14.4, 18.3, 18.6_

- [x] 3. Write the event writer and the environment reader
  - [x] 3.1 Write `src/writer.ts`
    - Define the `RecorderEvent` union with the kinds the design's "`writer.ts`" section lists: `load`, `other-copy`, `mock`, `call-start`, `call-end`, `settle` and `not-provable`. It is internal and needs no JSON Schema.
    - Make the process identity once, when the module loads: the process id, the `threadId` from `node:worker_threads`, and a random part of at least 8 hexadecimal characters. Build both the Process_File name `<segment>.<pid>.<threadId>.<random>.jsonl` and the Id_Prefix from these three parts.
    - Create the Process_File in the Soul_Dir on the first event only, so a Test_Process that never loads the Target leaves no file.
    - Append each event as one JSON line with a synchronous write, so it is on disk before the recorded call returns and survives a worker that ends without an `exit` event. Do not use `process.on("exit")`.
    - Take start and settle times from `performance.timeOrigin + performance.now()`.
    - Write nothing to standard output or standard error.
    - The Jest setup file bundles this module, so it must not use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/writer.ts`
    - _Requirements: 4.5, 12.1, 12.2, 12.4, 12.6_

  - [x] 3.2 Write `src/env.ts`
    - `processEnvironment()` returns the Node version, the platform, the locale and the IANA time zone, the last two from `Intl.DateTimeFormat().resolvedOptions()`.
    - `targetIntegrity(projectDir, target, version)` reads the `packages` entry of the Target_Copy folder in the Project's `package-lock.json`. It returns the strongest token of the entry's `integrity` field in the order `sha512`, `sha384`, `sha256`, `sha1`. With no lockfile, no entry or no `integrity` field, it returns `missing` with a one-line reason. When the entry's `version` differs from `version`, it says so and gives both, so the merge can stop with `version-mismatch`.
    - `soulSource()` returns `{ kind: "ci", repo, commit, runId }` from `GITHUB_REPOSITORY`, `GITHUB_SHA` and `GITHUB_RUN_ID` when `GITHUB_ACTIONS` is `true`, and `{ kind: "local" }` otherwise.
    - `recorderInfo()` returns the Recorder's package name and version. The Jest setup file bundles this module, so it must not use `import.meta`. Let `recorderInfo` take the Recorder's package folder as an argument, which `run.ts` works out.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/env.ts`
    - _Requirements: 14.1, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10_

- [x] 4. Write the call context and the recording core
  - [x] 4.1 Write `src/context.ts`
    - Keep the synchronous frame variable `current` and one `AsyncLocalStorage`, as the design's "Calls inside a recorded call" section sets. Give the three contexts: *recorded call X*, *app callback of X* and *app*.
    - Export a function that reads the context (`current` when set, else the store, else *app*), a function that runs code in *recorded call X* through both `current` and `als.run`, one that sets only `current` for built-in methods, and one that runs an app callback in *app callback of X*. Each restores `current` in a `finally` block.
    - Write the caller check. Capture CallSites with `Error.captureStackTrace` under a temporary `Error.prepareStackTrace` and `Error.stackTraceLimit`, and restore both straight after. Take the first frame that has a file name, is not a `node:` module and is not in the Recorder's own folder. Normalise the file name (a `file:` URL becomes a path, the path is resolved, case is ignored on Windows) and report whether it lies inside the Target_Copy folder.
    - Find the Recorder's own folder from the file name of the first frame of its own capture, because bundled modules cannot read `import.meta`.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/context.ts`
    - _Requirements: 7.4, 8.4, 10.3, 10.4, 10.6, 10.7_

  - [x] 4.2 Write `src/recording.ts`
    - Hold the per-thread state: the Id_Prefix from `writer.ts`, a local call counter, the Instance_Id `WeakMap`, the Callback_Id map, and the next Sequence_Number of each Instance_Id, starting at 0.
    - Build the `encode` options once, with `idPrefix`, `isProxy: types.isProxy`, `bufferPrototype: Buffer.prototype`, `instanceIdFor` and `callbackIdFor`. Drop the `stack` field from every error Tagged_Value before it is written.
    - Write the routine that every entry point uses. In *recorded call X* it runs the original with the same `this` and arguments and does nothing else. In *app callback of X* it records the call with `duringCall` set to X. In *app* it runs the caller check, and when the caller is Target code it runs the call unchanged and writes one Not_Provable_Entry per object that names the member.
    - When it records, it encodes the arguments before the Target runs, writes `call-start`, runs the Target in *recorded call* context, writes `call-end` with the result or the thrown value, and throws a thrown value to the caller by identity. It reads `stateBefore` and `stateAfter` through an optional state reader. It passes the raw result to a result function from the caller and returns what that gives.
    - If the Recorder itself throws, the routine runs the call as it would run without the Recorder and writes a Not_Provable_Entry with reason `unsupported` that names the failure. If the fault comes after the Target ran, it returns the Target's result or throws its thrown value, and never runs the Target twice.
    - Export a helper that writes a `not-provable` event for a local call id or an Export_Path.
    - Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/recording.ts`
    - _Requirements: 5.4, 5.5, 5.8, 5.9, 6.3, 6.4, 10.4, 10.6, 10.7, 11.6, 12.1, 14.9_

  - [x] 4.3 Write `src/callbacks.ts`
    - Replace each app function passed to a recorded call with a wrapper. Keep one wrapper per app function in a `WeakMap`, so the same function always gives the Target the same wrapper and the same Callback_Id.
    - When the Target calls the wrapper in *recorded call Y*, record a `callback` Soul_Call with the Callback_Id, the arguments, the result or the thrown value, and `duringCall` set to Y. Run the app function in *app callback of Y*.
    - When the wrapper runs in any other context, record the `callback` Soul_Call with no `duringCall` and write a Not_Provable_Entry with reason `unsupported` that says the Target called the callback outside a recorded call.
    - A value the app function throws goes back to the Target by identity.
    - Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/callbacks.ts`
    - _Requirements: 7.6, 10.1, 10.2, 10.3, 10.4, 10.5_

- [x] 5. Handle the values the Target returns
  - [x] 5.1 Write `src/builtins.ts`
    - Instrument a RegExp, Map, Set, Date or class instance in place: give it an Instance_Id and define own, non-enumerable recording methods on the object, each running the prototype method with the original object as `this`. Each method call goes through the routine from 4.2 as a `method` Soul_Call with the member name and that instance's next Sequence_Number.
    - For a RegExp, cover `exec`, `test`, `Symbol.match`, `Symbol.matchAll`, `Symbol.replace`, `Symbol.search` and `Symbol.split`, with `lastIndex` as `stateBefore` and `stateAfter`. For `Symbol.matchAll`, give the app the RegExp's own iterator and drain a second, independent `matchAll` iterator to record the full list of matches. Wrap a replacer function with `callbacks.ts`.
    - For a class instance, add the methods of its prototype chain below `Object.prototype`. When the chain holds a getter, write a Not_Provable_Entry with reason `unsupported` that names the class and says getter reads are not recorded yet.
    - Instrument an object once. An object that already has an Instance_Id keeps its methods and its id.
    - Leave a frozen, sealed or non-extensible object as it is and write a Not_Provable_Entry with reason `unsupported` that says later calls on it are not recorded.
    - Take the result function from `wrap.ts` as an argument, as the Overview sets. Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/builtins.ts`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.1, 8.2, 8.3, 11.1, 11.4_

  - [x] 5.2 Write `src/promises.ts`
    - Hand the caller the Target's own promise. Record the pending Tagged_Value as the result, and attach the observer with `Promise.prototype.then`, taken once at load, before the caller receives the promise. The handler hook must not count the observer.
    - Track handlers as the design's "Promises" subsection sets. Set up one `promiseHooks.onInit` hook when the module loads and never stop it. For each derived promise, mark a watched parent handled, and mark any other parent as having a handler with a private class field, or a `WeakSet` when V8 refuses the field. Let nothing throw out of the hook. Share the tracker across Jest test files in one worker through a `Symbol.for` key on `promiseHooks`.
    - Start the promise's "handled" flag from whether it had a handler before. When the observed rejection fires and no other handler was attached, create the mirror rejected promise with the same reason by identity. When a handler is attached late, attach one to the mirror so Node emits `rejectionHandled`. Define no own `then`, `catch`, `finally` or `constructor` on the promise.
    - Leave a Promise subclass and a promise with its own `constructor` alone, with a Not_Provable_Entry with reason `unsupported`. Do the same for every promise when the hook cannot be set up. Record frozen, sealed and non-extensible promises like any other.
    - On settlement, complete the pending Tagged_Value with `completePending` and write a `settle` event with the pointer, the settled Tagged_Value and the settle time.
    - Before the app's handlers run, apply the settled-value rules of the design's "Settled values" subsection: instrument a RegExp, Map, Set, Date or class instance in place with `builtins.ts`. For a plain function, or a plain object that holds functions, leave the value unchanged and write a Not_Provable_Entry with reason `unsupported` that says later calls on the settled value are not recorded.
    - Export the same settled-value rules for the resolve wrapper of a non-native thenable, which `wrap.ts` uses.
    - Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/promises.ts`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.9, 9.10, 9.11, 11.1, 11.4, 11.7_

  - [x] 5.3 Write `src/iterators.ts`
    - Hand the caller the Target's own sync or async iterator or generator. Define own `next`, `return` and `throw` on it that run the Target code in *recorded call* context.
    - Record each value the app takes as a `yield`, and how the iteration ended as `end` (`return`, `throw` or `early`), each through `completePending` and a `settle` event.
    - Take from the iterator only what the app takes. An iterator the app never finishes stays in the not-finished state.
    - Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/iterators.ts`
    - _Requirements: 9.6, 9.7, 9.8_

  - [x] 5.4 Write `src/wrap.ts`
    - Export `wrapNamespace`, which wraps a module's exports, and the result function that the other modules take as an argument.
    - Wrap a function in a `Proxy` with `apply` and `construct` traps, recorded as `call` and `construct` Soul_Calls with the Export_Path, and a plain object that holds functions in a `Proxy` whose method calls carry the Export_Path down to the property, such as `["default", "parse"]`. Give the Target the same `this` and arguments, with app functions swapped for the wrappers from `callbacks.ts`.
    - Keep `typeof`, `instanceof`, `Array.isArray`, own property reads and `Object.keys` equal to the original. Cache one `Proxy` per original object.
    - Write the result function: a function or a plain object that holds functions becomes a `Proxy`; a RegExp, Map, Set, Date or class instance goes to `builtins.ts`; a promise goes to `promises.ts`; an iterator goes to `iterators.ts`; a non-native thenable becomes a `Proxy` whose resolve wrapper applies the settled-value rules; any other value is returned unchanged.
    - Keep to the bundling limits in the Notes. Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/wrap.ts`
    - _Requirements: 5.1, 5.2, 5.3, 5.6, 5.7, 6.1, 6.2, 6.5, 6.6_

- [x] 6. Load the Recording_Hook into each Test_Process
  - [x] 6.1 Write `src/hooks.ts`
    - Export `moduleShape(entryPath)`, which decides from the Target_Copy's `package.json` `type`, the entry's extension and `exports` whether the Target is CommonJS or ESM. `run.ts` uses it for the Node floor check.
    - Export `install(options)`, which installs nothing on import. It patches `Module.prototype._compile` so that the Target_Copy's main file gets `module.exports` replaced with the Wrapped_Value. For an ESM Target it calls `module.registerHooks` with the `resolve` and `load` hooks from the design, reading the export names with `es-module-lexer`'s `initSync` and `parse` from the source on disk.
    - Write a Not_Provable_Entry with reason `unsupported` for each `export *` in the ESM Target_Copy, naming the re-exported module.
    - Cache the Wrapped_Value per resolved module path, so every load path in one process shares one wrapper.
    - Write the `load` event when the Target_Copy loads, with `processEnvironment()`, the version from the Target_Copy's `package.json`, its path and the wrapper flag.
    - Hand another copy of the Target through unchanged and write one `other-copy` event per folder.
    - Wrap `Module._load` only to watch what the loading code gets for the Target, and write a `mock` event when it is not the Recorder's Wrapped_Value. Never change the value it returns.
    - Never write to a file of the Target_Copy.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/hooks.ts`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.6, 3.7, 11.5, 12.5, 15.3, 16.2_

  - [x] 6.2 Write `src/register.cts`
    - Read the Target name, the Target_Copy entry path and the Soul_Dir from `LICH_RECORDER_TARGET`, `LICH_RECORDER_TARGET_PATH` and `LICH_RECORDER_SOUL_DIR`. The Soul_Dir is a third variable on top of the two the design names, because a worker's working folder can differ from `projectDir`. When any of them is missing, do nothing.
    - Load `./hooks.js` with `require` and call `install`.
    - Write nothing to standard output or standard error.
    - Run the root typecheck, lint and build scripts, and check that the build writes `dist/register.cjs`.
    - Owns: `packages/recorder/src/register.cts`
    - _Requirements: 2.6, 4.1, 4.4, 12.2, 12.6_

  - [x] 6.3 Write the Jest setup file and its bundle
    - Write `src/jest-setup.ts`. It reads the same three variables as `register.cts`, then calls `jest.mock(<entry path>, () => wrapNamespace(jest.requireActual(<entry path>)))` and writes the `load` event inside that factory. Declare the small part of the `jest` global it uses as a local type, so the package needs no Jest dependency.
    - It imports only `wrap.ts`, `writer.ts`, `env.ts`, `segment.ts` and `@lich/core`. Jest loads one copy per test file, so each test file gets its own Id_Prefix and Process_File from `writer.ts`.
    - Write `rolldown.config.js`: input `dist/jest-setup.js`, output `dist/jest-setup.cjs`, CommonJS format for the Node platform, with Node core modules kept as `require` calls.
    - Change the `build` script in `packages/recorder/package.json` to `tsc -b tsconfig.build.json && rolldown -c`.
    - Run the root typecheck, lint and build scripts. Then check that `dist/jest-setup.cjs` holds no ES `import` statement and no `import.meta`.
    - Owns: `packages/recorder/src/jest-setup.ts`, `packages/recorder/rolldown.config.js`, `packages/recorder/package.json` (the `build` script only)
    - _Requirements: 4.3, 12.3_

- [x] 7. Join the events into one soul
  - [x] 7.1 Write `src/mocks.ts`
    - Write `mockedStatus(events)` as the design's "`mocks.ts`" section gives it: no `load` event, a `load` event with zero Soul_Calls, or a `mock` event each set `mocked` to true with a `mocked` Not_Provable_Entry whose detail names the sign seen. Otherwise `mocked` is false.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/mocks.ts`
    - _Requirements: 15.1, 15.2, 15.3, 15.4_

  - [x] 7.2 Write `src/merge.ts`
    - Follow steps 1 to 8 of the design's "`merge.ts`" section: read the Process_Files in sorted name order, compare the `load` environments, gather the details from `env.ts`, order the calls by start time, then process ordinal, then per-process order, and rewrite every `duringCall`, every Not_Provable_Entry Call_Position and every Settlement_Position.
    - Build the `SoulDocument` with `SOUL_FORMAT_VERSION`, run `internLargeValues`, set `checksum` with `soulChecksum`, then run `validateSoul`.
    - On success, write `<segment>.soul.json` in the Soul_Dir, replacing an earlier one, and remove the Process_Files. On any stop (`env-mismatch`, `no-integrity`, `version-mismatch`, `validation-failed` or `mocked`), write no Soul_File, keep the Process_Files, and return the reason, a one-line detail and, for `validation-failed`, every `FormatError` with its JSON Pointer.
    - Keep a call with a `call-start` and no `call-end` and add an `unfinished-call` entry for it. Add the matching entry for each Unsupported_Marker in a call. Leave a pending promise or an unfinished iterator in that state.
    - Return the counts that `RecordResult` needs: Soul_Calls, Not_Provable_Entries, Test_Processes that recorded events and other copies.
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/src/merge.ts`
    - _Requirements: 1.3, 9.8, 11.2, 11.3, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 14.2, 14.3, 14.4, 14.5, 14.6, 14.10, 17.2_

- [x] 8. Write the Record_Function in `src/run.ts`
  - Export `record`, `RecordOptions`, `RecordResult` and `NotWritten` as the design gives them, and follow steps 1 to 9 of its "`run.ts`" section.
  - Resolve the Target with `createRequire` on the Project's `package.json` path, falling back to the Target's `package.json`. Use `moduleShape` from `hooks.ts`, and stop an ESM Target on a Node below 22.15.0 with an error that names the version found and 22.15.0.
  - Point the preload at `new URL("../dist/register.cjs", import.meta.url)`, which gives the same file from `src/` and from `dist/`. Add it to the existing `NODE_OPTIONS` as `--require "<path>"`, with the raw path in double quotes and no extra escaping.
  - Spawn the Test_Command string with `shell: true`, so `npm test` also starts on Windows, with `cwd` set to `projectDir` and the standard streams passed through. Build the child's environment as a copy of `process.env` with `NODE_OPTIONS` and the three `LICH_RECORDER_*` variables set, and never change `process.env` itself.
  - Detect Jest from the Test_Command or the Project's Jest config. Read the current `setupFiles` with the Project's Jest and `--showConfig`, then add the merged list, with `dist/jest-setup.cjs` last, to the command line, after `--` when the command runs an npm script.
  - Run the merge whatever the exit code, pass `recorderInfo` the Recorder's package folder, and return the `RecordResult` with exact integer counts.
  - Write no file outside the Lich_Dir.
  - Run the root typecheck, lint and build scripts.
  - Owns: `packages/recorder/src/run.ts`
  - _Requirements: 1.6, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.5, 4.1, 4.2, 16.3, 16.4, 17.1, 17.2_

- [x] 9. Checkpoint: the Recorder builds as a whole
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root. `npm test` runs only the existing core tests at this point.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Write the end-to-end tests
  - [x] 10.1 Write the test harness
    - Write `packages/recorder/test/global-setup.ts`. It runs the `build` scripts of `@lich/core` and then `@lich/recorder`, then `npm ci` in each fixture folder. Add it as `globalSetup` in the root `vitest.config.ts`.
    - Write `packages/recorder/test/helpers.ts` with:
      - a function that runs a fixture's command without the Recorder and returns its exit code
      - readers for the result files of `node --test` (JUnit), Vitest (`--reporter=json`), Jest (`--json`) and mocha (the `json` reporter), each giving a list of test names with `passed` or `failed`
      - a function that reads a Soul_File with `JSON.parse` and checks that `validateSoul` gives a valid result and `verifyChecksum` gives `true`
      - a function that finds a Soul_Call by its kind, Export_Path or member and arguments, because calls from different processes interleave by start time
      - a check that `git status --porcelain` shows no change under the fixture folder, and that the Soul_Dir holds no `.jsonl` file and `.lich/.gitignore` holds `*`
    - Run the root typecheck, lint and build scripts.
    - Owns: `packages/recorder/test/global-setup.ts`, `packages/recorder/test/helpers.ts`, `vitest.config.ts`
    - _Requirements: 13.8, 13.10, 16.3, 18.1, 18.7, 18.10_

  - [x] 10.2 Write the end-to-end test of the CommonJS fixture
    - In `packages/recorder/test/cjs-node-test.test.ts`, write one test that calls `record` on `fixtures/recorder/cjs node-test é/` with no `command`, so it runs the default `npm test`.
    - Check the `RecordResult`: exit code 0, a Soul_File path, no `notWritten`, `mocked` false, `otherCopies` 0, `processes` 2, and the pinned counts of Soul_Calls and Not_Provable_Entries.
    - Check the soul with the helpers from 10.1, and these pinned values: `false` as the result of `test("not-a-url")` on the exact RegExp, the `match` results, one outer `Symbol.replace` call with its replacer `callback` calls and no inner `exec` call, `lastIndex` in `stateBefore` and `stateAfter`, `behaviourIdsOf` for the factory call giving the RegExp's Instance_Id, and the integrity token copied from the fixture's `package-lock.json`. Check `source` is `ci` with `repo`, `commit` and `runId` when `GITHUB_ACTIONS` is `true`, and `local` otherwise.
    - Check that `process.env.NODE_OPTIONS` is the same before and after `record`.
    - Check that the run with the Recorder and the run without it each give exit code 0 and the pinned list of test names, all `passed`.
    - Set a per-test timeout long enough for two fixture runs.
    - Owns: `packages/recorder/test/cjs-node-test.test.ts`
    - _Requirements: 2.4, 2.9, 6.5, 13.10, 14.4, 14.7, 14.8, 16.1, 16.4, 18.2, 18.5, 18.7, 18.8, 18.11_

  - [x] 10.3 Write the end-to-end tests of the Vitest fixture, one per pool
    - In `packages/recorder/test/esm-vitest.test.ts`, write two tests, one with `--pool=forks` and one with `--pool=threads`. They share one fixture folder, and Vitest runs the tests of one file in order, so the two runs never overlap.
    - Each test calls `record` with a command that runs the fixture's Vitest with `--reporter=json` and an `--outputFile` in a fresh temporary folder. The run without the Recorder uses the same command.
    - Before each run, remove the outer Vitest's `VITEST` and `VITEST_*` variables from `process.env`, and restore them afterwards, so the inner Vitest does not take them as its own.
    - Check the same `RecordResult` fields as 10.2, with `processes` at least 1 and at most 2, since the pool decides how many workers load the Target. Pin the call count and the named results of `test` and `exec`. Both pools give the same pinned values.
    - Check the with-and-without results as in 10.2, for both pools.
    - Owns: `packages/recorder/test/esm-vitest.test.ts`
    - _Requirements: 16.1, 18.2, 18.4, 18.5, 18.7, 18.8, 18.11_

  - [x] 10.4 Write the end-to-end test of the Jest fixture
    - In `packages/recorder/test/jest.test.ts`, write one test that calls `record` with a command that runs the fixture's Jest with `--json` and an `--outputFile` in a fresh temporary folder. The run without the Recorder uses the same command.
    - Check the same `RecordResult` fields as 10.2, with `processes` 2, one per test file. Pin the call count and the named results.
    - Check that the test of the project's own setup file passed in both runs, which shows the Jest_Setup kept it in the list.
    - Check the with-and-without results as in 10.2.
    - Owns: `packages/recorder/test/jest.test.ts`
    - _Requirements: 4.2, 4.3, 12.3, 16.1, 18.2, 18.5, 18.7, 18.8, 18.11_

  - [x] 10.5 Write the end-to-end test of the mocha fixture
    - In `packages/recorder/test/mocha-esm.test.ts`, write one test that calls `record` on `fixtures/recorder/mocha-esm/` with a command that runs mocha with the `json` reporter writing to a fresh temporary folder. The run without the Recorder uses the same command.
    - Check the same `RecordResult` fields as 10.2, with `processes` 1. Pin the call count.
    - Pin these Soul_Calls: the `construct` call and both `method` calls on the class instance with Sequence_Numbers 0 and 1; the async call whose promise settled `fulfilled` with an instance that a later `method` call targets; the generator call with each value taken and its `return` end; a call on the default export; and the call made through `lib/load.cjs`.
    - Check that the integrity is the `sha512` token from the fixture's `package-lock.json`.
    - Check the with-and-without results as in 10.2.
    - Owns: `packages/recorder/test/mocha-esm.test.ts`
    - _Requirements: 3.3, 3.4, 9.3, 9.6, 9.10, 16.1, 18.3, 18.5, 18.6, 18.7, 18.8, 18.11_

- [ ] 11. Final checkpoint: run the root checks on Node 22 and Node 24
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root on Node 22 and again on Node 24, and fix what fails in `packages/recorder/src`. Never change a fixture or a pinned value to make a test pass.
  - Tick every task in this file.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.5, 18.9, 18.10_

## Notes

- No sub-task is optional. The plan has no unit tests and no property-based tests, and the design has no Correctness Properties section, as `.kiro/steering/testing.md` sets.
- Fixture rules: each fixture is a plain npm project, not a workspace, with exact versions and a committed `package-lock.json` made by `npm install` in its own folder. Keep the calls into the Target few and fixed, with no loops over data, so the end-to-end tests can pin the counts. A fixture holds no Lich code and no expected values.
- Pinned values come from the fixture's test code and from what the Target documents. Work them out by hand. Do not copy them from the Recorder's output, and never change one to make a test pass.
- Bundling limits: `wrap.ts`, `recording.ts`, `context.ts`, `callbacks.ts`, `builtins.ts`, `promises.ts`, `iterators.ts`, `writer.ts`, `env.ts` and `segment.ts` end up in `dist/jest-setup.cjs`. None of them may use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`.
- The CommonJS fixture test is run by hand on Windows until Windows joins CI.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "3.1", "3.2", "4.1"] },
    { "id": 2, "tasks": ["2.5", "4.2", "7.1"] },
    { "id": 3, "tasks": ["4.3", "5.3", "7.2"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["5.4"] },
    { "id": 7, "tasks": ["6.1", "6.3"] },
    { "id": 8, "tasks": ["6.2", "8"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["10.1"] },
    { "id": 11, "tasks": ["10.2", "10.3", "10.4", "10.5"] },
    { "id": 12, "tasks": ["11"] }
  ]
}
```
