import { gsap } from "gsap";
import { useLayoutEffect, useRef } from "react";
import { useFilm } from "../../film/useFilm";
import type { Frame } from "../../film/view";
import { replaySample } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { SampleStamp } from "../../shell/SampleStamp";
import { useReducedMotion } from "../../shell/hooks";
import { Arrow } from "../../ui/icons";
import { PencilCircle } from "../../ui/Pencil";
import { armProofReplay, finishProofReplay, proofReplay } from "./timeline";
import "./proof.css";

// A preview of the darkroom: the old film and the fixed film laid on top of
// each other, the fixed one a ghost second exposure that slides into line
// while the count of matching calls runs up.

/** The fracture the close-up looks at, and the fixed film shows set. */
const TARGET = "url-regex";
const SPAN = 2.3;
/** Below this film width the camera pulls back a little. */
const NARROW_W = 700;
const FRAME_NARROW: Frame = { cx: 0.5, cy: 0.5, h: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.5, cy: 0.5, h: 1 };
const frame = (w: number): Frame => (w < NARROW_W ? FRAME_NARROW : FRAME_WIDE);
/** The darkroom's red light on the film, and its near-black base, as RGB from 0 to 1. */
const TINT = [1, 0.46, 0.4] as const;
const BASE = [0.055, 0.018, 0.016] as const;

export function ProofPreview() {
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const total = replaySample().totalCalls;

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "closeup",
      reduced,
      closeupTarget: TARGET,
      closeupSpan: SPAN,
      second: { mode: "ghost", pose: { heal: { [TARGET]: 1 } } },
      frame,
    }),
    [reduced],
  );

  useLayoutEffect(() => {
    if (!view || !root.current) return;
    view.state.tint.setRGB(...TINT);
    view.state.base.setRGB(...BASE);
    const show = (n: number) => {
      if (countRef.current) countRef.current.textContent = formatNumber(n);
    };
    const ctx = gsap.context(() => {
      const tl = proofReplay(view, total, show);
      tlRef.current = tl;
      if (reduced) finishProofReplay(view, tl);
      else armProofReplay(tl);
    }, root);
    return () => {
      tlRef.current = null;
      ctx.revert();
    };
  }, [view, reduced, total]);

  const replay = () => {
    const tl = tlRef.current;
    if (!tl) return;
    if (reduced) tl.progress(1);
    else tl.play(0);
  };

  return (
    <section className="proof-prev" id="proof" ref={root} aria-labelledby="pp-h">
      <div className="pp-grid">
        <div className="pp-copy">
          <h2 className="display-2" id="pp-h">
            Same answers.
            <br />
            <span className="pp-red">Except the bug.</span>
          </h2>
          <p className="sec-lede">
            While your tests run, Lich records every call your code makes into the dead package: the input, the answer,
            any error. That record is the soul. Kiro writes the smallest fix it can. Then plain code replays every
            recorded call against the fixed copy.
          </p>
          <p className="pp-count" aria-live="off">
            <span className="pp-num" ref={countRef}>
              {formatNumber(total)}
            </span>
            <span className="pp-of">of {formatNumber(total)} calls match, in the url-regex example</span>
          </p>
          <dl className="pp-attack">
            <div>
              <dt>Attack input, before</dt>
              <dd>
                <span className="bar bar-long" /> over 10 s
              </dd>
            </div>
            <div>
              <dt>After</dt>
              <dd>
                <span className="bar bar-short" /> 2 ms
              </dd>
            </div>
          </dl>
          <div className="pp-actions">
            <a className="btn btn-primary" href="/how-it-works">
              How the proof works
              <Arrow />
            </a>
            <button type="button" className="btn btn-ghost" onClick={replay}>
              Run the replay again
            </button>
          </div>
        </div>
        <div className="pp-plate">
          <div className="pp-safelight" aria-hidden="true" />
          <div className="pp-frame">
            <div className="film pp-film">
              <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
              <span className="edge edge-top" aria-hidden="true">
                <span>Double exposure</span>
                <span>url-regex 5.0.0</span>
                <span>@lich-afterlife/url-regex 1.0.0</span>
              </span>
              <div className="pp-set" aria-hidden="true">
                <PencilCircle rx={70} ry={56} seed={5} />
                <p className="hand-note">Set. Locked in line.</p>
              </div>
            </div>
          </div>
          <p className="pp-cap mono-label">Old film and fixed film, laid on top of each other</p>
          <SampleStamp className="pp-stamp" tilt={-4} example />
        </div>
      </div>
    </section>
  );
}
