// Safety_Check `speed`: the New_Side may take at most 1.5 times the Old_Side's replay time.
import type { SafetyCheck } from "@lich/core";
import type { CallOutcome, ExtensionContext } from "../protocol.js";

const TOLERANCE = 1.5;
// Below this total, timer noise is larger than any real difference.
const SPEED_FLOOR_MS = 50;

function msOf(outcome: CallOutcome): number {
  return outcome.kind === "timeout" ? outcome.limitMs : (outcome.ms ?? 0);
}

export function run(context: ExtensionContext): Promise<SafetyCheck> {
  let oldTotal = 0;
  let newTotal = 0;
  for (const replay of context.replays) {
    for (const call of replay.calls) {
      if (call.group !== "replayed") continue;
      // An old timeout shows no real duration, so the call is left out of both totals.
      if (call.old.kind === "timeout") continue;
      oldTotal += call.old.ms ?? 0;
      newTotal += msOf(call.new);
    }
  }
  const totals = `old ${round(oldTotal)} ms, new ${round(newTotal)} ms`;
  if (newTotal <= oldTotal * TOLERANCE || newTotal < SPEED_FLOOR_MS) {
    return Promise.resolve({ name: "speed", status: "pass", detail: `replay time within ${TOLERANCE} times the old version (${totals})` });
  }
  return Promise.resolve({ name: "speed", status: "fail", detail: `replay time over ${TOLERANCE} times the old version (${totals})` });
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}
