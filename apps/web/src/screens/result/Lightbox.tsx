import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { FilmView } from "../../film/view";
import { skeletonTree } from "../../lib/api";
import type { DeadView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { navigate } from "../../router";
import { SampleStamp } from "../../shell/SampleStamp";
import { Clips } from "../../ui/Film";
import { PencilCircle } from "../../ui/Pencil";
import { classes } from "../../ui/classes";

// The film on the lightbox, left of the report. A fine pointer reads each
// bone's name as it moves; a click on a broken one opens that package. On
// touch a tap shows the name for a moment, and a tap on a broken bone opens
// it with the click that follows.

// url-regex is the widest break, so X gives it the larger ring.
const RING_WIDE = { rx: 40, ry: 32 };
const RING = { rx: 32, ry: 26 };
// A film with many findings draws smaller rings, so neighbours on the spine and ribs do not overlap.
const RING_SMALL = { rx: 22, ry: 18 };
const MANY_FINDINGS = 8;
// Thin ribs are hard to hit, so a miss is tried again this far to each side.
const TOLERANCE_FINE = 6;
const TOLERANCE_TOUCH = 12;
// The tip sits below and right of the pointer, and flips to the left past
// this share of the film's width so it stays on the film.
const TIP_DX = 16;
const TIP_DY = 14;
const TIP_FLIP_AT = 0.55;
const STAMP_TILT = -6;

// Each rib's parent vertebra, so the tip can say "child of express".
const PARENT: ReadonlyMap<string, string> = new Map(
  skeletonTree().thoracic.flatMap((v) => v.children.map((child) => [child, v.name] as const)),
);

// The large-monitor root zoom. The film's box is measured in zoomed pixels,
// but the tip is placed in the film's own CSS pixels.
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  markRef: (id: string, el: HTMLDivElement | null) => void;
  view: FilmView | null;
  dead: readonly DeadView[];
  /** "acme/linkboard" */
  patient: string;
  /** True for the Sample_Patient, which carries the Sample_Stamp. */
  sample: boolean;
  /** The package route for a dead package. */
  packagePath: (id: string) => string;
  active: string | null;
  setActive: (id: string | null) => void;
  touch: boolean;
  /** The film is still developing: no marks, and nothing to point at yet. */
  loading: boolean;
};

export function Lightbox({
  canvasRef,
  markRef,
  view,
  dead,
  patient,
  sample,
  packagePath,
  active,
  setActive,
  touch,
  loading,
}: Props) {
  const filmRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const tipTimer = useRef(0);
  const [tip, setTip] = useState<string | null>(null);

  useEffect(() => () => window.clearTimeout(tipTimer.current), []);

  const tipDead = tip !== null && dead.some((d) => d.id === tip);

  const pickAt = (e: PointerEvent<HTMLDivElement>, tolerance: number) => {
    const film = filmRef.current;
    if (!view || !film || loading) return;
    let pkg = view.pick(e.clientX, e.clientY);
    for (const [dx, dy] of [
      [0, -tolerance],
      [0, tolerance],
      [-tolerance, 0],
      [tolerance, 0],
    ] as const) {
      if (pkg) break;
      pkg = view.pick(e.clientX + dx, e.clientY + dy);
    }
    const r = film.getBoundingClientRect();
    const t = tipRef.current;
    if (t) {
      const zoom = rootZoom();
      const x = (e.clientX - r.left) / zoom + TIP_DX;
      const y = (e.clientY - r.top) / zoom + TIP_DY;
      t.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      t.classList.toggle("flip", e.clientX - r.left > r.width * TIP_FLIP_AT);
    }
    setTip(pkg);
    setActive(pkg);
  };

  const clear = () => {
    setTip(null);
    setActive(null);
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    pickAt(e, TOLERANCE_TOUCH);
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(clear, ms("--dur-result-tip"));
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    pickAt(e, TOLERANCE_FINE);
  };

  const onLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") clear();
  };

  const onClick = () => {
    if (tip !== null && tipDead) navigate(packagePath(tip));
  };

  const parent = tip === null ? undefined : PARENT.get(tip);
  const where = tip === patient ? "the project" : parent !== undefined ? `child of ${parent}` : "direct dependency";

  return (
    <section className="rs-film-col" aria-label={`Film of ${patient}`}>
      <div className="panel rs-panel">
        <Clips />
        {/* The film is a picture to point at. Every package it shows a
            name for is also a link in the report, so keyboards use those. */}
        <div
          className={classes("film rs-film", tipDead && "is-pointing")}
          ref={filmRef}
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerLeave={onLeave}
          onClick={onClick}
        >
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          {!loading && (
            <div className={classes("marks rs-marks", dead.length > MANY_FINDINGS && "is-many")} aria-hidden="true">
              {dead.map((d, i) => {
                const ring = dead.length > MANY_FINDINGS ? RING_SMALL : d.id === "url-regex" ? RING_WIDE : RING;
                return (
                  <div
                    key={d.id}
                    className={classes("mark", `mark-${d.id}`, !sample && "is-auto", active === d.id && "is-active")}
                    ref={(el) => markRef(d.id, el)}
                  >
                    <PencilCircle rx={ring.rx} ry={ring.ry} seed={i * 5 + 2} />
                    <span className="mark-letter">{d.letter}</span>
                  </div>
                );
              })}
            </div>
          )}
          <div className={classes("bone-tip", tip !== null && "on")} ref={tipRef} aria-hidden="true">
            {tip !== null && (
              <>
                <b>{tip}</b>
                <span>
                  {where}
                  {tipDead ? (touch ? " · dead, opening" : " · dead, click to open") : ""}
                </span>
              </>
            )}
          </div>
          <span className="edge edge-top" aria-hidden="true">
            <span>Patient {patient}</span>
            <span>{loading ? "Developing" : touch ? "Tap a bone" : "Hover a bone"}</span>
          </span>
          {/* What each bone stands for, so a ring on the film says where the package sits. */}
          <span className="edge rs-legend">Spine: direct · Ribs: their children · Legs: deeper · Arms: dev</span>
          <span className="lead lead-r" aria-hidden="true">
            R
          </span>
          <span className="lead lead-l" aria-hidden="true">
            L
          </span>
          {sample && <SampleStamp className="rs-stamp" tilt={STAMP_TILT} />}
        </div>
      </div>
    </section>
  );
}
