import type { RevivalDetail } from "../../lib/view";

// The history as a Heartbeat strip: the original's beat flatlines, then the
// revival's starts. One cell is one quarter, from 2014 Q1 to 2026 Q4.

const QUARTERS = 52;
const WIDTH = 640;
const HEIGHT = 70;
const MID = 44;
const STEP = WIDTH / QUARTERS;
const FIRST_YEAR = 2014;
const YEAR_SPAN = 13;
const YEARS = [2014, 2016, 2018, 2020, 2022, 2024, 2026];
const GRID_COLUMNS = 33;
const GRID_COLUMN_GAP = 20;
const GRID_ROWS = 5;
const GRID_ROW_GAP = 17.5;
const MAJOR_EVERY_COLUMN = 4;
const MAJOR_EVERY_ROW = 2;
const REVIVAL_BEAT = 30;

/** The height of each quarter's beat, 0 where the original has stopped. */
function historyBeat(beatFrom: number): number[] {
  return Array.from({ length: QUARTERS }, (_, q) =>
    q < beatFrom ? Number((0.45 + 0.5 * Math.abs(Math.sin(q * 2.17))).toFixed(2)) : 0,
  );
}

function pulse(x: number, a: number): string {
  const at = (k: number) => (x + STEP * k).toFixed(1);
  return (
    ` L${at(0.28)} ${MID} L${at(0.38)} ${MID + 4} L${at(0.5)} ${(MID - a).toFixed(1)}` +
    ` L${at(0.62)} ${(MID + a * 0.34).toFixed(1)} L${at(0.72)} ${MID} L${at(1)} ${MID}`
  );
}

export function History({ detail }: { detail: RevivalDetail }) {
  const { pkg, beatFrom, beatRevival } = detail;
  let old = `M0 ${MID}`;
  historyBeat(beatFrom).forEach((v, i) => {
    if (i < beatFrom) old += pulse(i * STEP, 6 + v * 30);
  });
  const flatFrom = beatFrom * STEP;
  const flatTo = beatRevival * STEP;
  let revival = `M${flatTo.toFixed(1)} ${MID}`;
  for (let i = beatRevival; i < QUARTERS; i++) revival += pulse(i * STEP, REVIVAL_BEAT);

  return (
    <figure className="rv-plot rv-plot-paper rv-ecg">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT + 16}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${pkg}: activity until ${detail.releasedOn}, then a flatline, then the revival from ${detail.revivedOn}.`}
      >
        <g className="rv-plot-grid">
          {Array.from({ length: GRID_COLUMNS }, (_, i) => (
            <line
              key={`v${i}`}
              x1={i * GRID_COLUMN_GAP}
              y1={0}
              x2={i * GRID_COLUMN_GAP}
              y2={HEIGHT}
              className={i % MAJOR_EVERY_COLUMN === 0 ? "major" : ""}
            />
          ))}
          {Array.from({ length: GRID_ROWS }, (_, i) => (
            <line
              key={`h${i}`}
              x1={0}
              y1={i * GRID_ROW_GAP}
              x2={WIDTH}
              y2={i * GRID_ROW_GAP}
              className={i % MAJOR_EVERY_ROW === 0 ? "major" : ""}
            />
          ))}
        </g>
        {beatFrom > 0 && <path d={old} className="rv-plot-trace" />}
        <path d={`M${flatFrom.toFixed(1)} ${MID} L${flatTo.toFixed(1)} ${MID}`} className="rv-plot-flat" />
        <path d={revival} className="rv-trace" />
        {YEARS.map((y) => (
          <text key={y} x={((y - FIRST_YEAR) / YEAR_SPAN) * WIDTH + 2} y={HEIGHT + 13} className="rv-plot-year">
            {y}
          </text>
        ))}
      </svg>
      <figcaption className="rv-ecg-cap">
        <span>
          {pkg} {detail.original}: released {detail.releasedOn}
        </span>
        <span className="red">
          @lich-afterlife/{pkg}: revived {detail.revivedOn}
        </span>
      </figcaption>
    </figure>
  );
}
