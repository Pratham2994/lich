# Attack Callbacks Bugfix Design

## Overview

The advisory attack step has three gaps. First, it copies soul calls that take a callback, and the replay never runs those copies, so a good revival fails. Tasks 1 and 2 fixed this. Second, it attacked only through soul copies, so a soul with no call that drives the old pattern into its slow case let the dead package pass. Tasks 3 and 4 added direct runs of every regex each side built during the replay. Third, a project may never build the vulnerable value at all: `url-regex` is slow only with `{strict: false}`, which the recorded project never passes. The fix lets the attack file name entries, which are calls to the package's main export whose returned value the advisory attacks on each side. The list form of the attack file keeps working. `@lich/core` does not change.

## Glossary

- **Bug_Condition (C)**: a soul call that `buildAttackSoul` copies even though the replay cannot run its copy faithfully.
- **Attack_Call**: one timed run on the pumped input: a soul copy, a Direct_Regex_Run or an Entry_Run.
- **Direct_Regex_Run**: one regex a side built during the replay, run in a child process on the pumped input at the three lengths.
- **Entry**: `{ "args": [ ... ] }` in the object form of an advisory in the attack file. The arguments are plain JSON values.
- **Entry_Run**: one Entry on one side: a child process loads that side's package, calls its main export with the Entry's arguments and attacks the returned value at the three lengths.
- **buildAttackSoul**: the function in `attack.ts` that appends the soul copies to a soul.
- **runInput**: the function in `attack.ts` that measures one attack input on both sides and decides if it is safe.
- **sideResult**, **durationOf**, **growthOf**: the functions in `attack.ts` that fold Attack_Call times into one side's growth, slowest time and safety.
- **RegExp collector**: `installRegExpCollector` in `worker.cts`. `replaySoul` asks both sides when `collectRegExps` is set, and `SoulReplay` carries `oldRegExps` and `newRegExps` (task 3).

## Bug Details

### Bug Condition

```
FUNCTION isBugCondition(call, soul)
  INPUT: call of type SoulCall, soul of type SoulDocument
  OUTPUT: boolean
  RETURN firstStringArg(soul, call) IS DEFINED
         AND ( call.kind = "callback"
               OR call.duringCall IS DEFINED
               OR hasFunctionDeep(soul, call.args)
               OR EXISTS other IN soul.calls
                    WHERE other.kind = "callback" AND other.duringCall = positionOf(call) )
END FUNCTION

FUNCTION hasFunctionDeep(soul, values)
  walk values with an explicit stack and a visited set of objects
  a node with t = "function" gives TRUE
  a tableRef pushes soul.valueTable[key] when Object.hasOwn holds and the key is not yet visited
  every other object or array pushes its children
  RETURN FALSE when the stack is empty
END FUNCTION
```

The second and third gaps are not properties of one call. The advisory passes `url-regex-old` whenever no Attack_Call reaches the slow case. On the recorded soul after task 4 the old side takes 18.8 ms and grows polynomially, because the project builds only the strict pattern.

### Examples

- Recorded soul of `url-regex` (10 calls). Call 7 is `Symbol.replace(string, function)`, calls 8 and 9 are `callback` records with `duringCall: 7`. Before task 1: verdict fail, "old 1000 ms, new 1000 ms" for the good revival. After task 4: good revival passes, and `url-regex-old` passes too, at 18.8 ms.
- Old `url-regex` 5.0.0 by hand on the attack input: `urlRegex()` 13 ms, `urlRegex({exact: true})` 3 ms, `urlRegex({strict: false})` 2,364 ms. The good revival with `{strict: false}` takes 9.3 ms on the same input.
- A call `f("x", { onMatch: function })`: not copied after task 2.
- A plain `test(string)` call: copied and measured on both sides, before and after.

## Expected Behavior

```
FUNCTION expectedBehavior(advisory, sides)
  inputs  := advisory if it is a list, else advisory.inputs
  entries := [] if advisory is a list, else advisory.entries
  for each input in inputs:
    copies  := soul copies of calls where NOT isBugCondition
    regexes := per side, the regexes that side built during the replay
    for each length in pumpInputs(input):
      time every copy on both sides
      time every regex of each side on its own side (lastIndex = 0, full exec loop for g or y,
           one exec otherwise)
      time every entry on each side: value := main(...entry.args) on that side,
           RegExp -> the same exec run, function -> value(pumped)
      limit = perCallMs for every Attack_Call
    safe := (copies + new-side regexes + entries) > 0
            AND new side finished within the limit on every Attack_Call
            AND new-side growth is not exponential
    oldMs, newMs := slowest time at the longest length over all Attack_Calls
END FUNCTION
```

### Preservation Requirements

- An advisory given as a list of strings reads and runs exactly as now, with no Entry_Runs.
- A call with a string argument and no function anywhere in its arguments is copied with the pumped input and measured on both sides.
- A new side that hangs or grows exponentially on an Attack_Call fails the advisory.
- The real soul calls, including those with callbacks, replay exactly as before.
- The verdict rule in `report.ts`, the `redos` check and the other safety checks, `growthOf` and the growth classes do not change. `redos` reads the same input strings from either form.
- The checker's own fixture souls give the same results with the changed attack file: 15 of 15 calls for the good revival, and `url-regex-old` fails `redos`, the advisory and the verdict. `attackInputsRun` stays 1.

## Hypothesized Root Cause

Confirmed by the runs in `bugfix.md`, not just hypothesised:

1. **Copy filter too wide**: `buildAttackSoul` tested only `firstStringArg`. Fixed by tasks 1 and 2.
2. **Not-run read as slow**: `durationOf` maps `not-run` to the call limit, so a copy that never ran looks like a hang. The filter keeps such copies out.
3. **Attack only as the soul calls**: fixed for patterns the project builds by tasks 3 and 4.
4. **Vulnerable value never built**: the project calls `urlRegex()` with the default `strict: true`. Only `strict: false` builds the slow pattern. No run based on the soul alone reaches it, so the attack file must say how to build it.

## Fix Implementation

Tasks 1 to 4 are done: `hasFunctionDeep` and `isReplayableWithPumpedInput` in `attack.ts`, `oldRegExps` in `replay.ts` and `protocol.ts`, `timeRegExp` in `regex-attack.ts`, and `collectRegExps`, `timeRegExps` and the Attack_Call count in `attack.ts`. The rest of this section covers the entries.

### Attack file types (`safety/types.ts`)

```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export interface AttackEntry { readonly args: readonly JsonValue[] }
export type AdvisoryAttack = readonly string[] | { readonly inputs: readonly string[]; readonly entries: readonly AttackEntry[] };
export type AttackMap = Readonly<Record<string, AdvisoryAttack>>;
export function attackInputs(attack: AdvisoryAttack): readonly string[];
export function attackEntries(attack: AdvisoryAttack): readonly AttackEntry[];
```

`attackInputs` returns the list itself or `inputs`. `attackEntries` returns `[]` for a list or `entries`. The checker reads both forms through these two helpers, because `packages/checker/test/check.test.ts` passes the parsed fixture straight to `extensionsFor` without `readAttacks`. `safety/index.ts` and `src/index.ts` export the new types and helpers beside `AttackMap`.

### Reading the file (`packages/cli/src/check-inputs.ts`)

`readAttacks` accepts a value per advisory that is either a list of strings, or an object whose `inputs` is a list of strings and whose `entries` is a list of objects, each with an `args` list. `JSON.parse` gives only plain JSON values, so `args` needs only to be a list. Any other shape is a `CliError` with `EXIT.usage`, and the message and `next` text name both forms. Like `readPins`, it does not reject extra keys. It builds a fresh map with only the known fields, using `Object.fromEntries`, so an advisory id such as `__proto__` stays an own key.

### `redos` (`safety/redos.ts`)

`Object.values(options.attacks ?? {}).flat()` becomes `.flatMap(attackInputs)`. The inputs are the same strings, so the result does not change.

### Entry runs (`regex-attack.ts`)

- The parent loop in `timeRegExp` (the "r" marker, a timer armed after "r" and after each line, the kill on time-out, the missing lengths on an early exit, the reject when the child cannot start) moves into one private helper that both functions use. `timeRegExp` keeps its signature and behaviour.
- `timeEntry(side: SideFolder, args: readonly JsonValue[], inputs: readonly [string, string, string], limitMs: number): Promise<Duration[]>` starts one child per Entry per side. The child is `process.execPath` with cwd the real path of `side.folder`.
- The child loads `side.name` the way `loadPackage` in `worker.cts` does: `createRequire(join(cwd, "index.cjs"))(name)`. The main export is that value when it is a function, else its `default` when that is a function. It calls it with `args`, then writes "r". A RegExp gets the same `exec` loop as `timeRegExp`, with `lastIndex = 0` before each input. A function is called with each input, and a throw from that call still counts as finished, as a `threw` outcome does. Any other value, a throw from the main export or a load error ends the child without "r", so all three lengths give `{ ms: limitMs, timedOut: false, within: false }`. A child that does not write "r" within `START_LIMIT_MS` gives time-outs.
- Flags: `--max-old-space-size=64`, as in task 4. Because the child runs package code, not just a regex, it also gets `--disallow-code-generation-from-strings`, the permission flag and `--allow-fs-read` for the side folder and the shared `node_modules` beside it, as `setUp` in `side.ts` gives a Side_Process. `permissionFlag` in `side.ts` becomes exported for this. It has no network guard, which matches `safety/probe.ts`.

### Advisory changes (`attack.ts`)

- `advisoryExtension.run` reads each advisory with `attackInputs` and `attackEntries`. `anyInput` tests `attackInputs(a).length > 0`. `attackInputsRun` and the status still count inputs only.
- `runInput` takes the advisory's entries. After the soul copies and the Direct_Regex_Runs, for each Entry in file order it calls `timeEntry(context.sides.old, ...)` and `timeEntry(context.sides.new, ...)` on `pumpInputs(input)` with `context.limits.perCallMs`, and appends result `i` to row `i` of that side.
- `attackCalls` adds `entries.length`. `safe` keeps its rule, so it now needs at least one soul copy, new-side regex or Entry. `sideResult` folds all three kinds as now, so `oldMs` and `newMs` are the slowest of all.

### Fixture (`fixtures/checker/attacks/url-regex@5.0.0.json`)

```json
{ "GHSA-v4rh-8p82-6h5w": { "inputs": ["<the same 1808-char input>"], "entries": [{ "args": [{ "strict": false }] }] } }
```

### Risk

Each Entry adds two child processes per attack input, and each Direct_Regex_Run adds one per side. A side can report up to 1,000 regexes (`MAX_REGEXPS` in `side.ts`). `url-regex` builds 6.

## Decisions

- Backward-compatible object form of the attack file, chosen by the team (option 1). Why: only the attack file's author knows which call builds the vulnerable value, and the list form keeps working.
- The fixture change is an explicit team instruction. It is a hand-written attack input file, not a soul or a recording.
- The Entry child gets the same read-only permission flags as a Side_Process. Why: it runs package code outside the Side_Process.
- The Power's investigator should also propose entries for an advisory whose vulnerable value needs a non-default option. That change belongs in the Power branch later, not in this spec.

## Testing Strategy

No unit tests and no property tests. One end-to-end test in `packages/cli/test/check.test.ts`, written in the last task.

1. Record `url-regex` with the built CLI on a temporary copy of `fixtures/recorder/cjs node-test é`. The soul has 10 calls: call 7 is `Symbol.replace` with a callback, calls 8 and 9 are `callback` records.
2. Check it with `--pins`, `--attack` (the object form) and `--next-node` (the other Node major, from `LICH_NEXT_NODE`).
3. `url-regex-good`: exit code 0, "10 of 10 calls match. Verdict: pass", advisory `pass`, new side under 100 ms.
4. `url-regex-old`: verdict `fail`, advisory `fail`, with the old side at 1000 ms or exponential.

If `url-regex-old` still ends with `pass`, the implementer stops and reports back. The checker's and the CLI's existing end-to-end cases must give the same results with the changed fixture. Expected values are fixed values, and the test must pass on Node 22 and Node 24.
