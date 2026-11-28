import type { CSSProperties } from "react";
import { classes } from "../ui/classes";

// The red rubber stamp on every film that shows Sample_Data, so nobody takes
// the synthetic repo for a real one. Its ink texture is the shared #ink
// filter that the shell draws once (StampDefs). The screen picks the tilt,
// because each film sits at its own angle.
export function SampleStamp({ className, tilt = -7 }: { className?: string; tilt?: number }) {
  const style: CSSProperties = { ["--tilt" as string]: `${tilt}deg` };
  return (
    <div className={classes("stamp", className)} style={style} role="note">
      <span className="stamp-main">Sample data</span>
      <span className="stamp-sub">Synthetic repo. Not a real patient.</span>
    </div>
  );
}
