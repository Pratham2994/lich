import type { DeadReason } from "@lich/core";

// Placeholder Pulse. All weights live here because the Pulse spec replaces this function later.
// Each name holds at most one `advisory` reason, so a malware advisory scores 100 once,
// not 100 plus 40 for the other advisories beside it.
export function pulse(entry: { direct: boolean; reasons: readonly DeadReason[] }): number {
  let score = entry.direct ? 10 : 0;
  for (const reason of entry.reasons) {
    switch (reason.kind) {
      case "advisory":
        score += reason.advisories.some((a) => a.id.startsWith("MAL-")) ? 100 : 40;
        break;
      case "deprecated":
      case "archived":
        score += 20;
        break;
      case "stale":
        score += 10;
        break;
      case "replaceable":
        score += 5;
        break;
      case "node-incompatible":
        // No weight in the spec, and this scanner never adds the reason.
        break;
    }
  }
  return score;
}
