# Design Document

## Overview

The Recorder is the `@lich/recorder` workspace. It runs a project's own tests once, unchanged, with a hook loaded into every test process. While the tests run, the hook wraps one Target package's exports and the values that package returns, and writes down every call the project makes: the arguments, the result or thrown value, and the environment. After the tests end, a merge step joins the records from all processes into one `SoulDocument` from `@lich/core`, interns large values, sets the checksum, validates it and writes the Soul_File.

The soul is the ground truth for the checker, so the Recorder never guesses. A call it cannot describe exactly becomes a Not_Provable_Entry, following `proof-rules.md`. The Recorder writes only `SoulDocument` values from the Core_Package and derives its soul type from there, so the soul type and the Recorder cannot drift apart.

This design builds on a spike run on Windows with Node 24.21.0, which recorded four real projects. The techniques below were checked again on Node 22.23.5 and Node 24.21.0 while writing this design: the `--require` preload with a quoted path, `NODE_OPTIONS` reaching worker threads, the module hooks redirecting both `require` and `import` of a Target, a packed tarball leaving an integrity hash in `package-lock.json`, the promise observer keeping Node's unhandled rejection report, the same observer instrumenting a settled object in place, and an `AsyncLocalStorage` carrying the call context through timers and promise continuations in plain Node, Jest and both Vitest pools. A further probe with Jest 30.5.2 on both versions settled how the Jest setup file loads the runtime (see "The Jest path").

### Scope this design covers

Every requirement in `requirements.md`, Requirements 1 to 18, including the Done when list. The Recorder works for any npm package, records CommonJS and ESM Targets across `node --test`, mocha, Vitest with the `forks` and `threads` pools, and Jest, and keeps the project's test results the same with and without the hook.

### What this design leaves for later (R2)

Each item is marked in the soul as a Not_Provable_Entry where it would otherwise drop a call without a trace. The list repeats the Out of scope section of `requirements.md`: mocked environment details beyond the `mocked` flag and its reason; getter reads on class instances; `export *` re-exports in an ESM Target; filtering out calls that other packages in `node_modules` make into the Target; property writes by the app (`set` calls); redaction of secrets; Jest in native ESM mode; lockfiles other than npm's `package-lock.json`; and checking that the installed files equal the npm tarball. The Design decisions section ties each to its handling.

The R2 item on calls that other packages make into the Target also covers one limit of the call context (see "Calls inside a recorded call"). The caller check looks only at the direct caller, so a call that a dependency of the Target makes from a folder outside the Target_Copy, outside any recorded call, is recorded like an app call.

These follow-ups sit outside R2:

- A `pathSegment(pkg)` export in `@lich/core`. Until it exists, `segment.ts` cuts the Path_Segment out of the path that `catalogueEntryPath` gives. Adding the export changes `@lich/core`, so it goes through the core spec.
- Recording a worker or child process that the runner starts with a replaced environment, which drops `NODE_OPTIONS` (see Error Handling).
- Tying Target code that runs outside every recorded call to the call that scheduled it. Fake timers run a Target timer inside the app's call that advances the clock, and the app can call a Target function that it did not get through a Wrapped_Value, such as a listener the Target added to an app event emitter. The context is lost in both cases. This design leaves such calls out and marks the object not provable (see "Calls inside a recorded call").
- Construct on a returned function. core's `SoulCall` has no `construct` on an Instance_Id, so such calls run unrecorded with a Not_Provable_Entry (see "Returned values").
- Wrapping nested returned values. Only the top level of a result is wrapped, so a function, promise, iterator or stateful object deeper in a result gets a Not_Provable_Entry instead (see "Returned values").
- Wrapping an app function inside an options object. Only direct arguments get a callback wrapper (see "Arguments and `this`").

### Known limits

These limits are in the code today. Each is a fact about this version of the Recorder, not a later item.

- **A Date has no Instance_Id.** core's Tagged_Value for a Date carries no Instance_Id, so a call on a Date cannot be linked to the call that returned it. The Recorder records the calls on the Date and adds a Not_Provable_Entry with reason `unsupported` at the call that returned the Date.
- **A Jest project with several projects is refused.** When `jest --showConfig` lists more than one project, `record()` stops with a clear error before the tests run, because one `--setupFiles` flag would change projects that never listed the file.
- **The Node floor for an ESM Target is untested.** The check that stops an ESM Target on a Node below 22.15.0 has not been run on such a Node in the end-to-end tests. The code path exists, but nothing exercises it.
- **The escaped `NODE_OPTIONS` path is checked on Windows only.** The quoting in "Loading the hook into every process" was tested on Windows with Node 24. It should be checked on Linux and macOS.

## Architecture

### The parts

```
packages/recorder/
├─ package.json            @lich/recorder, private, type module
├─ tsconfig.json           typecheck (noEmit), mirrors packages/core
├─ tsconfig.build.json     build to dist/
├─ rolldown.config.js      bundles dist/jest-setup.js into dist/jest-setup.cjs
├─ src/
│  ├─ run.ts               record({ projectDir, target, command }): the one entry the CLI calls
│  ├─ register.cts         built to register.cjs: the preload loaded with --require
│  ├─ jest-setup.ts        built to jest-setup.js, then bundled to jest-setup.cjs: the Jest setup file
│  ├─ hooks.ts             the CommonJS _compile patch, the ESM resolve and load hooks, the _load watch
│  ├─ wrap.ts              wraps exports and returned values, records each call through encode
│  ├─ writer.ts            appends durable JSONL events to a per-process file
│  ├─ merge.ts             joins per-process files into one SoulDocument and writes the Soul_File
│  ├─ env.ts               environment, Target version, lockfile integrity, CI source, Recorder_Info
│  ├─ mocks.ts             the mocked status from the merged events
│  └─ segment.ts           the Path_Segment for a package name, from @lich/core
└─ test/                   end-to-end tests only (Vitest), one per fixture run
```

The entry file `register.cts` builds to `.cjs`, because a preload for `--require` must be CommonJS. The runtime modules (`hooks.ts`, `wrap.ts`, `writer.ts`, `env.ts`, `mocks.ts`, `segment.ts`) build to ESM `.js`. `register.cjs` loads them with `require`, which Node 22.12.0 and later allow for a synchronous ES module graph (`require(esm)`, stable since v22.12.0, see References). None of the runtime modules uses top-level await, so this load stays synchronous, which the module hooks and the `_compile` patch need.

The Jest setup file needs a second build. Jest loads it inside its own module registry, and the probe in "The Jest path" showed that this registry cannot load an ES module with `require`. So the build turns the setup file into one CommonJS file that holds everything it uses:

1. `tsc -b tsconfig.build.json` builds `jest-setup.ts` to `dist/jest-setup.js`, an ES module, like the other runtime modules.
2. `rolldown -c` bundles `dist/jest-setup.js` with the runtime modules it imports (`wrap.ts`, `writer.ts`, `env.ts` and `segment.ts`), `@lich/core` and its `typebox` dependency into `dist/jest-setup.cjs`, in CommonJS format for the Node platform. Node core modules stay as `require` calls.

The package `build` script runs these two steps in order. `@lich/core` is built first, because the root `build` script runs the workspaces in order and `@lich/core` comes first, and the bundle reads its `dist/`. The bundle was about 165 KB in the probe.

`tsc` cannot bundle, so `@lich/recorder` adds `rolldown` as a dev dependency. It is pinned to the version that Vite already brings into the root lockfile (1.3.3 today), so the install adds no new package. The bundled modules must not use `import.meta`, top-level await, `node:module` or `process.getBuiltinModule`: the first two do not survive the change to CommonJS, and Jest replaces the last two with its own versions.

`run.ts`, `merge.ts` and `env.ts` run in the Recorder's own process (the one the CLI starts). `register.cts`, `jest-setup.ts`, `hooks.ts`, `wrap.ts` and `writer.ts` run inside each Test_Process. `segment.ts` is shared.

### How a recording runs

```mermaid
flowchart TD
  A["record(projectDir, target, command)"] --> B{"checks:\nNode 22.12+, target valid,\nresolvable, command or test script,\nESM Target needs Node 22.15+"}
  B -->|fails| F["stop with an error,\nno Test_Command runs"]
  B -->|passes| C["prepare .lich/souls,\nremove old process files,\nset NODE_OPTIONS = existing + --require register.cjs,\npass target name and entry file path"]
  C --> D["run the Test_Command once"]
  D --> E["each Test_Process loads register.cjs"]
  E --> G["hooks wrap the Target_Copy exports"]
  G --> H["wrap records each call through core encode"]
  H --> I["writer appends JSONL events\nto souls/<segment>.<pid>.<threadId>.<random>.jsonl"]
  D --> J["Test_Command ends with an exit code"]
  J --> K["merge.ts joins every process file"]
  K --> L{"env agree? integrity? versions agree?\nvalidateSoul passes?"}
  L -->|no| M["write no Soul_File,\nreport the reason,\nkeep the process files"]
  L -->|yes| N["internLargeValues, soulChecksum,\nwrite souls/<segment>.soul.json,\nremove the process files"]
  N --> O["return the Record_Result"]
  M --> O
```

### Loading the hook into every process

`record` adds the preload to `NODE_OPTIONS` and keeps every option already there (Requirement 2.6, 16.4). The hook path is wrapped in double quotes so a path with spaces or non-ASCII characters still loads (Requirement 2.9). Node reads a backslash inside the quotes as an escape, so `record` also escapes each backslash and each double quote in the path. Written raw, `D:\a\b.cjs` reached `--require` as `D:ab.cjs` on Windows with Node 24, and the preload did not load. A probe with a path that holds a space showed that `--require "<path>"` loads when the quotes are there. The escaped form has been checked on Windows only. It should be checked on Linux and macOS.

`NODE_OPTIONS` reaches child processes and worker threads that the test runner starts, so one preload covers every Test_Process (Requirement 4.1, 4.4). The probe confirmed that worker threads started with the default options, an empty `execArgv` or an explicit `execArgv` all load the preload. A worker started with a replaced environment (`new Worker(file, { env: {} })`) does not inherit `NODE_OPTIONS` and so is not recorded. This is rare and is listed under Error handling as a known gap.

`record` restores `NODE_OPTIONS` and every other environment variable of its own process after the run (Requirement 16.4). It passes the Target name, the resolved entry file path and the Soul_Dir to the Test_Processes through three environment variables it sets for the spawned command, not for its own process.

## Components and Interfaces

### `run.ts`: the Record_Function

```ts
export interface RecordOptions {
  readonly projectDir: string;
  readonly target: string;
  readonly command?: string;
}

export interface RecordResult {
  readonly exitCode: number;            // the Test_Command's exit code (R-D2)
  readonly soulPath?: string;           // set when a Soul_File was written
  readonly notWritten?: NotWritten;     // set when no Soul_File was written
  readonly calls: number;               // number of Soul_Calls
  readonly notProvable: number;         // number of Not_Provable_Entries
  readonly mocked: boolean;
  readonly processes: number;           // Test_Processes that recorded events
  readonly otherCopies: number;         // copies of the Target other than the Target_Copy (3.6)
}

export interface NotWritten {
  readonly reason:
    | "no-integrity"        // no package-lock.json, or no hash for the Target_Copy (14.5)
    | "env-mismatch"        // two processes recorded a different environment (14.3)
    | "version-mismatch"    // lockfile version differs from the Target_Copy's package.json (14.6)
    | "validation-failed"   // validateSoul rejected the joined soul (13.7)
    | "mocked";             // the Target never loaded, so there is nothing to prove (15.1)
  readonly detail: string;           // one line
  readonly errors?: readonly FormatError[]; // from validateSoul, with JSON Pointers (13.7)
}

export function record(options: RecordOptions): Promise<RecordResult>;
```

`record` runs these steps in order (Requirement 2):

1. Check the Node version. If `process.versions.node` is below 22.12.0, stop before anything runs, for every Target, with an error that names the version found and 22.12.0 as the minimum. `register.cjs` loads the hooks with `require(esm)`, which is unflagged from 22.12.0. On an older Node that load would throw inside the preload, and the run would end as a misleading "mocked" result (R-D5).
2. Validate `target` with `isValidPackageName` from `@lich/core`. If it fails, stop before any command runs, with an error that names the input (2.2). Check that `projectDir` is a folder, and take its real path.
3. Resolve the Target_Copy from `projectDir` with `createRequire(projectDir).resolve(target)` for a package entry, falling back to resolving the package's `package.json` and then to a walk up the `node_modules` folders. If it cannot resolve, stop with an error that names the Target and `projectDir` (2.3). Keep the result for the whole run (R-D1). The result has two parts. The Target_Copy folder is the package folder, the first one up from the entry whose `package.json` has the Target's name. The entry path is the entry FILE. When the resolve step gives a `package.json` path, `run.ts` reads that file and finds the entry file from `exports` (the `import` condition, with `node`, `module` and `default` as fallbacks), then from `module`, then from `main`. It passes the entry file to the Test_Processes as `LICH_RECORDER_TARGET_PATH`. The CommonJS `_compile` patch compares each compiled file with that path, so a `package.json` path would wrap nothing: the run would end with a `mock` and an `other-copy` event and no calls. Only when no entry file is found does the entry path stay the `package.json` path, which the ESM hooks accept and the CommonJS hook does not.
4. Decide the module shape of the Target_Copy from its `package.json` `type` and the resolved entry's extension and `exports`. If it is an ESM package and `process.versions.node` is below 22.15.0, stop before any command runs, with an error that names the version found and 22.15.0 as the minimum (3.5, R-D5). This floor comes on top of the 22.12.0 floor of step 1. A CommonJS Target needs only 22.12.0, because its hook does not use the module customisation hooks.
5. Pick the Test_Command. Use `command` when given. Otherwise read the project `package.json`; if it has a `test` script, run `npm test`; if not, stop with an error that asks for a `command` or a `test` script (2.4, 2.5, R-D6). Then detect Jest. For a Jest command, `record` runs `jest --showConfig` and adds the setup file to the command (see "The Jest path"). If that output lists more than one project, `record` stops with an error that gives the number of projects (see "Known limits").
6. Create the Soul_Dir `<projectDir>/.lich/souls/` when missing, and write `<projectDir>/.lich/.gitignore` holding `*` when that file is missing (2.7, R-D7). Leave the project's own `.gitignore` files alone (16.3).
7. Remove the Process_Files of an earlier run of the same Target, by the `<segment>.*.jsonl` pattern, so the merge joins only this run's files (2.8).
8. Spawn the Test_Command in `projectDir` with `NODE_OPTIONS` set to the existing value plus `--require "<register.cjs>"` (the path escaped as in "Loading the hook into every process"), and with the Target name, the entry file path and the Soul_Dir in three environment variables (2.1, 2.6).
9. Wait for the command to exit, keeping its exit code.
10. Run the merge (see `merge.ts`). Return the `RecordResult`.
`record` writes the soul even when the Test_Command exits non-zero, and returns that code; the caller decides what to do (R-D2).

### `register.cts`: the preload

Built to `register.cjs` and loaded with `--require`. It runs once per Test_Process, before the app's code. It:

1. Reads the Target name, the entry file path and the Soul_Dir from the environment variables that `record` set.
2. Builds the per-process Id_Prefix from the process id, the worker thread id and a random part of at least 8 hexadecimal characters, made when the process starts (12.2, R-D11). Windows reuses process ids quickly and worker threads share a process id, so all three parts are needed for uniqueness within the run.
3. Calls `require("./hooks.js")` and installs the hooks (CommonJS `_compile` patch, the `_load` watch, and, for an ESM Target, `module.registerHooks`).
4. Appends nothing to standard output or standard error (12.6).

`register.cjs` installs `module.registerHooks` only for an ESM Target. This function was added in Node 22.15.0 and its synchronous in-thread hooks became a release candidate in 24.13.1 (see References). There is no `module.register` fallback; the Node docs deprecate `module.register` from 24.15.0 as DEP0205. The ESM floor is handled in `record` (step 4), so `register.cjs` never reaches an ESM Target on a Node below 22.15.0. `register.cjs` itself loads `hooks.js` with `require(esm)` for every Target, which is why `record` stops below Node 22.12.0 in step 1. A CommonJS Target uses only the `_compile` patch, so beyond that floor it needs nothing more (R-D5). The code path for an ESM Target on a Node below 22.15.0 has not been run in the end-to-end tests (see "Known limits").

### `jest-setup.ts`: the Jest path

Jest runs each test file in its own module registry and its own V8 context, so the `--require` preload does not reach the code under test through Node's own loader. `record` detects Jest (from the Test_Command or the project config) and adds the bundled `jest-setup.cjs` to the Jest `setupFiles` list, keeping every file already there in its order (4.2). To read the current list without changing the project, `record` runs Jest with `--showConfig`, which prints the resolved configuration, and passes the merged `setupFiles` list on the command line. `--showConfig` is read-only and does not run tests. If the configuration holds more than one project, `record` stops with an error that gives the number of projects, because one `--setupFiles` flag would apply to every project and change projects that never listed the file (see "Known limits").

Jest loads `jest-setup.cjs` through its registry once per test file. Each test file therefore gets a fresh copy of `wrap.ts`, `writer.ts` and `@lich/core`, run in the same V8 context as the test file's code and the Target. The setup file calls `jest.mock(<resolved Target path>, () => wrapNamespace(jest.requireActual(<resolved Target path>)))`, so Jest's own registry hands the test file's code the Wrapped_Value (4.3). Each copy starts with empty state, so the setup file makes a fresh Id_Prefix with its own random part for each test file (12.3), built as in Requirement 12.2. Each copy also opens its own Process_File, named with its own random part, so the merge treats each test file as one more process. The Jest path uses the same call context as every other runner, so inner calls are left out and calls from app callbacks are recorded the same way (see "Calls inside a recorded call").

**Why the runtime is bundled.** A probe on Node 22.23.5 and Node 24.21.0 with Jest 30.5.2 ran two test files against a stand-in CommonJS Target and the built `@lich/core`. It compared two ways for the setup file to load the runtime.

The first way loads the ESM runtime through Node's own `require(esm)`, outside Jest's registry, and resets the shared state per test file. It failed:

- A plain `require` of the ESM file from the setup file fails with Jest's error "Must use import to load ES Module".
- `require("node:module")` returns Jest's own version of the module. Its `createRequire` gives a require that goes through Jest's registry, so it fails with the same error. `process.getBuiltinModule("node:module")` also goes through the registry and returns the same object.
- Node's real loader is reachable only by running code in Node's main V8 context through `node:vm`. That route loaded the runtime, kept one copy per worker, reset the Id_Prefix and the counters per test file, and kept the call context right. It still encoded values wrongly. `@lich/core` then runs in the main context, while the Target and the tests run in Jest's context, which has its own `Object`, `Array`, `RegExp`, `Promise` and `Error`. Core compares prototypes by identity, so a plain object, an array, a promise and an error were encoded as class instances, and a RegExp, a Date and a Map as unsupported. This route would write a wrong soul, so the design does not use it.

The second way bundles the runtime as CommonJS and loads it inside Jest's registry. It passed on both Node versions, with Jest in band and with two workers:

- Every value was encoded as in plain Node: an object, an array, a RegExp, a Date, a Map, a Buffer as binary, an error with its name, a class instance and a promise.
- Each test file got its own copy, with its own Id_Prefix and counters starting from zero.
- The call context held as in the earlier probe. A Target timer, a Target `process.nextTick` and Target code after its own `await` ran in the *recorded call* context. The app after `await` ran in the *app* context. An app callback stayed in the *app callback* context after its own `await`.
- Loading the bundle took about 15 ms in the first test file of a worker and 3 to 4 ms in later ones.

A dual `tsc` build of the runtime as CommonJS is not enough. `@lich/core` and `typebox` are ES modules only, so the CommonJS runtime's `require("@lich/core")` would fail with the same Jest error. Bundling puts them in the one file.

### `hooks.ts`: wiring the wrapper into module loading

Three hooks, all of which hand the Target_Copy's exports to `wrap.ts` and hand every other module through unchanged.

**CommonJS `Module.prototype._compile` patch.** After the Target_Copy's main file compiles, the patch replaces `module.exports` with the Wrapped_Value (3.1). This also covers an ESM file that imports a CommonJS Target, because Node builds the import's namespace from the replaced `module.exports` (3.2, 3.4). The patch compares the compiling file's path with the entry file path that `run.ts` resolved (step 3 of `record`), so only the Target_Copy's entry is wrapped and a copy at another path is left alone (3.6). A path to the package's `package.json` would match no compiled file, so `run.ts` always passes the entry file when it can find one.

**ESM `resolve` and `load` hooks (`module.registerHooks`).** The `resolve` hook, when it sees a bare import of the Target that resolves to the Target_Copy entry with format `module`, returns the real URL with a fixed suffix added and `shortCircuit: true`. The `load` hook, when it sees that suffix, returns a small generated module: it imports the real module once, wraps its namespace with `wrap.ts`, and re-exports each named export and the default export wrapped (3.3). The export names come from `es-module-lexer`'s `initSync` and `parse` on the real module source, read from disk. The probe confirmed this returns wrapped named exports and a wrapped default on both Node 22 and 24, for a bare import and for a `require` of the same ESM Target from CommonJS. Names that the Target brings in through `export *` do not appear in the lexer's list, so they are not wrapped; this is the `export *` later item, marked not provable (11.5).

**`Module._load` watch.** The patch wraps `Module._load` only to observe what value the loading code receives for the Target (15.3). If a mock library replaced the module, the code receives a value that is not the Recorder's Wrapped_Value. The watch appends a `mock` event in that case and otherwise does nothing, so it never changes what the app gets.

The hooks cache the Wrapped_Value per resolved module path, so however many of the load paths reach the Target_Copy in one process, the same wrapper and the same ids are used and each Soul_Call is recorded once (3.7).

### `wrap.ts`: wrapping values and recording calls

`wrap.ts` turns a value from the Target into a Wrapped_Value and records each call through `encode` from `@lich/core`. It keeps per-thread state: the Id_Prefix, an instance-id `WeakMap`, a callback `WeakMap` from an app function to its stable wrapper and Callback_Id, a per-instance Sequence_Number map, and the call context that decides which calls are recorded and gives `duringCall` (see "Calls inside a recorded call").

**Encoding.** Every recorded value goes through `encode(value, options)` with `options` built once per process:

```ts
import { encode } from "@lich/core";
import { types } from "node:util";

const encodeOptions = {
  idPrefix: idPrefix,                         // per process or per test file
  isProxy: types.isProxy,                     // 5.8, so a Proxy is marked, not its traps run
  bufferPrototype: Buffer.prototype as object,// a Node Buffer keeps its name
  instanceIdFor,                              // our WeakMap, returns a prefixed id or undefined
  callbackIdFor,                              // our WeakMap, returns the stable id of an app function
};
```

Arguments are encoded before the Target runs, so a Target that mutates an argument does not change the recorded argument (5.9). The Target receives the same `this` and the same arguments the caller passed, except that app functions are replaced with stable wrappers and the Recorder's own Proxies with their originals (5.7, 10.1, 10.2, and "Arguments and `this`" below).

**Call kinds.** A function export call is a `call` with the Export_Path (5.1). A `new` call is a `construct` (5.2). A call on a function that is a property of an exported object carries the Export_Path from the module to that property, such as `["default", "parse"]` (5.3).

**The Export_Path rule (R-D15).** `hooks.ts` hands `wrap.ts` the whole module value with an empty path, and `wrap.ts` adds one name for each property it reads down from there. The result depends on the module system:

- A CommonJS module whose `module.exports` is itself the function has the path `[]`, so a call on it is recorded with Export_Path `[]`. The checker already uses `[]` for such a factory.
- A CommonJS `exports.parse` has the path `["parse"]`.
- An ESM named export `x` has the path `["x"]`, because the namespace is the module value and `x` is read from it.
- An ESM default export has the path `["default"]`, and a property `parse` of it has the path `["default", "parse"]`.

A property whose key is a symbol adds no name, so the value stays unwrapped. A method on a recorded object is a `method` with the object's Instance_Id, the member name and the next Sequence_Number on that instance, starting at 0 (6.4, 8.1, 8.3). A call the Target makes into an app function is a `callback` with the Callback_Id, the arguments, and the result or thrown value (10.1).

**Returned values.** When a recorded call returns, `wrap.ts` classifies the value and hands the caller either the original or a Wrapped_Value:

- A function becomes a `Proxy`, so later calls are recorded (6.1). core's `SoulCall` has no Export_Path for a returned value, so a call of the function is a `method` Soul_Call on the function's Instance_Id with the member `""` (the empty string). A `new` call on a returned function runs unrecorded, because core has no shape for it yet. Each such function gets one Not_Provable_Entry.
- A plain object that holds functions becomes a `Proxy` whose method calls are recorded (6.2). Each is a `method` Soul_Call on the object's Instance_Id with the member name. The `Proxy` hands out one wrapper per member, so `obj.m === obj.m` holds. A member called with a different `this`, as after `const { m } = obj`, runs unrecorded, and the object gets one Not_Provable_Entry. The `Proxy` keeps `typeof`, `instanceof`, `Array.isArray`, own property reads and `Object.keys` equal to the original (6.6).
- A non-native thenable is a plain object of this kind. Its `then` call is a `method` Soul_Call. The resolve function that `then` receives runs the settled-value rules before the recorded callback, so the callback's argument carries any Instance_Id those rules give.
- A RegExp, Map, Set or Date is returned as the original object, with its internal slots working as before (7.1, 7.7). A Date is the exception to linking: core's Tagged_Value for a Date has no Instance_Id, so the Recorder records the calls on the Date and adds a Not_Provable_Entry with reason `unsupported` at the call that returned it (see "Known limits"). The Recorder defines own, non-enumerable methods on the object that record the call and then call the prototype method. For a RegExp these are `exec`, `test`, and the uses through `Symbol.match`, `Symbol.matchAll`, `Symbol.replace`, `Symbol.search` and `Symbol.split` (7.2). The inner calls a built-in makes on itself, such as `Symbol.replace` calling `exec`, run inside the outer recorded call, so the call context leaves them out and only the outer call is recorded (7.4). The RegExp's `lastIndex` is stored in `stateBefore` and `stateAfter` as the Instance_State (7.3). For `Symbol.matchAll`, the app gets the real iterator the RegExp returns, and the Recorder drains a second, independent `matchAll` iterator to record the full list of matches, so the app's own iterator is untouched (7.5). A replacer function passed to `Symbol.replace` is wrapped and each of its calls is recorded as a `callback` (7.6).
- A class instance is returned as the original object and given an Instance_Id. The Recorder defines own, non-enumerable recording methods on it for the methods of its prototype chain, and each runs the prototype method with the original instance as `this`, so private fields and internal slots work as before (8.1, 8.2). Each instance carries its own Sequence_Number (8.3). A method that calls `this.other()`, or Target code that uses an instance the app passed back, runs inside a recorded call, so those calls are left out (8.4). If the prototype chain holds a getter, the Recorder adds a Not_Provable_Entry with reason `unsupported`, that Call_Position and a detail that names the class and says getter reads are not recorded yet (11.4).
- A promise and an iterator are handled as the next subsections describe.
- A frozen, sealed or non-extensible object is returned as the original, never a clone, and a Not_Provable_Entry with reason `unsupported` records that later calls on it are not recorded (11.1).

Only the top level of a result is wrapped, plus the member functions of a returned plain object. When the encoded result holds a function, promise, iterator, RegExp, Map, Set or class instance below the top level, the call gets one Not_Provable_Entry that counts and names them.

**Non-function exports.** An exported RegExp, Map, Set, class instance, promise or iterator has no call that returned it, so no Soul_Call could carry its Instance_Id. It is returned unchanged, with one Not_Provable_Entry on its Export_Path. A data-only export is returned unchanged with no entry.

**Arguments and `this`.** When `this` or a direct argument is one of the Recorder's own Proxies, `wrap.ts` unwraps it to its original before it encodes the call and before the Target gets it. A Proxy nested inside an argument stays as it is. It encodes as an Unsupported_Marker, which the merge turns into a Not_Provable_Entry. Only direct arguments that are app functions are swapped for callback wrappers. A callback wrapper is a plain function, not a Proxy, because core encodes any Proxy as unsupported. It copies the app function's `length`, `name` and `Symbol.toStringTag`. A function inside an options object is not wrapped.

**Behaviour ids.** When a later Soul_Call targets an Instance_Id that the result of an earlier call carries, the soul is written so that `behaviourIdsOf` for the earlier Call_Position returns that Instance_Id (6.5). This holds because the result's Tagged_Value carries the instance id (through `instanceIdFor`), and the method calls carry the same id. The soul stores the raw value, never the Proxy. `wrap.ts` gives the original its Instance_Id before the result is encoded, so the Tagged_Value of the result already carries it.

#### Calls inside a recorded call (R-D14, Requirements 7.4, 8.4, 10.6, 10.7)

A recorded call is a call on an export, on a returned function, on another Wrapped_Value or on an Instrumented_Object. While it runs, the Target and built-in code can call methods on Instrumented_Objects or call other Wrapped_Values. Examples are a class method calling `this.other()`, `Symbol.replace` calling `exec`, and the Target using an instance that the app passed back. These inner calls are part of the outer Soul_Call, and a replay would run them twice, so `wrap.ts` leaves them out of the soul (10.6, 8.4). A call that the app makes from inside an app callback that the recorded call invoked is the app's own call, so `wrap.ts` records it with `duringCall` (10.4, 10.7). One mechanism, the call context, decides both cases. The RegExp case of 7.4 uses the same mechanism, so there is no separate depth counter.

**The three contexts.** Code that reaches a recording entry point runs in one of these contexts:

- *Recorded call X*: inside the recorded call with the local call id X, in its synchronous part or in async work that it started.
- *App callback of X*: inside an app function that the Target invoked through the callback wrapper of Requirement 10, where X is the Soul_Call that passed the callback.
- *App*: neither of the above. This is the app's own code.

**How `wrap.ts` tracks the context.** It uses two pieces of per-thread state, both created when `wrap.ts` loads:

- A synchronous frame variable, `current`. Every recording entry point saves `current`, sets it to its own context, runs, and restores the saved value in a `finally` block. This is the depth counter, extended to remember which call it is in. Between jobs of the event loop it is always empty.
- An `AsyncLocalStorage` from `node:async_hooks`. Each recorded call that runs Target code runs it inside `als.run({ kind: "recorded", call: X }, ...)`. Each app callback wrapper runs the app function inside `als.run({ kind: "app-callback", passedBy: X }, ...)`. Timers, microtasks, `process.nextTick`, `setImmediate` and promise continuations that the code starts inherit that context, so the context survives after the synchronous part of the call has returned.

The context at an entry point is `current` when it is set, and `als.getStore()` when it is not. When neither is set, the context is *app*.

The recording methods for the built-in methods of a RegExp, Map, Set or Date set only `current` and skip `als.run`, because those methods start no async work. A callback they invoke, such as a replacer function, goes through the callback wrapper, which sets its own context. Every entry point that runs Target code also enters `als.run`: calls and `new` calls on exports and on returned functions, method calls through a Proxy-wrapped object, methods of a class instance, and the `next`, `return` and `throw` of a returned iterator, whose generator body is Target code. The observer handler of a promise is attached after `als.run` returns, so the handler runs in the caller's context.

**What an entry point does in each context.**

1. *Recorded call X*: the call is an inner call. The entry point runs the original function or prototype method with the same `this` and the same arguments, and gives back its result or throws its thrown value. It does nothing else: no `encode`, no event, no wrapping of arguments or results, no Sequence_Number and no change of context (10.6, R-D14). `Symbol.replace` calling `exec` on the same RegExp is this case, so only the outer call is recorded (7.4).
2. *App callback of X*: the call is recorded, with `duringCall` set to the Call_Position of X (10.4, 10.7). Its Target code runs in a new *recorded call* context of its own.
3. *App*: the entry point runs the caller check below. When the check passes, the call is recorded with no `duringCall`.

The callback wrapper of Requirement 10 uses the same context. In *recorded call Y*, it records the `callback` Soul_Call with `duringCall` set to the Call_Position of Y (10.3). This includes a callback that the Target calls later from a timer it started during Y, because the timer inherits the context of Y. In any other context, the Target called the callback outside every recorded call, so no `duringCall` is known. The wrapper still records the `callback` Soul_Call and adds a Not_Provable_Entry with reason `unsupported`, the Call_Position of that `callback` Soul_Call and a detail that says the Target called the callback outside a recorded call.

**The caller check.** Target code can run in the *app* context in two ways that the `AsyncLocalStorage` cannot see:

- The app calls a Target function that it did not get through a Wrapped_Value. Examples are a listener that the Target added to an event emitter of the app, and a function that the Target passed as an argument to an app callback. The function runs in the context of the app code that calls it.
- Fake timers, such as `jest.useFakeTimers`, `vi.useFakeTimers` and `@sinonjs/fake-timers`, replace `setTimeout` and its relatives. A timer that the Target set then runs inside the app's call that advances the clock, in the app's context.

So before it records a call in the *app* context, the entry point finds the direct caller. It captures the stack as CallSite objects with `Error.captureStackTrace`, with `Error.prepareStackTrace` and `Error.stackTraceLimit` set for the capture and restored straight after, so an app's own stack formatting is not used and stays as it was. It takes the first frame that has a file name, is not a `node:` module and is not in the Recorder's own folder. It normalises that file name before comparing: a `file:` URL becomes a path, the path is resolved, and on Windows the comparison ignores case. The probe showed that Vitest reports forward slashes for files that it transforms, which is why the name needs this step.

If the caller's file is inside the Target_Copy folder, Target code made the call outside every recorded call. The call then runs unchanged, as in case 1, and takes no Sequence_Number. The Recorder adds a Not_Provable_Entry with reason `unsupported`, the Call_Position of the call that returned the object or the function (or that returned the promise it settled from), and a detail that names the member and says that Target code called it outside a recorded call. One such entry is written per object. Later app calls on the object are still recorded, but the entry warns that its state may hold changes that no Soul_Call shows. This is a later item (see the Overview): the Recorder cannot tie the call to the recorded call that scheduled it, so it does not guess.

The caller check looks at the direct caller only. A dependency of the Target installed in a folder outside the Target_Copy, called by Target code that runs outside every recorded call, looks like the app. That case is part of the R2 item on calls that other packages make into the Target.

**Probe results.** A probe on Node 22.23.5 and Node 24.21.0 ran a stand-in Target through `als.run` and app callbacks through their own `als.run`, as above. On both versions:

- After `await` of a Target promise, in a `.then` handler, after `Promise.all`, after a return from an async function, after `await` of a non-native thenable and after `await` of a promise that was already settled, the app's code ran in the app's context, not the Target's. So the app's method calls on a settled Instrumented_Object are recorded.
- A Target `setTimeout`, `queueMicrotask`, `process.nextTick` and `setImmediate`, Target code after its own `await`, and Target code after it awaited a promise that the app gave it all ran in the *recorded call* context.
- An app callback that the Target called later from a timer ran in the *app callback* context, and stayed there after its own `await`.
- A Target listener that the app's event emitter called ran in the app's context, as expected, and the caller check found the Target frame.

The same probe ran as a test under Jest 30.5.2, with the runtime loaded through Jest's module registry, and under Vitest 5.1.2 with the `forks` pool and with the `threads` pool. All results above held. A Target timer that fake timers fired ran with no context, and the caller check found the Target frame in every runner.

**Cost.** Measured on Windows on both versions:

| Step | Node 22.23.5 | Node 24.21.0 |
| --- | --- | --- |
| Read `current` or `als.getStore()` | under 20 ns | under 20 ns |
| `als.run` around a call | about 15 ns | about 210 ns |
| One `await` in the thread, after the first `als.run` | about 130 ns, up from 50 to 80 ns | no change, about 50 ns |
| Caller check (8 frames) | about 8 µs | about 8 µs |
| Synchronous append of one event line, for comparison | about 3 µs | about 3 µs |

Each recorded call writes at least two event lines, so `als.run` adds less than 5% to a recorded call. The caller check runs only for a call in the *app* context, which is about to be recorded anyway, and roughly doubles that call's cost. Inner calls skip both the check and the writes, so they stay cheap. On Node 22, `AsyncLocalStorage` runs on promise hooks, so every `await` in a Test_Process slows down, the app's included. The hook that tracks promise handlers adds its own cost to every `await` and `then` on both versions (see "Promises"). This changes timing, not the order of events. A test that measures its own speed could still give a different result, which the with-and-without comparison of 16.1 would show.

**The Jest path.** `jest-setup.cjs` bundles the same `wrap.ts`, so the Jest path has the same call context. Jest gives each test file a fresh module registry. Each test file therefore loads its own copy of the bundle, with its own `current` variable and its own `AsyncLocalStorage`. Jest hands test code the real `node:async_hooks`, because it is a Node core module. The probe confirmed that the context carries through timers and promise continuations when the runtime is loaded through Jest's registry, and that fake timers reach the caller check as above. The Jest loading probe in "The Jest path" confirmed the context again for the bundled runtime.

#### Promises (Requirement 9, and the risk in the requirements)

A recorded call that returns a promise hands the caller the same promise object the Target returned, so a strict equality check between the two is true (9.1). The `result` of the Soul_Call is the promise's Tagged_Value in the pending state (9.2). As the promise settles, the Recorder completes that Tagged_Value with `completePending`, with the settled value or reason and its Settlement_Position (9.3).

The hard part is Requirement 9.4: a rejection that nothing handles must still be reported, with the same reason by identity as a run without the Recorder. To read a promise's settled value the Recorder must attach a handler, and a handler on a promise stops Node from reporting an unhandled rejection for it. So the Recorder must know whether anyone else attached a handler, the app or the Target itself. The Target can attach its own handler with the native `then` before it returns the promise, as in `p.catch(log); return p`. Node then reports nothing, and the Recorder must report nothing too, or a test that passes without the Recorder could fail with it (16.1).

The design handles this in four steps:

1. **Track handlers with a promise hook.** `promises.ts` sets up one `promiseHooks.onInit` hook from `node:v8` when it loads. The hook runs for the life of the thread and is never stopped, because the Target can attach a handler at any time before it first returns the promise, even while it loads. Every way of attaching a handler makes a derived promise whose parent is the promise: `then`, `catch`, `finally`, `await` (a throwaway promise inside V8), `Promise.all` and an async function that returns the promise. For each derived promise, the hook looks at the parent. If the parent is a promise the Recorder watches, the hook marks it handled. Otherwise it marks the parent as "has a handler". The mark is a private class field, added through a base constructor that returns its argument, so the app's reflection and Proxy traps cannot see it. When V8 refuses the field on an object, the mark goes into a `WeakSet` instead. Nothing throws out of the hook, because a throw there would reach V8's promise code. `Promise.resolve(p)` makes no derived promise, and Node does not count it as a handler either.
2. **Observe the settlement.** `instrumentPromise` starts the promise's "handled" flag from whether it already had a handler, for example one the Target attached before it returned the promise. It then attaches the observer with `Promise.prototype.then`, taken once at load so a replaced global cannot change it. The hook ignores the derived promise this makes, so the observer never counts as a handler of the Target or the app. The observer is attached before the caller receives the promise (9.9). It records the settled value or reason and applies the settled-value rules of the next subsection. From then on, the hook marks the promise handled each time a handler is attached to it.
3. **Re-raise an unhandled rejection.** Node counts the observer as a handler, so on its own it would stop Node's report. If the observed rejection fires and no other handler was attached, the Recorder creates a mirror rejected promise with the same reason, by identity, and leaves it unhandled. Node's `unhandledRejection` path then sees the same reason (9.4).
4. **Follow a late handler.** If a handler is attached after the mirror exists, the Recorder attaches a handler to the mirror, so Node emits `rejectionHandled` as it would without the Recorder (9.5).

The Recorder defines no own property on the promise, so a frozen, sealed or non-extensible promise is recorded like any other. Two kinds of promise are left alone: an instance of a Promise subclass, and a promise with its own `constructor` property. The observer's `then` looks up the species through `constructor`, which would call the subclass constructor or a `constructor` getter the Target defined. That is Target code a run without the Recorder would not run. For these promises, and for every promise when the hook could not be set up, the Recorder attaches no observer and adds a Not_Provable_Entry with reason `unsupported`, which says the settlement and later calls on its value are not recorded. Node then treats the promise exactly as it would without the Recorder.

A promise that a later recorded call returns again keeps recording on the call that returned it first, so its settlement is recorded once. The later call gets a Not_Provable_Entry with reason `unsupported`.

This design does not change `--unhandled-rejections` modes; it re-raises through an ordinary rejected promise, so whatever mode the project runs under treats the mirror the same way it would treat the app's own unhandled promise.

**One hook per thread under Jest.** Jest loads a fresh copy of `promises.ts` for each test file, but the `node:v8` module object and the global symbol registry are the same for every test file in a worker. The first copy stores its tracker on `promiseHooks` under a `Symbol.for` key, and later copies reuse it, so a thread has one hook instead of one more per test file. The known cost is that the tracker keeps the first test file's realm alive for the life of each Jest worker.

**Why the Recorder does not mark handlers on the promise.** Own `then`, `catch` and `finally` methods and a `constructor` getter on the promise, each marking it handled, were tried first and missed two cases. A handler the Target attached with the native `then` before it returned the promise went unseen, so the Recorder re-raised a rejection Node would not report, which could fail a test (16.1). And `Promise.resolve(p)` reads `p.constructor`, so it counted as an app handler, though Node does not count it as one. The hook sees every derived promise, whoever makes it, so it covers both cases.

**Probe results.** A probe on Node 24.21.0 and Node 22.23.5 compared runs with and without the Recorder in 32 cases: 16 for a promise that rejects later and the same 16 for a promise already rejected when returned. The cases included a Target `catch` before return, a Target `then(f)` only, `await` with and without `try`, `.then(f)`, `.then(f, r)`, `.catch`, `.finally`, `Promise.all`, `Promise.resolve(p)`, a return from an async function, a handler a tick later and 30 ms later, the Target passing the promise to an app callback that catches it, and the Target making and catching the promise at load. All 32 cases matched the run without the Recorder on both versions. An `await` fired `onInit` once, with the awaited promise as the parent of V8's internal throwaway promise. The hook also fired under Jest 30.5.2 and under Vitest 5.1.2 with the `threads` and `forks` pools, on both versions.

**Cost.** The hook runs for every promise in the Test_Process, the app's included. Measured medians on Windows:

| Step | Node 22.23.5 | Node 24.21.0 |
| --- | --- | --- |
| One `await` | about 156 to 173 ns, up from 85 ns | about 77 to 92 ns, up from 32.5 ns |
| One `.then` | about 277 to 302 ns, up from 183 ns | about 144 to 181 ns, up from 77 ns |

The private field mark is part of these numbers. A `WeakSet` entry for every promise of the process cost 400 to 1,400 ns per derived promise, against about 40 to 90 ns for the field, so the `WeakSet` holds only the rare object that refuses the field. As with `AsyncLocalStorage` on Node 22, this changes timing, not the order of events. A test that measures its own speed could still give a different result, which the with-and-without comparison of 16.1 would show.

**Stability.** `promiseHooks.onInit` was added in Node v16.14.0 and v17.1.0. Neither the Node 22 nor the Node 24 `v8` docs give the Promise hooks section a stability label (see References). If a later Node drops the hook, the set-up fails, and the Recorder leaves each promise alone with a Not_Provable_Entry, so the app's tests run as before. If the hook stays but stops firing for some route, the with-and-without comparison in each end-to-end test would show the difference (16.1).

#### Settled values (Requirements 9.9 to 9.11, 11.1, 11.4, 11.7, R-D12)

Handlers on one promise run in the order they were attached. The observer handler is attached before the caller receives the promise, so it runs before every `await` continuation and every `then` handler of the app (9.9). This also holds for a promise that is already settled when the Target returns it: the observer's job is queued first.

When the promise fulfils, the observer classifies the settled value the same way as a returned value and acts on the object itself:

- An extensible RegExp, Map, Set, Date or class instance gets an Instance_Id in the settled Tagged_Value. The observer defines on it the same own, non-enumerable recording methods as for a returned object of that kind (9.10, 9.11). The app's handlers run after this, so the `await` path and the `then` path receive the same instrumented object, by identity. Later method calls are recorded as Requirements 7 and 8 set, with `lastIndex` as the Instance_State of a RegExp.
- A frozen, sealed or non-extensible object is left as it is, with the Not_Provable_Entry of 11.1.
- A class instance whose prototype chain holds a getter is instrumented and also gets the Not_Provable_Entry of 11.4.
- A plain function, or a plain object that holds functions, would need a Proxy to record its calls. The app receives the value from the Target's own promise, so the Recorder cannot hand over a replacement. The value reaches the app unchanged, and the Recorder adds a Not_Provable_Entry with reason `unsupported`, the Call_Position of the call that returned the promise and a detail that says later calls on the settled value are not recorded (11.7, A3).
- Any other value, such as a string or a plain data object, is only recorded.

An object is instrumented once. If it already has an Instance_Id, for example because the Target returns one shared promise from two calls, it keeps its methods and its id, and each method call is recorded once.

A thenable that is not a native promise is a plain object that holds a function, so the Recorder wraps it with a Proxy under 6.2. `await` and `Promise.resolve` call its `then` through the Proxy, which records a `method` Soul_Call. The resolve and reject functions that the engine passes are callbacks under Requirement 10. The resolve wrapper applies the rules above to its argument before it calls the real resolve function, so the app again receives the instrumented object, or the value unchanged with a Not_Provable_Entry.

A probe on Node 22.23.5 and Node 24.21.0 checked this design. A Target async function resolved to a RegExp, and another to a class instance with a private field. The app used `await`, `.then`, `Promise.all` and a return from an async function, then called methods. On both versions:

- every method the app called was the recorded one, and a `Symbol.replace` use recorded one outer call, with its inner `exec` skipped;
- `lastIndex` was recorded before and after `test`, the private field worked, and `instanceof` held;
- `Object.keys` of an instrumented RegExp stayed empty;
- the `await` path and the `then` path gave the same object, and it was the object the observer instrumented;
- a promise already settled when returned, a non-native thenable and one promise shared by two calls were recorded the same way;
- a settled plain function and a frozen instance reached the app unchanged and were marked not provable.

In-place instrumentation passed every case, so Requirements 9.10 and 9.11 apply and 11.7 covers only values that need a replacement.

#### Iterators (Requirement 9.6, 9.7)

A recorded call that returns a sync or async iterator or generator hands the caller the Target's own iterator. The Recorder wraps `next`, `return` and `throw` so that each value the app takes is recorded through `completePending`, along with how the iteration ended, each with its Settlement_Position (9.6). The Recorder takes from the iterator only what the app takes, so the Target runs as far as the app's own use makes it run (9.7). If the iterator is unfinished when the process ends, the Tagged_Value stays in the not-finished state (9.8).

### `writer.ts`: durable per-process events

The writer appends one JSON object per line to the Process_File `souls/<segment>.<pid>.<threadId>.<random>.jsonl`, with synchronous writes, so an event survives even when a test runner kills a worker without an `exit` event, as Vitest's pools do (12.1, 4.5). Nothing relies on `process.on("exit")`. The `<segment>` is the Path_Segment from `segment.ts`.

The event kinds:

- `load`: the environment at the moment the Target_Copy loaded (Node version, platform, locale, IANA time zone), the Target version from its `package.json`, the Target_Copy path, and a flag that the loading code received the Recorder's wrapper (12.5, 14.1).
- `other-copy`: a copy of the Target other than the Target_Copy was loaded and handed through unchanged (3.6, R-D1).
- `mock`: the loading code received a value that is not the Recorder's wrapper (15.3).
- `call-start`: a local call id, the start time, and the Soul_Call skeleton (kind, Export_Path or Instance_Id and member and Sequence_Number, the encoded arguments, `stateBefore`, and the local id of the enclosing call for `duringCall`). Written before the Target runs, so an interrupted call still leaves a start (11.3, 16.6).
- `call-end`: the local call id and the result or thrown Tagged_Value, and `stateAfter`. For a streaming result, this holds the pending promise or not-finished iterator Tagged_Value.
- `settle`: the local call id, a JSON Pointer to the pending part inside that call's result, the settled Tagged_Value and its kind, and the settle time. The Recorder also keeps the authoritative Tagged_Value in memory through `completePending`; the `settle` events carry the settle time so the merge can turn each Settlement_Position into a global one.
- `not-provable`: a Not_Provable_Entry with a local call id in place of a Call_Position, or an Export_Path.

Start times and settle times are a high-resolution wall-clock reading (`performance.timeOrigin + performance.now()`), so the merge can order calls and place settlements across processes.

### `merge.ts`: joining into one soul

The merge runs in the Recorder's process after the Test_Command ends (13.1). It:

1. Reads every Process_File of the run. The set of files, and their stable order, comes from sorting the file names, which gives each process an ordinal for tie-breaking.
2. Checks the `load` events. If two processes recorded a different Node version, platform, locale or time zone, it writes no Soul_File and reports each field that differs with the values found (14.3, R-D3). If no process recorded a `load` event, the Target never loaded: it sets `mocked` true, adds a Not_Provable_Entry with reason `mocked` and a detail that says so, and writes no Soul_File (15.1).
3. Gathers the environment, the Target version, the integrity hash, the source and the Recorder_Info from `env.ts`. If there is no integrity hash, it writes no Soul_File and the result is `no-integrity` (14.5, R-D8). If the lockfile version differs from the Target_Copy's `package.json` version, it writes no Soul_File and reports both (14.6).
4. Orders the calls. It sorts the `call-start` events by start time, then process ordinal, then per-process order, which keeps each process's own order and orders the whole list by when each call started (13.2). This gives each call its global Call_Position.
5. Rewrites references. It maps each local call id to its global Call_Position and rewrites every `duringCall` and every Not_Provable_Entry Call_Position (13.3). For each `settle` event, it sets the Settlement_Position to the number of calls whose start time is at or before the settle time, and writes it into the result's Tagged_Value at the recorded pointer (13.3). Instance_Ids and Callback_Ids are already unique across processes through the per-process Id_Prefix, so they are kept as they are (13.4).
6. Builds the `SoulDocument`: the fixed `formatVersion` `SOUL_FORMAT_VERSION`, the package name, version, integrity, env, source, the `mocked` flag from `mocks.ts`, the Recorder_Info, the ordered `calls`, an empty `valueTable`, the `notProvable` list, and a placeholder `checksum`.
7. Runs `internLargeValues` on the joined document, then sets `checksum` with `soulChecksum` (13.5).
8. Runs `validateSoul`. On success it writes the document as JSON to `souls/<segment>.soul.json`, replacing an earlier Soul_File of the same Target, then removes the Process_Files (13.6, 13.8). On failure it writes no Soul_File, reports every `FormatError` with its JSON Pointer, and keeps the Process_Files for inspection (13.7, 13.9).

A call that has a `call-start` but no `call-end` when the process ended never finished. The merge keeps the Soul_Call with neither result nor thrown and adds a Not_Provable_Entry with reason `unfinished-call` and that Call_Position (11.3, 16.6).

When an encoded value holds an Unsupported_Marker, the merge adds a Not_Provable_Entry for that Soul_Call with the reason that matches the marker: `unsupported`, `depth-limit`, `read-threw` or `proxy` (11.2). The core validator already requires this pairing, so the merge adds the entry before it validates.

### `env.ts`: environment, integrity, source

```ts
import type { SoulEnvironment, SoulSource, RecorderInfo } from "@lich/core";

export function processEnvironment(): SoulEnvironment; // node, platform, locale, IANA time zone (14.1)
export function recorderInfo(): RecorderInfo;          // this package's name and version (14.10)
export function soulSource(): SoulSource;              // "ci" in GitHub Actions, else "local" (14.7, 14.8)
export function targetIntegrity(projectDir: string, target: string, version: string):
  | { readonly integrity: string }
  | { readonly missing: string };                      // strongest SRI token, or why there is none (14.4, 14.5)
```

The integrity hash comes from the project's `package-lock.json` entry for the Target_Copy, as one Subresource Integrity token, the strongest the lockfile gives, in the order `sha512`, `sha384`, `sha256`, `sha1` (14.4, R-D9). A `file:` or git dependency, a lockfile entry with no `integrity` field, or a project with no `package-lock.json` gives no hash, and the result is `no-integrity` (14.5, R-D8). The Recorder does not fetch a hash from the registry, because that needs the network and cannot show the installed files came from that tarball. The probe confirmed that a Target installed from a packed tarball leaves a `sha512` integrity token in `package-lock.json`, so the mocha fixture's Target meets this rule (R-D10).

In GitHub Actions the source is `ci`, with the repo as `owner/name` from `GITHUB_REPOSITORY`, the commit from `GITHUB_SHA` and the run id from `GITHUB_RUN_ID` (14.7, A2). The core validator requires these three fields when the source is `ci`, so `env.ts` fills all three. Outside GitHub Actions the source is `local` (14.8).

Recorded errors carry no `stack` field, because a stack holds local file paths and the comparator ignores it (14.9, A5). Core's `encode` already records only a plain data `stack` string, so `wrap.ts` drops the `stack` from each error Tagged_Value before it writes the event.

### `mocks.ts`: the mocked status

```ts
export function mockedStatus(events: readonly RecorderEvent[]):
  { readonly mocked: boolean; readonly entry?: NotProvableEntry };
```

The status follows Requirement 15. No `load` event for the Target_Copy means mocked, with a detail that the Target never loaded (15.1). A `load` event with zero Soul_Calls means mocked, with a detail that the Target got no calls (15.2, R-D4). A `mock` event, meaning the code received a value that is not the wrapper, means mocked, with a detail that a mock replaced the Target (15.3). The detail text says which sign was seen, so a reader can tell "replaced" from "unused" (R-D4). Otherwise `mocked` is false (15.4).

### `segment.ts`: the Path_Segment

The Recorder needs the Path_Segment for the Soul_File and the Process_File names. The Core_Package maps a package name to a segment inside its path helpers, but it exports only the inverse, `originalFromSegment`, not a function that returns the segment on its own. To avoid changing `@lich/core`, `segment.ts` derives the segment from a core path and checks it round-trips:

```ts
import { catalogueEntryPath, originalFromSegment } from "@lich/core";

// catalogueEntryPath(pkg) is "catalogue/entries/<segment>.json".
export function pathSegment(pkg: string): string {
  const path = catalogueEntryPath(pkg);
  const segment = path.slice("catalogue/entries/".length, -".json".length);
  // originalFromSegment throws if the segment is not one core would write, which cannot
  // happen here, but the check keeps this honest if core's path shape ever changes.
  originalFromSegment(segment);
  return segment;
}
```

A dedicated `pathSegment` export in `@lich/core` is a follow-up (see the later items in the Overview). Until then the Recorder keeps this function.

## Data Models

The Recorder writes `SoulDocument` from `@lich/core` and derives its soul types from there. The relevant core types, by their real exported names:

- `SoulDocument`: `formatVersion`, `package`, `version`, `integrity`, `env`, `source`, `mocked`, `recorder`, `calls`, `valueTable`, `notProvable`, `checksum`.
- `SoulCall`: `kind`, optional `exportPath`, `instanceId`, `member`, `seq`, `callbackId`, `args`, `result`, `thrown`, `duringCall`, `stateBefore`, `stateAfter`.
- `SoulCallKind`: `"call" | "construct" | "method" | "get" | "set" | "callback"`. The Recorder writes `call`, `construct`, `method` and `callback` in this spec. It writes no `get` (getter reads are an R2 item) and no `set` (property writes are an R2 item).
- `TaggedValue` and its `EncodeOptions`, `EncodeResult` and `PendingHandle`, from `encode`, `completePending` and the Tagged_Codec.
- `InstanceState`: a record of member name to `TaggedValue`. A RegExp holds `{ lastIndex }`; the Recorder writes no other Instance_State in this spec.
- `NotProvableEntry`: one of `exportPath` or `call`, a `reason` from `NotProvableReason`, and a one-line `detail`.
- `NotProvableReason`: the Recorder uses `unsupported`, `unfinished-call`, `mocked`, `depth-limit`, `read-threw` and `proxy`. It does not use `redacted` (an R2 item) or `no-integrity` as a soul entry, because `no-integrity` stops the soul from being written at all and is reported in the `RecordResult` instead.
- `SoulEnvironment`, `SoulSource`, `RecorderInfo`: as `env.ts` fills them.
- `FormatError`: the `pointer` and `message` that `validateSoul` returns, carried in `NotWritten.errors`.

The Recorder's own on-disk model is the `RecorderEvent` union that `writer.ts` writes and `merge.ts` reads. It is internal to the package and never leaves the Process_Files, so it needs no JSON Schema. Its shapes are the `writer.ts` list above.

### Instance_State for a RegExp

```jsonc
// a "method" Soul_Call of exec on a returned g-flag RegExp
{
  "kind": "method",
  "instanceId": "p1-0-1a2b3c4d#i0",
  "member": "exec",
  "seq": 0,
  "args": [ { "t": "string", "v": "see https://example.com" } ],
  "result": { "t": "array", "v": [ /* match */ ], "props": [ /* index, input, groups */ ] },
  "stateBefore": { "lastIndex": { "t": "number", "v": 0 } },
  "stateAfter":  { "lastIndex": { "t": "number", "v": 23 } }
}
```

The core validator requires `stateBefore` and `stateAfter` with `lastIndex` on a `method` call once that Instance_Id has appeared as a RegExp with the `g` or `y` flag, so the Recorder always records both for such a RegExp (7.3).

## Why there are no correctness properties

The project's testing steering rule, `.kiro/steering/testing.md`, forbids a Correctness Properties section and property-based tests in every spec (R-D13). The Testing Strategy follows that rule.

## Error Handling

- **Stop before the tests when an input is wrong.** An invalid Target name (2.2), a Target that will not resolve (2.3), no command and no `test` script (2.5), a Jest project with several projects, any Node below 22.12.0, or an ESM Target on a Node below 22.15.0 (3.5). Each stops `record` before any command runs, with an error that names the cause. The two Node errors name the version found and the minimum, 22.12.0 for every Target and 22.15.0 for an ESM Target. No Process_Files are written. The Node floor of 22.12.0 comes from `require(esm)`, which `register.cjs` uses to load the hooks.
- **A fault inside the Recorder passes the call through.** If `wrap.ts` throws while recording a call, it runs the call on the Target as it would run without the Recorder, gives the caller the Target's own result or thrown value, and adds a Not_Provable_Entry with reason `unsupported` and a detail that names the failure (11.6, A4). This keeps Requirement 16.1: the app behaves the same even when the Recorder cannot record a call.
- **A fault in the call context passes the call through too.** If `als.run`, the caller check or a restore of `current` throws, the entry point runs the call unchanged and adds the Not_Provable_Entry of 11.6. The `finally` block restores `current` even when the call or the Recorder throws, so one fault cannot leave a wrong context for the next call.
- **Inner calls are left out, never recorded twice.** A call on an Instrumented_Object or another Wrapped_Value inside *recorded call X* runs the original with the same `this` and arguments, gives back the same result or thrown value, and writes no event (10.6, R-D14). A call that the app makes from inside an app callback is recorded with `duringCall` (10.7).
- **Target code outside every recorded call is marked, not guessed.** Under fake timers, or when the app calls a Target function that it did not get through a Wrapped_Value, the context is lost. The caller check finds the Target frame, the call runs unchanged and is left out, and the object gets one Not_Provable_Entry with reason `unsupported`. A `callback` Soul_Call made outside every recorded call is recorded with no `duringCall` and its own Not_Provable_Entry. Both are later items (see the Overview).
- **A thrown value keeps its identity.** A recorded call that throws stores the thrown value and throws the same value, by identity, to the caller (5.5). An app function that the Target calls and that throws re-throws the same value, by identity, to the Target (10.5).
- **A settled value that would need a replacement.** If a promise the Target returned settles with a plain function, or with a plain object that holds functions, the app receives the value unchanged and the Recorder adds a Not_Provable_Entry with reason `unsupported`, the Call_Position of the call that returned the promise, and a detail that later calls on the settled value are not recorded (11.7, A3). A settled RegExp, Map, Set, Date or class instance is instrumented in place instead (R-D12).
- **A promise the Recorder cannot watch is left alone.** For a Promise subclass, a promise with its own `constructor`, or any promise when the promise hook could not be set up, the Recorder attaches no observer and adds a Not_Provable_Entry with reason `unsupported`. The same happens when encoding the pending promise or attaching the observer fails. Node then treats the promise exactly as it would without the Recorder, so its rejection report is unchanged (9.4, 16.1).
- **Nothing escapes the promise hook or the observer.** The `onInit` hook catches every fault, because a throw there would reach V8's promise code and the code that made the promise. The observer's handlers never throw, so the observer's own derived promise never rejects and Node never reports a rejection the app did not have. A fault while recording a settlement writes one Not_Provable_Entry that says the record of the promise is incomplete, and the app still receives the settlement unchanged.
- **The merge refuses rather than write a wrong soul.** A mixed environment (14.3), no integrity hash (14.5), a version mismatch (14.6) or a failed `validateSoul` (13.7) each writes no Soul_File, reports the reason, and keeps the Process_Files. The `RecordResult.notWritten` carries the reason and detail.
- **The Jest runtime never runs outside Jest's context.** The setup file never loads the runtime through Node's main V8 context, because values from the test file's context would then be encoded wrongly and the soul would be wrong (see "The Jest path"). If a change to the build left an ES module import in `jest-setup.cjs`, Jest would fail every test file with "Must use import to load ES Module". The Jest end-to-end test compares the project's results with and without the Recorder (16.1), so it would catch this.
- **A worker started with a replaced environment is not recorded.** A child that clears its environment loses `NODE_OPTIONS`, so the hook does not load there. This is rare, and the Recorder cannot see a process it never loaded into. It is a known gap: the calls of that process do not appear, and the rest of the soul is unaffected. It is listed with the follow-ups in the Overview, so a later spec can close it, for example by also passing the preload through a wrapper the runner spawns.
- **Durability under abrupt worker kills.** Every event is a synchronous append before the call returns, so a killed worker keeps every event it recorded before it died (4.5, 12.1). A call with a start but no end becomes an `unfinished-call` Not_Provable_Entry (11.3).

## Testing Strategy

The testing rules come from the project's testing steering rule, `.kiro/steering/testing.md`, which applies to every spec (R-D13). For the Recorder they mean:

- **End-to-end tests only.** No unit tests and no property-based tests (18.1).
- **One test per fixture run, five in all** (18.11): the CommonJS fixture with `node --test`, the Vitest fixture with the `forks` pool, the Vitest fixture with the `threads` pool, the Jest fixture, and the mocha fixture with an ESM Target.
- **Written at the final milestone.** The tests are written in the last task or two, once recording works end to end. Between milestones, each task ends with the root `typecheck`, `lint` and `build` scripts, and does not write or run tests.
- **Fixed expected values.** Each test compares recorded values with plain values written in the test, and uses no Node comparison function as the oracle, so the tests pass the same on Node 22 and Node 24 (18.7).

### The test runner

The outer test harness is Vitest, which the repo already uses and which the root `npm test` script runs (`vitest run`). Each end-to-end test is a Vitest file under `packages/recorder/test/` that calls `record` on a fixture project and asserts on the `RecordResult`, the Soul_File and the fixture's own test output. The inner runner is the fixture's own test runner (`node --test`, Vitest, Jest or mocha); the outer Vitest harness only starts `record` and reads the results. This keeps the recorder tests inside the repo's one test command (18.10) and reuses the existing CI matrix.

Because the hook that loads into a fixture process must be a real `.cjs` file, the Recorder must be built before these tests run. CI runs `npm test` before `npm run build`, so a Vitest `globalSetup` runs the `@lich/core` and then the `@lich/recorder` `build` scripts before the suite starts, because the bundle reads `@lich/core` from its `dist/`. That writes `dist/register.cjs` and the bundled `dist/jest-setup.cjs`. `record` points the preload at `register.cjs` and the Jest `setupFiles` entry at `jest-setup.cjs`. The setup also runs `npm ci` in each fixture to install its pinned dependencies; CI has network for this step.

The inner Vitest in the `esm-vitest` test runs with `--fsModuleCache=false`. The inner run finds the repo root and so shares `node_modules/.vitest-cache` with the outer run, which made the test fail intermittently with `ENOTEMPTY`. Turning the cache off for the inner run removes the shared folder.

### The fixtures

Four fixture projects under `fixtures/recorder/`, like `fixtures/capture/` they are not workspaces, so their dependencies do not touch the root lockfile (R-D10):

1. A CommonJS project tested with `node --test`, with `url-regex` 5.0.0 pinned in its `package-lock.json` (18.2).
2. An ESM project tested with Vitest, with `url-regex` 5.0.0 pinned. Its test runs once with the `forks` pool and once with the `threads` pool (18.2, 18.4).
3. A project tested with Jest, with `url-regex` 5.0.0 pinned (18.2).
4. An ESM project tested with mocha, whose Target is an ESM package installed from the npm registry or from a packed tarball, so its `package-lock.json` holds the Target's integrity hash. Its pinned calls cover a class instance, a settled promise and the values taken from an iterator (18.3, 18.6).

### What each end-to-end test checks

For each fixture (18.5):

- `record` returns a `RecordResult` with a Soul_File path.
- The Soul_File passes `validateSoul`.
- The `calls` list holds the exact number of Soul_Calls the test pins.
- Named Soul_Calls hold the results the test pins, for example `false` as the result of `test("not-a-url")` on the RegExp that the factory returned.

The mocha fixture test also checks pinned Soul_Calls for a method call on a class instance, a settled promise, and the values taken from an iterator (18.6).

Every test compares recorded values with fixed expected values written in the test. It does not use any Node comparison function such as `util.isDeepStrictEqual` as the oracle (18.7). It reads the needed fields out of the soul and asserts them against plain literals.

Every test also runs the fixture's Test_Command once without the Recorder and checks that the results match the run with the Recorder: the same exit code and the same list of test names, each with the same pass or fail status. This runs for every fixture and for both Vitest pools (16.1, 18.8, A6).

The round-trip check of Requirement 13.10 is part of each test: after `record` writes a Soul_File, the test reads it with `JSON.parse`, runs `validateSoul` and `verifyChecksum`, and expects a valid result and `true`.

### Platforms

The end-to-end tests run on every Supported_Node version in CI, which is the existing Node 22 and Node 24 matrix (18.9). The CommonJS fixture test is run by hand on Windows until Windows joins CI (18.9). The fixtures and the hook use only Node scripts, no shell scripts, so they run on Windows, macOS and Linux (1.6).

## Design decisions

These restate the settled decisions in `requirements.md` and name how this design meets each.

- **R-D1. One copy of the Target.** The hooks compare each loading module's path with the Target_Copy path and wrap only the Target_Copy. Another copy is handed through unchanged and counted through an `other-copy` event, surfaced as `RecordResult.otherCopies`.
- **R-D2. Failing tests still give a soul.** `record` runs the merge whatever the exit code and returns the code in the result.
- **R-D3. Mixed environments stop the merge.** The merge compares `load` events and refuses on any difference in Node version, platform, locale or time zone.
- **R-D4. Zero calls counts as mocked.** `mocks.ts` sets `mocked` true with a detail that names the sign seen.
- **R-D5. `registerHooks` only.** ESM Targets use `module.registerHooks`. `record` checks two Node floors before anything runs: 22.12.0 for every Target, because `register.cjs` loads the hooks with `require(esm)`, and 22.15.0 for an ESM Target, because `module.registerHooks` starts there. CommonJS Targets use the `_compile` patch.
- **R-D6. The default Test_Command.** `record` runs `npm test` when no command is given and the project has a `test` script.
- **R-D7. Where souls live.** `<projectDir>/.lich/souls/`, with a generated `.lich/.gitignore` of `*`. The project's own files stay unchanged.
- **R-D8. No integrity hash, no soul.** `env.ts` returns a `missing` reason and the merge refuses.
- **R-D9. npm's `package-lock.json` only.** `env.ts` reads only `package-lock.json`.
- **R-D10. Four fixtures, both Vitest pools.** As the Testing Strategy sets out.
- **R-D11. Unique names per process.** The Id_Prefix and the Process_File name carry the process id, the worker thread id and a random part.
- **R-D12. Settled objects are instrumented in place.** The observer handler is attached before the caller receives the promise, and adds the recording methods to a settled RegExp, Map, Set, Date or class instance before the app's handlers run. Only a settled plain function, or a plain object that would need a Proxy, is marked not provable. The probes in the Promises subsection confirmed this on Node 22 and Node 24.
- **R-D13. Testing follows the testing steering rule.** Five end-to-end tests, one per fixture run, written at the final milestone, with fixed expected values and no Correctness Properties section, as the Testing Strategy sets out.
- **R-D14. Calls inside a recorded call are not recorded again.** `wrap.ts` keeps a call context in a synchronous frame variable and in an `AsyncLocalStorage`. Target code runs inside the *recorded call* context, and each app callback runs inside the *app callback* context, so timers and promise continuations keep the right context after the call returns. Inner calls run unchanged and take no Sequence_Number. Calls from app callbacks are recorded with `duringCall`. The same mechanism covers the RegExp case of 7.4, so there is no separate depth counter. A caller check marks Target code that runs outside every recorded call as not provable. The probes in "Calls inside a recorded call" confirmed this on Node 22 and Node 24, in plain Node, Jest and both Vitest pools.
- **R-D15. The Export_Path rule.** A call on `module.exports` itself, for a CommonJS module whose export is the function, is recorded with the Export_Path `[]`. A call on an ESM default export gets `["default"]`, and a named export `x` gets `["x"]`. A property of an exported object adds its name: `["default", "parse"]` for a property of an ESM default export, and `["parse"]` for CommonJS `exports.parse`. The checker already uses `[]` for such a factory. The "`wrap.ts`" section describes how the path is built.

Two more decisions are made in this design and are not in `requirements.md`:

- **Promise handlers are tracked with `v8.promiseHooks`.** One `onInit` hook per thread, set up when `promises.ts` loads and never stopped, marks every promise that gets a handler. So the Recorder sees a handler the Target attached before it returned the promise, and does not count `Promise.resolve(p)`, which matches Node. It replaces own `then`, `catch`, `finally` and `constructor` on the promise, which missed the first case and miscounted the second, so the Recorder could re-raise a rejection Node would not report and fail a test (16.1). The costs are about 45 to 120 ns more on every `await` and `then` in the Test_Process and, under Jest, one test file's realm kept alive per worker. "Promises" has the probe results.

- **Jest loads a bundled CommonJS runtime.** `jest-setup.cjs` holds the runtime modules, `@lich/core` and `typebox` in one CommonJS file built with `rolldown`. Jest loads it inside its registry once per test file, so the runtime runs in the same V8 context as the test file and each test file starts with fresh state (12.3). Loading the ESM runtime through Node's own `require(esm)` was probed and rejected: Jest's `node:module` does not give Node's real loader, and the only route that does runs `@lich/core` in another V8 context, where it encoded plain objects, arrays, promises, errors, RegExps, Dates and Maps wrongly. "The Jest path" has the probe results.

## References

- Node.js `module.registerHooks(options)`: added in v22.15.0; synchronous, in-thread hooks became a release candidate in v24.13.1. [Node 24 `module` docs](https://nodejs.org/docs/latest-v24.x/api/module.html), [Node 22 `module` docs](https://nodejs.org/docs/latest-v22.x/api/module.html). Content was rephrased for compliance with licensing restrictions.
- `module.register` deprecation (DEP0205) from v24.15.0, in the same `module` docs.
- `require(esm)`: unflagged and stable across the supported LTS lines from v22.12.0, so a CommonJS entry can `require` a synchronous ES module graph. [Node 22.12.0 release notes](https://github.com/nodejs/node/releases/tag/v22.12.0). Content was rephrased for compliance with licensing restrictions.
- Node.js process events `unhandledRejection` and `rejectionHandled`, in the [Node `process` docs](https://nodejs.org/docs/latest-v24.x/api/process.html).
- Node.js `v8.promiseHooks` and `promiseHooks.onInit`, added in v16.14.0 and v17.1.0. Neither docs page gives the Promise hooks section a stability label. [Node 22 `v8` docs](https://nodejs.org/docs/latest-v22.x/api/v8.html#promise-hooks), [Node 24 `v8` docs](https://nodejs.org/docs/latest-v24.x/api/v8.html#promise-hooks).
- `AsyncLocalStorage` and its `run` and `getStore` methods, in the [Node `async_context` docs](https://nodejs.org/docs/latest-v24.x/api/async_context.html).
- The V8 stack trace API (`Error.captureStackTrace`, `Error.prepareStackTrace`, CallSite objects), in the [V8 stack trace API docs](https://v8.dev/docs/stack-trace-api).
- Rolldown, the bundler that Vite 8 uses, with its CommonJS output format and config file, in the [Rolldown docs](https://rolldown.rs).
