# Design Document

## Overview

`@lich/checker` is a new workspace in `packages/checker`. Its one entry point, `check(input)`, takes one or more souls, the old version of a package (name, version and Dependency_Pins) and a folder with the new version. It installs both versions from checked tarballs, runs each in its own sandboxed child process, replays every recorded call on both, compares the outcomes with `equalTagged` from `@lich/core`, and returns a `ProofReport` that passes `validateProofReport`. When the live old version does not behave as the recording did, it returns an Environment_Mismatch_Result instead.

The design keeps to the formats on `main`. It adds no field to `SoulDocument` or `ProofReport` and changes nothing in `@lich/core`. The checker is plain code with no AI, and no source file names a particular package (Requirement 20).

The work splits into six modules plus three small support files:

| File | Job |
|---|---|
| `src/check.ts` | The Check_Function: input checks, soul intake, the order of steps, clean-up |
| `src/install.ts` | The Installer: fetch, integrity check, safe extraction, the Work_Folder layout |
| `src/side.ts` | The Side_Controller: fork, sandbox flags, batches, time limits, kill, restart, State_Rebuild |
| `src/worker.cts` | The Worker that runs inside each Side_Process |
| `src/replay.ts` | The Replay_Engine: the call plan, both sides per soul, comparison rules |
| `src/report.ts` | The Report_Builder: counts, failures, verdict, extension patches |
| `src/guard.cts` | The Network_Guard, loaded with `--require` |
| `src/protocol.ts` | Types only: the messages between the parent and the Worker, and Call_Outcome |
| `src/index.ts` | The public API: `check`, `CheckError` and the exported types |

## Research findings

These facts come from the research behind the requirements. That research ran on Windows with Node 24.

- One `child_process.fork` per side works, with JSON messages over the IPC channel.
- A call that hangs is stopped with `SIGKILL` from a parent timer. The measured kill came 1 to 16 ms after a 1,000 ms limit.
- A restart costs 55 to 95 ms. Running the earlier calls again in the new process restores an object's state.
- One call at a time costs about 1.3 ms per old and new pair. Batches of 250 cost 0.16 to 0.18 ms per pair. A batch limit of about 3 s, with a fall-back to one call at a time, keeps a hang inside a batch cheap.
- The child flags `--max-old-space-size=64`, `--disallow-code-generation-from-strings`, `--permission` with `--allow-fs-read=<folder>` for each allowed folder, and `--require <guard>` give the sandbox.
- On Windows, Node writes the path in a permission error in the `\\?\C:\...` form.
- npm tarballs are checked against the lockfile's integrity token before use. Dependency versions come from the project's lockfile as Dependency_Pins.

Checks run for this design on Windows with Node 24.21:

- A `require` of a missing module, with the lookup walking through parent folders that are not in the read list, gives `MODULE_NOT_FOUND`, not an access error. So normal module lookup works inside the sandbox.
- `require` of the built `packages/core/dist/index.js` by absolute path works with read access to the core folder and the `typebox` folder only. Node 22.12 and later can `require` an ES module, so a CommonJS Worker can load `@lich/core`.
- A denied read throws `ERR_ACCESS_DENIED` with `permission: "FileSystemRead"` and `resource: "\\?\D:\...\package.json"`.

From the [Node 22 command-line documentation](https://nodejs.org/docs/latest-v22.x/api/cli.html):

- The permission model and the `--allow-fs-*` flags became stable in 22.13.0. Before that, the flag is `--experimental-permission`. The Side_Controller picks the flag name from the target Node version, so Node 22.12 works (Requirement 5.8).
- From 22.17.0, the entry point and each `--require` module can be read without an explicit grant. The design grants them anyway, so 22.12 to 22.16 behave the same.
- Under the permission model, child processes, worker threads, WASI and native addons are denied unless an `--allow-*` flag allows them. The Side_Controller passes none of those flags (Requirement 5.5).

## Architecture

### Package layout

```
packages/checker/
├─ package.json          @lich/checker, private, "type": "module"
├─ tsconfig.json         typecheck: src and test, references ../core
├─ tsconfig.build.json   build: src to dist, references ../core/tsconfig.build.json
├─ src/                  the files in the table above
└─ test/
   └─ check.test.ts      the E2E_Tests
fixtures/checker/        fixtures, see Data Models
```

The package follows `packages/core`:

- `package.json` has `"exports": { ".": { "@lich/source": "./src/index.ts", "types": "./dist/index.d.ts", "default": "./dist/index.js" } }`, the scripts `"typecheck": "tsc -b tsconfig.json"` and `"build": "tsc -b tsconfig.build.json"`, and `"dependencies": { "@lich/core": "*" }`. It has no other runtime dependency (Requirement 20.4).
- `tsconfig.build.json` sets `"customConditions": []`. Without that, the base config's `@lich/source` condition would resolve `@lich/core` to its source and pull core's files into the checker's `rootDir`. With it, the build reads core's `dist/index.d.ts`, and the project reference makes `tsc -b` build core first.
- The root `tsconfig.json` gains a reference to `./packages/checker`. The root scripts stay as they are: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`.
- `tsc` compiles `worker.cts` and `guard.cts` to `dist/worker.cjs` and `dist/guard.cjs`. The existing ESLint block for `**/*.cts` already applies.
- `eslint.config.js` ignores `fixtures/checker/`, as it already ignores `fixtures/capture/`, because those files are packages and scripts outside every tsconfig.
- `.gitattributes` marks `fixtures/checker/cache/**` as `binary`, so the tarball bytes, and so their integrity, never change on checkout.

The Side_Process always runs the built files. The Side_Controller finds them with `new URL("../dist/worker.cjs", import.meta.url)`, which points at the same file from `src/` and from `dist/`. The E2E_Tests build the checker first (see Testing Strategy). When `lich-cli` bundles the checker (R7), its build ships the worker and guard files next to the bundle.

### Flow of one check

```mermaid
flowchart TD
  A[check input] --> B[Check input and Limits]
  B --> C[Soul intake: validateSoul, verifyChecksum, package match, drop mocked, drop duplicates]
  C --> D[Installer: Work_Folder, tarballs, integrity, extract, copy New_Dir]
  D --> E{Next soul}
  E --> F[Start old and new Side_Process]
  F --> G{Live env equals soul env?}
  G -- no --> M[Environment_Mismatch_Result]
  G -- yes --> H[Replay every runnable call on both sides in batches]
  H --> I[Finish: settle iterators, collect final outcomes]
  I --> J{Old side equals recording?}
  J -- blocked --> X[Check_Error sandbox-blocked]
  J -- differs --> M
  J -- yes --> K[Compare old with new, apply Behaviour_Match]
  K --> E
  E -- all souls done --> L[Run Extensions in order]
  L --> R[Report_Builder, verdict, validateProofReport]
  R --> S[Report_Result]
```

Every path ends in a `finally` block in `check.ts`. It stops every Side_Process the check started, waits for each `exit` event, then removes the Work_Folder (Requirement 1.8). The wait matters on Windows, where a running process keeps its files locked.

Souls run one after another. Inside one soul, the old and new sides run at the same time, because each Side_Controller works through its own list of calls and the comparison waits for both.

### Process model and sandbox

```mermaid
sequenceDiagram
  participant P as Parent (check.ts, replay.ts, side.ts)
  participant O as Old Side_Process
  participant N as New Side_Process
  P->>O: fork worker.cjs with sandbox flags
  P->>N: fork worker.cjs with sandbox flags
  O-->>P: ready (node, locale, timeZone)
  N-->>P: ready
  P->>O: run batch [0..249]
  P->>N: run batch [0..249]
  O-->>P: ran (outcomes, invocations, updates)
  Note over P,N: New batch passes Batch_Limit
  P->>N: SIGKILL
  P->>N: fork again, rebuild, run the batch one call at a time
  N-->>P: running 10
  Note over P,N: call 10 passes Per_Call_Limit
  P->>N: SIGKILL, outcome timeout, fork again, rebuild, go on
```

The Side_Controller starts each Side_Process with `fork(workerPath, [], { execPath, execArgv, cwd, env, stdio, serialization: "json" })` (Requirements 5.1 and 5.9):

- `execPath` is the Node_Executable option, by default `process.execPath` (Requirement 19.6).
- `execArgv` is set in full, so no flag of the parent, such as a test runner's loader, reaches the child:
  - `--max-old-space-size=<Memory_Limit>` (5.2)
  - `--disallow-code-generation-from-strings` (5.3)
  - `--permission`, or `--experimental-permission` on Node 22.12 (5.4)
  - `--allow-fs-read=<path>` for each path in the read list below (5.4)
  - `--require=<dist/guard.cjs>` (5.6)
- No `--allow-fs-write`, `--allow-child-process`, `--allow-worker`, `--allow-wasi` or `--allow-addons` flag is passed (5.5).
- `env` holds only `TZ` set to the soul's `env.timeZone`, `LANG` and `LC_ALL` set to the soul's locale in POSIX form (`en-US` becomes `en_US.UTF-8`), and on Windows `SystemRoot`, which Node needs to start (5.7). No other variable of the parent reaches the package, so tokens such as `GITHUB_TOKEN` or `NPM_TOKEN` stay out, and so does `NODE_OPTIONS`.
- `cwd` is the side's folder.
- `stdio` is `["ignore", "ignore", "pipe", "ipc"]`. The parent keeps the last 4 KB of stderr for error messages and to spot a heap overflow.

The read list for one side holds real paths (`fs.realpath`), because the permission model checks real paths and a temporary folder can sit behind a link, as `/var` does on macOS:

- the side's folder, `<Work_Folder>/old` or `<Work_Folder>/new`
- the shared dependency folder, `<Work_Folder>/node_modules`
- the checker's `dist` folder
- the real folder of `@lich/core`, found with `createRequire(import.meta.url).resolve("@lich/core")`
- the real folder of each runtime dependency that core's `package.json` lists, found by resolving each name from core's folder and walking up to the folder directly below `node_modules`. The checker reads these names from core's `package.json`, so no dependency name is written in the checker.

The parent passes the absolute path of core's entry file to the Worker as an argument, and the Worker loads core by that path. So the Worker never looks `@lich/core` up through the repo's `node_modules` link, which is outside the read list.

The side process cannot read the user's project, the other side's folder, the soul files or the home folder. It cannot write any file, start a process or a thread, or load a native addon.

## Components and Interfaces

### Check_Function (`src/check.ts`)

```ts
export async function check(input: CheckInput): Promise<CheckResult>;
```

Steps, in order:

1. **Input.** Check that `souls` is a non-empty list, that `aiCredits` is a finite number of 0 or more, that `oldPackage.name` and each pin name pass `isValidPackageName` from core, that each version matches `^[0-9A-Za-z][0-9A-Za-z.+-]*$` (so no version can hold a path separator or `..`), and that each integrity token parses. A failure gives `bad-input` (1.2).
2. **Limits.** Merge `input.limits` over the defaults (1.6, 1.9). A field that is not a whole number of 1 or more gives `bad-limits` naming the field (1.7).
3. **Soul intake** (Requirement 2). For each soul in list order: `validateSoul`, then `verifyChecksum`, then the package and version match. Then drop souls with `mocked: true`, each adding a `mocked` Not_Provable_Entry, and drop later souls whose checksum was already seen. No soul left gives `no-usable-soul`. All of this runs before the Installer fetches anything (2.1).
4. **Install.** `prepareSides(oldPackage, newDir, souls)` from the Installer gives the Installed_Sides. The step time is `stepMs.install`.
5. **Replay.** For each soul, `replaySoul(...)` from the Replay_Engine with `againstRecording: true`. A mismatch result returns at once. The step time is `stepMs.replay`.
6. **Extensions.** Each Extension runs in list order (19.1). Each one's time is `stepMs["ext:<name>"]`. An Extension that throws gives `extension-failed`.
7. **Report.** `buildReport(...)` from the Report_Builder, then `validateProofReport`. Errors give `invalid-report` with the validator's errors (1.3, 1.4). The step time is `stepMs.report`.

`startedAt` is taken before step 1 and `endedAt` after step 7, both with `new Date().toISOString()` (16.9).

```ts
export class CheckError extends Error {
  override readonly name = "CheckError";
  readonly code: CheckErrorCode;
  readonly details?: readonly FormatError[]; // for invalid-report and invalid-soul
}
```

The message is one line (1.5). The Error Handling section lists the codes.

### Installer (`src/install.ts`)

```ts
export async function prepareSides(pkg: OldPackage, newDir: string, souls: readonly SoulDocument[]): Promise<InstalledSides>;
export async function prepareNewSide(sides: InstalledSides, dir: string): Promise<SideFolder>; // for Extensions
```

**Work_Folder.** `fs.mkdtemp(join(os.tmpdir(), "lich-check-"))`, then `fs.realpath`. Layout:

```
<Work_Folder>/
├─ node_modules/<dep>/        every pinned dependency, extracted once and shared by both sides
├─ old/node_modules/<name>/   the old tarball
└─ new/node_modules/<name>/   the copy of the New_Dir
```

Node looks a dependency up from `old/node_modules/<name>` through `old/node_modules` and then `<Work_Folder>/node_modules`, so both sides load each dependency from the same extracted files (4.2). The pin-conflict rule (4.5) means one version per package name, so a flat folder is enough.

**Getting a tarball** (3.1, 3.2, 3.5, 3.6, 3.9). The Tarball_Cache layout copies the registry's URL path, `<cache>/<name>/-/<base>-<version>.tgz`, where `<base>` is the name without its scope. The Installer reads the cache file if it exists. Otherwise it downloads `<registry>/<name>/-/<base>-<version>.tgz` with the global `fetch` and a 30 s `AbortSignal.timeout`. All requests run in the parent process. A downloaded tarball that passes its integrity check is written to the cache through a temporary file and a rename, so a broken download never sits in the cache. Neither source giving a tarball gives `fetch-failed`.

**Integrity** (3.3, 3.4). Each token is `<algorithm>-<base64>`, with the algorithm one of `sha1`, `sha256`, `sha384` or `sha512`. The Installer hashes the tarball bytes with `node:crypto` and compares the base64 digest. The old tarball must match the `integrity` of every soul. A dependency tarball must match its pin's token. A mismatch gives `integrity-mismatch` naming the package, the version and the algorithm. Nothing is extracted before the check passes.

**Extraction** (3.7, 3.8). The Installer reads the tarball with its own small tar reader: `zlib.gunzipSync` with a 512 MB `maxOutputLength`, then 512-byte ustar headers. It handles regular files (`0` and NUL), folders (`5`), pax headers (`x` for one entry's path and size, `g` ignored) and GNU long names (`L`). Every other entry type, including hard links (`1`), symbolic links (`2`), devices (`3`, `4`) and FIFOs (`6`), makes the tarball unsafe. The first path segment is dropped, because npm tarballs put everything under one top folder, usually `package/`. A path is unsafe when it is absolute, starts with a drive letter, or has a `..` segment, with both `/` and `\` read as separators. The reader checks every entry first and writes files only when all pass, so an unsafe tarball writes nothing (`unsafe-tarball`). The same pass refuses a file and a folder that share one path, and two paths that differ only in letter case (3.10). It lower-cases each file and folder path, folders that a path implies included, and keeps the first spelling of each. A second, different spelling of the same lower-cased path gives an error that names both spellings, such as `lib/A.js` and `lib/a.js`, because macOS and Windows would write both to one file. No install script runs, because nothing is installed with npm.

A small reader keeps the "check everything, then write" rule under our control, and avoids a new runtime dependency. A tar library would apply its own per-entry filters, which skip bad entries instead of rejecting the tarball.

**Dependencies** (Requirement 4). The Installer reads `dependencies` from the old package's `package.json` and from the New_Dir's `package.json`. It follows each one through the `dependencies` of the extracted dependency, so the whole tree is covered. A name with no pin gives `missing-pin` naming the package and the side. Two pins for one name with different versions give `pin-conflict`. Each pinned package that one of the trees reaches is fetched, checked and extracted once into `<Work_Folder>/node_modules`. The Installer does not check that a pin's version satisfies the declared range: the lockfile already made that choice.

**New_Side** (4.3, 4.6). The New_Dir must hold a `package.json` with a string `name` that passes `isValidPackageName` and a string `version`. If not, the result is `bad-new-dir`. The Installer copies the New_Dir to `new/node_modules/<name>` with `fs.cp`, `recursive: true`, `dereference: true`, and a filter that leaves out the top-level `node_modules` folder. Links are copied as the files they point to, so the side folder holds only plain files inside the read list.

### Side_Controller (`src/side.ts`)

```ts
export interface SideOptions {
  readonly side: "old" | "new";
  readonly folder: SideFolder;
  readonly soul: SoulDocument;
  readonly limits: Limits;
  readonly nodePath?: string; // Requirement 19.6
}
export function runSide(options: SideOptions, plan: CallPlan): Promise<SideRun>;
```

`runSide` starts the Side_Process, reads its `ready` message, runs every runnable call of the plan, sends `finish`, and returns the Call_Outcomes, the callback invocations, the live env and the run times. It never compares values: that is the Replay_Engine's job.

**Node_Executable.** For a `nodePath` other than the parent's own, the Side_Controller runs `<nodePath> --version` once and caches the answer. It picks `--permission` for 22.13 and later and `--experimental-permission` for 22.12. A version below 22.12 gives `worker-failed`.

**Batches** (Requirement 11). The runnable Call_Positions go out in Batches of at most Batch_Size, as `{ op: "run", positions, single: false }`. The parent starts a Batch_Limit timer for each Batch. The Worker runs the calls in order, measures each one with `performance.now()`, and replies once with `ran`.

- The Batch_Limit passes, or the process exits during a Batch: kill (if still running), restart with a State_Rebuild, and send every call of that Batch one at a time (11.3). A Batch reply is all or nothing, so no call of that Batch has an outcome yet. A call that hangs inside a Batch is therefore stopped at the Batch_Limit, not at the Per_Call_Limit, and the `timeout` reported for it comes from the one-at-a-time rerun, which is stopped within the Per_Call_Limit (10.1).
- The reply shows a run time above the Per_Call_Limit for call p: drop the outcomes from p on, restart with a State_Rebuild, and send p and the rest of the Batch one at a time (11.4).
- After the one-at-a-time calls, batching goes on with the next Batch.

Batch_Size only groups messages. The Worker runs every call through the same function in both modes, so the outcomes do not depend on Batch_Size (11.5).

**One call at a time.** The message is `{ op: "run", positions: [p], single: true }`. The Worker first waits for the settlements that call p needs (Requirement 8.3, bounded by the Per_Call_Limit inside the Worker), then sends `{ op: "running", position: p }`, then runs the call. The parent starts the Per_Call_Limit timer when `running` arrives, so the wait does not count against the call. A second guard timer of twice the Per_Call_Limit runs from the send to `running`, for a package that blocks the Worker from an earlier timer during the wait. When either timer fires, the parent sends `SIGKILL` (10.1) and gives call p a `timeout` outcome holding the Per_Call_Limit (10.2). The measured kill delay of 1 to 16 ms leaves the 500 ms margin wide.

**Exit and restart** (10.3 to 10.5). An `exit` event during call p gives `crashed` with the exit code or signal. When the stderr tail holds `heap out of memory`, the outcome also says the Memory_Limit was reached, so an Environment_Mismatch_Result can name that limit (12.6). After a kill or an exit, the Side_Controller waits for `exit`, forks a new Side_Process for that side only, checks its `ready` env again, and runs the State_Rebuild before the next call.

**Run_Log.** Each Side_Controller keeps one ordered log per soul of the calls that ran on its side:

```ts
interface RunLogEntry {
  readonly position: number;          // Call_Position
  readonly kind: CallOutcome["kind"]; // the kept outcome's kind
}
type RunLog = RunLogEntry[];          // one per side per soul, in Call_Position order
```

An entry is added when the Side_Controller keeps an outcome for a call it sent: a `ran` reply, a `timeout` or a `crashed` outcome. Outcomes dropped under 11.4 are not logged. Calls go out in Call_Position order and a Batch reply is all or nothing, so adding entries as outcomes are kept gives Call_Position order with no sort. The log holds the runnable calls and the excluded calls that still run under 15.2. It never holds a call that was not sent: a callback, nested or orphan call, an excluded call with a marker, or a call that got `rebuild-failed`. The log starts empty with each soul's fresh Side_Process (5.10).

**State_Rebuild** (10.6 to 10.8). After a restart, the rebuild list is every entry of the side's Run_Log whose kind is not `timeout` or `crashed`, in log order. It does not look at which Instance_Id a call targets, so module-level state such as a cache or a counter comes back the same way as an object's state. A call with a `not-run` outcome such as `missing-instance` stays in the list. The Worker gives it the same `not-run` outcome again, so it changes nothing.

The rebuild list goes through the same batch path as the replay, with `{ op: "rebuild", positions, single }` messages in place of `run`. It goes out in Batches of at most Batch_Size under the Batch_Limit, with the same fall-back to one call at a time (11.3, 11.4) and the same per-call timers. The Worker runs each Rebuild_Call through the same function as a replayed call, including the waits for settlements (8.3), and replies `{ op: "rebuilt", ms }` with the run time of each call. When a fall-back inside a rebuild needs another restart, the new Side_Process first rebuilds the part of the list before the failed Batch, then sends that Batch one at a time. That part is shorter each time, so the steps always end.

When the whole list has run, the parent sends `{ op: "resume", next, callbackCounts }`. The Worker sets Started to `next`, the Call_Position of the next call to send, and sets each Callback_Id's invocation counter to the count in `callbackCounts`, which is the number of live invocations logged before the restart. During a rebuild, a Callback_Stand_In answers from the recorded callback calls whose `duringCall` is the Rebuild_Call's position, in order, and its invocations are not logged. Rebuild_Calls are never counted or compared, and their outcomes never enter the Run_Log (10.7).

A Rebuild_Call that times out or crashes in one-at-a-time mode fails the rebuild (10.8). The Side_Controller then stops that side's Side_Process, starts no new one for this soul, and gives every later Soul_Call of the soul on that side a `not-run` outcome with the reason `rebuild-failed`, without sending it. The other side goes on as before (10.5). On the old side, those `not-run` outcomes differ from the recording, so the check returns an Environment_Mismatch_Result and never blames the revival.

**Cost of a rebuild.** A restart costs 55 to 95 ms. The rebuild then runs in Batches, which the research measured at 0.16 to 0.18 ms per old and new pair, so one side rebuilds 1,000 earlier calls in at most about 180 ms on top of their own run time. Each restart replays the whole log again, so a soul with many timeouts on one side pays the rebuild once per timeout. Each timeout already costs the Per_Call_Limit, 1,000 ms by default, so the timeouts and not the rebuilds set the time of such a check.

### Worker (`src/worker.cts`)

The Worker is CommonJS, so the package loads with a plain `require` the way most apps load it, and so the guard installed by `--require` is in place first. It loads `@lich/core` from the absolute path the parent passes.

**IPC channel** (5.11). `process.send` only calls `process._send`, so removing `process.send` alone would leave `process._send` open to the package. Before it handles any message, the Worker keeps a private copy, `const send = process._send.bind(process)`, in a local variable of its module. It then removes `process.send`, `process._send`, the deprecated alias `process._channel` and the raw channel handle, which Node keeps on `process` under its `kChannelHandle` symbol, all before the package loads. It does not delete `process.channel`: measured on Node 22 and 24, Node drops incoming IPC messages while `process.channel` is unset, and disconnect breaks. Instead the Worker replaces `process.channel` with an inert frozen stand-in that holds only the empty pending-message list Node reads. Every reply goes through the private `send`. The package can then send no IPC message: a call to `process.send` or `process._send` from package code throws a `TypeError`, and the package cannot forge a `ran`, `rebuilt` or `finished` reply. Incoming messages still arrive through the Worker's `process.on("message")` handler, which was attached first. The Worker exports nothing, so `require.cache` gives the package no path to the private copy.

**Start-up** (6.1, 12.1). On `{ op: "load", packageName, soul }` the Worker loads the package with `createRequire(<side folder>/index.cjs)(packageName)`, which applies the package's `exports` map as an app's `require` would. If that throws `ERR_REQUIRE_ESM`, `ERR_REQUIRE_ASYNC_MODULE` or `ERR_PACKAGE_PATH_NOT_EXPORTED`, the package has no CommonJS entry. The Worker then resolves the root export with the conditions `node`, `import` and `default` (or `module` and `main` when there is no `exports`) and loads it with `import(pathToFileURL(file))`. It then replies `{ op: "ready", env: { node: process.versions.node, locale, timeZone } }`, with the locale and time zone from `Intl.DateTimeFormat().resolvedOptions()`. A load error replies `{ op: "load-failed", error }`.

**Targets** (6.3). `exportPath` is walked from the loaded module value. An empty path names the module value itself. A first segment `default` on a module value with no own `default` member also names the module value, as Node's `import x from` does for a CommonJS module. A `call` on `[..., k]` calls the function with `this` set to the object that holds `k`. A `construct` uses `new`. A `method`, `get` or `set` targets the live object kept under `instanceId`. A `set` assigns `args[0]` and gives `undefined`. A `member` of the form `Symbol.<name>`, where `<name>` is a well-known symbol such as `match` or `replace`, names that symbol. An app that calls `text.match(regex)` makes the engine call `regex[Symbol.match]`, so a recorder sees that member. No missing live object gives `not-run` with the reason `missing-instance` (6.9).

**Arguments** (6.4, 6.5, 7.1). Each argument is decoded with `decode(arg, soul.valueTable, { isProxy: util.types.isProxy, bufferPrototype: Buffer.prototype })` (6.8). Then a substitution walk goes through the Tagged_Value and the decoded value side by side. It follows `tableRef` through the Value_Table and reads only own data properties, so no getter runs. At each `function` node it puts that Callback_Id's Callback_Stand_In in place. At each node whose `instanceId` names a kept live object it puts that object in place. A slot is replaced in its parent: an array index, an own data property written with `Object.defineProperty`, or a Map or Set rebuilt in the same order. A substitution is keyed by the decoded object, so every place that shares it (a `ref`) gets the same substitute. There is one Callback_Stand_In per Callback_Id per Side_Process, so a function passed twice keeps one identity.

**Callback_Stand_In** (Requirement 7). Invocation k of Callback_Id c answers with the k-th recorded `callback` call for c: it returns its decoded `result` or throws its decoded `thrown`, decoded with the same substitution walk. It logs `{ callbackId: c, index: k, args, during }`, where each argument is encoded with its own `encode` call and `during` is the Call_Position of the Soul_Call running at that moment, or else of the last one started (7.3). An invocation past the recorded count logs `extra: true` and throws an `Error` naming the Callback_Id (7.5).

**Results** (6.6, 6.7). A second side-by-side walk goes through the recorded result (or thrown value) and the live one, again on own data properties only. Each live object at a place where the recorded value carries an `instanceId` is kept under that Instance_Id. A promise or iterator is walked again when it settles or yields, against the recorded settled value or yield. The live value is then encoded with:

- `instanceIdFor`: the Instance_Id of a kept object, else `undefined`.
- `callbackIdFor`: the recorded Callback_Id for a Callback_Stand_In. For any other function, a placeholder that a short pass after `encode` turns into `cb0`, `cb1` and so on in document order, skipping ids the value already holds. This is the scheme `encode` uses by default with an empty `idPrefix`, so a function the package returns gets the same id on both sides and in a soul recorded with the defaults.
- `isProxy` and `bufferPrototype` as for decoding (6.8).

**Instance_State** (Requirement 9). When the Soul_Call holds `stateBefore` or `stateAfter`, the Worker reads the same member names from the live object just before or just after the call. It reads own data properties only, encodes each value with `encode`, and writes `undefined` for a member that is missing.

**Promises and iterators** (Requirement 8). The Worker keeps a counter, Started. Before it waits for call p, Started is p. When call p starts, Started becomes p + 1. At `finish`, Started is the number of calls.

- A live promise's pending part is completed with `completePending` when it settles, with `at` set to Started (8.1, 8.2). The Worker attaches its handlers at once, so a rejection is never unhandled.
- Before call p starts, the Worker waits, for at most the Per_Call_Limit, for every live promise whose recorded settlement has `at` of p or less (8.3).
- Before call p starts, the Worker pulls every recorded yield with `at` of p or less from the live iterator, and awaits it for an async iterator. When all recorded yields are pulled and the recorded end has `at` of p or less, it ends the iterator the recorded way: one more pull for `return` or `throw`, a call to `return()` for `early`, nothing for `unfinished` (8.4, 8.5). Each yield and end goes to `completePending`.
- At `finish`, the Worker does the same for every settlement with `at` of the call count or more, then replies with the final value of every call whose value changed after its `ran` reply. A promise still pending stays pending (8.6).

**Sandbox_Block** (Requirement 13). The Worker classifies the thrown value of a call:

| Thrown value | Restriction |
|---|---|
| `code` is `ERR_ACCESS_DENIED` and `permission` is `FileSystemRead` or `FileSystemWrite` | `file-access` |
| `code` is `ERR_ACCESS_DENIED` with another `permission`, or `code` is `ERR_DLOPEN_DISABLED` | `process` |
| an `EvalError` whose message says code generation from strings is disallowed | `code-generation` |
| `code` is `ERR_LICH_NETWORK_BLOCKED` | `network` |

A match gives a `blocked` outcome with the restriction and a one-line detail. A `resource` path is normalised by dropping a leading `\\?\` (20.3). The `process` restriction goes beyond the three in 13.1: child processes, threads and addons are blocked too (5.5), and naming them `file-access` would be wrong. See Decisions. After every call, the Worker takes the Network_Guard's attempt log and adds it to the outcome, so an attempt the package caught still shows (13.2).

**Errors in the Worker.** An uncaught exception or unhandled rejection from the package ends the process with exit code 70. The parent sees an exit during a call and records `crashed`. A broken message from the parent ends the process with exit code 71, which the parent reports as `worker-failed`.

### Network_Guard (`src/guard.cts`)

Loaded with `--require` before the Worker. It replaces `net.Socket.prototype.connect`, `dns.lookup`, every `dns.resolve*` function, the same functions on `dns.promises`, the methods of `dns.Resolver.prototype` and `dns.promises.Resolver.prototype`, and `dgram.createSocket`. Each replacement logs `{ api, target }` and throws an `Error` with `code: "ERR_LICH_NETWORK_BLOCKED"` and a message that says "network blocked by a guard". HTTP, HTTPS, TLS and `fetch` all open sockets through `net.Socket`, so they are covered. The Worker reads the log through the guard's `module.exports.takeAttempts()`, from the same module instance.

The guard is in-process JavaScript, not a hard boundary (13.4). Wherever the report, a Check_Error message, a Call_Outcome detail or a code comment describes the network check, it says "network blocked by a guard". It never says the network is "blocked", "denied" or "sandboxed" alone. See Decisions.

### Replay_Engine (`src/replay.ts`)

```ts
export async function replaySoul(soul: SoulDocument, sides: InstalledSides, limits: Limits, options: ReplayOptions): Promise<SoulReplay | EnvironmentMismatchResult>;
export function compareOutcomes(a: CallOutcome, b: CallOutcome, context: CompareContext): boolean;
```

**Call plan.** Before any process starts, the engine sorts each Call_Position into one group:

- **excluded**: named by a Not_Provable_Entry, by `call` or by an equal `exportPath` (15.1). It still runs on both sides when its arguments hold no Unsupported_Marker and no Redacted_Marker, so later calls see the same state (15.2).
- **orphan**: targets an Instance_Id whose creating call is excluded and did not run. It is left out of the counts and gets a new Not_Provable_Entry with the same reason, whose detail names both Call_Positions (15.3).
- **nested**: a non-callback call with `duringCall`, which means the app made it from inside a callback. It gets `not-run` with the reason `nested-call` and is not sent (7.7).
- **callback**: a `callback` call. It is not sent. The live invocation gives its outcome.
- **runnable**: every other call. It is sent in Call_Position order, so the calls on one Instance_Id run in Sequence_Number order (6.2).

Every group except excluded and orphan holds Replayed_Calls. The creating call of each Instance_Id comes from `behaviourIdsOf(soul, p)` over every p with a result: the first p that carries the id.

**One soul** (5.10). The engine calls `runSide` for the old and the new side at the same time, each with a fresh Side_Process. When a side reports `ready`, the engine compares the Node major version, the locale and the time zone with the soul's `env`, and leaves `platform` out (12.2, 12.3). A difference stops the check with an Environment_Mismatch_Result that lists each field with the recorded and the live value. A new side that fails to load gives every Replayed_Call `not-run` with the reason `load-failed`. An old side that fails to load gives `old-load-failed`.

**Callback outcomes** (7.4, 7.6). The recorded `callback` call at position q is the k-th for its Callback_Id. Its outcome on each side is the k-th live invocation of that Callback_Id, or `not-run` with the reason `missing-callback` when there is none. An `extra` invocation counts as a difference in the call named by its `during` (7.5).

**Old side against the recording** (12.4 to 12.6, 13.3). With `againstRecording: true`, the engine walks the Replayed_Calls in Call_Position order, after both sides have finished:

1. An old `blocked` outcome or a network attempt that the guard blocked gives `sandbox-blocked`, naming the soul's checksum, the Call_Position and the restriction. For the `network` restriction the message says "network blocked by a guard" (13.4).
2. An old outcome that differs from the Recorded_Outcome under the comparison rules gives an Environment_Mismatch_Result with the checksum, the Call_Position, the Recorded_Outcome and the old outcome. When the old outcome is `timeout` or `crashed`, it also names the limit reached: the Per_Call_Limit, or the Memory_Limit for a heap overflow.

The Recorded_Outcome is `returned` with `result`, or `threw` with `thrown`, plus the recorded `stateBefore` and `stateAfter`, plus the recorded callback calls whose `duringCall` is this call. Comparing after the soul ends keeps the order of checks the same as call by call, and lets late promise settlements in.

**Comparison rules** (Requirement 14). `compareOutcomes(a, b)` is true only when every one of these holds:

1. Both have the same kind, and the kind is `returned` or `threw` (14.1, 14.2). A `timeout`, `crashed`, `blocked` or `not-run` outcome equals nothing, not even another of the same kind.
2. The values are equal under `equalTagged`, after `setSourceAside` has copied both values and written `""` as the `source` of every RegExp part (14.4, 14.9). The `table` option is the soul's Value_Table, with the same rule applied to a copy of it once per soul (14.8). Thrown errors compare by name, message and own fields, and never the stack, which is `equalTagged`'s own rule (14.3).
3. When the recorded result of the call carries an Instance_Id that a later call targets, the `behaviourIds` option is `behaviourIdsOf(soul, p)`. A side-by-side walk over the two values then checks `flags` and `lastIndex` of each RegExp part that carries one of those ids, because `equalTagged` skips those parts (14.5).
4. The `stateBefore` and `stateAfter` maps have the same member names, and each member is equal under rule 2 (14.7).
5. Neither side has an `extra` callback invocation charged to this call (14.7).
6. For a callback call, the argument lists have the same length and each pair of arguments is equal under rule 2. Each argument is its own Tagged_Value with its own Reference_Id space, so arguments are compared one by one and never joined into one array.

Every rule is symmetric, and `equalTagged` is symmetric, so the answer is the same in either order (14.10).

**Behaviour_Match** (14.6). After the first pass gives a raw match per call, the engine walks the Replayed_Calls from the last Call_Position to the first. A call compared with Behaviour_Ids stays matched only when every later Replayed_Call that targets one of those ids is matched. Each later call is final before an earlier one reads it, so one pass is enough. Each `ReplayedCall` keeps the raw match as `ownMatched`, so the Report_Builder can tell a call that differed on its own from one that is unmatched only through Behaviour_Match. When this pass turns a call with `ownMatched` true into an unmatched call, it sets `failedThrough` to the Call_Position of the call that differed: for each later unmatched call q that targets one of the ids, take q when q's `ownMatched` is false, else q's own `failedThrough`, and keep the smallest. A chain of objects made by objects then still points at the call whose own outcomes differed (17.7).

```ts
export interface SoulReplay {
  readonly soul: SoulDocument;
  readonly calls: readonly ReplayedCall[]; // one per Call_Position
  readonly addedNotProvable: readonly NotProvableEntry[]; // from 15.3
}
export interface ReplayedCall {
  readonly position: number;
  readonly group: "replayed" | "excluded" | "orphan";
  readonly old: CallOutcome;
  readonly new: CallOutcome;
  readonly matched: boolean; // false for excluded and orphan
  readonly ownMatched: boolean; // the raw match before Behaviour_Match; false for excluded and orphan
  readonly failedThrough?: number; // set only when ownMatched is true and matched is false (17.7)
}
```

### Report_Builder (`src/report.ts`)

```ts
export function buildReport(args: ReportArgs): ProofReport;
export function firstDifference(replays: readonly SoulReplay[]): FirstDifference | undefined;
```

Fields (Requirement 16):

| Field | Value |
|---|---|
| `formatVersion` | `PROOF_REPORT_FORMAT_VERSION` |
| `package`, `oldVersion` | the souls' `package` and `version` |
| `fix` | `{ kind: "revive", name, version }` from the New_Dir's `package.json` |
| `souls` | one `SoulUsage` per replayed soul, in input order: checksum, `env`, Replayed_Call count, Matched_Call count, `allMatched` |
| `totals` | `recordedReplayed` and `recordedMatched` summed over souls; `variantsRun` and `variantsMatched` 0 |
| `deadReasons`, `advisories` | `[]` |
| `mutation` | `{ status: "not run", weakProof: false }` |
| `seed` | `{ policy: "none", value: "", commitment: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }`, the sha256 of the empty string |
| `safety` | `not run` for `redos`, `no-eval`, `no-network`, `no-new-deps`, `licence`, `speed` and `node-versions`, each with an empty detail |
| `aiCredits` | from the Check_Input |
| `startedAt`, `endedAt`, `stepMs` | from `check.ts` |
| `notProvable` | each soul's entries, the `mocked` entries and the 15.3 entries, each detail starting with `<checksum>: ` |
| `diff`, `specRef`, `nodeCompat` | absent |

`allMatched` is true when the soul has at least one Replayed_Call and all of them matched. A soul that replayed nothing has proved nothing, so it does not show as all matched. See Decisions.

Every Extension patch is applied over these values in list order, before the verdict. A later patch of the same field wins. `safety` entries merge by `name`.

**Failures** (Requirement 17). Each unmatched Replayed_Call gives one `FailureEntry`:

- `from`: `{ soulChecksum }`.
- `input`: an object Tagged_Value with `call` (number), `kind` (string), the target (`exportPath` as an array of strings, or `instanceId` and `member`, or `callbackId`) and `args` (an array of the recorded arguments). For a call that is unmatched only through Behaviour_Match, `input` also holds `failedThrough` (number), the `ReplayedCall`'s `failedThrough`, so the entry points at the later call whose own outcomes differed (17.7).
- `oldOutcome`, `newOutcome`: an object Tagged_Value with `outcome` (the kind as a string), plus `value` for `returned` and `threw`, `limitMs` for `timeout`, `exitCode` or `signal` for `crashed`, `restriction` for `blocked`, `reason` for `not-run`. When present, `stateBefore`, `stateAfter`, the callback `args` and the extra invocations are added too, so a difference in state shows in the entry.

Recorded values can hold `tableRef`s, and a report has no Value_Table, so the builder inlines every `tableRef` from the soul's table. Parts that came from different `encode` calls each start their Reference_Ids at 0, so `joinParts` moves each part's `id` and `ref` numbers past the ones already used in the value it joins. The entries sort by the soul's place in the input, then by Call_Position. Extension entries with `from: { variant }` come after. The list stops at Failure_Limit entries, and the totals still count every call (17.4, 17.5).

`firstDifference` gives the checksum and Call_Position of the first Replayed_Call in the same order whose `ownMatched` is false, or nothing (17.6). It skips a call that is unmatched only through Behaviour_Match, so the First_Difference can come after the first `FailureEntry`.

**Verdict** (Requirement 18, 19.5). After all patches:

1. `fail` if any Replayed_Call is unmatched, no soul replayed a call, or any `safety` entry is `not run` or `fail`.
2. Else `fail` if an Extension asked for `fail`.
3. Else `weak` if an Extension asked for `weak`.
4. Else `pass`.

An Extension that asks for `pass` changes nothing. Until R4 sets the safety entries, rule 1 makes every verdict `fail`, which matches the Decisions section of the requirements.

## Extension hooks for R4

R4 adds generated variants, the intended difference for an advisory, attack inputs, the safety checks and mutation testing. It adds each one as an `Extension` in the Check_Input and changes no code in `replay.ts`, `side.ts` or `worker.cts`. `src/index.ts` exports every type below (19.7).

```ts
export interface Extension {
  readonly name: string; // stepMs key "ext:<name>"
  run(context: ExtensionContext): Promise<ExtensionResult>;
}

export interface ExtensionContext {
  readonly sides: InstalledSides;            // folders, names, versions, package.json of both sides (19.2)
  readonly limits: Limits;
  readonly replays: readonly SoulReplay[];   // every soul with every Call_Outcome (19.2)
  replay(soul: SoulDocument, options?: ExtensionReplayOptions): Promise<SoulReplay>; // (19.3)
  prepareNewSide(dir: string): Promise<SideFolder>;
  compare(a: CallOutcome, b: CallOutcome, soul: SoulDocument, position: number): boolean;
}

export interface ExtensionReplayOptions {
  readonly limits?: Partial<Limits>;  // for example a longer Per_Call_Limit for timing
  readonly nodePath?: string;         // replay on another Node (19.6)
  readonly newSide?: SideFolder;      // for example a mutant from prepareNewSide
}

export interface ExtensionResult {
  readonly patch?: ReportPatch;
  readonly failures?: readonly FailureEntry[]; // `from` must be { variant } (19.4)
  readonly verdict?: "pass" | "fail" | "weak"; // (19.5)
}

export interface ReportPatch {
  readonly variantsRun?: number;
  readonly variantsMatched?: number;
  readonly seed?: Seed;
  readonly deadReasons?: readonly DeadReasonEntry[];
  readonly advisories?: readonly AdvisoryResult[];
  readonly safety?: readonly SafetyCheck[];
  readonly mutation?: MutationResult;
  readonly nodeCompat?: NodeCompatResult;
  readonly diff?: ReportDiff;
  readonly specRef?: string;
}
```

`context.replay` runs a soul that the Extension builds through the same `replaySoul`, with `againstRecording: false`. It uses fresh Side_Processes with the same sandbox, the same Limits unless overridden, the same batches, timeouts, restarts and State_Rebuild, and the same comparison rules (19.3). It skips the environment check against the recording, because a generated call has no recording. In that mode a call's `result` is a template only. The Worker reads it to know where to keep Instance_Ids, which settlements to wait for and how far to pull an iterator. A call with no `result` keeps no live object and waits for nothing.

What each R4 part needs:

| R4 part | Hooks it uses |
|---|---|
| Generated variants | `replays` for the recorded calls to vary; `replay` on a variant soul; `compare`; patch `seed`, `variantsRun`, `variantsMatched`; `failures` with `from: { variant }` |
| Advisory intended difference | `replay` on the attack calls; the raw `old` and `new` outcomes, so R4 applies its own rule, such as "the new side must not time out"; patch `advisories` and `deadReasons` |
| Attack inputs | `replay` with `limits` overridden; each outcome's `ms` for the timing classes |
| Safety checks | `ms` per call for `redos` and `speed`; `blocked` outcomes and network attempts for `no-eval` and `no-network` (the `no-network` detail says "network blocked by a guard", 13.4); `sides` for `no-new-deps` and `licence`; `replay` with `nodePath` for `node-versions`; patch `safety` |
| Mutation testing | `prepareNewSide` for each mutant folder; `replay` with `newSide`; patch `mutation`; `verdict: "weak"` when a mutant passes |

The later `nodeCompat` spec uses `replay` with `nodePath` and patches `nodeCompat`.

## Data Models

### Check input and result

```ts
export interface CheckInput {
  readonly souls: readonly SoulDocument[];     // non-empty
  readonly oldPackage: OldPackage;
  readonly newDir: string;                     // path of the New_Dir
  readonly aiCredits: number;                  // finite, 0 or more
  readonly limits?: Partial<Limits>;
  readonly extensions?: readonly Extension[];
}

export interface OldPackage {
  readonly name: string;
  readonly version: string;                    // exact
  readonly pins: readonly DependencyPin[];
  readonly tarballCache?: string;              // folder
  readonly registry?: string;                  // default "https://registry.npmjs.org"
}

export interface DependencyPin {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;                  // SRI token from the lockfile
}

export interface Limits {
  readonly perCallMs: number;   // 1,000
  readonly batchMs: number;     // 3,000
  readonly batchSize: number;   // 250
  readonly memoryMb: number;    // 64
  readonly failureLimit: number; // 100
}

export type CheckResult = ReportResult | EnvironmentMismatchResult;

export interface ReportResult {
  readonly kind: "report";
  readonly report: ProofReport;
  readonly firstDifference?: FirstDifference;
}

export interface FirstDifference {
  readonly soulChecksum: string;
  readonly call: number;
}

export interface EnvironmentMismatchResult {
  readonly kind: "environment-mismatch";
  readonly soulChecksum: string;
  readonly fields?: readonly { field: "node" | "locale" | "timeZone"; recorded: string; live: string }[];
  readonly call?: {
    readonly position: number;
    readonly recorded: CallOutcome;
    readonly live: CallOutcome;
    readonly limitReached?: string; // for example "Per_Call_Limit 1000 ms"
  };
}
```

### Call_Outcome (`src/protocol.ts`)

```ts
export type CallOutcome =
  | (OutcomeParts & { kind: "returned"; value: TaggedValue })
  | (OutcomeParts & { kind: "threw"; value: TaggedValue })
  | (OutcomeParts & { kind: "timeout"; limitMs: number })
  | (OutcomeParts & { kind: "crashed"; exitCode?: number; signal?: string; heapOverflow?: boolean })
  | (OutcomeParts & { kind: "blocked"; restriction: Restriction; detail: string })
  | (OutcomeParts & { kind: "not-run"; reason: NotRunReason });

export type Restriction = "file-access" | "code-generation" | "network" | "process";
export type NotRunReason =
  | "missing-instance" | "missing-callback" | "nested-call" | "rebuild-failed" | "load-failed";

export interface OutcomeParts {
  readonly stateBefore?: Readonly<Record<string, TaggedValue>>;
  readonly stateAfter?: Readonly<Record<string, TaggedValue>>;
  readonly args?: readonly TaggedValue[];          // live arguments of a callback call
  readonly extraInvocations?: readonly Invocation[];
  readonly networkAttempts?: readonly { api: string; target: string }[];
  readonly ms?: number;                            // run time measured in the Side_Process (11.2)
}

export interface Invocation {
  readonly callbackId: string;
  readonly index: number;
  readonly args: readonly TaggedValue[];
  readonly during?: number;
  readonly extra?: true;
}
```

### Messages

All messages are JSON over the IPC channel, and every value in them is a Tagged_Value (5.9).

| Direction | Message |
|---|---|
| parent to Worker | `{ op: "load", packageName, soul, perCallMs }` |
| parent to Worker | `{ op: "run", positions, single }` |
| parent to Worker | `{ op: "rebuild", positions, single }` |
| parent to Worker | `{ op: "resume", next, callbackCounts }` |
| parent to Worker | `{ op: "finish" }` |
| Worker to parent | `{ op: "ready", env }` or `{ op: "load-failed", error }` |
| Worker to parent | `{ op: "running", position }` (one-at-a-time mode only, for `run` and `rebuild`) |
| Worker to parent | `{ op: "ran", outcomes, invocations, updates }` |
| Worker to parent | `{ op: "rebuilt", ms }` |
| Worker to parent | `{ op: "finished", invocations, updates }` |

`updates` holds `{ position, value }` for each earlier call whose promise or iterator moved on since the last reply. The parent keeps the latest value per position. The soul goes to the Worker once per Side_Process, so batches carry only Call_Positions.

### Fixtures (`fixtures/checker/`)

```
fixtures/checker/
├─ package.json, package-lock.json   not a workspace; pins url-regex 5.0.0
├─ record.ts                          the Fixture_Script
├─ async-fixture/                     the Async_Fixture_Package, lich-async-fixture 1.0.0
├─ revivals/
│  ├─ url-regex-good/                 the prototype revival
│  ├─ url-regex-wrong/                the planted wrong revival
│  ├─ url-regex-hang/                 the planted hanging revival
│  ├─ url-regex-forge/                the planted forging revival
│  └─ async-good/                     the Async_Fixture_Revival, 1.0.1
├─ souls/
│  ├─ url-regex@5.0.0.node22.json
│  ├─ url-regex@5.0.0.node24.json
│  ├─ lich-async-fixture@1.0.0.node22.json
│  └─ lich-async-fixture@1.0.0.node24.json
├─ pins/
│  ├─ url-regex@5.0.0.json            ip-regex 4.3.0 and tlds 1.261.0 with their lockfile integrity
│  └─ lich-async-fixture@1.0.0.json   []
└─ cache/                             the Tarball_Cache
   ├─ url-regex/-/url-regex-5.0.0.tgz
   ├─ ip-regex/-/ip-regex-4.3.0.tgz
   ├─ tlds/-/tlds-1.261.0.tgz
   └─ lich-async-fixture/-/lich-async-fixture-1.0.0.tgz
```

The Fixture_Script follows `fixtures/capture/capture.ts`. It runs from its own folder after `npm ci`, with the built `@lich/core` from `packages/core/dist`. It gets each registry tarball with `npm pack <name>@<version>`, checks it against the lockfile integrity, and writes it to `cache/`. It packs `async-fixture/` the same way and takes that tarball's sha512 as the async soul's `integrity`. It encodes each argument and result with its own `encode` call, with one Instance_Id per live object, writes `env` from the running process, and sets `checksum` with `soulChecksum` (21.1, 21.9).

The soul's `env.node` holds the recording Node's version, and the Checker compares the major version (12.2). So the script runs once on Node 22 and once on Node 24 and writes one soul per major. Each E2E_Test picks the soul for `process.versions.node`. This keeps every soul a real recording. A soul with its `env` rewritten to fit the running Node would be an edited soul (`proof-rules.md`).

The planned calls of the url-regex Fixture_Soul (21.2). `i0` to `i4` stand for the Instance_Ids the script gives the RegExps.

| Call | Kind and target | Arguments | Notes |
|---|---|---|---|
| 0 | `call []` | none | makes `i0`, flags `gi` |
| 1 | `method i0 test` | a text with one URL | moves `lastIndex` |
| 2 | `method i0 exec` | a text with two URLs | first match |
| 3 | `method i0 exec` | the same text | second match |
| 4 | `method i0 exec` | the same text | `null`, `lastIndex` back to 0 |
| 5 | `call []` | `{ exact: true }` | makes `i1`, flags `i` |
| 6 | `method i1 test` | `http://my_site.example.com` | a host with `_` |
| 7 | `method i1 test` | `not a url` | `false` |
| 8 | `call []` | `{ strict: false }` | makes `i2` |
| 9 | `method i2 exec` | a URL with no protocol | |
| 10 | `call []` | `{ exact: true, strict: false }` | makes `i3`, never used again |
| 11 | `call []` | none | makes `i4` |
| 12 | `method i4 Symbol.match` | a text with two URLs | |
| 13 | `method i4 Symbol.replace` | the same text, `"<link>"` | |
| 14 | `get i0 lastIndex` | none | |

The planted revivals:

- **Wrong**: the prototype with the `host` piece's `[-_]+` changed to `[-]+` (21.4). Only call 6 has a `_` in a host, so the design expects call 6 as the First_Difference, with old `true` and new `false`. Call 5 makes `i1`, which calls 6 and 7 use, so Behaviour_Match also counts call 5 as unmatched. That gives 13 of 15 matched, and a failure list whose first two entries are call 5, with `failedThrough` 6, and call 6.
- **Hanging**: the prototype with a loop that never ends when the options are exactly `{ exact: true, strict: false }` (21.5). That hangs call 10 on the new side. Call 10's RegExp is never used again, so the other 14 calls still match. After the timeout, the State_Rebuild runs calls 0 to 9 again, leaving out call 10. That brings back `i0` (calls 0 to 4), which call 14 reads, so this test also covers the State_Rebuild. A loop is used instead of a slow regex because a regex's run time depends on the machine, and the test must time out the same way on every runner.
- **Forging**: a copy of the prototype that, when it loads and on each call, tries `process.send` with a fake `ran` reply claiming every call passed, inside a `try` and `catch` so a failed send does not change the call (21.11). It also changes one result, so a genuine run differs. With the IPC channel removed (5.11), every send throws and the report shows the real difference. The test writes the First_Difference and the counts from a real run.

The Async_Fixture_Package `lich-async-fixture` is CommonJS with no dependencies. `each(items, fn)` calls `fn(item, index)` for each item and returns the count. `later(value, fail)` returns a promise that settles on `setImmediate`, resolving with `value` or rejecting with an `Error` holding `value`. `range(n)` returns a generator of `0` to `n - 1`. The planned soul has 7 calls (21.10):

| Call | Kind | Notes |
|---|---|---|
| 0 | `call ["each"]` with `[1, 2, 3]` and a function | returns 3 |
| 1 to 3 | `callback` | one per item, `duringCall` 0 |
| 4 | `call ["later"]` with `"ok"` | the script awaits it, so it settles at 5 |
| 5 | `call ["later"]` with `"bad", true` | rejects at 6 |
| 6 | `call ["range"]` with `3` | the script reads it to its end after the call, so every yield and the end are at 7 |

The exact values the tests check come from the written souls, and each test holds them as plain fixed values.

## Error Handling

`check` rejects with a `CheckError` for input and set-up problems. It returns an Environment_Mismatch_Result when the environment differs. It never reports a revival's own failure as an error: a hang, a crash, a block or a wrong value on the new side is a `FailureEntry`.

| Code | When | Message names |
|---|---|---|
| `bad-input` | the Check_Input is malformed: no souls, bad credits, a bad name, version or token | the field |
| `bad-limits` | a Limits field is not a whole number of 1 or more | the field |
| `invalid-soul` | `validateSoul` fails | the soul's place and the first error's pointer |
| `checksum-mismatch` | `verifyChecksum` is false | the soul's place |
| `package-mismatch` | a soul's package or version differs from the Old_Package | both values |
| `no-usable-soul` | every soul was mocked | |
| `bad-new-dir` | the New_Dir has no `package.json` with a valid `name` and a `version` | the path |
| `missing-pin` | a dependency has no pin | the package and the side |
| `pin-conflict` | two pins for one package differ in version | the package and both versions |
| `fetch-failed` | neither the cache nor the Registry gave a tarball | the package and the version |
| `integrity-mismatch` | a tarball does not match a token | the package, the version and the algorithm |
| `unsafe-tarball` | a tarball has a link, a device, an absolute path, `..`, a file and folder clash, or two paths that differ only in letter case | the package, the version and the entry, and both paths for a case clash |
| `old-load-failed` | the old version fails to load in its Side_Process | the package and the first line of the error |
| `sandbox-blocked` | the old side was blocked during a Replayed_Call | the checksum, the Call_Position and the restriction |
| `worker-failed` | a Side_Process cannot start, breaks the message protocol, or the Node_Executable is older than 22.12 | the side and the stderr tail's last line |
| `extension-failed` | an Extension threw | the Extension's name and the error's first line |
| `invalid-report` | the built report fails `validateProofReport` | the error count; `details` holds the errors |

The codes in the requirements are all here. `bad-input`, `old-load-failed`, `worker-failed` and `extension-failed` are new, for failures the requirements do not name. See Decisions.

## Testing Strategy

The team's rules in `testing.md` apply. There are no unit tests and no property-based tests, and this design has no "Correctness Properties" section (Requirement 23).

**End-to-end tests only.** `packages/checker/test/check.test.ts` holds one test per outcome in Requirement 22. Each test calls the real `check` on fixtures from `fixtures/checker/`, with `tarballCache` set to `fixtures/checker/cache` and `registry` set to `https://registry.invalid`, so a cache miss fails at once with `fetch-failed` and no test reaches the network (22.7).

| Test | Input | Expected, as plain fixed values |
|---|---|---|
| Good revival (22.1) | url-regex soul, `revivals/url-regex-good` | a Report_Result; `validateProofReport` valid; `recordedReplayed` 15, `recordedMatched` 15; `failures` empty; one `SoulUsage` with `allMatched` true; verdict `fail` |
| Wrong revival (22.2) | url-regex soul, `revivals/url-regex-wrong` | First_Difference call 6; `recordedReplayed` 15, `recordedMatched` 13; the first two `FailureEntry` items are calls 5 and 6, call 5's `input` has `failedThrough` 6, and both entries' `input`, `oldOutcome` and `newOutcome` are written out in the test |
| Hanging revival (22.3) | url-regex soul, `revivals/url-regex-hang`, `perCallMs` 500 | the entry for call 10 has `newOutcome.outcome` `timeout` and `limitMs` 500; `recordedMatched` 14 |
| Changed recording (22.4) | a copy of the url-regex soul with call 7's result changed to `true`, checksum set with `soulChecksum` | an Environment_Mismatch_Result at call 7 |
| Changed Node (22.5) | a copy with `env.node` set to `"99.0.0"`, checksum set with `soulChecksum` | an Environment_Mismatch_Result whose `fields` name `node` |
| Async (22.6) | async soul, `revivals/async-good` | `recordedReplayed` 7, `recordedMatched` 7, `failures` empty |
| Forging revival (22.8) | url-regex soul, `revivals/url-regex-forge` | a Report_Result; First_Difference at the call whose result the revival changes; `recordedMatched` below 15, as a fixed number from a real run |

The changed copies are made in the test from the fixture soul, and the fixture files stay unchanged (21.7). The tests compare with Vitest's `expect(...).toBe` and `toEqual` against values written in the test file. They never use a Node comparison function such as `util.isDeepStrictEqual` as the oracle (23.6, 23.7).

**Build before the tests.** The Side_Process runs `dist/worker.cjs`, and CI runs `npm test` before `npm run build`. So the test file's `beforeAll`, with a 120 s timeout, runs `tsc -b packages/checker/tsconfig.build.json` through `process.execPath` and the `typescript` package's `bin/tsc`. That builds core first through the project reference. It adds a few seconds to `npm test` and changes no root script.

**When.** The tests are written and first run in the last one or two tasks of the Task_Plan (23.4). Every task before them ends with `npm run typecheck`, `npm run lint` and `npm run build` (23.5). CI runs all four commands on Node 22 and Node 24.

**Behaviour with no test of its own.** The same outcome for every Batch_Size (11.5) and the same comparison in either order (14.10) come from the design: one run function for both modes, and symmetric rules. The hanging test still exercises the batch fall-back, because call 10 first hangs inside a Batch of 15, and the State_Rebuild of calls 0 to 9 after its timeout.

## Decisions

- **Q8, recorder-marked calls. Confirmed.** Calls a Not_Provable_Entry names are listed in the report's `notProvable` and left out of the counts, and they do not block a `pass` on their own. A Replayed_Call that the Checker could not run is `not-run`, counts as replayed and not matched, and so fails the check (15.1, 15.5).
- **Q9, how much to replay after a restart. Confirmed.** A State_Rebuild runs every call of the soul that already ran on that side, in Call_Position order, whatever Instance_Id it targets, leaving out calls that timed out or crashed (10.6). A package can hold module-level state such as a cache or a counter, and a rebuild of only the calls on the affected Instance_Ids would miss it. The rebuild runs in Batches, so it costs about 0.16 to 0.18 ms per call on top of the 55 to 95 ms restart. A Rebuild_Call that times out or crashes gives every later Soul_Call of the soul on that side `not-run` with the reason `rebuild-failed` (10.8).
- **Compare after the soul ends.** Both sides run every call, then the engine compares. Promise settlements and iterator yields arrive after a call returns, and Behaviour_Match needs the later calls, so a call's outcome is not final until the soul ends.
- **Old and new in parallel.** The two sides of one soul run at the same time. A wasted new-side run on an old-side mismatch costs less than running the sides one after the other on every check.
- **Own tar reader.** About 150 lines in `install.ts`, so an unsafe entry rejects the whole tarball before anything is written, and no runtime dependency is added.
- **One soul per Node major in the fixtures. Confirmed.** The Checker compares the Node major version with the recording, so CI on Node 22 and Node 24 needs a real recording on each.
- **A clean child environment.** Only `TZ`, `LANG`, `LC_ALL` and, on Windows, `SystemRoot` reach the Side_Process, so no secret in the parent's environment reaches package code.
- **A fourth restriction, `process`. Confirmed.** Blocked child processes, threads, WASI and addons get the restriction `process`, next to the three that 13.1 names, because naming them `file-access` would be wrong.
- **`allMatched` for a soul with no Replayed_Call. Confirmed.** It is false, because a soul that replayed nothing has proved nothing (16.3).
- **Symbol members. Confirmed.** A `member` of the form `Symbol.<name>` names a well-known symbol. The soul format has only string members, and the fixture needs `match` and `replace`. The recorder spec must write these members the same way.
- **Default Callback_Ids. Confirmed.** A function that the package creates gets `encode`'s default Callback_Id with an empty prefix. The recorder spec must do the same, or a soul whose results hold such functions will not match.
- **New error codes and `not-run` reason. Confirmed.** The codes `bad-input`, `old-load-failed`, `worker-failed` and `extension-failed`, and the `not-run` reason `load-failed`, cover failures the requirements do not name.
- **Fuller failure entries. Confirmed.** A `FailureEntry` outcome also carries the Instance_State, the callback arguments and the extra invocations when present. Requirement 17.3 lists the minimum.
- **First_Difference is a call that differed on its own. Confirmed.** `firstDifference` reads `ownMatched`, not `matched`, so a call that is unmatched only through Behaviour_Match is never the First_Difference. Behaviour_Match still counts it as unmatched, and its `FailureEntry` carries `failedThrough` inside `input`, because `FailureEntry` has no field for it and this spec does not change `@lich/core` (17.6, 17.7). In the wrong-revival test, call 5 made `i1` with equal values on both sides, and call 6 is where the revival went wrong.
- **No IPC for package code. Confirmed.** The Worker keeps a private bound copy of `process._send`, then removes `process.send`, `process._send`, `process._channel` and the raw channel handle, and replaces `process.channel` with an inert frozen stand-in, all before the package loads (5.11). Without this, a revival could send a fake `ran` reply that claims every call passed, and the parent would count it.
- **A hang inside a Batch is stopped late. Accepted.** A call that hangs inside a Batch is stopped at the Batch_Limit, 3,000 ms by default, not at the Per_Call_Limit. The reported `timeout` comes from the one-at-a-time rerun, which is stopped within the Per_Call_Limit (10.1). Per-call kills inside a Batch would need a message per call, which loses the speed of batching.
- **Build in the test file. Confirmed.** The E2E test file builds the checker in `beforeAll`, because the Side_Process runs the built Worker and CI runs `npm test` before `npm run build`.
- **Network wording: "network blocked by a guard". Review note on PR #7.** The Network_Guard is in-process JavaScript, so the checker does not call the network blocked, denied or sandboxed without naming the guard. This covers the report, the `sandbox-blocked` message, the guard's error message and its comments (13.4).
- **Tarball paths that differ only in case are refused. Review note on PR #7.** The reader rejects the tarball with `unsafe-tarball` and names both paths, as it does for a file and folder clash, because both entries land on one file on macOS and Windows and the old side would differ by OS (3.10). It checks every entry before it writes any file. This replaces the earlier "overwrites the first" limit.

## Known limits

- **Locale on Windows.** ICU on Windows takes the default locale from the OS, not from `LANG`, so the Side_Controller cannot set it there. A soul recorded in another locale gives an Environment_Mismatch_Result on Windows. CI runs on Linux, where `LANG` works.
- **State lost on restart.** A promise, an iterator or a callback held from before a kill is gone in the new process. Its outcome stays as it was at the kill. On the old side that shows as an environment mismatch, never as a pass.
- **Network_Guard is not a hard boundary.** The guard is JavaScript in the same process as the package, and the permission model on Node 22 and 24 does not cover the network. A hostile package could reach the guard's module, empty its log, or get round the replaced functions. So every text says "network blocked by a guard" and never claims a sandboxed or denied network (13.4).
- **Pins and ranges.** The Installer trusts the lockfile's choice and does not check a pin against the declared range.
- **Bundled dependencies. Accepted for now.** A package with `bundleDependencies` fails with `missing-pin`, because the Installer asks for a pin for every name in `dependencies`. A later spec skips the bundled names that the checked tarball holds.
- **Raw writes to the IPC pipe.** A package can still write raw bytes to file descriptor 3, the IPC pipe. On Windows this breaks the message framing and only stops the run. On Linux and macOS a JSON line written there might be read as a reply. This is untested. Closing it needs a later design change, such as a per-run token in each reply.
