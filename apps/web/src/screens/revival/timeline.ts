import { gsap } from "gsap";
import type { FilmView, Frame } from "../../film/view";
import { BREAKPOINTS } from "../../shell/hooks";
import { ease, sec } from "../../motion/tokens";

// The plate on a revival page: the old film ghosted over the fixed one, the
// two sliding into line while the count runs, then the ghost fades, the
// pencil rings the fracture and writes "Healed.". Durations and eases are
// motion tokens; the numbers below are X's positions.

/** How much of the scene the close-up spans, in scene units. */
export const CLOSEUP_SPAN = 2.3;
/** The darkroom's red light on the film and its near-black base, as RGB from 0 to 1. */
export const TINT = [1, 0.46, 0.4] as const;
export const BASE = [0.055, 0.018, 0.016] as const;
/** The old film starts this far off the fixed one, in UV, and slides into line. */
const GHOST_FROM = { x: 0.075, y: -0.02 };
/** Where the plate sits in the hero, in layout pixels: kept clear on the left, and on the right for the guide. */
const PLATE_LEFT = 40;
const PLATE_RIGHT = 440;
const PLATE_RIGHT_SHORT = 380;
/** The plate's centre as a share of the hero's height, a little high so the first sheet pegs over its frame. */
const PLATE_CY = 0.38;
const PLATE_CY_SHORT_LIFT = 0.05;
const PLATE_CY_MEDIUM_LIFT = 0.045;
/** On a phone or tablet the plate has its own box above the report. */
const FRAME_NARROW: Frame = { cx: 0.5, cy: 0.42, h: 1 };
/** --bp-medium-h: up to this height the plate also sits a little higher. */
const MEDIUM_H = "(max-height: 920px)";
const NARROW = `(max-width: ${BREAKPOINTS.narrow}px)`;
const SHORT = `(max-height: ${BREAKPOINTS.short}px)`;
/** A drawn pencil path is one dash long, so an offset of 1 hides it. */
const STROKE_HIDDEN = 1;
/** The note starts clipped away from the right, and is written in from the left. */
const NOTE_CLIPPED = "inset(-20% 100% -20% 0)";

/** Where the Skeleton's close-up sits in the plate's box. */
export function plateFrame(w: number): Frame {
  if (window.matchMedia(NARROW).matches) return FRAME_NARROW;
  const short = window.matchMedia(SHORT).matches;
  const right = short ? PLATE_RIGHT_SHORT : PLATE_RIGHT;
  const lift = short ? PLATE_CY_SHORT_LIFT : window.matchMedia(MEDIUM_H).matches ? PLATE_CY_MEDIUM_LIFT : 0;
  return { cx: (PLATE_LEFT + (w - PLATE_LEFT - right) / 2) / Math.max(1, w), cy: PLATE_CY - lift, h: 1 };
}

/** The two films apart, the old one showing. */
export function primePlate(view: FilmView): void {
  view.state.ghost.x = GHOST_FROM.x;
  view.state.ghost.y = GHOST_FROM.y;
  view.state.ghostMix = 1;
  view.invalidate();
}

/** The end state: the films in line and the ghost gone. */
export function settlePlate(view: FilmView): void {
  view.state.ghost.x = 0;
  view.state.ghost.y = 0;
  view.state.ghostMix = 0;
  view.invalidate();
}

/**
 * The count runs from 0 to `total` while the films slide into line, then the
 * ghost fades and `onSet` is called. `view` is null where WebGL is missing:
 * the count and the marks still play. Kill the returned timeline on unmount.
 */
export function playCount(
  view: FilmView | null,
  total: number,
  setCount: (n: number) => void,
  onSet: () => void,
): gsap.core.Timeline {
  const n = { v: 0 };
  const run = { duration: sec("--dur-revival-count"), ease: ease("--ease-js-revival-count") };
  const tl = gsap.timeline({ delay: sec("--dur-revival-start") });
  tl.to(n, { ...run, v: total, onUpdate: () => setCount(Math.round(n.v)) }, 0);
  if (view) tl.to(view.state.ghost, { ...run, x: 0, y: 0 }, 0);
  if (view) {
    tl.to(view.state, { ghostMix: 0, duration: sec("--dur-revival-ghost-out"), ease: ease("--ease-js-revival-ghost-out") });
  }
  tl.call(onSet);
  return tl;
}

/** The pencil ring draws in, then the note writes. Revert the context on unmount. */
export function playMarks(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".stroke", {
      strokeDashoffset: STROKE_HIDDEN,
      duration: sec("--dur-revival-mark"),
      ease: ease("--ease-js-pencil"),
    });
    gsap.from(".hand-note", {
      clipPath: NOTE_CLIPPED,
      duration: sec("--dur-revival-note"),
      delay: sec("--dur-revival-note-delay"),
      ease: ease("--ease-js-revival-note"),
    });
  }, root);
}
