import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The lights go out and a torch beam searches the wall, then lands on the
// empty film. The positions and radii are X's, in % of the wall and px; every
// duration and ease is a motion token.

/** The empty film, in % of the wall. */
export const EMPTY = { x: 38 + 7, y: 58 + 15 } as const;
/** Where the beam starts, in % of the wall. */
const START = { x: 92, y: 18 } as const;
/** The stops the beam searches, ending on the empty film. */
const PATH: readonly { x: number; y: number }[] = [
  { x: 84, y: 24 },
  { x: 60, y: 30 },
  { x: 22, y: 22 },
  { x: 14, y: 70 },
  { x: 70, y: 72 },
  { x: EMPTY.x, y: EMPTY.y },
];
/** Beam radius at rest, and while searching, in px. */
const REST_RADIUS = 150;
const START_RADIUS = 120;
/** Beam radius once it has landed, in px. */
const FOUND_RADIUS = 160;
/** Offsets in the timeline, in seconds. */
const LIGHTS_BACK_AT = 0.25;
const FLICKER_AT = 0.36;
const FLICKER_BACK_AT = 0.44;
const FIRST_HOP_AT = 0.55;
/** How far the beam leans to the pointer once it has landed. */
export const LEAN = 0.08;

interface Beam {
  x: number;
  y: number;
  dark: number;
  r: number;
}

function paint(el: HTMLElement, b: Beam): void {
  el.style.setProperty("--bx", `${b.x}%`);
  el.style.setProperty("--by", `${b.y}%`);
  el.style.setProperty("--dark", String(b.dark));
  el.style.setProperty("--br", `${b.r}px`);
}

/** Shows the found state at once, for Reduced_Motion. */
export function showFound(el: HTMLElement): void {
  paint(el, { x: EMPTY.x, y: EMPTY.y, dark: 1, r: REST_RADIUS });
  el.classList.add("is-found");
}

/** Plays the search on `el`. Kill the returned timeline to stop it. */
export function playTorch(el: HTMLElement): gsap.core.Timeline {
  const b: Beam = { x: START.x, y: START.y, dark: 0, r: START_RADIUS };
  paint(el, b);
  el.classList.remove("is-found");
  const tl = gsap.timeline({ onUpdate: () => paint(el, b) });
  tl.to(b, { dark: 1, duration: sec("--dur-nf-lights-out") }, LIGHTS_BACK_AT)
    .to(b, { dark: 0.3, duration: sec("--dur-nf-flicker") }, FLICKER_AT)
    .to(b, { dark: 1, duration: sec("--dur-nf-flicker-back") }, FLICKER_BACK_AT);
  PATH.forEach((p, i) => {
    tl.to(
      b,
      {
        x: p.x,
        y: p.y,
        duration: sec(i === PATH.length - 1 ? "--dur-nf-beam-land" : "--dur-nf-beam-hop"),
        ease: ease("--ease-js-nf-beam"),
      },
      i === 0 ? FIRST_HOP_AT : ">",
    );
  });
  tl.to(b, { r: FOUND_RADIUS, duration: sec("--dur-nf-beam-widen"), ease: ease("--ease-js-nf-widen") });
  tl.call(() => el.classList.add("is-found"));
  return tl;
}
