import { classes } from "../../ui/classes";

// The Heartbeat as an ECG strip: one beat per quarter from 2014 to 2026, its
// height the release and commit activity, then a red flatline after the last
// quarter with any. The numbers are X's drawing: a 520 by 64 strip with the
// baseline at 40 and a row of year labels under it.

const W = 520;
const H = 64;
const MID = 40;
const YEAR_ROW = 14;
const YEAR_Y = H + 12;
const YEAR_PAD = 2;
// A quarter this quiet draws no beat.
const QUIET = 0.05;
// The beat's spike: a floor of 6 and up to 30 more at full activity.
const SPIKE_MIN = 6;
const SPIKE_RANGE = 30;
// Where each part of one beat falls across its quarter, as shares of it.
const BEAT = { q: 0.28, dip: 0.38, peak: 0.5, trough: 0.62, back: 0.72 };
const DIP = 4;
const TROUGH = 0.34;
const GRID_COLUMNS = 27;
const GRID_ROWS = 5;
const GRID_STEP_X = 20;
const GRID_STEP_Y = 16;
const MAJOR_EVERY_X = 4;
const MAJOR_EVERY_Y = 2;
const FIRST_YEAR = 2014;
const SPAN_YEARS = 13;
const YEARS = [2014, 2016, 2018, 2020, 2022, 2024, 2026];

function f(n: number): string {
  return n.toFixed(1);
}

function trace(beat: readonly number[]): { d: string; flat: string } {
  // A real scan can have no activity trace. It then draws the flatline alone.
  const step = beat.length === 0 ? 0 : W / beat.length;
  let last = -1;
  beat.forEach((v, i) => {
    if (v > QUIET) last = i;
  });
  let d = `M0 ${MID}`;
  beat.forEach((v, i) => {
    if (i > last) return;
    const x = i * step;
    if (v > QUIET) {
      const a = SPIKE_MIN + v * SPIKE_RANGE;
      d +=
        ` L${f(x + step * BEAT.q)} ${MID}` +
        ` L${f(x + step * BEAT.dip)} ${f(MID + DIP)}` +
        ` L${f(x + step * BEAT.peak)} ${f(MID - a)}` +
        ` L${f(x + step * BEAT.trough)} ${f(MID + a * TROUGH)}` +
        ` L${f(x + step * BEAT.back)} ${MID}` +
        ` L${f(x + step)} ${MID}`;
    } else {
      d += ` L${f(x + step)} ${MID}`;
    }
  });
  const flatFrom = (last + 1) * step;
  return { d, flat: `M${f(flatFrom)} ${MID} L${W} ${MID}` };
}

export function Heartbeat({ beat, label, onPaper = false }: { beat: readonly number[]; label: string; onPaper?: boolean }) {
  const { d, flat } = trace(beat);
  return (
    <figure className={classes("ecg", onPaper && "ecg-paper")}>
      <svg viewBox={`0 0 ${W} ${H + YEAR_ROW}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <g className="ecg-grid">
          {Array.from({ length: GRID_COLUMNS }, (_, i) => (
            <line
              key={`v${i}`}
              x1={i * GRID_STEP_X}
              y1={0}
              x2={i * GRID_STEP_X}
              y2={H}
              className={i % MAJOR_EVERY_X === 0 ? "major" : undefined}
            />
          ))}
          {Array.from({ length: GRID_ROWS }, (_, i) => (
            <line
              key={`h${i}`}
              x1={0}
              y1={i * GRID_STEP_Y}
              x2={W}
              y2={i * GRID_STEP_Y}
              className={i % MAJOR_EVERY_Y === 0 ? "major" : undefined}
            />
          ))}
        </g>
        <path d={d} className="ecg-trace" pathLength={1} />
        <path d={flat} className="ecg-flat" />
        {YEARS.map((y) => (
          <text key={y} x={((y - FIRST_YEAR) / SPAN_YEARS) * W + YEAR_PAD} y={YEAR_Y} className="ecg-year">
            {y}
          </text>
        ))}
      </svg>
    </figure>
  );
}
