import { gsap } from "gsap";
import { ease, sec } from "../motion/tokens";
import type { Room } from "../router";

// The light change between Rooms, played on the full-screen veil: one
// smooth dip in the new Room's colour, cool for the lightbox Rooms and the
// morgue, red for the darkroom's safelight, warm for the séance candles.
// The morgue, séance and darkroom scenes strike their own lights in 3D as
// they enter, so the veil never flickers on top of them: a flicker here read
// as the page blinking. Durations and eases are motion tokens. Every light
// ends by 0.66 s.

/** How dark the veil gets at the bottom of the dip. A light change, never a blackout. */
const VEIL_MAX = 0.35;
/** The new Room's light comes up from here. */
const LIGHT_UP_AT = 0.36;
/** The darkroom and séance veils take their colour from here. */
const TINT_AT = 0.16;

/** These Rooms share one light, so a change between them plays no veil. */
const SHARED_LIGHT: readonly Room[] = ["radiology", "lobby", "archive"];

/** True when the light differs between the two Rooms, so the veil should play. */
export function lightChanges(from: Room, to: Room): boolean {
  return !(SHARED_LIGHT.includes(from) && SHARED_LIGHT.includes(to));
}

// GSAP cannot tween towards var(--x), so the two colours the veil changes to
// are read from their tokens when the light plays.
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Plays the Room's light on the veil and returns its timeline, so the
 * Page_Stage can run it inside the transition and kill both together. The
 * veil never takes a click: the stylesheet says so, and so does the first step.
 */
export function roomLight(veil: HTMLElement, room: Room): gsap.core.Timeline {
  // The stylesheet colours the veil for the Room through data-room.
  veil.dataset.room = room;
  const tl = gsap.timeline({ onComplete: () => hideVeil(veil) });
  tl.set(veil, { display: "block", opacity: 0, pointerEvents: "none", clearProps: "backgroundColor" });
  tl.to(veil, { opacity: VEIL_MAX, duration: sec("--dur-veil-dark-in"), ease: ease("--ease-js-veil-in") });
  const tint = room === "darkroom" ? "--veil-darkroom-safelight" : room === "seance" ? "--veil-seance-candle" : null;
  if (tint) {
    tl.to(veil, { backgroundColor: token(tint), duration: sec("--dur-veil-safelight"), ease: ease("--ease-js-veil-safelight") }, TINT_AT);
  }
  tl.to(veil, { opacity: 0, duration: sec("--dur-veil-out"), ease: ease("--ease-js-veil-out") }, LIGHT_UP_AT);
  return tl;
}

/** Puts the veil away at once, for the end of a light or a cut-short transition. */
export function hideVeil(veil: HTMLElement): void {
  gsap.killTweensOf(veil);
  gsap.set(veil, { display: "none", opacity: 0, clearProps: "backgroundColor" });
}
