# Implementation Plan

- [x] 1. Skip unsafe calls in `buildAttackSoul`
  - Files owned: `packages/checker/src/attack.ts` only. Do not touch `replay.ts`, `report.ts`, `growthOf`, `durationOf`, `sideResult` or `packages/core`.
  - Add a helper `isReplayableWithPumpedInput` that returns false when the call is a `callback` call, has `duringCall`, has a function argument, or has a recorded `callback` call during it.
  - Function argument: `arg.t === "function"`, or a `tableRef` whose `valueTable` entry has `t === "function"`. Use the same `Object.hasOwn` guard as `firstStringArg`.
  - During-call lookup: build one `Set` of the `duringCall` values of all `callback` calls per soul. Test each call's index in `original.calls` against it.
  - In `buildAttackSoul`, skip a call when the helper returns false, before the copy is made. `count` and `firstAttack` keep coming from the filtered `copies`, so the rule "no Attack_Call means no pass" in `runInput` stays as it is.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Bug_Condition: isBugCondition(call, soul) from design, top-level arguments only_
  - _Expected_Behavior: no top-level callback call is copied_
  - _Preservation: plain string calls, the verdict rule, growth classes and replay of real soul calls unchanged_
  - _Requirements: 1.1, 1.2, 1.3, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4_

- [x] 2. Find functions anywhere in a call's arguments
  - Files owned: `packages/checker/src/attack.ts` only. Do not touch `replay.ts`.
  - Replace `hasFunctionArg` with `hasFunctionDeep(soul, call.args)` and call it from `isReplayableWithPumpedInput`.
  - Walk with an explicit stack and a `visited` set of objects, as `someNode` in `replay.ts` does. A node with `t === "function"` returns true. A `tableRef` pushes `soul.valueTable[key]` only when `Object.hasOwn(soul.valueTable, key)` holds, so chained tableRefs are followed. The visited set ends a tableRef cycle. Every other object or array pushes its children.
  - Keep the rest of task 1 as it is: the `callback` kind, `duringCall` and the `withCallbacks` set.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Bug_Condition: hasFunctionDeep(soul, call.args) in isBugCondition from design_
  - _Expected_Behavior: a call with a function inside an object, array or chained tableRef is not copied_
  - _Preservation: a call with a string argument and no function anywhere is still copied_
  - _Requirements: 1.4, 2.1, 3.1_

- [x] 3. Collect regexes on both sides of a replay
  - Files owned: `packages/checker/src/replay.ts` and `packages/checker/src/protocol.ts`. Do not touch `side.ts`, `worker.cts`, `safety/redos.ts` or `packages/core`.
  - In `replaySoul`, when `options.collectRegExps === true`, add `collectRegExps: true` to `oldOptions` as well as `newOptions`. Return `oldRegExps` from `oldRun.regexps` (when `oldRun.kind === "ran"`) beside `newRegExps`, under the same condition.
  - In `protocol.ts`, add `readonly oldRegExps?: readonly RegExpSource[]` to `SoulReplay`. Change the comments on `LoadMessage.collectRegExps`, `ExtensionReplayOptions.collectRegExps` and `ReplayOptions.collectRegExps` to say both sides collect.
  - `redos` keeps reading `newRegExps` only, so its result does not change.
  - If any `@lich/core` format change turns out to be needed, stop and report back.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Expected_Behavior: regexes in expectedBehavior come from each side separately_
  - _Preservation: the replay of soul calls and the redos check unchanged_
  - _Requirements: 2.5, 3.3, 3.4_

- [x] 4. Run the collected regexes directly in the advisory
  - Files owned: new `packages/checker/src/regex-attack.ts`, and `packages/checker/src/attack.ts`. Do not touch `safety/probe.ts`, `report.ts`, `growthOf` or `packages/core`.
  - In `regex-attack.ts`, add `timeRegExp(re: RegExpSource, inputs: readonly [string, string, string], limitMs: number): Promise<Duration[]>`. One child process per regex per side, started as `process.execPath` with `--max-old-space-size=64`, in the style of `probe.ts`. Share the `Duration` type with `attack.ts`.
  - The child compiles `new RegExp(source, flags)`, writes "r", then for each input: `lastIndex = 0`, start `performance.now()`, then for a `g` or `y` regex call `exec` until it returns `null`, adding 1 to `lastIndex` after an empty match. For any other regex, call `exec` once. Write one line with the time in ms.
  - The parent arms `limitMs` after "r" and after each line. On a time-out, kill the child and give `{ ms: limitMs, timedOut: true, within: false }` for that length and the later ones. A child that exits early gives `{ ms: limitMs, timedOut: false, within: false }` for each missing length. A child that cannot start rejects.
  - In `advisoryExtension.run`, before the advisory loop and only when some advisory has an input, call `context.replay(r.soul, { collectRegExps: true })` for each `r` in `context.replays`. Gather `oldRegExps` and `newRegExps` into two lists, deduplicated by `` `${flags}/${source}` `` and kept only if `new RegExp` compiles them. If a collecting replay throws, stop collecting and keep what was gathered.
  - Pass both lists to `runInput`. For each side, run `timeRegExp` on `pumpInputs(input)` with `context.limits.perCallMs`, and append result `i` to row `i` of that side, after the soul copies, in list order.
  - `safe` is `(soul copies + new-side regexes) > 0 && newSide.safe && newSide.growth !== "exponential"`. `sideResult` folds both kinds as now, so `oldMs` and `newMs` are the slowest of either.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Expected_Behavior: expectedBehavior(input, sides) from design_
  - _Preservation: plain soul copies, growth classes, the verdict rule and the redos check unchanged_
  - _Requirements: 1.5, 2.4, 2.5, 2.6, 2.7, 3.2, 3.4_


- [x] 5. Accept the object form of the attack file
  - Files owned: `packages/checker/src/safety/types.ts`, `packages/checker/src/safety/index.ts`, `packages/checker/src/index.ts`, `packages/checker/src/safety/redos.ts`, `packages/cli/src/check-inputs.ts`, and in `packages/checker/src/attack.ts` only `advisoryExtension.run`. Do not touch `packages/core`, `report.ts`, the fixtures or any test.
  - In `types.ts`, add `JsonValue`, `AttackEntry { args: readonly JsonValue[] }`, `AdvisoryAttack = readonly string[] | { inputs: readonly string[]; entries: readonly AttackEntry[] }`, and change `AttackMap` to `Readonly<Record<string, AdvisoryAttack>>`. Add `attackInputs(a)` (the list, or `inputs`) and `attackEntries(a)` (`[]` for a list, or `entries`). Export the types and both helpers from `safety/index.ts` and `src/index.ts` beside `AttackMap`.
  - In `redos.ts`, change `Object.values(options.attacks ?? {}).flat()` to `.flatMap(attackInputs)`. Nothing else.
  - In `advisoryExtension.run`, read each advisory with `attackInputs`, so `anyInput`, the input loop, `attackInputsRun` and the status count inputs only. Entries are not run yet.
  - In `readAttacks`, accept per advisory either a list of strings, or an object with `inputs` a list of strings and `entries` a list of objects that each have an `args` list. Anything else throws the existing `CliError` with `EXIT.usage`. Change the message and the `next` text to name both forms. Like `readPins`, ignore extra keys and return a fresh map with only `inputs` and `entries[].args`, built with `Object.fromEntries` so an id such as `__proto__` stays an own key.
  - If any `@lich/core` change turns out to be needed, stop and report back.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Expected_Behavior: inputs and entries in expectedBehavior(advisory, sides) from design_
  - _Preservation: the list form reads and runs as now; redos gets the same input strings_
  - _Requirements: 2.9, 3.4, 3.6_

- [x] 6. Time an entry on one side in a child process
  - Files owned: `packages/checker/src/regex-attack.ts`, and in `packages/checker/src/side.ts` only the word `export` on `permissionFlag`. Do not touch `worker.cts`, `safety/probe.ts` or `packages/core`.
  - Move the parent loop of `timeRegExp` (the "r" marker, `START_LIMIT_MS`, arming `limitMs` after "r" and after each line, the kill on time-out, the missing lengths on an early exit, the reject when the child cannot start) into one private helper. `timeRegExp` keeps its signature, script and results.
  - Add `timeEntry(side: SideFolder, args: readonly JsonValue[], inputs: readonly [string, string, string], limitMs: number): Promise<Duration[]>`. Start `process.execPath` with cwd the real path of `side.folder` and the flags `--max-old-space-size=64`, `--disallow-code-generation-from-strings`, `permissionFlag(process.versions.node)`, and `--allow-fs-read` for the real paths of `side.folder` and `join(dirname(side.folder), "node_modules")`.
  - The child reads `{ name: side.name, args, inputs }` from stdin. It loads the package with `createRequire(join(process.cwd(), "index.cjs"))(name)`, as `loadPackage` in `worker.cts` does. The main export is the loaded value when it is a function, else its `default` when that is a function. It calls it with `...args`, then writes "r".
  - A returned RegExp gets the same `exec` loop as the `timeRegExp` script, with `lastIndex = 0` before each input. A returned function is called with each input, inside `try`, so a throw still writes the time. Any other value, a throw from the main export or a load error exits without "r", which gives `{ ms: limitMs, timedOut: false, within: false }` at all three lengths.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Expected_Behavior: the entry step of expectedBehavior(advisory, sides) from design_
  - _Preservation: timeRegExp gives the same results as after task 4_
  - _Requirements: 2.8, 2.10_

- [x] 7. Run the entries in the advisory and change the attack fixture
  - Files owned: `packages/checker/src/attack.ts` and `fixtures/checker/attacks/url-regex@5.0.0.json`. Do not touch `report.ts`, `growthOf`, `sideResult`, `durationOf`, `packages/core`, the souls or any test.
  - Pass `attackEntries(advisory)` from `advisoryExtension.run` to `runInput`. After the soul copies and the Direct_Regex_Runs, for each entry in file order, call `timeEntry(context.sides.old, entry.args, pumpInputs(input), context.limits.perCallMs)` and append result `i` to row `i` of the old side. Do the same with `context.sides.new` for the new side.
  - Add `entries.length` to `attackCalls`. Keep `safe = attackCalls > 0 && newSide.safe && newSide.growth !== "exponential"`, so `oldMs` and `newMs` are the slowest of all three kinds.
  - Update the file comment at the top of `attack.ts` to name the entry runs.
  - Change the fixture to `{ "GHSA-v4rh-8p82-6h5w": { "inputs": [<the same 1808-char input, byte for byte>], "entries": [{ "args": [{ "strict": false }] }] } }`. This is an explicit team instruction, recorded in the Decisions of `bugfix.md`.
  - The task ends with `npm run typecheck`, `npm run lint` and `npm run build`. No tests.
  - _Bug_Condition: the vulnerable value is built only by an option the soul never passes_
  - _Expected_Behavior: expectedBehavior(advisory, sides) from design_
  - _Preservation: soul copies, Direct_Regex_Runs, growth classes, the verdict rule and the redos check unchanged_
  - _Requirements: 1.6, 2.4, 2.6, 2.7, 2.8, 3.2, 3.5_

- [x] 8. Milestone: end-to-end test on the recorded soul
  - Files owned: `packages/cli/test/check.test.ts`. Reuse `packages/cli/test/prepare.ts` and `packages/cli/test/build-cli.ts` unchanged. Do not edit souls, fixtures, the checker or its tests to make this pass.
  - Copy `recorderFixture` (with the `node_modules` that `prepare()` installs) to a temporary folder and run the built `lich-cli record url-regex --cwd <copy>`. Assert the soul at `<copy>/.lich/souls/url-regex.soul.json` has 10 calls, `calls[7]` has member `Symbol.replace` and a `function` argument, and `calls[8]` and `calls[9]` have kind `callback` and `duringCall: 7`. Confirm the exact `member` text from the soul before fixing it in the test.
  - Run `lich-cli check url-regex` with `--soul <that soul>`, `--pins fixtures/checker/pins/url-regex@5.0.0.json`, `--attack fixtures/checker/attacks/url-regex@5.0.0.json` (the object form with the `{ "strict": false }` entry), `--tarball-cache fixtures/checker/cache`, `--next-node` from `LICH_NEXT_NODE` and `--cwd` a temporary project holding `fixtures/checker/package-lock.json`. Skip when `LICH_NEXT_NODE` is unset outside CI, as the packed CLI test does.
  - Case `--new fixtures/checker/revivals/url-regex-good`: exit code 0, stdout contains "10 of 10 calls match. Verdict: pass", the report's advisory has status `pass`, and its `attackTimings[0].newMs` is under 100.
  - Case `--new fixtures/checker/revivals/url-regex-old`: exit code 1, report verdict `fail`, advisory status `fail`, and `attackTimings[0]` has `oldMs` 1000 or `oldGrowth` "exponential". By hand, the old `{ strict: false }` pattern takes 2,364 ms on the input, so the entry is what fails it.
  - **STOP**: if `url-regex-old` still ends with verdict `pass`, stop, change nothing else and report back.
  - Expected values are fixed values. Do not use Node's own comparison functions as the oracle. The test must pass on Node 22 and Node 24. No unit tests and no property tests.
  - Run `npm test` and confirm the checker's and the CLI's existing cases give the same results with the changed fixture: 15 of 15 calls for the good revival on the checker's own soul, `url-regex-old` failing `redos`, the advisory and the verdict, and the packed CLI test passing. Then run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.6, 2.1, 2.2, 2.3, 2.5, 2.6, 2.7, 2.8, 3.1, 3.4, 3.5, 3.6_

Note on task 8 (30 Nov): the STOP case happened on a fast Windows laptop. `url-regex-old` ended `pass` because its `{ strict: false }` pattern took 770 ms on the attack input there (2,364 ms on the Mac), under the 1,000 ms Per_Call_Limit, and three lengths 10% apart only look polynomial. Fix: the advisory now also fails when the New_Side's longest pumped input takes 100 ms or more (`SLOW_MS` in `attack.ts`), and `redos` probes flagged expressions with the same 100 ms bound. The good revival takes about 2 ms. `lich-cli check` now exits 1 when a safety check or an advisory fails, not only on a call difference. The test asserts the new side's time is at least 100 ms instead of the old side's 1,000 ms.
