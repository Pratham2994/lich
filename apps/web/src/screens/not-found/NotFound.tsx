import { useLayoutEffect, useRef, type PointerEvent } from "react";
import { useApp, useGuide } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { classes } from "../../ui/classes";
import { PencilCircle } from "../../ui/Pencil";
import { TinyFilm } from "../../ui/TinyFilm";
import { EMPTY, LEAN, playTorch, showFound } from "./timeline";
import "./not-found.css";

// 404: the lights go out and a torch beam searches a wall of films, then
// finds one with no skeleton on it. The heading and the way back sit outside
// the dark, so they read from the first frame.

// Positions are % of the wall; v is the tiny film variant, -1 is the empty one.
const FILMS: readonly { x: number; y: number; r: number; v: number }[] = [
  { x: 6, y: 10, r: -3, v: 0 },
  { x: 30, y: 4, r: 2, v: 1 },
  { x: 56, y: 12, r: -1, v: 2 },
  { x: 80, y: 6, r: 3, v: 3 },
  { x: 12, y: 54, r: 2, v: 4 },
  { x: 38, y: 58, r: -2, v: -1 },
  { x: 64, y: 52, r: 1, v: 5 },
  { x: 86, y: 58, r: -3, v: 1 },
];

export function NotFound() {
  const { session } = useApp();
  const reduced = useReducedMotion();
  const heading = useScreenHeading();
  const wall = useRef<HTMLDivElement>(null);
  useGuide("Nobody by that name. Check the chart.", "empty");

  useLayoutEffect(() => {
    const el = wall.current;
    if (el === null) return;
    if (reduced) {
      showFound(el);
      return;
    }
    const tl = playTorch(el);
    return () => {
      tl.kill();
    };
  }, [reduced]);

  // After it lands, the beam leans a little towards the pointer.
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = wall.current;
    if (el === null || reduced || !el.classList.contains("is-found")) return;
    const box = el.getBoundingClientRect();
    const dx = ((e.clientX - box.left) / box.width) * 100 - EMPTY.x;
    const dy = ((e.clientY - box.top) / box.height) * 100 - EMPTY.y;
    el.style.setProperty("--bx", `${EMPTY.x + dx * LEAN}%`);
    el.style.setProperty("--by", `${EMPTY.y + dy * LEAN}%`);
  };

  return (
    <main className="nf" id="main" tabIndex={-1}>
      <div className="nf-copy">
        <h1 className="display-2" tabIndex={-1} ref={heading}>
          No such patient.
        </h1>
        <p className="nf-detail">
          There is no screen or repo at this address. It may have been discharged, or the link has a typo. (Error 404.)
        </p>
        <div className="nf-actions">
          <a className="btn btn-primary" href={session.signedIn ? "/repos" : "/"}>
            Back to radiology
          </a>
        </div>
      </div>
      <div className="nf-wall" ref={wall} onPointerMove={onMove} aria-hidden="true">
        {FILMS.map((f) => (
          <div
            key={`${f.x}-${f.y}`}
            className={classes("nf-film", f.v < 0 && "empty")}
            style={{ left: `${f.x}%`, top: `${f.y}%`, rotate: `${f.r}deg` }}
          >
            {f.v >= 0 ? <TinyFilm variant={f.v} /> : <span className="nf-blank">No skeleton</span>}
          </div>
        ))}
        <div className="nf-dark" />
        <div className="nf-found" style={{ left: `${EMPTY.x}%`, top: `${EMPTY.y}%` }}>
          <PencilCircle rx={92} ry={110} seed={13} />
          <p className="hand-note">Nobody home.</p>
        </div>
      </div>
    </main>
  );
}
