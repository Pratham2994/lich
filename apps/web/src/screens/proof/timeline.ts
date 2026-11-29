import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";
import type { Darkroom } from "./scene";

// The plate develops as the replay count runs, and the pencil marks are drawn
// over the plate when it settles. Durations, delays and eases are motion
// tokens; the numbers below are X's counts and positions.

export type PlatePhase = "wait" | "run" | "set" | "fail";

export type PlateRun = {
  total: number;
  /** Where the count stops (total on a pass) */
  stopAt: number;
  fail: boolean;
};

export type PlateHooks = {
  onCount: (n: number) => void;
  onPhase: (phase: PlatePhase) => void;
};

/** The count and the films move in this many snapped steps. */
const PLATE_STEPS = 30;
/** How far apart the films stay when one call differs (1 is fully apart). */
const APART_FAIL = 0.42;
const APART_PASS = 0;
/** Positions inside the develop timeline. */
const CLUNK_AT = "<0.1";
const FACE_AT = "+=1.1";
/** A drawn pencil path is one dash long, so an offset of 1 hides it. */
const STROKE_HIDDEN = 1;
const NOTE_HIDDEN = "inset(-20% 100% -20% 0)";

/** GSAP's stepped ease for a count of steps, such as "steps(30)". */
export function stepsEase(n: number): string {
  return `steps(${n})`;
}

/** Reduced motion: the plate is shown as it ends. */
export function settlePlate(room: Darkroom, run: PlateRun, hooks: PlateHooks): void {
  room.setApart(run.fail ? APART_FAIL : APART_PASS);
  room.ghost.mix = run.fail ? 1 : 0;
  hooks.onCount(run.stopAt);
  hooks.onPhase(run.fail ? "fail" : "set");
}

/** The films slide into line while the count runs. Kill the returned timeline on unmount. */
export function playPlate(room: Darkroom, run: PlateRun, hooks: PlateHooks): gsap.core.Timeline {
  const end = run.fail ? APART_FAIL : APART_PASS;
  const n = { v: 0, apart: 1 };
  room.ghost.mix = 1;
  room.setApart(1);
  hooks.onCount(0);
  hooks.onPhase("run");
  const tl = gsap.timeline({ delay: sec("--dur-proof-start") });
  tl.to(n, {
    v: run.stopAt,
    apart: end,
    duration: run.fail ? sec("--dur-proof-develop-fail") : sec("--dur-proof-develop"),
    ease: stepsEase(PLATE_STEPS),
    onUpdate: () => {
      hooks.onCount(Math.round(n.v));
      room.setApart(n.apart);
    },
  });
  if (run.fail) {
    tl.call(() => hooks.onPhase("fail"));
    tl.call(() => room.showFace(), [], FACE_AT);
  } else {
    tl.to(room.ghost, { mix: 0, duration: sec("--dur-proof-ghost-out"), ease: ease("--ease-js-proof-in") });
    tl.call(
      () => {
        room.clunk();
        hooks.onPhase("set");
      },
      [],
      CLUNK_AT,
    );
  }
  return tl;
}

/** The pencil ring and the note under it are drawn in. Revert the context on unmount. */
export function playMarks(root: Element): gsap.Context {
  return gsap.context(() => {
    gsap.from(".stroke", {
      strokeDashoffset: STROKE_HIDDEN,
      duration: sec("--dur-sign-in-pencil-draw"),
      ease: ease("--ease-js-pencil"),
    });
    gsap.from(".hand-note", {
      clipPath: NOTE_HIDDEN,
      duration: sec("--dur-proof-note"),
      ease: ease("--ease-js-proof-note"),
      delay: sec("--dur-proof-note-delay"),
    });
  }, root);
}
