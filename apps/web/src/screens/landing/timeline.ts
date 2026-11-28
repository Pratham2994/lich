import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { FilmView } from "../../film/view";
import { ease, sec } from "../../motion/tokens";

// The Landing's timelines. Durations and eases are motion tokens; the
// positions below are X's, in seconds from the start of each timeline.

gsap.registerPlugin(ScrollTrigger);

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

// ---------- the treatments ----------

/** The scan line crosses the treatments film in this many snapped steps. */
const TREAT_SCAN_STEPS = 24;
/** The film starts faint and is fully exposed when the line has passed. */
const TREAT_EXPOSE_FROM = 0.08;
const TREAT_CIRCLES_AT = 0.7;
const TREAT_KINDS_AT = 0.85;
const TREAT_BODIES_AT = 1.0;
/** Each note body rises this far, in px, as it fades in. */
const TREAT_BODY_RISE = 8;
/** The pencil word starts hidden behind a clip that opens from the left. */
const TREAT_KIND_HIDDEN = "inset(-20% 100% -20% 0)";
/** The board plays once its top reaches 72% of the viewport. */
const TREAT_START = "top 72%";

/**
 * The treatments board: the scan line crosses the film in snapped steps, then
 * each fracture is circled, its treatment word written and its note laid
 * down. Call it inside the section's gsap.context; it plays once, the first
 * time the board scrolls into view.
 */
export function playTreatments(view: FilmView): void {
  const tl = gsap.timeline({ paused: true });
  const step = sec("--dur-radiology-scan-step");
  view.state.expose = TREAT_EXPOSE_FROM;
  for (let i = 0; i <= TREAT_SCAN_STEPS; i++) {
    tl.call(
      () => {
        view.state.scanOn = i < TREAT_SCAN_STEPS ? 1 : 0;
        view.state.scan = 1 - i / TREAT_SCAN_STEPS;
        view.state.expose = TREAT_EXPOSE_FROM + ((1 - TREAT_EXPOSE_FROM) * i) / TREAT_SCAN_STEPS;
      },
      [],
      i * step,
    );
  }
  const stagger = sec("--dur-landing-treat-stagger");
  tl.from(
    ".treat-marks .pencil-circle .stroke",
    { strokeDashoffset: 1, duration: sec("--dur-landing-treat-circle"), stagger, ease: ease("--ease-js-pencil") },
    TREAT_CIRCLES_AT,
  )
    .from(
      ".treat-note .tn-kind",
      {
        clipPath: TREAT_KIND_HIDDEN,
        duration: sec("--dur-landing-treat-kind"),
        stagger,
        ease: ease("--ease-js-landing-treat-kind"),
      },
      TREAT_KINDS_AT,
    )
    .from(
      ".treat-note .tn-body",
      {
        opacity: 0,
        y: TREAT_BODY_RISE,
        duration: sec("--dur-landing-treat-body"),
        stagger,
        ease: ease("--ease-js-arrive"),
      },
      TREAT_BODIES_AT,
    );
  ScrollTrigger.create({ trigger: ".treat-board", start: TREAT_START, once: true, onEnter: () => tl.play(0) });
}

// ---------- the proof preview ----------

/** The fixed film starts this far off the old one, in UV, and slides into line. */
const GHOST_FROM = { x: 0.075, y: -0.02 };
const PROOF_COUNT_AT = 0.3;
const GHOST_OUT_AT = 2.0;
const PROOF_BUMP_AT = 2.1;
/** The frame bumps to this scale and back, as the two films click into line. */
const PROOF_BUMP_SCALE = 1.012;
const PROOF_SET_AT = 2.15;
/** One last redraw, so a film that stopped drawing shows the final state. */
const PROOF_REDRAW_AT = 2.5;
const PROOF_REDRAW_FRAMES = 4;
/** The frame plays once its top reaches 70% of the viewport. */
const PROOF_START = "top 70%";

/**
 * The proof preview's replay: the ghost of the fixed film slides into line
 * with the old one while the count runs to the total, then the ghost fades,
 * the frame bumps and the pencil marks it set. Call it inside the section's
 * gsap.context. It comes back paused; `armProofReplay` plays it on scroll.
 */
export function proofReplay(view: FilmView, total: number, show: (n: number) => void): gsap.core.Timeline {
  const count = { n: 0 };
  const write = () => show(Math.round(count.n));
  const tl = gsap.timeline({ paused: true });
  tl.set(view.state.ghost, GHOST_FROM)
    .set(view.state, { ghostMix: 1 })
    .set(count, { n: 0, onComplete: write })
    .set(".pp-set", { opacity: 0 })
    .to(
      view.state.ghost,
      { x: 0, y: 0, duration: sec("--dur-landing-proof-count"), ease: ease("--ease-js-landing-proof-count") },
      PROOF_COUNT_AT,
    )
    .to(
      count,
      {
        n: total,
        duration: sec("--dur-landing-proof-count"),
        ease: ease("--ease-js-landing-proof-count"),
        onUpdate: write,
      },
      PROOF_COUNT_AT,
    )
    .to(
      view.state,
      { ghostMix: 0, duration: sec("--dur-landing-proof-ghost-out"), ease: ease("--ease-js-landing-ghost-out") },
      GHOST_OUT_AT,
    )
    .fromTo(
      ".pp-frame",
      { scale: 1 },
      {
        scale: PROOF_BUMP_SCALE,
        duration: sec("--dur-landing-proof-bump"),
        yoyo: true,
        repeat: 1,
        ease: ease("--ease-js-landing-proof-bump"),
      },
      PROOF_BUMP_AT,
    )
    .to(".pp-set", { opacity: 1, duration: sec("--dur-landing-proof-set") }, PROOF_SET_AT)
    .from(
      ".pp-set .stroke",
      { strokeDashoffset: 1, duration: sec("--dur-landing-proof-stroke"), ease: ease("--ease-js-pencil") },
      PROOF_SET_AT,
    )
    .call(() => view.invalidate(PROOF_REDRAW_FRAMES), [], PROOF_REDRAW_AT);
  return tl;
}

/** Plays the proof replay once, the first time the frame scrolls into view. */
export function armProofReplay(tl: gsap.core.Timeline): void {
  ScrollTrigger.create({ trigger: ".pp-frame", start: PROOF_START, once: true, onEnter: () => tl.play(0) });
}

/** Under reduced motion the replay jumps to its end and the film redraws once. */
export function finishProofReplay(view: FilmView, tl: gsap.core.Timeline): void {
  tl.progress(1);
  view.invalidate(PROOF_REDRAW_FRAMES);
}
