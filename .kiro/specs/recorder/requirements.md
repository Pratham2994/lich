# Requirements Document

## Introduction

This spec builds `packages/recorder` (`@lich/recorder`), the Record step of a Revive. While a project's own tests run, unchanged, the Recorder writes down every call the project makes into one Target package, and then writes one soul file. The soul is the ground truth for the checker, so a call the Recorder cannot describe exactly is marked "not provable yet", never guessed.

The soul format is fixed. The Core_Package on `main` defines it, and the Recorder writes `SoulDocument` values from `@lich/core` and nothing else. The Recorder uses these parts of the Core_Package:

- `encode` to turn arguments, results, thrown values and Instance_States into Tagged_Values, with the Node-only options `isProxy` and `bufferPrototype`, and with `instanceIdFor` and `callbackIdFor` for its own ids
- `completePending` to fill in a promise or an iterator as the app consumes it
- `internLargeValues` to store each large value once in the Value_Table
- `soulChecksum` to set the `checksum` field
- `validateSoul` to check the finished soul
- the Afterlife_Paths package-name mapping, for safe file names
- the integrity rule D8: one Subresource Integrity token, the strongest the lockfile gives, in the order `sha512`, `sha384`, `sha256`, `sha1`

The Core_Package has no `pathSegment` export yet. Until a follow-up adds that export, the Recorder cuts the Path_Segment out of the path that `catalogueEntryPath` gives.

The Recorder must work for any npm package. Nothing in the Recorder may name `url-regex`, which is only the first fixture.

A spike on Windows with Node 24.21.0 recorded four real projects with the techniques that the design will describe. The tests of all four passed the same with and without the hook. These requirements state what the Recorder must do. The design states how, and builds on the spike.

### Done when

- `url-regex` 5.0.0 is recorded from a small CommonJS fixture project, the soul passes `validateSoul`, and each recorded result equals what `url-regex` 5.0.0 returns for that call.
- The ESM fixture with Vitest, run once with the `forks` pool and once with the `threads` pool, and the Jest fixture give valid souls with the call counts and named results pinned in their tests (Requirement 18).
- The ESM Target fixture tested with mocha gives a valid soul whose pinned calls cover a class instance, a promise and an iterator (Requirement 18).
- Each fixture's tests give the same results with and without the Recorder.
- Typecheck, lint, tests and build pass with the root scripts, and the pull request is squash-merged after review by the other team member.

### Out of scope (later, R2)

Each item below is a later item. The design lists each one again.

- Mocked environment details beyond the `mocked` flag and its reason.
- Getter reads on class instances. Until R2, Requirement 11 marks them "not provable yet".
- `export *` re-exports in an ESM Target. Until R2, Requirement 11 marks them "not provable yet".
- Filtering out calls that other packages in `node_modules` make into the Target. Until R2, those calls are recorded like the project's own calls.
- `set` calls: property writes by the app on returned objects. The RegExp `lastIndex` is still kept through Instance_State (Requirement 7).
- Redaction of secrets in recorded values. A soul stays on the user's machine or CI until a later spec adds redaction and sharing.
- Jest in native ESM mode (`--experimental-vm-modules`).
- Lockfiles other than npm's `package-lock.json`: `npm-shrinkwrap.json`, pnpm's `pnpm-lock.yaml` and yarn's `yarn.lock`. Until then, a Project without a `package-lock.json` gets the `no-integrity` result of Requirement 14.5.
- The `lich-cli record` command (R7), which calls the Record_Function.
- Checking that the installed files of the Target equal the npm tarball, for example after `patch-package`.

#### Known limits

These limits are known and accepted for this spec.

- The Core_Package's Tagged_Value for a Date carries no Instance_Id, so the soul cannot link a call on a Date to the call that returned the Date. The Recorder still records calls on a Date, and adds a Not_Provable_Entry with reason `unsupported` at the call that returned the Date.
- A Jest project with several projects makes the Record_Function stop with a clear error, because one setup file flag would apply to every project.
- The Node floor of 22.15.0 for an ESM Target (Requirement 3.5) has not been run on a Node version below 22.15.0 in the end-to-end tests. The code path exists and is untested.

### Decisions

These choices are settled. Each one names the requirements that carry it.

- **R-D1. One copy of the Target.** The Recorder records the Target_Copy: the copy that Node's resolution gives from the project root. When the project holds other copies of the Target at other versions, the Record_Result counts them, and their calls stay out of the soul, because one soul holds one version. (Requirements 3.6, 17.1)
- **R-D2. Failing tests still give a soul.** The Record_Function writes the soul even when the Test_Command exits with a non-zero code, and returns that code. The caller decides what to do. (Requirement 17.1)
- **R-D3. Mixed environments stop the merge.** When two processes of one run report a different Node version, platform, locale or time zone, the Merger writes no soul and reports the difference, because one soul holds one environment. (Requirement 14.3)
- **R-D4. Zero calls counts as mocked.** A Target that loaded but got no calls is marked mocked. The reason text says which sign was seen, so a reader can tell "replaced" from "unused". (Requirement 15)
- **R-D5. `registerHooks` only.** The Recorder hooks ESM loading with `module.registerHooks`, which Node added in 22.15.0, and has no `module.register` fallback. The Node docs deprecate `module.register` from 24.15.0 (DEP0205). On Node below 22.15.0, an ESM Target stops the Record_Function before the tests run. Every Target, CommonJS or ESM, needs Node 22.12.0 or later, because the preload file loads the Recording_Hook through `require` of an ES module, which Node supports without a flag from 22.12.0. On Node below 22.12.0 that load throws inside the preload, and the run would end as a misleading "mocked" result, so the Record_Function stops first. (Requirements 2.10, 3.5)
- **R-D6. The default Test_Command.** The `command` input is optional. Without it, the Record_Function runs the Project's `test` script with `npm test`. With neither a command nor a `test` script, the Record_Function stops with an error. (Requirements 2.4, 2.5)
- **R-D7. Where souls live.** The Lich_Dir is `<projectDir>/.lich/` and the Soul_Dir is `<projectDir>/.lich/souls/`. The Record_Function writes `<projectDir>/.lich/.gitignore` holding `*` when that file is missing, so nothing under `.lich/` is committed by accident. The Project's own `.gitignore` files stay unchanged. (Requirements 2.7, 16.3)
- **R-D8. No integrity hash, no soul.** The Core_Package requires an integrity hash in every soul. A `file:` or git dependency, a lockfile entry with no `integrity` field, or a Project without a `package-lock.json` gives no hash. In each case the Merger writes no soul and the Record_Result is "not provable yet" with the reason `no-integrity`. The Recorder does not fetch a hash from the npm registry, because that needs the network and cannot show that the installed files came from that tarball. (Requirement 14.5)
- **R-D9. npm's `package-lock.json` only.** The integrity hash comes from the Project's `package-lock.json`. Other lockfiles are later items. (Requirement 14.4)
- **R-D10. Four fixtures, both Vitest pools.** The end-to-end tests use the three `url-regex` fixtures (CommonJS with `node --test`, ESM with Vitest, Jest) and one more fixture: an ESM Target tested with mocha, whose pinned calls cover a class instance, a promise and an iterator. That Target is a real npm package or a packed tarball, so that the lockfile holds its integrity hash. A `file:` link gives no hash (R-D8). The Vitest fixture runs once with the `forks` pool and once with the `threads` pool. (Requirement 18)
- **R-D11. Unique names per process.** Windows reuses process ids quickly, and worker threads share one process id. Each Process_File name and each Id_Prefix is built from the process id, the worker thread id and a random part. (Requirement 12.2)
- **R-D12. Settled objects are instrumented in place.** The Recorder attaches its own observer handler to the Target's promise first, so the observer handler runs before the app's `await` continuation and `then` handlers. When the promise settles with a RegExp, Map, Set, Date or class instance, the observer handler adds own, non-enumerable methods to that object, the same way as for a returned object of the same kind. The `await` path and the `then` path then see the same instrumented object. A settled value is marked "not provable yet" only when recording it would need a replacement value: a plain function, or a plain object that would need a Proxy. A frozen or non-extensible settled object stays "not provable yet" under the frozen rule. (Requirements 9.9 to 9.11, 11.1, 11.4, 11.7)
- **R-D13. Testing follows the testing steering rules.** The Recorder has end-to-end tests only, with no unit tests and no property-based tests, and this spec has no Correctness Properties section. There is one end-to-end test per fixture run. The tasks write the end-to-end tests at a milestone, in the last task or two. Until then, a task ends with typecheck, lint and build. Expected values are fixed values written in the test, and no Node comparison function is the oracle. (Requirements 13.10, 18)
- **R-D14. Calls inside a recorded call are not recorded again.** An Instrumented_Object carries the Recorder's recording methods on the object itself (R-D12), and the app can pass it, or another Wrapped_Value, back into the Target. A recorded call is any call the Recorder records: a call on an export, on a returned function or on an Instrumented_Object. While a recorded call runs, the calls that the Target or built-in code makes on these values are part of that call. The outer Soul_Call already covers them, and a replay would run them twice, so the Recorder leaves them out of the soul. These calls still run as they would without the Recorder, give the same results and take no Sequence_Number. A call that the app makes from inside a callback that the recorded call invoked is the app's own call, so the Recorder records it with its `duringCall` (Requirement 10.4). The calls of the callbacks themselves stay recorded as `callback` Soul_Calls (Requirement 10.1). Requirement 7.4 is one case of this rule: `Symbol.replace` calling `exec` on the same RegExp is left out, and a call that the app's replacer function makes is recorded. (Requirements 8.4, 10.6, 10.7)
- **R-D15. The Export_Path rule.** A call on `module.exports` itself, as when a CommonJS module exports one function, is recorded with the Export_Path `[]`. A call on the default export of an ESM module gets `["default"]`. A named export `x` gets `["x"]`. A function that is a property of an exported object adds the property name, so `["default", "parse"]` names `parse` on an ESM default export object, and `["parse"]` names `exports.parse` of a CommonJS module. (Requirement 5.10)

### Additions

These go beyond the team's first plan, because "record every call" and the proof rules need them.

- **A1. Callbacks in general.** Every function the app passes to the Target is recorded as `callback` calls, with stable wrappers so that passing the same function twice gives the Target the same wrapper. (Requirement 10)
- **A2. CI source.** In GitHub Actions the soul's source is `ci`, with the repo, commit and run id, because `proof-rules.md` lets only souls recorded in the project's own CI join the pile. (Requirement 14.7)
- **A3. Gaps are marked.** The later items that would drop calls without a trace (getters, `export *`, frozen objects) give Not_Provable_Entries. So does a value that a promise settles with when recording its calls would need a replacement value: a plain function, or a plain object that would need a Proxy. The app receives that value directly from the Target's own promise, so the Recorder cannot hand over a replacement. A RegExp, Map, Set, Date or class instance that a promise settles with is instrumented in place and recorded (R-D12). (Requirements 9, 11)
- **A4. Recorder faults pass through.** A fault inside the Recorder hands the call through to the Target unchanged and marks the call "not provable yet". (Requirement 11.6)
- **A5. No stacks.** Recorded errors hold no `stack`, because a stack holds local file paths and the comparator ignores it. (Requirement 14.9)
- **A6. Same results checked per fixture.** The with-and-without comparison runs for every fixture and for both Vitest pools, not only one. (Requirement 18.8)

### Risk for the design

The app receives the Target's own promise object (Requirement 9.1). The Recorder reads the settled value with its own observer handler, attached before the app can attach one (Requirement 9.9). A handler on a promise stops Node from reporting an unhandled rejection for it, and Requirement 9.4 asks that a rejection the app leaves unhandled is still reported. The design must show how the observer handler keeps that report.

The design also probes the in-place instrumentation of settled objects (R-D12). If the probe fails, the design keeps the earlier rule and says so. Under the earlier rule, a promise that settles with a function, a Stateful_Object or an object that holds functions gives a Not_Provable_Entry, and Requirements 9.10 and 9.11 do not apply.

## Glossary

- **Core_Package**: the `packages/core` workspace, `@lich/core`, as its own spec defines it.
- **Recorder**: the `packages/recorder` workspace, `@lich/recorder`, which this spec builds.
- **Record_Function**: the function `record({ projectDir, target, command })` that the Recorder exports. `lich-cli record` (R7) calls it.
- **Record_Result**: the value the Record_Function returns at the end of one Recording_Run.
- **Project**: the user's Node.js project in the folder `projectDir`, with its own code, tests and lockfile.
- **Target**: the npm package to record, given by name in the `target` input.
- **Target_Copy**: the installed copy of the Target that Node's module resolution gives from the Project root.
- **Test_Command**: the command that runs the Project's tests: the `command` input, or `npm test` when no `command` is given (R-D6).
- **Recording_Run**: one call of the Record_Function: one run of the Test_Command with the Recorder loaded, then the merge.
- **Test_Process**: any Node.js process or worker thread that the Test_Command starts, directly or through other processes.
- **Supported_Runner**: one of the test runners `node --test`, mocha, Vitest with the `forks` pool, Vitest with the `threads` pool, and Jest.
- **Recording_Hook**: the part of the Recorder that loads into each Test_Process and replaces the Target_Copy's exports with Wrapped_Values.
- **Jest_Setup**: the part of the Recorder that Jest loads as a setup file, so that Jest's own module registry gives the Wrapped_Values.
- **Wrapped_Value**: a value that the Recorder hands to the app in place of a value from the Target, so that later calls on the value are recorded. The design picks the form for each kind of value.
- **Instrumented_Object**: a RegExp, Map, Set, Date or class instance that a recorded call returned or that a promise from the Target settled with, which the Recorder gave an Instance_Id and whose recorded methods the Recorder added to the object itself (Requirements 7, 8, 9.10 and 9.11).
- **Export_Path**: the list of strings that names a module export, for example `["default"]` for the default export of an ESM module or `[]` for the `module.exports` of a CommonJS module, as in the Core_Package's Requirement 16.2 and R-D15.
- **Process_File**: the file of recorded events that one Test_Process writes during a Recording_Run.
- **Lich_Dir**: the folder `<projectDir>/.lich/` (R-D7).
- **Soul_Dir**: the folder `souls/` inside the Lich_Dir.
- **Soul_File**: the finished soul of one Target in the Soul_Dir.
- **Merger**: the part of the Recorder that joins all Process_Files of one Recording_Run into one Soul_Document and writes the Soul_File.
- **Path_Segment**: the file name part that the Core_Package's Afterlife_Paths give for a package name, for which `originalFromSegment` gives back the package name.
- **Id_Prefix**: a string that the Recorder puts in front of every Instance_Id and Callback_Id of one Test_Process, and of one test file under Jest.
- **Soul_Document**, **Soul_Call**, **Tagged_Value**, **Instance_Id**, **Callback_Id**, **Stateful_Object**, **Instance_State**, **Sequence_Number**, **Call_Position**, **Settlement_Position**, **Value_Table**, **Unsupported_Marker**, **Not_Provable_Entry**, **Recorder_Info**, **Depth_Limit**: as the Core_Package spec defines them.
- **Supported_Node**: Node.js 22 and Node.js 24.
- **Supported_OS**: Windows, macOS and Linux.

## Requirements

### Requirement 1: Package boundaries and platforms

**User Story:** As a Lich developer, I want the Recorder to be a small internal package that runs everywhere `lich-cli` runs, so that the CLI can bundle it.

#### Acceptance Criteria

1. THE Recorder SHALL be an npm workspace named `@lich/recorder` with `"private": true`.
2. THE Recorder SHALL depend on no internal workspace other than the Core_Package.
3. THE Recorder SHALL write every soul as a `SoulDocument` value from the Core_Package, with the Format_Version `SOUL_FORMAT_VERSION`.
4. THE Recorder SHALL contain no package name of a fixture or of any other specific Target in its source code.
5. THE Recorder SHALL run on every Supported_OS with every Supported_Node version.
6. THE Recorder SHALL use only Node scripts for every hook and helper it starts, with no shell script.

### Requirement 2: Starting a recording

**User Story:** As the author of `lich-cli record`, I want one function that records a Target from a Project, so that the CLI only passes the inputs and reports the result.

#### Acceptance Criteria

1. WHEN the Record_Function is called with a `projectDir`, a `target` and an optional `command`, THE Record_Function SHALL run the Test_Command once in `projectDir` with the Recorder loaded, then run the Merger.
2. IF the `target` input is not a valid npm package name as `isValidPackageName` decides, THEN THE Record_Function SHALL stop before the Test_Command runs, with an error that names the input.
3. IF the Target cannot be resolved from `projectDir`, THEN THE Record_Function SHALL stop before the Test_Command runs, with an error that names the Target and `projectDir`.
4. WHERE no `command` input is given, THE Record_Function SHALL run the Project's `test` script with `npm test` (R-D6).
5. IF no `command` input is given and the Project's `package.json` has no `test` script, THEN THE Record_Function SHALL stop before any command runs, with an error that says a `command` input or a `test` script is needed.
6. WHEN the Test_Command starts, THE Record_Function SHALL pass the Target name to every Test_Process and SHALL add the Recording_Hook to the `NODE_OPTIONS` value the Project already has, keeping every option already in it.
7. WHEN a Recording_Run starts, THE Record_Function SHALL create the Soul_Dir when it is missing, and SHALL write `<projectDir>/.lich/.gitignore` holding `*` when that file is missing (R-D7).
8. WHEN a Recording_Run starts, THE Record_Function SHALL remove the Process_Files that an earlier Recording_Run of the same Target left, so that the Merger joins only the files of this run.
9. WHEN the path of the Project or of the Recorder's own files holds spaces, backslashes or non-ASCII characters, THE Record_Function SHALL load the Recording_Hook in every Test_Process. THE Record_Function SHALL write the path of the preload file into `NODE_OPTIONS` wrapped in double quotes, with each backslash and each double quote inside the path escaped by a backslash.
10. IF the Node version is below 22.12.0, THEN THE Record_Function SHALL stop before it runs anything, for every Target whether CommonJS or ESM, with an error that names the Node version found and 22.12.0 as the minimum (R-D5).

### Requirement 3: Module shapes

**User Story:** As a user whose project mixes CommonJS and ESM, I want every way of loading the Target recorded, so that no call is missed because of how a file imports the package.

#### Acceptance Criteria

1. WHEN CommonJS code in a Test_Process loads a CommonJS Target_Copy with `require`, THE Recording_Hook SHALL give the requiring code a Wrapped_Value of the Target's exports.
2. WHEN ESM code in a Test_Process imports a CommonJS Target_Copy, THE Recording_Hook SHALL give the importing code Wrapped_Values of the default export and of every named export that Node gives for that package.
3. WHEN ESM code in a Test_Process imports an ESM Target_Copy, THE Recording_Hook SHALL give the importing code a Wrapped_Value of every named export and of the default export.
4. WHEN CommonJS code in a Test_Process loads an ESM Target_Copy with `require`, THE Recording_Hook SHALL give the requiring code a Wrapped_Value of the module namespace.
5. IF the Target_Copy is an ESM package and the Node version is below 22.15.0, THEN THE Record_Function SHALL stop before the Test_Command runs, with an error that names the Node version found and 22.15.0 as the minimum (R-D5). This floor comes on top of the 22.12.0 floor of Requirement 2.10.
6. WHILE a Test_Process loads a copy of the Target other than the Target_Copy, THE Recording_Hook SHALL hand that copy's exports to the loading code unchanged and SHALL count the copy for the Record_Result (R-D1).
7. THE Recording_Hook SHALL record each Soul_Call once, however many of the paths in criteria 1 to 4 load the Target_Copy in one Test_Process.

### Requirement 4: Test runners and processes

**User Story:** As a user, I want the recording to work with the test runner my project already uses, so that I do not change my tests for Lich.

#### Acceptance Criteria

1. WHILE the Test_Command runs a Supported_Runner other than Jest, THE Recording_Hook SHALL record the calls made in every Test_Process.
2. WHEN the Test_Command runs Jest, THE Record_Function SHALL add the Jest_Setup to the setup files that the Project's Jest configuration already lists, keeping every one of them in its order.
3. WHILE Jest runs a test file, THE Jest_Setup SHALL give the test file's code the Wrapped_Values of the Target_Copy's exports.
4. WHEN a Test_Process starts a child process or a worker thread that runs Node.js, THE Recording_Hook SHALL record the calls made in that child process or worker thread.
5. WHEN a Test_Process ends without an `exit` event, as when Vitest stops a worker, THE Recorder SHALL keep every event that the Test_Process recorded before it ended.

### Requirement 5: Calls on exports

**User Story:** As a checker author, I want every call the app makes on the Target's exports stored with its inputs and output, so that the checker can replay the call on a new version.

#### Acceptance Criteria

1. WHEN the app calls a function export of the Target, THE Recorder SHALL record a Soul_Call of kind `call` with the Export_Path of that function and the arguments as Tagged_Values.
2. WHEN the app calls a function export of the Target with `new`, THE Recorder SHALL record a Soul_Call of kind `construct` with the Export_Path and the arguments as Tagged_Values.
3. WHEN the app calls a function that is a property of an exported object, THE Recorder SHALL record the Soul_Call with the Export_Path from the module to that property, for example `["default", "parse"]` for an ESM default export object, or `["parse"]` for `exports.parse` of a CommonJS module.
4. WHEN a recorded call returns, THE Recorder SHALL store the returned value as the `result` of the Soul_Call.
5. WHEN a recorded call throws, THE Recorder SHALL store the thrown value as the `thrown` of the Soul_Call and SHALL throw the same value, by identity, to the caller.
6. WHEN a recorded call returns, THE Recorder SHALL give the caller the value the Target returned, or a Wrapped_Value of that value as Requirements 6 to 9 set.
7. THE Recorder SHALL pass the Target the same `this` value and the same arguments that the caller passed, apart from the wrapped callbacks of Requirement 10.
8. THE Recorder SHALL encode every value with the Core_Package's `encode`, passing `types.isProxy` from `node:util` as `isProxy` and `Buffer.prototype` as `bufferPrototype`.
9. THE Recorder SHALL encode the arguments of a Soul_Call before the Target runs, so that a Target that changes an argument does not change the recorded argument.
10. WHEN the app calls a function that is the `module.exports` of a CommonJS Target_Copy, or `new` on it, THE Recorder SHALL record the Soul_Call with the Export_Path `[]`. WHEN the app calls the default export of an ESM Target_Copy, THE Recorder SHALL use the Export_Path `["default"]`. WHEN the app calls a named export `x`, THE Recorder SHALL use the Export_Path `["x"]`. WHEN the app calls a property of an exported object, THE Recorder SHALL add the property name to the Export_Path of that object (R-D15).

### Requirement 6: Returned functions and objects

**User Story:** As a checker author, I want calls on functions and objects that the Target returns recorded too, so that factory and builder APIs can be checked.

#### Acceptance Criteria

1. WHEN a recorded call returns a function, THE Recorder SHALL give the caller a Wrapped_Value whose later calls and `new` calls are recorded.
2. WHEN a recorded call returns a plain object that holds functions, THE Recorder SHALL give the caller a Wrapped_Value whose method calls are recorded.
3. WHEN a value that the Target returned is a Stateful_Object, THE Recorder SHALL give the value an Instance_Id in the Tagged_Value of the call that returned the value.
4. WHEN the app calls a method on a Stateful_Object, THE Recorder SHALL record a Soul_Call of kind `method` with the Instance_Id, the member name, the arguments and the next Sequence_Number on that Instance_Id, starting at 0.
5. WHEN a later Soul_Call targets the Instance_Id carried by the result of an earlier Soul_Call, THE Recorder SHALL write the soul so that `behaviourIdsOf` for the earlier Call_Position returns that Instance_Id.
6. WHEN a recorded call returns a function or an object, THE Wrapped_Value SHALL give the app the same results as the original for `typeof`, `instanceof`, `Array.isArray`, own property reads and `Object.keys`.
7. WHEN the app calls a function that a recorded call returned, and that function is not an export, THE Recorder SHALL record a Soul_Call of kind `method` on the Instance_Id of that function with the member name "" (the empty string), which stands for calling the value itself.
8. WHEN the app calls `new` on a function that a recorded call returned, and that function is not an export, THE Recorder SHALL run the `new` call as it would run without the Recorder, record no Soul_Call for it, and add a Not_Provable_Entry with reason `unsupported`, because the soul format has no `construct` call on an Instance_Id.

### Requirement 7: Returned RegExps and other built-ins

**User Story:** As a checker author, I want calls on a returned RegExp recorded with its `lastIndex`, so that regex factories, which are common among dead packages, can be checked.

#### Acceptance Criteria

1. WHEN a recorded call returns a RegExp, a Map, a Set or a Date, THE Recorder SHALL give the caller the original object, with its internal state working as before.
2. WHEN the app calls `exec` or `test` on a returned RegExp, or uses the RegExp through `Symbol.match`, `Symbol.matchAll`, `Symbol.replace`, `Symbol.search` or `Symbol.split`, THE Recorder SHALL record a Soul_Call of kind `method` on the RegExp's Instance_Id with the member name.
3. WHEN the Recorder records a method call on a returned RegExp, THE Recorder SHALL store the RegExp's `lastIndex` in the `stateBefore` and the `stateAfter` of the Soul_Call.
4. WHEN a recorded method call on a RegExp makes further method calls on the same RegExp, as `Symbol.replace` calls `exec`, THE Recorder SHALL record only the outer call.
5. WHEN the app uses a returned RegExp through `Symbol.matchAll`, THE Recorder SHALL give the app the iterator that the RegExp returns and SHALL record the full list of matches as the result.
6. WHEN the app passes a replacer function to `Symbol.replace` of a returned RegExp, THE Recorder SHALL record each call of the replacer as a Soul_Call of kind `callback`, as Requirement 10 sets.
7. WHEN the app calls a method on a returned Map, Set or Date, THE Recorder SHALL record a Soul_Call of kind `method` on the object's Instance_Id with the member name, the arguments and the result.

### Requirement 8: Class instances

**User Story:** As a checker author, I want calls on class instances that the Target returns recorded in order, so that parsers and stateful objects can be checked.

#### Acceptance Criteria

1. WHEN a recorded `construct` call or a recorded call returns a class instance, THE Recorder SHALL give the instance an Instance_Id and SHALL record each later method call on the instance as a Soul_Call of kind `method`.
2. WHEN the app calls a method on a recorded class instance, THE Recorder SHALL run the method with the original instance as `this`, so that private fields and internal slots work as before.
3. WHEN the app calls methods on two class instances in turns, THE Recorder SHALL give each Soul_Call the Sequence_Number of its own instance.
4. WHEN the app passes a recorded class instance back into the Target, THE Recorder SHALL leave the method calls that the Target makes on the instance during a recorded call out of the `calls` list, as Requirement 10.6 sets, and SHALL record the method calls that the app makes from inside a callback, as Requirement 10.7 sets (R-D14).

### Requirement 9: Promises and iterators

**User Story:** As a checker author, I want async results and iterators stored as the app saw them, so that async and streaming APIs can be checked.

#### Acceptance Criteria

1. WHEN a recorded call returns a promise, THE Recorder SHALL give the caller the same promise object that the Target returned, so that a strict equality check between the two gives `true`.
2. WHEN a recorded call returns a promise, THE Recorder SHALL store the `result` of the Soul_Call as a Tagged_Value in the pending state.
3. WHEN a promise that the Target returned settles, THE Recorder SHALL complete the pending Tagged_Value with `completePending`, with the settled value or reason and its Settlement_Position.
4. IF a promise that the Target returned rejects and no handler is attached to the promise, neither by the app nor by the Target before the Target returned the promise, THEN THE Test_Process SHALL report the unhandled rejection with the same reason, by identity, as a run without the Recorder reports it.
5. WHEN a handler is attached to a promise that the Target returned, by the app or by the Target before the Target returned the promise, and the promise rejects, THE Test_Process SHALL report the rejection the same way as a run without the Recorder reports it.
6. WHEN a recorded call returns a sync or async iterator or generator, THE Recorder SHALL record each value that the app takes from the iterator and how the iteration ended, each with its Settlement_Position, through `completePending`.
7. THE Recorder SHALL take from a returned iterator only the values that the app takes, so that the Target runs as far as the app's own use makes it run.
8. IF a promise is still pending or an iterator is unfinished when its Test_Process ends, THEN THE Merger SHALL keep the Tagged_Value in the pending or unfinished state.
9. WHEN a recorded call returns a promise, THE Recorder SHALL attach its own observer handler to the promise before the caller receives the promise, so that the observer handler runs before every `then` handler and `await` continuation of the app (R-D12).
10. WHEN a promise that the Target returned settles with an extensible RegExp, Map, Set, Date or class instance, THE Recorder SHALL give the object an Instance_Id in the settled Tagged_Value and SHALL record later method calls on the object as Requirements 7 and 8 set.
11. WHEN the observer handler instruments a settled object, THE Recorder SHALL add the recorded methods to the object itself as own, non-enumerable properties before the app's handlers run, so that the `await` path and the `then` path receive the same object, by identity.
12. IF a recorded call returns a promise that the Recorder cannot watch, namely an instance of a Promise subclass, a promise with its own `constructor` property, or any promise when the handler-tracking hook cannot be set up, THEN THE Recorder SHALL give the caller the promise unchanged, SHALL add a Not_Provable_Entry with reason `unsupported`, the Call_Position of that call and a detail that says the settlement is not recorded, and SHALL leave the settlement out of the soul instead of applying criteria 3 and 9.

### Requirement 10: Callbacks the app passes

**User Story:** As a checker author, I want the calls the Target makes into the app's functions recorded, so that callback APIs can be replayed (A1).

#### Acceptance Criteria

1. WHEN the app passes a function to a recorded call, THE Recorder SHALL pass the Target a wrapper of that function and SHALL record each call of the wrapper as a Soul_Call of kind `callback` with the Callback_Id, the arguments and the result or thrown value.
2. WHEN the app passes the same function to the Target more than once, THE Recorder SHALL pass the Target the same wrapper each time.
3. WHEN the Target calls an app function during a recorded call, THE Recorder SHALL store the Call_Position of that recorded call as the `duringCall` of the `callback` Soul_Call.
4. WHEN the app calls into the Target from inside a recorded callback, THE Recorder SHALL store the Call_Position of the Soul_Call that passed that callback as the `duringCall` of the new Soul_Call.
5. WHEN an app function that the Target calls throws, THE Recorder SHALL throw the same value, by identity, to the Target.
6. WHILE a recorded call is running and no callback of criterion 1 that the recorded call invoked is running, THE Recorder SHALL run each method call on an Instrumented_Object and each call of another Wrapped_Value as the call would run without the Recorder, give back the same result or thrown value, and leave the call out of the `calls` list (R-D14).
7. WHEN a callback of criterion 1 that a recorded call invoked calls a method of an Instrumented_Object or calls a Wrapped_Value, THE Recorder SHALL record the Soul_Call with its `duringCall` as criterion 4 sets (R-D14).

### Requirement 11: Calls the Recorder cannot describe

**User Story:** As a proof reader, I want every gap in a soul marked "not provable yet", so that the proof report never claims a call the soul does not hold.

#### Acceptance Criteria

1. IF a recorded call returns, or a promise that the Target returned settles with, a frozen, sealed or non-extensible object other than a native promise, THEN THE Recorder SHALL give the app the original object and SHALL add a Not_Provable_Entry with reason `unsupported`, the Call_Position of that call and a detail that says later calls on the object are not recorded, because the Recorder cannot add its own methods to the object. A frozen, sealed or non-extensible native promise needs no entry: the Recorder records its settlement as Requirement 9 sets, without adding methods to the promise.
2. WHEN an encoded value holds an Unsupported_Marker, THE Recorder SHALL add a Not_Provable_Entry for that Soul_Call with the reason that matches the marker: `unsupported`, `depth-limit`, `read-threw` or `proxy`.
3. IF a Soul_Call has neither a result nor a thrown value when its Test_Process ends, THEN THE Merger SHALL keep the Soul_Call and add a Not_Provable_Entry with reason `unfinished-call` and that Call_Position.
4. IF a recorded call returns, or a promise that the Target returned settles with, a class instance whose prototype chain holds a getter, THEN THE Recorder SHALL add a Not_Provable_Entry with reason `unsupported`, that Call_Position and a detail that names the class and says getter reads are not recorded yet.
5. IF an ESM Target_Copy re-exports names with `export *`, THEN THE Recorder SHALL add a Not_Provable_Entry with reason `unsupported` and a detail that names the re-exported module.
6. IF the Recorder fails while recording a call, THEN THE Recorder SHALL run the call on the Target as it would run without the Recorder, give the caller the Target's own result or thrown value, and add a Not_Provable_Entry with reason `unsupported` and a detail that names the failure.
7. IF a promise that the Target returned settles with a plain function, or with a plain object that holds functions and would need a Proxy to record its calls, THEN THE Recorder SHALL give the app the settled value unchanged and SHALL add a Not_Provable_Entry with reason `unsupported`, the Call_Position of the call that returned the promise and a detail that says later calls on the settled value are not recorded (A3, R-D12).

### Requirement 12: Events during the run

**User Story:** As a user, I want the recording kept even when a test runner stops its workers abruptly, so that a soul does not lose calls.

#### Acceptance Criteria

1. WHEN the Recorder records an event in a Test_Process, THE Recorder SHALL append the event to that Test_Process's Process_File in the Soul_Dir before the recorded call returns to the app.
2. THE Recorder SHALL build each Process_File name and each Id_Prefix from the process id, the worker thread id and a random part of at least 8 hexadecimal characters made when the Test_Process starts (R-D11).
3. WHILE Jest runs a test file, THE Jest_Setup SHALL use an Id_Prefix with a random part of its own for that test file, built as criterion 2 sets.
4. THE Recorder SHALL give every Process_File and every Id_Prefix a value that is unique within the Recording_Run, including when the operating system reuses a process id and when worker threads share one process id.
5. WHEN the Target_Copy loads in a Test_Process, THE Recorder SHALL append a load event to the Process_File, with the environment of Requirement 14.1.
6. THE Recorder SHALL write nothing to the standard output or the standard error of any Test_Process.

### Requirement 13: Merging into one soul

**User Story:** As a checker author, I want all events of one run joined into one valid soul, so that the checker reads one file per project and Target.

#### Acceptance Criteria

1. WHEN the Test_Command ends, THE Merger SHALL join the events of every Process_File of the Recording_Run into one Soul_Document.
2. THE Merger SHALL order the `calls` list by the moment each call started, and SHALL keep the order of the calls of each Test_Process as that Test_Process recorded them.
3. WHEN the Merger joins Process_Files, THE Merger SHALL rewrite every Call_Position in `duringCall` and in the Not_Provable_Entries, and every Settlement_Position, so that each one refers to the joined `calls` list.
4. THE Merger SHALL keep every Instance_Id and every Callback_Id unique within the Soul_Document, by the Id_Prefix of Requirement 12.2.
5. THE Merger SHALL run `internLargeValues` on the joined Soul_Document, then set the `checksum` with `soulChecksum`.
6. WHEN the joined Soul_Document passes `validateSoul`, THE Merger SHALL write the Soul_Document as JSON to the Soul_File `<Path_Segment>.soul.json` in the Soul_Dir, replacing an earlier Soul_File of the same Target.
7. IF the joined Soul_Document fails `validateSoul`, THEN THE Merger SHALL write no Soul_File and SHALL report every Format_Error that `validateSoul` gives, with its JSON Pointer.
8. WHEN the Merger has written the Soul_File, THE Merger SHALL remove the Process_Files of the Recording_Run.
9. IF the Merger writes no Soul_File, THEN THE Merger SHALL keep the Process_Files of the Recording_Run for inspection.
10. WHEN an end-to-end test of Requirement 18 has run the Record_Function, THE test SHALL read the written Soul_File with `JSON.parse` and check that `validateSoul` gives a valid result and that `verifyChecksum` gives `true`.

### Requirement 14: Environment and package details

**User Story:** As a checker author, I want the soul to say exactly what was recorded and where, so that the checker can compare like with like.

#### Acceptance Criteria

1. THE Recorder SHALL record the environment of each Test_Process at the moment the Target_Copy loads: the Node version, the platform, the locale and the IANA time zone.
2. THE Merger SHALL store the environment of the Test_Processes as the `env` of the Soul_Document.
3. IF two Test_Processes of one Recording_Run record a different Node version, platform, locale or time zone, THEN THE Merger SHALL write no Soul_File and SHALL report each field that differs with the values found (R-D3).
4. THE Merger SHALL store the version from the Target_Copy's `package.json` as the `version`, and the integrity hash of the Target_Copy from the Project's `package-lock.json` as the `integrity`, as one Subresource Integrity token, the strongest the lockfile gives, in the order `sha512`, `sha384`, `sha256`, `sha1` (R-D9).
5. IF the Project has no `package-lock.json`, or the `package-lock.json` gives no integrity hash for the Target_Copy, THEN THE Merger SHALL write no Soul_File and THE Record_Result SHALL be "not provable yet" with the reason `no-integrity` and a one-line detail (R-D8).
6. IF the version in the lockfile entry of the Target_Copy differs from the version in the Target_Copy's `package.json`, THEN THE Merger SHALL write no Soul_File and SHALL report both versions.
7. WHILE the Test_Command runs in GitHub Actions, THE Merger SHALL store the source as `ci` with the repo as `owner/name`, the commit and the run id from the GitHub Actions environment (A2).
8. WHILE the Test_Command runs outside GitHub Actions, THE Merger SHALL store the source as `local`.
9. THE Recorder SHALL leave the `stack` field out of every recorded error (A5).
10. THE Merger SHALL store the Recorder_Info with the Recorder's package name and version.

### Requirement 15: Mocked status

**User Story:** As a maintainer of the afterlife, I want a soul from mocked tests flagged, so that it never counts as proof.

#### Acceptance Criteria

1. IF no Test_Process recorded a load event for the Target_Copy, THEN THE Merger SHALL set `mocked` to true and add a Not_Provable_Entry with reason `mocked` and a detail that says the Target never loaded.
2. IF the Target_Copy loaded and the Recording_Run recorded zero Soul_Calls, THEN THE Merger SHALL set `mocked` to true and add a Not_Provable_Entry with reason `mocked` and a detail that says the Target got no calls (R-D4).
3. IF the code under test received a value other than the Recorder's Wrapped_Value when the code loaded the Target, THEN THE Merger SHALL set `mocked` to true and add a Not_Provable_Entry with reason `mocked` and a detail that says a mock replaced the Target.
4. WHILE none of the conditions in criteria 1 to 3 holds, THE Merger SHALL set `mocked` to false.

### Requirement 16: The Project stays unchanged

**User Story:** As a user, I want my tests to behave the same with the Recorder loaded, so that the soul shows what my app really does.

#### Acceptance Criteria

1. WHEN the Test_Command runs with the Recorder, THE Recorder SHALL keep the Project's test results equal to a run of the same Test_Command without the Recorder: the same exit code and the same list of test names, each with the same pass or fail status.
2. THE Recorder SHALL leave every file of the Target_Copy unchanged.
3. THE Recorder SHALL leave every file of the Project outside the Lich_Dir unchanged, including `package.json`, the lockfile, every `.gitignore` file, the test files and the test runner configuration (R-D7).
4. WHEN a Recording_Run ends, THE Record_Function SHALL leave the `NODE_OPTIONS` and every other environment variable of its own process as they were before the Recording_Run.

### Requirement 17: The Record_Result

**User Story:** As the author of `lich-cli record`, I want a short result from each recording, so that the CLI can print exact numbers.

#### Acceptance Criteria

1. WHEN a Recording_Run ends, THE Record_Function SHALL return a Record_Result that holds the exit code of the Test_Command, the path of the Soul_File or the reason no Soul_File was written, the number of Soul_Calls, the number of Not_Provable_Entries, the `mocked` flag, the number of Test_Processes that recorded events and the number of other copies of the Target from Requirement 3.6 (R-D2).
2. THE Record_Result SHALL give every count as an exact integer.

### Requirement 18: End-to-end tests

**User Story:** As a reviewer, I want the recorder proven on real fixture projects, so that I can trust a soul without reading the hook code.

#### Acceptance Criteria

1. THE Recorder SHALL be tested by end-to-end tests only, each running the Record_Function on a fixture project under `fixtures/recorder/`, with no unit tests and no property-based tests (R-D13).
2. THE fixtures SHALL include a CommonJS project tested with `node --test`, an ESM project tested with Vitest and a project tested with Jest, each with `url-regex` 5.0.0 pinned in its `package-lock.json` (R-D10).
3. THE fixtures SHALL include a fourth project tested with mocha whose Target is an ESM package installed from the npm registry or from a packed tarball, with the Target's integrity hash in the project's `package-lock.json` (R-D10).
4. THE end-to-end tests SHALL run the Vitest fixture once with the `forks` pool and once with the `threads` pool.
5. WHEN the end-to-end test of a fixture runs, THE test SHALL check that the Soul_File passes `validateSoul`, that the `calls` list holds the number of Soul_Calls pinned in the test, and that named Soul_Calls hold the results pinned in the test, for example `false` as the result of `test("not-a-url")` on the RegExp that `urlRegex()` returned.
6. WHEN the end-to-end test of the mocha fixture runs, THE test SHALL check pinned Soul_Calls that cover a method call on a class instance, a settled promise and the values taken from an iterator.
7. THE end-to-end tests SHALL compare recorded values with fixed expected values written in the test, and SHALL use no Node comparison function such as `util.isDeepStrictEqual` as the oracle.
8. WHEN the end-to-end test of a fixture runs, THE test SHALL also run the fixture's Test_Command without the Recorder and check criterion 16.1, for every fixture and for both Vitest pools (A6).
9. THE end-to-end tests SHALL pass on every Supported_Node version in CI, and the CommonJS fixture test SHALL be run by hand on Windows until Windows joins CI.
10. THE end-to-end tests SHALL run with the root `npm test` script.
11. THE end-to-end tests SHALL hold one test per fixture run: the CommonJS fixture, the Vitest fixture with the `forks` pool, the Vitest fixture with the `threads` pool, the Jest fixture and the mocha fixture (R-D13).
