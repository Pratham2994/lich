// Safety_Check `no-network`: reads what the in-process Network_Guard saw on the New_Side while
// the souls replayed. The guard is not a hard boundary, so a pass claims only that.
import type { SafetyCheck } from "@lich/core";
import type { ExtensionContext } from "../protocol.js";

export function run(context: ExtensionContext): Promise<SafetyCheck> {
  for (const replay of context.replays) {
    for (const call of replay.calls) {
      const attempt = call.new.networkAttempts?.[0];
      if (attempt === undefined) continue;
      return Promise.resolve({
        name: "no-network",
        status: "fail",
        detail: `the new version tried ${attempt.api} to ${attempt.target} at call ${call.position} of soul ${replay.soul.checksum.slice(0, 12)}`,
      });
    }
  }
  return Promise.resolve({
    name: "no-network",
    status: "pass",
    detail: "the in-process Network_Guard saw no network attempt during replay",
  });
}
