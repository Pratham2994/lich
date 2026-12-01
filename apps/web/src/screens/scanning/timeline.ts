import { gsap } from "gsap";
import type { Skeleton } from "../../film/skeleton";
import type { FilmView } from "../../film/view";
import { ease, sec } from "../../motion/tokens";

// The exposure: one timeline of --dur-scan that draws the Skeleton part by
// part in its build order, runs the package counter and ticks off the steps,
// as X's scanner does. Durations and eases are motion tokens; the numbers
// below are X's positions and distances.

/** The jaw drops this far, in radians, when the first fracture shows. */
export const JAW_OPEN = 0.42;
/** The film's top margin above the Skeleton, as a share of the film height. */
const LINE_TOP = 0.08;
/** The share of the film height the Skeleton spans, top to foot. */
const LINE_SPAN = 0.88;
/** Frames the finished film draws, so it shows even under reduced motion. */
const FINISHED_FRAMES = 4;
/** How far each part of a failure note rises from, in px. */
const FAIL_RISE = 18;

export type ScanHooks = {
  /** `done` steps are finished. */
  onStep: (done: number) => void;
  /** A dead package's bone has just shown. */
  onFound: (id: string) => void;
  onCount: (n: number) => void;
  onDone: () => void;
};

type ScanPlan = {
  /** The film, or null when there is none (no WebGL, or the engine failed to load). */
  view: FilmView | null;
  skeleton: Skeleton | null;
  dead: readonly string[];
  packages: number;
  steps: number;
  /** The X-ray tube head over the film, or null when there is none. */
  tube: HTMLElement | null;
};

/** Plays the exposure. Kill the timeline to stop it; the jaw is a child of it. */
export function playScan(plan: ScanPlan, hooks: ScanHooks): gsap.core.Timeline {
  const { view, skeleton, dead, packages, steps, tube } = plan;
  const dur = sec("--dur-scan");
  const tl = gsap.timeline();
  const progress = { p: 0 };
  const counter = { n: 0 };
  let shown = -1;
  let jawDone = false;

  if (view && skeleton) {
    const st = view.state;
    const pose = view.pose;
    const total = skeleton.order.length;
    const tops = skeleton.orderTop;
    const at = skeleton.fractureAt;
    st.scanAuto = false;
    st.expose = 1;
    st.scan = 1;
    pose.reveal = 0;
    tl.to(
      progress,
      {
        p: 1,
        duration: dur,
        ease: ease("--ease-js-scan"),
        onUpdate: () => {
          const n = Math.floor(progress.p * total);
          pose.reveal = n / total;
          st.scanOn = 1;
          // The line sits just under the newest part and only ever moves down.
          const top = n > 0 ? (tops[Math.min(total - 1, n)] ?? 1) : 1;
          st.scan = Math.min(st.scan, 1 - (LINE_TOP + (1 - top) * LINE_SPAN));
          if (n === shown) return;
          // A slow frame can show several parts at once, so every part since
          // the last frame is checked, not only the newest.
          const from = Math.max(0, shown);
          shown = n;
          pose.flash = n - 1;
          for (const id of dead) {
            const part = at[id];
            if (part === undefined || part < from || part > n - 1) continue;
            hooks.onFound(id);
            if (jawDone) continue;
            jawDone = true;
            const jaw = gsap
              .timeline()
              .to(pose, { jaw: JAW_OPEN, duration: sec("--dur-scan-jaw-open"), ease: ease("--ease-js-jaw-open") })
              .to(pose, {
                jaw: 0,
                duration: sec("--dur-scan-jaw-close"),
                delay: sec("--dur-scan-jaw-hold"),
                ease: ease("--ease-js-pop"),
              });
            tl.add(jaw, tl.time());
          }
        },
      },
      0,
    );
  }

  tl.to(
    counter,
    {
      n: packages,
      duration: dur,
      ease: ease("--ease-js-scan-counter"),
      onUpdate: () => hooks.onCount(Math.round(counter.n)),
    },
    0,
  );
  for (let i = 1; i <= steps; i++) tl.call(() => hooks.onStep(i), undefined, (i * dur) / steps);

  // The tube head passes once over the film for each step and reaches the far
  // side as that step is ticked off; each pass runs back the way the last came.
  // Its box is the film's width and the head sits at its right end, so
  // xPercent -100 puts the head at the left edge and 0 at the right.
  if (tube && steps > 0) {
    const leg = dur / steps;
    const fade = sec("--dur-scan-tube-fade");
    tl.set(tube, { xPercent: -100, autoAlpha: 0 }, 0);
    tl.to(tube, { autoAlpha: 1, duration: fade }, 0);
    for (let i = 0; i < steps; i++) {
      const rightward = i % 2 === 0;
      tl.fromTo(
        tube,
        { xPercent: rightward ? -100 : 0 },
        { xPercent: rightward ? 0 : -100, duration: leg, ease: ease("--ease-js-scan-tube"), immediateRender: false },
        i * leg,
      );
    }
    tl.to(tube, { autoAlpha: 0, duration: fade }, dur);
  }
  tl.call(
    () => {
      if (view) {
        view.state.scanOn = 0;
        view.pose.flash = -1;
        view.pose.reveal = 1;
      }
      // With no film there are no bones to show the fractures on, so the
      // found list fills when the exposure ends.
      if (!skeleton) for (const id of dead) hooks.onFound(id);
      hooks.onDone();
    },
    undefined,
    dur + sec("--dur-scan-done-after"),
  );
  return tl;
}

/** The finished film at once: under reduced motion, and on an entry already scanned. */
export function showFinished(view: FilmView): void {
  view.state.scanAuto = false;
  view.state.expose = 1;
  view.state.scanOn = 0;
  view.pose.reveal = 1;
  view.pose.flash = -1;
  view.pose.jaw = 0;
  view.invalidate(FINISHED_FRAMES);
}

/** A stopped film at once: how much of it shows, how exposed and how fogged. */
export function showStopped(view: FilmView, film: { reveal: number; expose: number; fog: number }): void {
  view.state.scanAuto = false;
  view.state.scanOn = 0;
  view.state.expose = film.expose;
  view.state.fog = film.fog;
  view.pose.reveal = film.reveal;
  view.pose.flash = -1;
  view.invalidate(FINISHED_FRAMES);
}

/**
 * The failure note's parts rise in one after another inside `root`. Returns
 * the context, so the caller can revert it.
 */
export function playFailNote(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".scan-fail > *", {
      y: FAIL_RISE,
      opacity: 0,
      duration: sec("--dur-scan-fail-in"),
      stagger: sec("--dur-scan-fail-stagger"),
      ease: ease("--ease-js-arrive"),
    });
  }, root);
}
