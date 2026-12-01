import { gsap } from "gsap";
import type { FilmView } from "../../film/view";
import { ease, sec } from "../../motion/tokens";

// The Landing's timed motion: the hero opening and the skull. The scroll
// story is not timed; beats.ts sets the film from the scroll position.
// Durations and eases are motion tokens; the positions below are X's, in
// seconds from the start of each timeline.

// ---------- the hero opening ----------

/** How lit the lightbox is before its tubes catch. */
const LIT_OFF = 0.15;
/** The lightbox flickers: lit, dimmed to this, then lit again. */
const LIT_FLICKER = 0.35;
const LIT_FULL = 1;
const LIT_AT = 0.1;
const DIMMED_AT = 0.17;
const LIT_AGAIN_AT = 0.26;
/** The film exposes in three snaps: [time, exposure]. */
const SNAPS: readonly (readonly [number, number])[] = [
  [0.36, 0.35],
  [0.48, 0.7],
  [0.6, 1],
];
const STAMP_AT = 0.7;
/** The stamp lands from this scale, as if pressed down onto the film. */
const STAMP_FROM_SCALE = 1.5;
/** The first scan pass starts once the film is exposed. */
const SCAN_AT = 0.75;
const HINT_AT = 1.5;

/**
 * The opening: the lightbox tubes flicker on, the film exposes in three
 * snaps, the stamp lands and the first scan pass starts. Call it inside the
 * hero's gsap.context, so the selectors stay inside the hero. It waits for
 * the film's first frame, so a slow first draw never eats the flicker.
 */
export function playOpening(view: FilmView): gsap.core.Timeline {
  gsap.set(".hero-panel", { "--lit": LIT_OFF });
  view.state.expose = 0;
  const tl = gsap.timeline({ paused: true, defaults: { ease: ease("--ease-js-arrive") } });
  tl.set(".hero-panel", { "--lit": LIT_OFF })
    .set(view.state, { expose: 0 })
    .set(".hero-panel", { "--lit": LIT_FULL }, LIT_AT)
    .set(".hero-panel", { "--lit": LIT_FLICKER }, DIMMED_AT)
    .set(".hero-panel", { "--lit": LIT_FULL }, LIT_AGAIN_AT);
  for (const [at, expose] of SNAPS) tl.set(view.state, { expose }, at);
  // The engine paces the first pass, the skin opening and the later faint
  // passes from this time, and records it as the opening scan time.
  tl.call(() => void (view.state.beamFrom = performance.now()), [], SCAN_AT)
    // The copy reads from the first frame; only the film and the stamp move.
    .from(
      ".hero-stamp",
      { scale: STAMP_FROM_SCALE, duration: sec("--dur-landing-stamp"), ease: ease("--ease-js-stamp") },
      STAMP_AT,
    )
    .from(".look-hint", { opacity: 0, duration: sec("--dur-landing-hint") }, HINT_AT);
  void view.ready.then(() => tl.play());
  return tl;
}

// ---------- the skull ----------

/** How far the jaw drops when the first pass reaches the skull. */
const JAW_DROP = 0.3;

/** The jaw drops once as the first scan pass passes the skull. */
export function dropJaw(view: FilmView): gsap.core.Timeline {
  return gsap
    .timeline()
    .to(view.pose, { jaw: JAW_DROP, duration: sec("--dur-landing-jaw-open"), ease: ease("--ease-js-jaw-open") })
    .to(view.pose, {
      jaw: 0,
      duration: sec("--dur-landing-jaw-close"),
      delay: sec("--dur-landing-jaw-hold"),
      ease: ease("--ease-js-pop"),
    });
}

/** One blink. The eyes open on GSAP's default ease, as X has it. */
export function blink(view: FilmView): gsap.core.Timeline {
  return gsap
    .timeline()
    .to(view.pose, { blink: 1, duration: sec("--dur-landing-blink"), ease: ease("--ease-js-landing-blink") })
    .to(view.pose, { blink: 0, duration: sec("--dur-landing-blink-open"), delay: sec("--dur-landing-blink-hold") });
}
