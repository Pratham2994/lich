import type { DeadView } from "../lib/view";
import { engineModule } from "./load";
import { placeFindings, type FindingPlace } from "./skeleton";

// Which bone a finding goes on: development-only packages on the arms, direct dependencies on
// the spine, their children on the ribs, anything deeper on the legs. The path runs from a
// direct dependency down to the package itself.
function placeOf(d: DeadView): FindingPlace["place"] {
  if (d.dev) return "arm";
  if (d.direct || d.path.length === 0) return "spine";
  return d.path.length <= 2 ? "rib" : "leg";
}

/** Puts this scan's findings on the shared Skeleton. True when the engine was there to take them. */
export function placeDead(dead: readonly DeadView[]): boolean {
  const skeleton = engineModule()?.Engine.get()?.skeleton;
  if (!skeleton) return false;
  placeFindings(
    skeleton,
    dead.map((d) => ({ id: d.id, place: placeOf(d) })),
  );
  return true;
}
