import { gsap } from "gsap";
import { ease, sec } from "../motion/tokens";
import type { Room } from "../router";

// The light change between Rooms, played on the full-screen veil. Each Room
// has its own light: the lightbox panels blink on in radiology, the lobby and
// the archive, a fluorescent tube strikes in the morgue, the safelight comes
// up red in the darkroom, and a match catches the candles at the séance.
// Durations and eases are motion tokens; the times inside each light and the
// veil's opacity at each step are X's, named here. Every light ends by 0.66 s.

/** How dark the veil gets when the lightbox lights go out. */
const BLINK_DARK = 0.94;
/** The lightbox flickers half on, then nearly off again, before it comes up. */
const BLINK_DIP_AT = 0.24;
const BLINK_DIP = 0.55;
const BLINK_BACK_AT = 0.3;
const BLINK_BACK = 0.88;

/** How dark the veil gets before the tube, the safelight or the match. */
const DARK = 0.97;
/** The tube's two false starts: [time in s, veil opacity]. */
const TUBE_FLICKERS: readonly (readonly [number, number])[] = [
  [0.17, 0.35],
  [0.22, 0.92],
  [0.3, 0.2],
  [0.34, 0.8],
];
/** The tube stays on from here. */
const TUBE_ON_AT = 0.4;

/** The safelight starts to glow, and settles at this opacity. */
const SAFELIGHT_AT = 0.16;
const SAFELIGHT = 0.5;

/** The match strikes, then the candles catch and steady: [time in s, veil opacity]. */
const MATCH_AT = 0.2;
const CANDLES: readonly (readonly [number, number])[] = [
  [MATCH_AT, 0.6],
  [0.26, 0.85],
  [0.31, 0.5],
];

/** The new Room's light comes up from here, in every Room but the morgue. */
const LIGHT_UP_AT = 0.36;

/** The veil is a light change, not a blackout: it never gets darker than this. */
const VEIL_MAX = 0.6;
/** Scales X's opacities so that the darkest step, DARK, becomes VEIL_MAX. */
const level = (x: number): number => (x * VEIL_MAX) / DARK;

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

  if (room === "morgue") {
    tl.to(veil, { opacity: level(DARK), duration: sec("--dur-veil-strike-in"), ease: ease("--ease-js-veil-in") });
    for (const [at, opacity] of TUBE_FLICKERS) tl.set(veil, { opacity: level(opacity) }, at);
    tl.to(veil, { opacity: 0, duration: sec("--dur-veil-strike-out"), ease: ease("--ease-js-veil-out") }, TUBE_ON_AT);
  } else if (room === "darkroom") {
    const safelight = sec("--dur-veil-safelight");
    tl.to(veil, { opacity: level(DARK), duration: sec("--dur-veil-dark-in"), ease: ease("--ease-js-veil-in") })
      .to(
        veil,
        { backgroundColor: token("--veil-darkroom-safelight"), duration: safelight, ease: ease("--ease-js-veil-safelight") },
        SAFELIGHT_AT,
      )
      .to(veil, { opacity: level(SAFELIGHT), duration: safelight, ease: ease("--ease-js-veil-settle") }, SAFELIGHT_AT)
      .to(veil, { opacity: 0, duration: sec("--dur-veil-out"), ease: ease("--ease-js-veil-out") }, LIGHT_UP_AT);
  } else if (room === "seance") {
    tl.to(veil, { opacity: level(DARK), duration: sec("--dur-veil-dark-in"), ease: ease("--ease-js-veil-in") });
    tl.set(veil, { backgroundColor: token("--veil-seance-candle") }, MATCH_AT);
    for (const [at, opacity] of CANDLES) tl.set(veil, { opacity: level(opacity) }, at);
    tl.to(veil, { opacity: 0, duration: sec("--dur-veil-out"), ease: ease("--ease-js-veil-out") }, LIGHT_UP_AT);
  } else {
    // The two blinks have no ease token: X leaves them on GSAP's default.
    tl.to(veil, { opacity: level(BLINK_DARK), duration: sec("--dur-veil-blink-in"), ease: ease("--ease-js-veil-in") })
      .to(veil, { opacity: level(BLINK_DIP), duration: sec("--dur-veil-blink-dip") }, BLINK_DIP_AT)
      .to(veil, { opacity: level(BLINK_BACK), duration: sec("--dur-veil-blink-back") }, BLINK_BACK_AT)
      .to(veil, { opacity: 0, duration: sec("--dur-veil-out"), ease: ease("--ease-js-veil-out") }, LIGHT_UP_AT);
  }
  return tl;
}

/** Puts the veil away at once, for the end of a light or a cut-short transition. */
export function hideVeil(veil: HTMLElement): void {
  gsap.killTweensOf(veil);
  gsap.set(veil, { display: "none", opacity: 0, clearProps: "backgroundColor" });
}
