import type { CSSProperties } from "react";
import { classes } from "../ui/classes";

// The red rubber stamp on every film that shows Sample_Data, so nobody takes
// the synthetic repo for a real one. Its ink texture is the shared #ink
// filter that the shell draws once (StampDefs). The screen picks the tilt,
// because each film sits at its own angle.
// On the landing, where sample data is not allowed, the same stamp marks a drawing that
// explains a step: "Example", not a repo anyone scanned.
export function SampleStamp({
  className,
  tilt = -7,
  example = false,
}: {
  className?: string;
  tilt?: number;
  example?: boolean;
}) {
  const style: CSSProperties = { ["--tilt" as string]: `${tilt}deg` };
  return (
    <div className={classes("stamp", className)} style={style} role="note" data-guide-avoid>
      <span className="stamp-main">{example ? "Example" : "Sample data"}</span>
      <span className="stamp-sub">{example ? "How a step works. Not a scan." : "Synthetic repo. Not a real patient."}</span>
    </div>
  );
}
