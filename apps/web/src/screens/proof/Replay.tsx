import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatNumber } from "../../lib/format";
import type { ProofView, ReplayRow } from "../../lib/view";

// The replay as a grid: one square per recorded call, filled as the count
// runs. The one allowed difference (the attack input) is red; on a fail, the
// call that disagrees is the last square, left open in deep red. Pointing at
// a square names its call, and where the proof data has the call, shows what
// both copies answered. Arrow keys step through those calls.

type Kind = "same" | "slow" | "allowed" | "fail";
type Known = { at: number; call: string; kind: Kind; before: string; after: string };

/** Space between squares, and the tallest the grid may get, in CSS px. */
const GAP = 1;
const MAX_H = 320;
const CELL_MAX = 8;
const CELL_MIN = 2;
/** A pointer within this many squares of a known call picks that call. */
const SNAP = 3;
/** The ring drawn round the red square, in px past its edge. */
const RING = 5;
/** Where the tip sits off the pointer, and the widest it gets, in px. */
const TIP_OFF = 14;
const TIP_W = 300;
const TIP_FLIP_Y = 130;

function knownCalls(proof: ProofView, rows: ReplayRow[], total: number, fail: boolean): Known[] {
  const list: Omit<Known, "at">[] = [];
  // The replay's bug row is the attack input, which gets its own entry below.
  for (const r of rows) if (!r.bug) list.push({ call: r.call, kind: "same", before: r.before, after: r.after });
  for (const s of proof.slow) list.push({ call: s.call, kind: "slow", before: s.before, after: s.after });
  list.splice(Math.floor(list.length / 2), 0, {
    call: proof.attack.call,
    kind: "allowed",
    before: proof.attack.before,
    after: proof.attack.after,
  });
  // Spread over the grid so each can be found; the failing call is the last square.
  const spread = list.map((k, i) => ({ ...k, at: Math.floor(((i + 1) * total) / (list.length + 1)) }));
  if (fail) spread.push({ call: proof.fail.call, kind: "fail", before: proof.fail.oldAnswer, after: proof.fail.newAnswer, at: total - 1 });
  return spread;
}

function layout(width: number, total: number): { cell: number; cols: number; rows: number } {
  for (let cell = CELL_MAX; cell >= CELL_MIN; cell--) {
    const cols = Math.max(1, Math.floor((width + GAP) / (cell + GAP)));
    const rows = Math.ceil(total / cols);
    if (rows * (cell + GAP) - GAP <= MAX_H || cell === CELL_MIN) return { cell, cols, rows };
  }
  return { cell: CELL_MIN, cols: 1, rows: total };
}

type Tip = { x: number; y: number; at: number };

const WHAT: Record<Kind, string> = {
  same: "Same answer from both copies.",
  slow: "Same answer, within the slow-case rule.",
  allowed: "The one allowed difference: the attack input.",
  fail: "This call disagrees.",
};

export function ReplayGrid({
  proof,
  rows,
  total,
  count,
  done,
  fail,
}: {
  proof: ProofView;
  rows: ReplayRow[];
  total: number;
  count: number;
  done: boolean;
  fail: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<Tip | null>(null);
  const [step, setStep] = useState(-1);
  const known = useMemo(() => knownCalls(proof, rows, total, fail), [proof, rows, total, fail]);
  const { cell, cols, rows: lines } = layout(width, total);
  const pitch = cell + GAP;
  const height = Math.max(0, lines * pitch - GAP);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Redrawn when the count moves (a few dozen steps) or the size changes.
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(c);
    const color = (name: string) => css.getPropertyValue(name).trim();
    g.clearRect(0, 0, width, height);
    // Squares not replayed yet first, then the replayed run, each as rows of one path.
    const filled = Math.min(count, total);
    const paint = (from: number, to: number, fill: string) => {
      g.fillStyle = fill;
      g.beginPath();
      for (let i = from; i < to; i++) g.rect((i % cols) * pitch, Math.floor(i / cols) * pitch, cell, cell);
      g.fill();
    };
    paint(filled, total, color("--rg-empty"));
    paint(0, filled, color("--rg-same"));
    for (const k of known) {
      const x = (k.at % cols) * pitch;
      const y = Math.floor(k.at / cols) * pitch;
      const red = (k.kind === "allowed" && k.at < filled) || (k.kind === "fail" && done);
      if (!red) continue;
      g.fillStyle = color(k.kind === "fail" ? "--rg-fail" : "--rg-diff");
      g.fillRect(x, y, cell, cell);
      if (done) {
        g.strokeStyle = g.fillStyle;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x + cell / 2, y + cell / 2, cell / 2 + RING, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }, [width, height, count, total, cols, pitch, cell, done, known]);

  const nearest = (at: number): number => {
    const r = Math.floor(at / cols);
    const col = at % cols;
    let best = at;
    let dist = SNAP + 1;
    for (const k of known) {
      const d = Math.max(Math.abs(Math.floor(k.at / cols) - r), Math.abs((k.at % cols) - col));
      if (d < dist) {
        dist = d;
        best = k.at;
      }
    }
    return best;
  };

  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const scale = r.width / Math.max(1, width);
    const x = (e.clientX - r.left) / scale;
    const y = (e.clientY - r.top) / scale;
    const col = Math.floor(x / pitch);
    const at = Math.floor(y / pitch) * cols + col;
    if (col >= cols || at < 0 || at >= total) {
      setTip(null);
      return;
    }
    setTip({ x, y, at: nearest(at) });
  };

  const onKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (dir === 0 && e.key !== "Escape") return;
    e.preventDefault();
    if (e.key === "Escape") {
      setTip(null);
      setStep(-1);
      return;
    }
    const next = (step + dir + known.length) % known.length;
    const k = known[next];
    if (!k) return;
    setStep(next);
    setTip({ x: (k.at % cols) * pitch + cell / 2, y: Math.floor(k.at / cols) * pitch + cell / 2, at: k.at });
  };

  const k = tip ? known.find((c) => c.at === tip.at) : undefined;
  const replayed = tip !== null && (done || tip.at < count);
  const named = k !== undefined && (replayed || k.kind === "fail") ? k : undefined;
  const what = named ? WHAT[named.kind] : "";
  let tipText = "";
  if (tip && named) {
    tipText = `${named.call}. ${what} ${named.kind === "slow" ? "Time" : "Answer"} before: ${named.before}. After: ${named.after}.`;
  } else if (tip) {
    tipText = `Call ${formatNumber(tip.at + 1)} of ${formatNumber(total)}. ${replayed ? "Same answer from both copies." : "Not replayed yet."}`;
  }
  const tipLeft = tip ? Math.min(Math.max(tip.x, Math.min(TIP_W, width) / 2), width - Math.min(TIP_W, width) / 2) : 0;
  const below = tip !== null && tip.y < TIP_FLIP_Y;

  return (
    <figure className="rg">
      <div className="rg-box" ref={box}>
        <canvas
          ref={canvas}
          className="rg-canvas"
          style={{ width: `${width}px`, height: `${height}px` }}
          tabIndex={0}
          role="img"
          aria-label={`${formatNumber(total)} replayed calls, one square each. ${
            fail ? "One call disagrees." : "All give the same answer except the attack input, which the rule allows."
          } Use the arrow keys to read the calls the report names.`}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setTip(null)}
          onKeyDown={onKey}
          onBlur={() => setTip(null)}
        />
        {tip && (
          <div
            className={`rg-tip${below ? " is-below" : ""}`}
            style={{ left: `${tipLeft}px`, top: `${tip.y + (below ? TIP_OFF : -TIP_OFF)}px`, maxWidth: `${Math.min(TIP_W, width)}px` }}
            aria-hidden="true"
          >
            {named ? (
              <>
                <code className="rg-call">{named.call}</code>
                <dl className="rg-ans">
                  <div>
                    <dt>{named.kind === "slow" ? "Time before" : "Old copy"}</dt>
                    <dd>{named.before}</dd>
                  </div>
                  <div>
                    <dt>{named.kind === "slow" ? "Time after" : "Fixed copy"}</dt>
                    <dd className={named.kind === "allowed" || named.kind === "fail" ? "is-red" : undefined}>{named.after}</dd>
                  </div>
                </dl>
                <p className="rg-what">{what}</p>
              </>
            ) : (
              <p className="rg-what">{tipText}</p>
            )}
          </div>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {tipText}
      </p>
      <figcaption className="rg-cap">
        <span>
          <i className="rg-key is-same" aria-hidden="true" /> Same answer
        </span>
        <span>
          <i className="rg-key is-diff" aria-hidden="true" /> The allowed difference
        </span>
        {fail && (
          <span>
            <i className="rg-key is-fail" aria-hidden="true" /> Disagrees
          </span>
        )}
        <span className="rg-hint">Point at a square to read its call.</span>
      </figcaption>
    </figure>
  );
}
