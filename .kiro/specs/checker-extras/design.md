# Design Document

## Overview

Each new step is an Extension (`packages/checker/src/protocol.ts`). `check()` already runs Extensions in order after the main replay, times each as `stepMs["ext:<name>"]` and passes the results to `buildReport`. `applyPatches` merges `safety` entries by name over the seven default `not run` entries, and `verdictOf` gives `fail` while any is `not run` or `fail`. `report.ts` and `check.ts` do not change.

## Architecture

`lich-cli check` calls `check()` with `extensionsFor({ attacks, nextNode })`. Each Extension reads `context.replays` or runs souls through `context.replay`, which starts fresh Side_Processes.

## Components and Interfaces

### Reply token (`side.ts`, `worker.cts`)

`SideRunner.#fork` makes the token with `randomBytes(32).toString("hex")`, passes it to `childEnv(soul, token)` as `LICH_REPLY_TOKEN`, and gives it to the `SideProcess` constructor.

The Worker's `start()` reads and deletes `LICH_REPLY_TOKEN` before it loads core and before `closeChannelToPackage`. The package loads later, on the `load` message. With no token the Worker calls `die(71, ...)`. `send()` writes `{ ...message, t: token }`, and the token lives only in the Worker's closure. The permission model's read list leaves out `/proc`.

The `SideProcess` listener checks the token before any reader runs. A reply that is not an object or has a missing or wrong `t` is dropped, `forged` is set and the child gets `SIGKILL`. The `exit` event with code `null` takes the existing paths:

- In a Batch, each call is sent again alone. A call forged again ends `crashed`, and `crashed` is never a Matched_Call.
- During `finish`, the outcomes stay as they were.
- Before `ready`, `#startProcess` returns `load-failed` with the error "a reply without the Reply_Token" in place of the `worker-failed` throw, so every call of that side is `not-run`.

The `protocol.ts` message types do not change, because `t` is added and checked in transport only.

### RegExp collector (`protocol.ts`, `replay.ts`, `side.ts`, `worker.cts`)

The Worker loads the package itself after the `load` message, so it can swap the global `RegExp` before any package code runs.

- `ExtensionReplayOptions` and `ReplayOptions` gain `collectRegExps?: boolean`. `extensionContext.replay` already spreads options into `replaySoul`.
- `replay.ts` sets the flag on the New_Side's `SideOptions` only, and `side.ts` sends it as `LoadMessage.collectRegExps?: boolean`.
- With the flag set, the Worker replaces `globalThis.RegExp` with a `Proxy` of the original with `construct` and `apply` traps. Each trap records `{ source, flags }`, deduplicated and capped at 1,000, then calls `Reflect.construct` or `Reflect.apply`. A proxy forwards `prototype`, so `instanceof` and subclassing still work.
- `RanMessage` and `FinishedMessage` gain `regexps?: readonly RegExpSource[]` with the entries new since the last reply. `SideRunner` collects them across restarts, and `SoulReplay` gains `newRegExps?: readonly RegExpSource[]`.

```ts
export interface RegExpSource { readonly source: string; readonly flags: string }
```

Literals never pass through the constructor, so the static scan covers them.

### Core_Bundle (`packages/cli/tsup.config.ts`, `side.ts`)

`onSuccess` runs a second tsup `build()`: entry `{ core: "../core/src/index.ts" }`, format `cjs`, `outExtension` `.cjs`, `noExternal: [/.*/]`, the `@lich/source` condition and `clean: false`. It writes `dist/core.cjs` next to `worker.cjs` and `guard.cjs`.

`findSharedReads` returns `join(dirname(workerFile), "core.cjs")` as `corePath`, with `folders: [dist]`, when that file exists. TypeBox is inside the bundle, so no other folder is granted. Otherwise it uses today's workspace lookup.

### Extension factory (`src/safety/index.ts`)

```ts
export type AttackMap = Readonly<Record<string, readonly string[]>>;
export interface ExtrasOptions { readonly attacks?: AttackMap; readonly nextNode?: string }
export function extensionsFor(options: ExtrasOptions): Extension[];
```

`extensionsFor` returns `redos`, `no-eval`, `no-network`, `no-new-deps`, `licence`, `speed`, `node-versions` and `advisories`, in that order. `safetyExtension(name, run)` wraps each Safety_Check and races `run` against the Safety_Limit, 20 times the Batch_Limit (60 s by default). On a throw or the deadline it returns `{ patch: { safety: [{ name, status: "fail", detail }] } }`, naming the cause. Each check returns one entry, so the report holds exactly seven. `src/index.ts` exports `extensionsFor`, `AttackMap`, `ExtrasOptions` and `RegExpSource`.

### Shared helpers

- `src/safety/source.ts`: `packageDir(side: SideFolder): string` gives `<folder>/node_modules/<name>`. `ownFiles(dir): Promise<string[]>` walks `.js`, `.cjs` and `.mjs` files, skips `node_modules` and follows no links. `codeOnly(text): string` blanks comments and keeps line breaks and strings, using a small state machine over quotes, templates and comments.
- `src/safety/regex-shape.ts`: `nestedRepeat(source): { flagged: boolean; sample?: string }` tokenises the source, skips escapes and character classes, and keeps a stack of groups. A group holding an unbounded repeat (`*`, `+` or `{n,}`) that is itself followed by an unbounded quantifier is flagged. `sample` is the first character the inner repeat matches. `literalsIn(code): RegExpSource[]` finds `/.../flags` literals after `( , = : [ ! & | ? { } ;` or `return`, and string arguments of `RegExp(...)` and `new RegExp(...)`.
- `src/safety/probe.ts`: `probe(re: RegExpSource, input: string, limitMs: number): Promise<"done" | "timeout">` spawns `process.execPath` with `--max-old-space-size=64 -e <script>` and writes `{ source, flags, input }` to stdin. The script compiles the expression, prints `r`, runs `test` and prints `d`. The Per_Call_Limit starts at `r`, start-up is bound by 10 s, and the process is killed at the limit.

### Safety checks (`src/safety/*.ts`)

Each file exports `run(context, options): Promise<SafetyCheck>`.

- **`redos.ts`**: collects literals from the New_Side's Own_Files and runs one `context.replay(soul, { collectRegExps: true })` per soul. If that throws or the New_Side does not load, it compiles the literals and `RegExp` string arguments from source instead. It drops sources that do not compile and keeps unique `{ source, flags }`. The pumped inputs for a flagged expression are every Attack_Input, plus `sample.repeat(40) + "\u0000"` when there is a sample. A `timeout` gives `fail`, naming the expression cut to 80 characters. Otherwise the detail is "N expressions checked, M flagged, none hung".
- **`no-eval.ts`**: runs `codeOnly` on each Own_File and looks for `\beval\s*\(`, `\bnew\s+Function\s*\(`, `(?<![\w.$])Function\s*\(`, `require\(\s*["'](node:)?vm["']\s*\)`, `import(\s*\(|.*\bfrom)\s*["'](node:)?vm["']` and `\bset(Timeout|Interval)\s*\(\s*["'\x60]`. The detail of a hit is `file:line`.
- **`no-network.ts`**: reads `networkAttempts` from each `ReplayedCall.new` in `context.replays`. A `fail` names the first attempt's API and target. A `pass` says "the in-process Network_Guard saw no network attempt during replay".
- **`no-new-deps.ts`**: compares the key sets of `dependencies`, `optionalDependencies` and `peerDependencies` in `sides.new.packageJson` and `sides.old.packageJson`. It also fails when `sides.new.packageJson.scripts` has `preinstall`, `install` or `postinstall`, whatever the Old_Side has, because a revival is published from CI with a token and must not run a lifecycle script on install. The detail names the script, for example "postinstall script present".
- **`licence.ts`**: checks `license` for strict equality, and looks in `packageDir(sides.new)` for a top-level file matching `/^licen[cs]e(\..+)?$/i`.
- **`speed.ts`**: sums `ms` over the `replayed` calls of `context.replays`, skipping a call whose `old.kind` is `timeout`. A New_Side timeout counts as its `limitMs` and a missing `ms` as 0. It passes when `newTotal <= oldTotal * 1.5 || newTotal < 50`.
- **`node-versions.ts`**: with no `nextNode`, the detail is "pass --next-node to replay on the next Node version". Otherwise it reads the version with `execFile(nextNode, ["--version"])` under a 10 s limit, runs `context.replay(soul, { nodePath: nextNode })` per soul, and counts `replayed` and `matched`. A `fail` names "soul <first 12 hex> call N". It also patches `nodeCompat` with `currentNode: process.versions.node`, the current counts from `context.replays` and the next counts.

### Advisory_Extension (`src/attack.ts`)

```ts
export function advisoryExtension(attacks: AttackMap | undefined): Extension; // name "advisories"
export function pumpInputs(input: string): readonly [string, string, string];
export function growthOf(ms: readonly [number, number, number], newTimedOut: boolean): GrowthClass;
```

- **Pump_Lengths.** `pumpInputs` finds the longest run of one repeated unit of 1 to 4 characters with at least 12 repeats. That unit is the pumped segment and `n` is its repeat count. With no such run, the segment is the input's last character and `n` is the input's length. With `d = max(1, round(n / 10))`, the three strings are the input itself, then the input with `d` and `2d` more repeats of the segment added at the end of the run. The prefix and suffix stay the same.
- **Attack_Calls.** For each Attack_Input and Pump_Length, the extension builds one soul: all the original calls, then a copy of each Soul_Call whose first string argument (inline, or a `tableRef` to a string) is replaced by the pumped string. It runs through `context.replay` with the default Per_Call_Limit, so each Attack_Input costs 3 replays.
- **Durations.** A duration is the call's `ms`. A timeout, or a `not-run` after one, counts as the Per_Call_Limit.
- **Growth.** `growthOf` applies these rules in order to one side's three durations and its two Step_Ratios:
  1. A New_Side timeout gives `exponential`.
  2. All three durations under the 5 ms Noise_Floor, or no duration longer than the one before, gives `none`.
  3. Both Step_Ratios at least 1.8 gives `exponential`.
  4. Anything else gives `polynomial`.

  With steps of n/10, a quadratic gives ratios near 1.21 and a cubic near 1.33, so both are `polynomial`. Exponential time multiplies by a fixed factor for each added repeat, so each Step_Ratio is that factor to the power `d`: a factor of 2 gives 2 at `d = 1` and 1,024 at `d = 10`. An Old_Side timeout counts as the limit, and `advisoryExtension` sets the Old_Side to `exponential` for that input.
- **Per input.** Each side's Growth_Class is the worst across its Attack_Calls, and its duration is the largest at the largest Pump_Length. An input is safe when every New_Side Attack_Call is `returned` or `threw` within the limit and the New_Side growth is not `exponential`.
- **Entry.** `{ advisoryId, attackInputsRun, attackInputsSafe, status, slowInput: true, timingTolerance: 1.5, attackTimings }`, with each input as `{ t: "string", v: input }`. An id with an empty list gets `not run` and counts of 0. One unsafe input gives `fail` and `verdict: "fail"`.
- **Not guarded.** A throw here stays an `extension-failed` CheckError, as today.

### CLI (`packages/cli/src/commands/check.ts`, new `packages/cli/src/check-inputs.ts`)

```ts
export function readPins(file: string): DependencyPin[];            // usage error naming --pins
export function readAttacks(file: string): AttackMap;               // usage error naming --attack
export function nextNodePath(path: string): Promise<string>;        // usage error naming --next-node
```

- **Pins.** With `--pins`, the old version is `souls[0].version` and `readLockfile` is skipped. If souls disagree, the checker's `package-mismatch` reports it.
- **Next Node.** `nextNodePath` runs `<path> --version` with a 10 s limit. It rejects a path that does not run, output that is not `vX.Y.Z`, or the current major version.
- **Extensions.** Every check passes `extensions: extensionsFor({ attacks, nextNode })`.
- **Output.** The existing note becomes ` (not run: <names>)` when an entry is `not run`. Each advisory prints one line per timing: `<id> attack input <i> (<length> chars): old <oldMs> ms, new <newMs> ms`.
- **Exit code.** The rule stays as it is.

## Data Models

There is no new `@lich/core` format. The Attack_File has the shape of `badInputs` in `soul-spec`, and the Pins_File the shape of `fixtures/checker/pins/*.json`.

New fixtures:

- `fixtures/checker/attacks/url-regex@5.0.0.json` holds `{ "GHSA-v4rh-8p82-6h5w": ["<input>"] }`. The fixture task confirms by running that the input times out on 5.0.0 and returns in under 5 ms on `url-regex-good`.
- `fixtures/checker/revivals/url-regex-eval` is `url-regex-good` plus an unused `const run = (s) => eval(s);`.
- `fixtures/checker/revivals/url-regex-new-dep` is `url-regex-good` plus an `optionalDependencies` entry.
- `fixtures/checker/revivals/url-regex-old` is the url-regex 5.0.0 code with version `5.0.1`.
- `url-regex-forge/index.js` also writes `JSON.stringify(forgedRan) + "\n"` with `fs.writeSync(3, ...)` on call 10. The permission model does not path-check writes to an open fd.

## Error Handling

A Safety_Check that throws (including a probe or Next_Node that does not start) or runs past the Safety_Limit gives a `fail` entry naming the cause. A bad flag file is a `CliError` with `EXIT.usage`.

## Testing Strategy

All tests are end-to-end with plain fixed expected values. There are no unit or property tests.

New tests go into the two existing files. `packages/checker/test/check.test.ts` covers Requirements 15.2 to 15.7 and 15.9. It runs offline with the Tarball_Cache and `registry: "http://registry.invalid"`, and reads the Next_Node from `LICH_NEXT_NODE`. When that is unset, a test that needs it fails under `CI` and is skipped locally with a message.

`packages/cli/test/check.test.ts` covers 15.8. After the build it runs `npm pack`, `npm install --offline <tgz>` in a `mkdtemp` folder, and the installed bin with all six flags. Between milestones, each task ends with typecheck, lint and build.

## File ownership by task

| Task | Files |
|---|---|
| Worker and Side_Controller | `src/side.ts`, `src/worker.cts`, `src/protocol.ts`, `src/replay.ts` |
| Safety checks and advisories | `src/safety/*.ts` (new), `src/attack.ts` (new), `src/index.ts` |
| Core_Bundle | `packages/cli/tsup.config.ts` |
| CLI flags and output | `packages/cli/src/commands/check.ts`, `packages/cli/src/check-inputs.ts` (new) |
| Fixtures | `fixtures/checker/revivals/url-regex-{eval,new-dep,old}/`, `url-regex-forge/index.js`, `fixtures/checker/attacks/` |
| End-to-end tests | `packages/checker/test/check.test.ts`, `packages/cli/test/check.test.ts` (new tests and the two assertions in the Stop category), `.github/workflows/ci.yml` |

## Decisions

1. Variants and mutation stay at their defaults, because no verdict rule blocks `pass` on them.
2. Attack inputs come only from the Attack_File, so the checker never makes inputs up.
3. Growth uses pumped lengths n, n + d and n + 2d with d = max(1, round(n / 10)), because equal steps of n made a quadratic rise 4 times then 2.25 times and fail a good fix.
4. The noise rule comes before the 1.8 rule, so 0.1, 0.2 and 0.4 ms count as noise.
5. `timingTolerance` is the constant 1.5, the same factor `speed` uses, because core needs a value on slow-input advisories.
6. `speed` leaves out Old_Side timeouts and has a 50 ms floor, because timeouts skew the totals and tiny totals are noise.
7. `redos` reads literals from source and wraps `RegExp` in the Worker, because url-regex builds its expressions from strings at run time.
8. `redos` fails only on a probe timeout, because the good revival still has a safe nested repeat.
9. Static scans read Own_Files only, because dependencies are pinned and the same on both sides.
10. `no-network` claims only what the in-process guard saw, because the guard is not a hard boundary.
11. A bad Reply_Token takes the existing crash path, so a forged reply can lose calls but never gain a match.
12. A forged reply before `ready` gives `load-failed`, so the report blames the revival and the check does not abort.
13. `core.cjs` sits next to `worker.cjs` with the workspace lookup as fallback, because an npm install has no `@lich/core` and the repo has no bundle.
14. The forge writes on call 10 only, because that call already differs and the other 14 still match.
15. `url-regex-new-dep` uses `optionalDependencies`, because the Installer refuses an unpinned `dependencies` entry before the check runs.
16. Only Safety_Checks get the Safety_Limit guard, because Requirement 2.6 covers only them and AdvisoryResult has no detail field.
17. The CLI exit code rule stays as it is, because no requirement asks for a change.

## Risks

- `fs.writeSync(3)` on the Windows named pipe is untested. CI runs the forge test on Linux.
- A malformed line on fd 3 could make Node's JSON channel throw in the parent. The fixture writes a well-formed line.
- `literalsIn` is a heuristic and can miss a literal. The Worker wrap covers expressions built at run time.

## Stop category

These need the owner's confirmation, because the proof rules forbid editing checker tests to make a check pass:

- Two assertions change on purpose. The forge test in `packages/checker/test/check.test.ts` now expects `crashed` for call 10's new outcome. The good-revival test in `packages/cli/test/check.test.ts` now expects the `(not run: node-versions)` wording.
- `.github/workflows/ci.yml`, a shared file, must install the other Node major and set `LICH_NEXT_NODE` for Requirement 15.2.
