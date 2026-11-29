// The Advisory_Extension. For each advisory id in the Attack_File it pumps each attack input to
// three lengths, replays the soul's string calls with those inputs on both sides, runs every regex
// each side built on them directly, runs each entry the advisory names on each side's main export
// and attacks the value it returns, and reports how the run time grows. Only the New_Side decides:
// a hang or exponential growth fails the advisory.
import { soulChecksum } from "@lich/core";
import type { AdvisoryResult, GrowthClass, SoulCall, SoulDocument, TaggedValue, TimedInput } from "@lich/core";
import type {
  CallOutcome,
  Extension,
  ExtensionContext,
  ExtensionResult,
  RegExpSource,
  ReplayedCall,
  SideFolder,
} from "./protocol.js";
import { timeEntry, timeRegExp } from "./regex-attack.js";
import type { Duration } from "./regex-attack.js";

import { attackEntries, attackInputs } from "./safety/types.js";
import type { AttackEntry, AttackMap } from "./safety/types.js";

const NOISE_FLOOR_MS = 5;
const EXPONENTIAL_STEP_RATIO = 1.8;
const TIMING_TOLERANCE = 1.5;
const MAX_UNIT = 4;
const MIN_REPEATS = 12;
// The longest pumped input must finish under this on the New_Side. An attack input is a few
// kilobytes, so a fixed package answers it in a few ms; a polynomial ReDoS can stay under the
// Per_Call_Limit on a fast machine (url-regex 5.0.0 `{ strict: false }`: 770 ms on one laptop,
// 2,364 ms on another) while its growth over the three close lengths looks only polynomial.
const SLOW_MS = 100;

const RANK: Readonly<Record<GrowthClass, number>> = { none: 0, polynomial: 1, exponential: 2 };

// ---------------------------------------------------------------------------------------------
// Pumping

export function pumpInputs(input: string): readonly [string, string, string] {
  let unit = input.slice(-1);
  let repeats = input.length;
  let end = input.length;
  let bestChars = 0;

  for (let size = 1; size <= MAX_UNIT; size++) {
    for (let start = 0; start + size * MIN_REPEATS <= input.length; start++) {
      // Only a run that cannot grow to the left counts, so one run is measured once.
      if (start >= size && input.startsWith(input.slice(start, start + size), start - size)) continue;
      const candidate = input.slice(start, start + size);
      let count = 1;
      while (input.startsWith(candidate, start + count * size)) count++;
      if (count >= MIN_REPEATS && count * size > bestChars) {
        bestChars = count * size;
        unit = candidate;
        repeats = count;
        end = start + count * size;
      }
    }
  }

  const step = Math.max(1, Math.round(repeats / 10));
  const grow = (extra: number): string => input.slice(0, end) + unit.repeat(extra) + input.slice(end);
  return [input, grow(step), grow(2 * step)];
}

// ---------------------------------------------------------------------------------------------
// Growth

export function growthOf(ms: readonly [number, number, number], newTimedOut: boolean): GrowthClass {
  if (newTimedOut) return "exponential";
  const [a, b, c] = ms;
  if ((a < NOISE_FLOOR_MS && b < NOISE_FLOOR_MS && c < NOISE_FLOOR_MS) || (b <= a && c <= b)) return "none";
  if (b >= a * EXPONENTIAL_STEP_RATIO && c >= b * EXPONENTIAL_STEP_RATIO) return "exponential";
  return "polynomial";
}

function worst(a: GrowthClass, b: GrowthClass): GrowthClass {
  return RANK[b] > RANK[a] ? b : a;
}

// ---------------------------------------------------------------------------------------------
// Attack_Calls

// The first string argument of a call, inline or through a tableRef to a string entry.
function firstStringArg(soul: SoulDocument, call: SoulCall): number | undefined {
  for (let i = 0; i < call.args.length; i++) {
    const arg = call.args[i];
    if (arg === undefined) continue;
    if (arg.t === "string") return i;
    if (arg.t === "tableRef" && Object.hasOwn(soul.valueTable, arg.key) && soul.valueTable[arg.key]?.t === "string") return i;
  }
  return undefined;
}

// A function anywhere in the values: inside objects and arrays, and through chained tableRefs.
// An explicit stack, so a value nested to the Depth_Limit cannot overflow, and a visited set,
// so a tableRef cycle ends the walk. The loop tests the stack length rather than the popped
// value, so an undefined child cannot end the walk early.
function hasFunctionDeep(soul: SoulDocument, values: readonly TaggedValue[]): boolean {
  const visited = new Set<object>();
  const stack: unknown[] = [...values];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) stack.push(item);
      continue;
    }
    const node = value as Record<string, unknown>;
    if (node.t === "function") return true;
    if (node.t === "tableRef") {
      const key = node.key;
      if (typeof key === "string" && Object.hasOwn(soul.valueTable, key)) stack.push(soul.valueTable[key]);
      continue;
    }
    for (const child of Object.values(node)) stack.push(child);
  }
  return false;
}

// A copy fits only when its outcome depends on the pumped string alone. The replay never sends a
// callback call or a call with duringCall, so its copy comes back `not-run`, which `durationOf`
// reads as a time-out on both sides and would fail a good revival. A call that takes a function,
// or that the recording answered with callback calls, meets a stand-in that knows only the
// recorded answers, so a pumped string cannot be replayed faithfully against it.
function isReplayableWithPumpedInput(
  soul: SoulDocument,
  call: SoulCall,
  position: number,
  withCallbacks: ReadonlySet<number>,
): boolean {
  if (call.kind === "callback" || call.duringCall !== undefined) return false;
  if (withCallbacks.has(position)) return false;
  return !hasFunctionDeep(soul, call.args);
}

interface AttackSoul {
  readonly soul: SoulDocument;
  readonly firstAttack: number; // Call_Position of the first copy
  readonly count: number;
}

function buildAttackSoul(original: SoulDocument, pumped: string): AttackSoul {
  const copies: SoulCall[] = [];
  const withCallbacks = new Set<number>();
  for (const call of original.calls) {
    if (call.kind === "callback" && call.duringCall !== undefined) withCallbacks.add(call.duringCall);
  }
  for (const [position, call] of original.calls.entries()) {
    if (!isReplayableWithPumpedInput(original, call, position, withCallbacks)) continue;
    const index = firstStringArg(original, call);
    if (index === undefined) continue;
    const arg: TaggedValue = { t: "string", v: pumped };
    copies.push({ ...call, args: call.args.map((a, i) => (i === index ? arg : a)) });
  }
  const unsealed: SoulDocument = { ...original, calls: [...original.calls, ...copies] };
  return {
    soul: { ...unsealed, checksum: soulChecksum(unsealed) },
    firstAttack: original.calls.length,
    count: copies.length,
  };
}

function durationOf(outcome: CallOutcome, limitMs: number): Duration {
  if (outcome.kind === "timeout" || outcome.kind === "not-run") return { ms: limitMs, timedOut: true, within: false };
  return { ms: outcome.ms ?? 0, timedOut: false, within: outcome.kind === "returned" || outcome.kind === "threw" };
}

interface SideResult {
  growth: GrowthClass;
  ms: number;
  safe: boolean;
}

// One side's result for one input: `calls[length][k]` is the k-th Attack_Call at that length.
function sideResult(calls: readonly (readonly Duration[])[]): SideResult {
  const result: SideResult = { growth: "none", ms: 0, safe: true };
  const count = calls[0]?.length ?? 0;
  for (let k = 0; k < count; k++) {
    const trio = calls.map((lengthCalls) => lengthCalls[k]);
    const [a, b, c] = trio;
    if (a === undefined || b === undefined || c === undefined) continue;
    result.growth = worst(result.growth, growthOf([a.ms, b.ms, c.ms], a.timedOut || b.timedOut || c.timedOut));
    result.ms = Math.max(result.ms, c.ms);
    if (!a.within || !b.within || !c.within) result.safe = false;
  }
  return result;
}

interface InputResult {
  readonly safe: boolean;
  readonly timing: TimedInput;
}

// The regexes each side built during the replay, for the Direct_Regex_Runs.
interface SideRegExps {
  readonly old: readonly RegExpSource[];
  readonly new: readonly RegExpSource[];
}

function compiles(re: RegExpSource): boolean {
  try {
    new RegExp(re.source, re.flags);
    return true;
  } catch {
    return false;
  }
}

// Collected the way `redos` does: if a replay fails, what was gathered so far is all there is.
async function collectRegExps(context: ExtensionContext): Promise<SideRegExps> {
  const oldSeen = new Map<string, RegExpSource>();
  const newSeen = new Map<string, RegExpSource>();
  const add = (seen: Map<string, RegExpSource>, re: RegExpSource): void => {
    const key = `${re.flags}/${re.source}`;
    if (!seen.has(key) && compiles(re)) seen.set(key, { source: re.source, flags: re.flags });
  };
  for (const r of context.replays) {
    try {
      const again = await context.replay(r.soul, { collectRegExps: true });
      for (const re of again.oldRegExps ?? []) add(oldSeen, re);
      for (const re of again.newRegExps ?? []) add(newSeen, re);
    } catch {
      break;
    }
  }
  return { old: [...oldSeen.values()], new: [...newSeen.values()] };
}

// Appends one Direct_Regex_Run per regex to the rows for the three lengths, in list order, so
// `sideResult` lines up the k-th run at every length.
async function timeRegExps(
  regexps: readonly RegExpSource[],
  pumped: readonly [string, string, string],
  limitMs: number,
  rows: readonly Duration[][],
): Promise<void> {
  for (const re of regexps) {
    const durations = await timeRegExp(re, pumped, limitMs);
    for (const [i, row] of rows.entries()) {
      const duration = durations[i];
      if (duration !== undefined) row.push(duration);
    }
  }
}

// Appends one Entry_Run per entry to the rows for the three lengths, in file order, so
// `sideResult` lines up the k-th run at every length.
async function timeEntries(
  side: SideFolder,
  entries: readonly AttackEntry[],
  pumped: readonly [string, string, string],
  limitMs: number,
  rows: readonly Duration[][],
): Promise<void> {
  for (const entry of entries) {
    const durations = await timeEntry(side, entry.args, pumped, limitMs);
    for (const [i, row] of rows.entries()) {
      const duration = durations[i];
      if (duration !== undefined) row.push(duration);
    }
  }
}
async function runInput(
  context: ExtensionContext,
  input: string,
  regexps: SideRegExps,
  entries: readonly AttackEntry[],
): Promise<InputResult> {
  const limitMs = context.limits.perCallMs;
  const oldCalls: Duration[][] = [];
  const newCalls: Duration[][] = [];
  let attackCalls = 0;

  const pumpedInputs = pumpInputs(input);
  for (const pumped of pumpedInputs) {
    const oldRow: Duration[] = [];
    const newRow: Duration[] = [];
    for (const soul of context.replays.map((r) => r.soul)) {
      const built = buildAttackSoul(soul, pumped);
      attackCalls += built.count;
      if (built.count === 0) continue;
      const replay = await context.replay(built.soul);
      const replayed: readonly ReplayedCall[] = replay.calls.slice(built.firstAttack);
      for (const call of replayed) {
        oldRow.push(durationOf(call.old, limitMs));
        newRow.push(durationOf(call.new, limitMs));
      }
    }
    oldCalls.push(oldRow);
    newCalls.push(newRow);
  }
  await timeRegExps(regexps.old, pumpedInputs, limitMs, oldCalls);
  await timeRegExps(regexps.new, pumpedInputs, limitMs, newCalls);
  attackCalls += regexps.new.length;
  await timeEntries(context.sides.old, entries, pumpedInputs, limitMs, oldCalls);
  await timeEntries(context.sides.new, entries, pumpedInputs, limitMs, newCalls);
  attackCalls += entries.length;

  const oldSide = sideResult(oldCalls);
  const newSide = sideResult(newCalls);
  // With no call to attack, nothing was shown to be safe.
  const safe = attackCalls > 0 && newSide.safe && newSide.growth !== "exponential" && newSide.ms < SLOW_MS;
  return {
    safe,
    timing: {
      input: { t: "string", v: input },
      oldMs: oldSide.ms,
      newMs: newSide.ms,
      oldGrowth: oldSide.growth,
      growth: newSide.growth,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The Extension

export function advisoryExtension(attacks: AttackMap | undefined): Extension {
  return {
    name: "advisories",
    async run(context: ExtensionContext): Promise<ExtensionResult> {
      const advisories: AdvisoryResult[] = [];
      let failed = false;
      // Collected once, because every input attacks the same regexes. Skipped with no input,
      // since the collecting replays cost a full run of every soul.
      const anyInput = Object.values(attacks ?? {}).some((a) => attackInputs(a).length > 0);
      const regexps: SideRegExps = anyInput ? await collectRegExps(context) : { old: [], new: [] };
      for (const [advisoryId, advisory] of Object.entries(attacks ?? {})) {
        const inputs = attackInputs(advisory);
        const entries = attackEntries(advisory);
        const timings: TimedInput[] = [];
        let safeCount = 0;
        for (const input of inputs) {
          const result = await runInput(context, input, regexps, entries);
          timings.push(result.timing);
          if (result.safe) safeCount++;
        }
        const status = inputs.length === 0 ? "not run" : safeCount === inputs.length ? "pass" : "fail";
        if (status === "fail") failed = true;
        advisories.push({
          advisoryId,
          attackInputsRun: inputs.length,
          attackInputsSafe: safeCount,
          status,
          slowInput: true,
          timingTolerance: TIMING_TOLERANCE,
          attackTimings: timings,
        });
      }
      return { patch: { advisories }, ...(failed ? { verdict: "fail" as const } : {}) };
    },
  };
}
