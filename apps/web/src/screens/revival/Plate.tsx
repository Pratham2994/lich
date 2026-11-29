import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useFilm } from "../../film/useFilm";
import type { FilmView } from "../../film/view";
import { formatNumber } from "../../lib/format";
import type { PlateBone } from "../../lib/view";
import { PHONE, useMedia, useReducedMotion } from "../../shell/hooks";
import { BlankFilm } from "../../ui/Film";
import { PencilCircle } from "../../ui/Pencil";
import { BASE, CLOSEUP_SPAN, TINT, playCount, playMarks, plateFrame, primePlate, settlePlate } from "./timeline";

// The hero plate: a close-up of the fracture the revival set, the old film
// ghosted over the fixed one. The count and the pencil marks are plain React
// and GSAP over the film.

// X's pencil ring round the fracture, smaller on a phone where the plate is.
const RING_RX = 70;
const RING_RY = 54;
const RING_SEED = 5;
const RING_PHONE_SCALE = 0.6;

type Phase = "run" | "set";

export type PlateState = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  markRef: RefObject<HTMLDivElement | null>;
  view: FilmView | null;
  count: number;
  phase: Phase;
};

export function usePlate(plate: PlateBone, total: number): PlateState {
  const reduced = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(reduced ? total : 0);
  const [phase, setPhase] = useState<Phase>(reduced ? "set" : "run");

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "closeup",
      reduced,
      closeupTarget: plate,
      closeupSpan: CLOSEUP_SPAN,
      frame: plateFrame,
      // The film itself shows the break; the second exposure shows it set.
      second: { mode: "ghost", pose: { heal: { [plate]: 1 } } },
      onFrame: (points) => {
        const p = points[plate];
        const el = markRef.current;
        if (p && el) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      },
    }),
    [reduced, plate],
  );

  useLayoutEffect(() => {
    if (view) {
      view.state.tint.setRGB(...TINT);
      view.state.base.setRGB(...BASE);
    }
    if (reduced) {
      if (view) settlePlate(view);
      setCount(total);
      setPhase("set");
      return;
    }
    setCount(0);
    setPhase("run");
    if (view) primePlate(view);
    const tl = playCount(view, total, setCount, () => setPhase("set"));
    return () => {
      tl.kill();
    };
  }, [view, reduced, total]);

  // Without WebGL there are no film points to follow, so the ring sits where
  // the close-up would have put the fracture.
  useLayoutEffect(() => {
    if (view !== null || phase !== "set") return;
    const box = canvasRef.current?.parentElement;
    const el = markRef.current;
    if (!box || !el) return;
    const f = plateFrame(box.clientWidth);
    el.style.transform = `translate3d(${(f.cx * box.clientWidth).toFixed(1)}px, ${(f.cy * box.clientHeight).toFixed(1)}px, 0)`;
  }, [view, phase]);

  return { canvasRef, markRef, view, count, phase };
}

export function Plate({ state, note }: { state: PlateState; note: string }) {
  const { canvasRef, markRef, view, phase } = state;
  return (
    <div className="rv-plate">
      <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      {view === null && (
        <div className="film-canvas" aria-hidden="true">
          <BlankFilm />
        </div>
      )}
      {phase === "set" && <PlateMarks markRef={markRef} note={note} />}
    </div>
  );
}

// The pencil ring and the note follow the fracture once the count ends.
function PlateMarks({ markRef, note }: { markRef: RefObject<HTMLDivElement | null>; note: string }) {
  const reduced = useReducedMotion();
  const k = useMedia(PHONE) ? RING_PHONE_SCALE : 1;
  useLayoutEffect(() => {
    const el = markRef.current;
    if (reduced || !el) return;
    const ctx = playMarks(el);
    return () => ctx.revert();
  }, [markRef, reduced]);
  return (
    <div className="rv-mark" ref={markRef} aria-hidden="true">
      <div className="rv-mark-in">
        <PencilCircle rx={RING_RX * k} ry={RING_RY * k} seed={RING_SEED} />
        <p className="hand-note">{note}</p>
      </div>
    </div>
  );
}

export function Count({ n, total, label }: { n: number; total: number; label: string }) {
  return (
    <p className="rv-count">
      <span className="rv-num">{formatNumber(n)}</span>
      <span className="rv-of">
        of {formatNumber(total)} {label}
      </span>
    </p>
  );
}
