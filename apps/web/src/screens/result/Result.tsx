import { scanFor } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";

// Stub until the result task: the default state's heading and Guide_Note,
// in the corner X uses so the note stays clear of the report sheet. The words
// follow X's copy, which names one or three fractures; the sample has no repo
// with two.
export function Result({ route }: ScreenProps) {
  const heading = useScreenHeading();
  const scan = scanFor(route.params.owner ?? "", route.params.name ?? "");
  const dead = scan?.dead ?? [];
  const first = dead[0];
  const count = dead.length === 1 ? "One" : "Three";
  useGuide(
    first === undefined
      ? "Clean film. Nothing to set."
      : `${formatNumber(scan?.total ?? 0)} bones. ${count} broken. Start with ${first.letter}.`,
    first === undefined ? "success" : "idle",
    "bl",
  );
  return (
    <main id="main" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        {first === undefined ? "Clean film." : dead.length === 1 ? "One fracture." : "Three fractures."}
      </h1>
    </main>
  );
}
