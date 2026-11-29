# Implementation Plan: checker-extras

## Overview

The work hardens the Worker and Side_Controller, adds the seven Safety_Checks and the Advisory_Extension as Extensions, adds the `lich-cli check` flags and output, then fixtures and end-to-end tests. `report.ts` and `check.ts` in `packages/checker` do not change, and nothing in `packages/core` changes.

Rules for every task:

- No unit tests and no property tests. Tests are end-to-end only, in task 6, with plain fixed expected values. Never use `util.isDeepStrictEqual` or any other Node comparison function as the oracle.
- Each task before task 6 ends with the root scripts `npm run typecheck`, `npm run lint` and `npm run build`, all passing.
- Never edit souls, recorded fixtures, the checker or its tests to make a check pass. The only edits to existing tests are the two assertions in tasks 6.1 and 6.2.
- No new npm dependency. No AI in any step.
- British English, no em dashes, in code comments and messages.

## Tasks

- [ ] 1. Close the fd 3 forge and extend the Worker
  - Owns `packages/checker/src/side.ts`, `src/worker.cts`, `src/protocol.ts` and `src/replay.ts`. Sub-tasks run in order.
  - [ ] 1.1 Add the Reply_Token to every reply
    - In `SideRunner.#fork`, make the token with `randomBytes(32).toString("hex")`, fresh for each Side_Process start. Pass it to `childEnv(soul, token)` as `LICH_REPLY_TOKEN` and give it to the `SideProcess` constructor.
    - In the Worker's `start()`, read and delete `LICH_REPLY_TOKEN` before core loads and before `closeChannelToPackage`. With no token, call `die(71, ...)`. `send()` writes `{ ...message, t: token }`, and the token lives only in the Worker's closure. Leave `/proc` out of the permission model's read list.
    - In the `SideProcess` listener, check the token before any reader runs. A reply that is not an object, or has a missing or wrong `t`, is dropped, `forged` is set and the child gets `SIGKILL`.
    - The `exit` event with code `null` takes the existing crash paths. In a Batch, each call is sent again alone, and a call forged again ends `crashed`, which is never a Matched_Call. During `finish`, outcomes stay as they were. Before `ready`, `#startProcess` returns `load-failed` with the error "a reply without the Reply_Token" in place of the `worker-failed` throw, so every call of that side is `not-run`.
    - The `protocol.ts` message types do not change for this: `t` is added and checked in transport only.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [ ] 1.2 Add the RegExp collector
    - Add `export interface RegExpSource { readonly source: string; readonly flags: string }` to `protocol.ts`.
    - `ExtensionReplayOptions` and `ReplayOptions` gain `collectRegExps?: boolean`. `replay.ts` sets it on the New_Side's `SideOptions` only. `side.ts` sends it as `LoadMessage.collectRegExps?: boolean`.
    - With the flag set, the Worker replaces `globalThis.RegExp` with a `Proxy` of the original, with `construct` and `apply` traps, before the package loads on the `load` message. Each trap records `{ source, flags }`, deduplicated and capped at 1,000 entries, then calls `Reflect.construct` or `Reflect.apply`.
    - `RanMessage` and `FinishedMessage` gain `regexps?: readonly RegExpSource[]` holding the entries new since the last reply. `SideRunner` collects them across restarts, and `SoulReplay` gains `newRegExps?: readonly RegExpSource[]`.
    - _Requirements: 3.2_
  - [ ] 1.3 Find the Core_Bundle next to the Worker
    - In `findSharedReads`, when `join(dirname(workerFile), "core.cjs")` exists, return it as `corePath` with `folders: [dist]`. Otherwise keep today's workspace lookup.
    - End with the root typecheck, lint and build.
    - _Requirements: 13.2, 13.3_

- [ ] 2. Add the Safety_Set and the Advisory_Extension
  - Owns `packages/checker/src/safety/*.ts` (new), `src/attack.ts` (new) and `src/index.ts`. Needs task 1.2 for `RegExpSource` and `collectRegExps`.
  - [ ] 2.1 Write the shared helpers
    - `src/safety/source.ts`: `packageDir(side: SideFolder): string` gives `<folder>/node_modules/<name>`. `ownFiles(dir): Promise<string[]>` walks `.js`, `.cjs` and `.mjs` files, skips every `node_modules` folder and follows no links. `codeOnly(text): string` blanks comments and keeps line breaks and strings, with a small state machine over quotes, templates and comments.
    - `src/safety/regex-shape.ts`: `nestedRepeat(source): { flagged: boolean; sample?: string }` tokenises the source, skips escapes and character classes, and keeps a stack of groups. A group that holds an unbounded repeat (`*`, `+` or `{n,}`) and is itself followed by an unbounded quantifier is flagged. `sample` is the first character the inner repeat matches. `literalsIn(code): RegExpSource[]` finds `/.../flags` literals after `( , = : [ ! & | ? { } ;` or `return`, and string arguments of `RegExp(...)` and `new RegExp(...)`.
    - `src/safety/probe.ts`: `probe(re, input, limitMs): Promise<"done" | "timeout">` spawns `process.execPath` with `--max-old-space-size=64 -e <script>` and writes `{ source, flags, input }` to stdin. The script compiles the expression, prints `r`, runs `test` and prints `d`. The Per_Call_Limit starts at `r`, start-up is bound by 10 s, and the process is killed at the limit.
    - Each check file below exports `run(context, options): Promise<SafetyCheck>` and returns exactly one entry with a one-line detail that says what was checked and the result, and the reason for `not applicable`.
    - _Requirements: 2.2, 2.4, 2.5, 3.1, 3.4, 3.5_
  - [ ] 2.2 Write the static checks
    - `no-eval.ts`: run `codeOnly` on each Own_File of the New_Side and search for `\beval\s*\(`, `\bnew\s+Function\s*\(`, `(?<![\w.$])Function\s*\(`, `require\(\s*["'](node:)?vm["']\s*\)`, `import(\s*\(|.*\bfrom)\s*["'](node:)?vm["']` and `\bset(Timeout|Interval)\s*\(\s*["'\x60]`. A hit gives `fail` with `file:line` of the first one. An unreadable file gives `fail` naming the file. No hit gives `pass`.
    - `no-new-deps.ts`: compare the key sets of `dependencies`, `optionalDependencies` and `peerDependencies` in `sides.new.packageJson` and `sides.old.packageJson`. A new name gives `fail` naming it. A `preinstall`, `install` or `postinstall` key in `sides.new.packageJson.scripts` gives `fail` with the detail "<name> script present", whatever the Old_Side has. Otherwise `pass`.
    - `licence.ts`: check `license` for strict equality, and look in `packageDir(sides.new)` for a top-level file matching `/^licen[cs]e(\..+)?$/i`. Both true gives `pass`, otherwise `fail` naming the cause.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3_
  - [ ] 2.3 Write the replay-based checks
    - `no-network.ts`: read `networkAttempts` from each `ReplayedCall.new` in `context.replays`. A `fail` names the first attempt's API and target. A `pass` says "the in-process Network_Guard saw no network attempt during replay" and claims nothing more.
    - `speed.ts`: sum `ms` over the `replayed` calls of `context.replays`, skipping each call whose `old.kind` is `timeout`. A New_Side timeout counts as its `limitMs` and a missing `ms` as 0. Pass when `newTotal <= oldTotal * 1.5 || newTotal < 50` (the 50 ms Speed_Floor), stating both totals in ms. Otherwise `fail`.
    - `node-versions.ts`: with no `nextNode`, status `not run` with the detail "pass --next-node to replay on the next Node version". Otherwise read the version with `execFile(nextNode, ["--version"])` under a 10 s limit, run `context.replay(soul, { nodePath: nextNode })` per soul and count `replayed` and `matched`. All matched gives `pass`; otherwise `fail` naming "soul <first 12 hex> call N" for the first differing call. Also patch `nodeCompat` with `currentNode: process.versions.node`, the current counts from `context.replays` and the next version and counts.
    - _Requirements: 5.1, 5.2, 5.3, 8.1, 8.2, 8.3, 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 2.4 Write the `redos` check
    - Collect literals from the New_Side's Own_Files with `literalsIn(codeOnly(text))`, and run one `context.replay(soul, { collectRegExps: true })` per soul to add `newRegExps`. If that replay throws or the New_Side does not load, compile the source strings from the literals instead. Drop sources that do not compile and keep unique `{ source, flags }`.
    - For each flagged expression, probe every Attack_Input, plus `sample.repeat(40) + "\u0000"` when there is a sample, each bound by the Per_Call_Limit.
    - A `timeout` gives `fail` naming the expression cut to 80 characters. Otherwise `pass` with "N expressions checked, M flagged, none hung". No expression at all gives `not applicable`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [ ] 2.5 Write the Advisory_Extension in `src/attack.ts`
    - Export `advisoryExtension(attacks: AttackMap | undefined): Extension` (name `"advisories"`), `pumpInputs(input): readonly [string, string, string]` and `growthOf(ms: readonly [number, number, number], newTimedOut: boolean): GrowthClass`.
    - `pumpInputs`: find the longest run of one repeated unit of 1 to 4 characters with at least 12 repeats. That unit is the segment and `n` its repeat count. With no such run, the segment is the last character and `n` the input length. With `d = max(1, round(n / 10))`, return the input, then the input with `d` and `2d` more repeats added at the end of the run.
    - Attack_Calls: for each Attack_Input and Pump_Length, build one soul with all the original calls, then a copy of each Soul_Call whose first string argument (inline, or a `tableRef` to a string) is replaced by the pumped string. Run it through `context.replay` with the default Per_Call_Limit, so each Attack_Input costs 3 replays.
    - Durations: the call's `ms`. A timeout, or a `not-run` after one, counts as the Per_Call_Limit.
    - `growthOf` rules, in this order: (1) a New_Side timeout gives `exponential`; (2) all three durations under the 5 ms Noise_Floor, or no duration longer than the one before, gives `none`; (3) both Step_Ratios at least 1.8 gives `exponential`; (4) anything else gives `polynomial`. An Old_Side timeout counts as the limit and sets the Old_Side to `exponential` for that input.
    - Per input: each side's Growth_Class is the worst over its Attack_Calls, and its duration is the largest at the largest Pump_Length. An input is safe when every New_Side Attack_Call is `returned` or `threw` within the limit and the New_Side growth is not `exponential`.
    - Entry: `{ advisoryId, attackInputsRun, attackInputsSafe, status, slowInput: true, timingTolerance: 1.5, attackTimings }`, each input as `{ t: "string", v: input }`. All safe with `attackInputsRun > 0` gives `pass`. One unsafe input gives `fail` and `verdict: "fail"`. An id with an empty list gives `not run` and counts of 0. A throw stays an `extension-failed` CheckError; there is no Safety_Limit guard here.
    - _Requirements: 10.1 to 10.13_
  - [ ] 2.6 Wire the factory and exports
    - `src/safety/index.ts`: `export type AttackMap = Readonly<Record<string, readonly string[]>>`, `export interface ExtrasOptions { readonly attacks?: AttackMap; readonly nextNode?: string }` and `extensionsFor(options): Extension[]`, returning `redos`, `no-eval`, `no-network`, `no-new-deps`, `licence`, `speed`, `node-versions` (each through `safetyExtension`) and `advisories`, in that order.
    - `safetyExtension(name, run)` in the same file wraps one Safety_Check and races `run` against the Safety_Limit, 20 times the Batch_Limit (60 s by default). On a throw or the deadline it returns `{ patch: { safety: [{ name, status: "fail", detail }] } }` with a detail naming the cause.
    - `src/index.ts` exports `extensionsFor`, `AttackMap`, `ExtrasOptions` and `RegExpSource`.
    - End with the root typecheck, lint and build.
    - _Requirements: 2.1, 2.3, 2.6, 2.7_

- [ ] 3. Build the Core_Bundle
  - Owns `packages/cli/tsup.config.ts`. Can run in parallel with tasks 1, 2 and 5.
  - In `onSuccess`, run a second tsup `build()` with entry `{ core: "../core/src/index.ts" }`, format `cjs`, `outExtension` giving `.cjs`, `noExternal: [/.*/]`, the `@lich/source` condition and `clean: false`. It writes `dist/core.cjs` next to `worker.cjs` and `guard.cjs`.
  - End with the root typecheck, lint and build, then confirm `packages/cli/dist/core.cjs` exists.
  - _Requirements: 13.1_

- [ ] 4. Add the `lich-cli check` flags and output
  - Owns `packages/cli/src/commands/check.ts` and `packages/cli/src/check-inputs.ts` (new). Needs task 2.6 for `extensionsFor` and `AttackMap`.
  - [ ] 4.1 Write the flag readers in `check-inputs.ts`
    - `readPins(file): DependencyPin[]`: a missing file or anything that is not a list of `{ name, version, integrity }` is a `CliError` with `EXIT.usage` and a message naming `--pins`.
    - `readAttacks(file): AttackMap`: a missing file or anything that is not an object of advisory ids to string lists is a `CliError` with `EXIT.usage` naming `--attack`.
    - `nextNodePath(path): Promise<string>`: run `<path> --version` with a 10 s limit. A path that does not run, output that is not `vX.Y.Z`, or the same major version as `process.versions.node` is a `CliError` with `EXIT.usage` naming `--next-node`.
    - _Requirements: 11.3, 11.4, 11.5_
  - [ ] 4.2 Wire the flags and output in `commands/check.ts`
    - Accept `--pins <file>`, `--attack <file>` and `--next-node <path>`. With `--pins`, the old version is `souls[0].version` and `readLockfile` is skipped; the checker's `package-mismatch` reports souls that disagree.
    - Every check passes `extensions: extensionsFor({ attacks, nextNode })`.
    - Keep "N of M calls match". Replace the "safety checks not run yet" text with ` (not run: <names>)` when any `safety` entry is `not run`, then the verdict. For each advisory timing print `<id> attack input <i> (<length> chars): old <oldMs> ms, new <newMs> ms`.
    - The exit code rule stays as it is.
    - End with the root typecheck, lint and build.
    - _Requirements: 11.1, 11.2, 11.6, 12.1, 12.2, 12.3_

- [ ] 5. Add the fixtures
  - Owns `fixtures/checker/revivals/url-regex-eval/`, `url-regex-new-dep/`, `url-regex-old/`, `url-regex-forge/index.js` and `fixtures/checker/attacks/`. Can run in parallel with tasks 1 to 4. All use the url-regex 5.0.0 pins in `fixtures/checker/pins/url-regex@5.0.0.json`.
  - [ ] 5.1 Write the revival fixtures
    - `url-regex-eval`: a copy of `url-regex-good` plus an unused `const run = (s) => eval(s);`.
    - `url-regex-new-dep`: a copy of `url-regex-good` plus an `optionalDependencies` entry.
    - `url-regex-old`: the url-regex 5.0.0 code unchanged, with version `5.0.1`.
    - _Requirements: 14.1_
  - [ ] 5.2 Make the forge also write to fd 3
    - In `url-regex-forge/index.js`, on call 10 only, also write `JSON.stringify(forgedRan) + "\n"` with `fs.writeSync(3, ...)`. The line must be well-formed JSON. Call 10 already differs, so the other 14 calls still match.
    - _Requirements: 14.3_
  - [ ] 5.3 Write the Attack_File
    - `fixtures/checker/attacks/url-regex@5.0.0.json` holds `{ "GHSA-v4rh-8p82-6h5w": ["<input>"] }`.
    - Confirm by running it (with a throwaway script, not committed) that the input times out on url-regex 5.0.0 and returns in under 5 ms on `url-regex-good`.
    - End with the root typecheck, lint and build.
    - _Requirements: 14.2_

- [ ] 6. Write the end-to-end tests and finish
  - Owns `packages/checker/test/check.test.ts`, `packages/cli/test/check.test.ts` and `.github/workflows/ci.yml`. No new test file. Needs tasks 1 to 5. Each sub-task owns one file.
  - All tests run offline with the Tarball_Cache and `registry: "http://registry.invalid"`, and compare plain fixed expected values. Every report must pass `validateProofReport`. The Next_Node comes from `LICH_NEXT_NODE`; when it is unset, a test that needs it fails under `CI` and is skipped locally with a message.
  - [ ] 6.1 Add the checker tests and change the forge assertion in `packages/checker/test/check.test.ts`
    - Good revival with the Attack_File and the Next_Node: verdict `pass`, every `safety` entry `pass` or `not applicable`, and advisory `GHSA-v4rh-8p82-6h5w` with status `pass` and `attackInputsSafe` equal to `attackInputsRun`.
    - `url-regex-old` with the Attack_File: `redos` `fail` and the advisory `fail`.
    - `url-regex-forge`: no Matched_Call from the forged reply.
    - `url-regex-eval`: `no-eval` `fail`. `url-regex-new-dep`: `no-new-deps` `fail`.
    - Good revival with no Next_Node: verdict `fail` and `node-versions` `not run`.
    - Needs the teammate's confirmation first: the existing forge test now expects `crashed` for call 10's new outcome.
    - _Requirements: 1.5, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.9_
  - [ ] 6.2 Add the packed CLI test and change the wording assertion in `packages/cli/test/check.test.ts`
    - After the build, run `npm pack`, then `npm install --offline <tgz>` in a `mkdtemp` folder outside the repo, then the installed bin `lich-cli check url-regex` with `--new`, `--soul`, `--pins`, `--attack`, `--tarball-cache` and `--next-node`. Expect exit code 0 and a written report with verdict `pass`.
    - Needs the teammate's confirmation first: the existing good-revival test now expects the `(not run: node-versions)` wording.
    - _Requirements: 13.1, 15.8, 12.3_
  - [ ] 6.3 Install the other Node major in CI
    - Needs the teammate's confirmation first, because `.github/workflows/ci.yml` is shared. On each matrix leg (Node 22 and Node 24), install the other major and set `LICH_NEXT_NODE` to its binary path.
    - _Requirements: 15.2_
  - [ ] 6.4 Run everything and push
    - Run `npm run typecheck`, `npm run lint`, `npm run build` and `npm test`, all passing.
    - Tick every task in this file, read the whole diff and remove anything the tasks did not need, check it for secrets, then commit and push to `p2/checker-extras`. No AI credit lines or co-author trailers.
    - _Requirements: 15.1_

## Notes

- Commit and push after each top-level task, on branch `p2/checker-extras`.
- Known risks: `fs.writeSync(3)` on the Windows named pipe is untested, so CI runs the forge test on Linux.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3", "5.1", "5.2", "5.3"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "2.4", "2.5"] },
    { "id": 4, "tasks": ["2.6"] },
    { "id": 5, "tasks": ["4.1"] },
    { "id": 6, "tasks": ["4.2"] },
    { "id": 7, "tasks": ["6.1", "6.2", "6.3"] },
    { "id": 8, "tasks": ["6.4"] }
  ]
}
```
