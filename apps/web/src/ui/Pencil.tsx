import { classes } from "./classes";

// Red china-marker marks: rough strokes with the waxy edge of the "grease"
// filter. A path with pathLength 1 is one dash long, so a screen draws the
// mark in by moving its dash offset from 1 to 0.

const GREASE = "url(#grease)";
const STROKE = 3.4;

// A small seeded generator, so a mark keeps the same wobble on every render
// and on every device.
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// A hand-drawn ring: a little more than one turn, with a wobble of two and
// three lobes, and an overshoot where the pencil runs past its start.
export function roughEllipse(rx: number, ry: number, seed = 1, turns = 1.14): string {
  const next = seeded(seed);
  const phase2 = next() * 6.28;
  const phase3 = next() * 6.28;
  const start = next() * 6.28;
  const points = 64;
  const parts: string[] = [];
  for (let i = 0; i <= points; i++) {
    const t = i / points;
    const angle = start + t * turns * Math.PI * 2;
    const overshoot = t > 0.9 ? 0.07 * (t - 0.9) * 10 : 0;
    const wobble = 1 + 0.06 * Math.sin(angle * 2 + phase2) + 0.035 * Math.sin(angle * 3 + phase3) + overshoot;
    const x = (Math.cos(angle) * rx * wobble).toFixed(1);
    const y = (Math.sin(angle) * ry * wobble).toFixed(1);
    parts.push(`${i === 0 ? "M" : "L"}${x} ${y} `);
  }
  return parts.join("");
}

type CircleProps = {
  rx: number;
  ry: number;
  seed?: number;
  className?: string;
  stroke?: number;
};

// A ring round a bone, a word or a choice. The box is centred on the ring
// and leaves room for the wobble and the overshoot.
export function PencilCircle({ rx, ry, seed = 1, className, stroke = STROKE }: CircleProps) {
  const pad = 12;
  const width = rx * 2.4 + pad * 2;
  const height = ry * 2.4 + pad * 2;
  return (
    <svg
      className={classes("pencil-circle", className)}
      width={width}
      height={height}
      viewBox={`${-width / 2} ${-height / 2} ${width} ${height}`}
      aria-hidden="true"
    >
      <path d={roughEllipse(rx, ry, seed)} pathLength={1} className="stroke" strokeWidth={stroke} filter={GREASE} />
    </svg>
  );
}

// An arrow on a 200 by 160 box that stretches to its container. The screen
// gives the shaft and the head, because each arrow points somewhere else.
export function PencilArrow({ d, head, className }: { d: string; head: string; className?: string }) {
  return (
    <svg className={classes("pencil-arrow", className)} viewBox="0 0 200 160" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} pathLength={1} className="stroke" strokeWidth={STROKE} filter={GREASE} />
      <path d={head} pathLength={1} className="stroke head" strokeWidth={STROKE} filter={GREASE} />
    </svg>
  );
}

// The marks under a note sit on a 200 by 20 strip that stretches to the
// note's width.
type StripProps = { className?: string };

// A tick. "strip" puts it at the right end of a note's strip, as the guide
// marks a success; "small" is a 20 px tick for a list of steps.
export function PencilTick({ className, size = "strip" }: StripProps & { size?: "strip" | "small" }) {
  if (size === "small") {
    return (
      <svg className={classes("pencil-tick", className)} viewBox="0 0 20 20" aria-hidden="true">
        {/* No pathLength here: the scan log's tick has none, and its dash
            pattern is part of how it looks. */}
        <path d="M3 11 l5 5 l10 -12" className="stroke" />
      </svg>
    );
  }
  return (
    <svg className={classes("pencil-tick", className)} viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true">
      <path d="M150 9 l10 8 l26 -16" pathLength={1} className="stroke" strokeWidth={3} filter={GREASE} />
    </svg>
  );
}

// Two rough lines through a note, as the guide marks an error.
export function PencilStrike({ className }: StripProps) {
  return (
    <svg className={classes("pencil-strike", className)} viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M2 8 C 40 3, 80 13, 120 7 S 180 4, 198 9 M10 15 C 60 11, 120 18, 190 13"
        pathLength={1}
        className="stroke"
        strokeWidth={3}
        filter={GREASE}
      />
    </svg>
  );
}
