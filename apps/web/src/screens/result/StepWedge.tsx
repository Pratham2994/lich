import type { CSSProperties } from "react";

// Pulse as a densitometer step wedge: ten film densities, filled up to the
// score, with a red tick at the exact value. The densities are X's: the
// first cell at 0.18, each next one 0.082 darker.

const CELLS = 10;
const FIRST_DENSITY = 0.18;
const DENSITY_STEP = 0.082;
const PER_CELL = 100 / CELLS;

export function StepWedge({ value }: { value: number }) {
  // Pulse runs from 0 to 100, so each cell is worth 10.
  const filled = Math.round(value / PER_CELL);
  return (
    <div className="wedge" role="img" aria-label={`Pulse ${value} out of 100`}>
      {Array.from({ length: CELLS }, (_, i) => {
        const style: CSSProperties = { ["--d" as string]: String(FIRST_DENSITY + i * DENSITY_STEP) };
        return <i key={i} className={i < filled ? "on" : undefined} style={style} />;
      })}
      <b className="wedge-tick" style={{ left: `${value}%` }} />
    </div>
  );
}
