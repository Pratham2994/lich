// The Advisory_Extension. For each advisory id in the Attack_File it pumps each attack input to
// three lengths, replays the soul's string calls with those inputs on both sides, and reports how
// the run time grows. Only the New_Side decides: a hang or exponential growth fails the advisory.
import { soulChecksum } from "@lich/core";
import type { AdvisoryResult, GrowthClass, SoulCall, SoulDocument, TaggedValue, TimedInput } from "@lich/core";
import type { CallOutcome, Extension, ExtensionContext, ExtensionResult, ReplayedCall } from "./protocol.js";

import type { AttackMap } from "./safety/types.js";

const NOISE_FLOOR_MS = 5;
const EXPONENTIAL_STEP_RATIO = 1.8;
const TIMING_TOLERANCE = 1.5;
const MAX_UNIT = 4;
const MIN_REPEATS = 12;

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

interface AttackSoul {
  readonly soul: SoulDocument;
  readonly firstAttack: number; // Call_Position of the first copy
  readonly count: number;
}

function buildAttackSoul(original: SoulDocument, pumped: string): AttackSoul {
  const copies: SoulCall[] = [];
  for (const call of original.calls) {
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

interface Duration {
  readonly ms: number;
  readonly timedOut: boolean;
  readonly within: boolean; // returned or threw inside the limit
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

async function runInput(context: ExtensionContext, input: string): Promise<InputResult> {
  const limitMs = context.limits.perCallMs;
  const oldCalls: Duration[][] = [];
  const newCalls: Duration[][] = [];
  let attackCalls = 0;

  for (const pumped of pumpInputs(input)) {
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

  const oldSide = sideResult(oldCalls);
  const newSide = sideResult(newCalls);
  // With no call to attack, nothing was shown to be safe.
  const safe = attackCalls > 0 && newSide.safe && newSide.growth !== "exponential";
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
      for (const [advisoryId, inputs] of Object.entries(attacks ?? {})) {
        const timings: TimedInput[] = [];
        let safeCount = 0;
        for (const input of inputs) {
          const result = await runInput(context, input);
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
