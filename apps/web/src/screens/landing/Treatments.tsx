import { gsap } from "gsap";
import { useLayoutEffect, useRef } from "react";
import { useFilm } from "../../film/useFilm";
import type { Frame, Pose, ScreenPoint } from "../../film/view";
import { SampleStamp } from "../../shell/SampleStamp";
import { useReducedMotion } from "../../shell/hooks";
import { Clips } from "../../ui/Film";
import { PencilCircle } from "../../ui/Pencil";
import { playTreatments } from "./timeline";
import "./treatments.css";

// The three treatments, each written in pencil by its fracture on a close-up
// of the chest. On a phone the notes do not fit beside the circles, so the
// film keeps the pencil words and the lines are listed under it.

type Treatment = {
  id: string;
  kind: string;
  line: string;
  /** The pencil ring, [rx, ry] in px: 6 px wider than the hero's ring round the same fracture. */
  ring: readonly [number, number];
};

const TREATMENTS: readonly Treatment[] = [
  {
    id: "left-pad",
    kind: "Remove",
    line: "One call site. String.prototype.padStart does the same job, so the package goes.",
    ring: [41, 35],
  },
  {
    id: "request",
    kind: "Replace",
    line: "Move to undici, which Node 18+ ships as fetch. Lich lists every call site that changes.",
    ring: [44, 37],
  },
  {
    id: "url-regex",
    kind: "Revive",
    line: "No fix upstream and nothing gives the same answers. Lich keeps it and swaps in a fixed copy, with proof.",
    ring: [52, 43],
  },
];

/** The close-up centres on the middle of the three fractures. */
const TARGETS = ["url-regex", "left-pad", "request"];
const SPAN = 4.4;
const POSE: Partial<Pose> = { rotY: -0.06, rotX: 0.03 };
/** On a narrow film the camera pulls back, so all three fractures stay in frame. */
const FIT = 0.5;
const frame = (w: number, h: number): Frame => ({ cx: 0.5, cy: 0.5, h: Math.min(1, (w / h) * FIT) });

function place(map: Record<string, HTMLElement | null>, points: Record<string, ScreenPoint>): void {
  for (const [id, el] of Object.entries(map)) {
    const p = points[id];
    if (el && p) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
  }
}

export function Treatments() {
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marks = useRef<Record<string, HTMLDivElement | null>>({});

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "closeup",
      reduced,
      closeupTarget: TARGETS,
      closeupSpan: SPAN,
      pose: POSE,
      frame,
      onFrame: (points) => place(marks.current, points),
    }),
    [reduced],
  );

  // Under reduced motion the film, the circles and the notes show at rest.
  useLayoutEffect(() => {
    if (!view || !root.current || reduced) return;
    const ctx = gsap.context(() => playTreatments(view), root);
    return () => ctx.revert();
  }, [view, reduced]);

  return (
    <section className="treat" ref={root} aria-labelledby="treat-h">
      <header className="sec-head">
        <h2 className="display-2" id="treat-h">
          Three fractures.
          <br />
          Three treatments.
        </h2>
        <p className="sec-lede">
          Lich reads the lockfile, checks each package against OSV, npm and GitHub, and suggests one treatment per dead
          package. You pick. Each fix arrives as a pull request.
        </p>
      </header>
      <div className="panel treat-panel">
        <Clips />
        <div className="film treat-board">
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          <span className="edge edge-top" aria-hidden="true">
            <span>Detail</span>
            <span>Chest, ribs 6 to 9</span>
            <span>Your project</span>
          </span>
          <div className="marks treat-marks">
            {TREATMENTS.map((t, i) => (
              <div
                key={t.id}
                className={`mark tmark-${t.id}`}
                ref={(el) => {
                  marks.current[t.id] = el;
                }}
              >
                <PencilCircle rx={t.ring[0]} ry={t.ring[1]} seed={i * 11 + 5} />
                <div className="treat-note">
                  <p className="tn-kind hand-note">{t.kind}</p>
                  <div className="tn-body">
                    <p className="tn-pkg">{t.id}</p>
                    <p className="tn-line">{t.line}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <SampleStamp className="treat-stamp" tilt={5} example />
        </div>
      </div>
      <ol className="treat-list">
        {TREATMENTS.map((t) => (
          <li key={t.id}>
            <p className="tn-kind hand-note">{t.kind}</p>
            <p className="tn-pkg">{t.id}</p>
            <p className="tn-line">{t.line}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
