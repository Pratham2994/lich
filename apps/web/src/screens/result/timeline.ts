import { gsap } from "gsap";
import type { FilmView } from "../../film/view";
import { ease, ms, sec } from "../../motion/tokens";

// The arrival on the lightbox: the film drops onto the panel, a scan line
// passes over it in steps while it exposes, then the pencil circles the
// breaks in report order while each row slides in beside its ring. Durations
// and eases are motion tokens; the numbers below are X's positions and
// distances.

// Positions are in seconds from the start of the arrival.
const PANEL_AT = 0;
/** The lightbox panel drops in from 6% of its height above. */
const PANEL_FROM_Y_PERCENT = -6;
/** The scan line starts here and moves in this many steps of --dur-radiology-scan-step. */
const SCAN_AT = 0.15;
const SCAN_STEPS = 22;
/** Exposure while the line passes: from this, up to 1. */
const EXPOSE_FROM = 0.1;
/** The film's own scan passes start again here. */
const AUTO_SCAN_AT = 1.0;
const SHEET_AT = 0.1;
const SHEET_FROM_X = 40;
/** The line that says where to start, and the sort and filter bar, come in with the sheet. */
const LEAD_AT = 0.35;
const LEAD_FROM_Y = 16;
/** Each row slides in from the film's side, a little ahead of its ring. */
const ROWS_AHEAD = 0.1;
const ROW_FROM_X = -24;
const CIRCLES_AT = 0.8;
const LETTERS_AT = 0.95;
const LETTER_FROM_SCALE = 0.3;
/** A drawn pencil path is one dash long, so an offset of 1 hides it. */
const STROKE_HIDDEN = 1;
/** All rings and letters finish within this many seconds, however many findings there are. */
const MARKS_BUDGET = 1.6;

/**
 * Plays the arrival inside `root`. Revert the returned context on unmount;
 * that also puts every part back where it rests.
 */
export function playArrival(root: HTMLElement, view: FilmView): gsap.Context {
  return gsap.context(() => {
    const st = view.state;
    st.scanAuto = false;
    const tl = gsap.timeline();
    tl.from(
      ".rs-panel",
      {
        yPercent: PANEL_FROM_Y_PERCENT,
        opacity: 0,
        duration: sec("--dur-result-panel"),
        ease: ease("--ease-js-arrive"),
      },
      PANEL_AT,
    );
    const step = sec("--dur-radiology-scan-step");
    for (let i = 0; i <= SCAN_STEPS; i++) {
      tl.call(
        () => {
          st.scanOn = i < SCAN_STEPS ? 1 : 0;
          st.scan = 1 - i / SCAN_STEPS;
          st.expose = EXPOSE_FROM + ((1 - EXPOSE_FROM) * i) / SCAN_STEPS;
        },
        undefined,
        SCAN_AT + i * step,
      );
    }
    tl.call(() => void (st.scanAuto = true), undefined, AUTO_SCAN_AT);
    // A long list of findings would stagger for many seconds, so the stagger shrinks to fit.
    const markCount = root.querySelectorAll(".rs-marks .mark").length;
    const markStagger = Math.min(sec("--dur-result-mark-stagger"), MARKS_BUDGET / Math.max(1, markCount));
    tl.from(
      ".rs-marks .pencil-circle .stroke",
      {
        strokeDashoffset: STROKE_HIDDEN,
        duration: sec("--dur-result-circle"),
        stagger: markStagger,
        ease: ease("--ease-js-pencil"),
      },
      CIRCLES_AT,
    );
    tl.from(
      ".rs-marks .mark-letter",
      {
        scale: LETTER_FROM_SCALE,
        opacity: 0,
        duration: sec("--dur-result-letter"),
        stagger: markStagger,
        ease: ease("--ease-js-pop"),
      },
      LETTERS_AT,
    );
    tl.from(
      ".sheet",
      { x: SHEET_FROM_X, opacity: 0, duration: sec("--dur-result-sheet"), ease: ease("--ease-js-arrive") },
      SHEET_AT,
    );
    tl.from(
      ".sheet-lead",
      {
        y: LEAD_FROM_Y,
        opacity: 0,
        duration: sec("--dur-result-entry"),
        stagger: sec("--dur-result-entry-stagger"),
        ease: ease("--ease-js-arrive"),
      },
      LEAD_AT,
    );
    // The rows in view keep step with the rings: the marks are drawn in report order, so the
    // n-th row and the n-th ring belong to the same finding. Folded rows are not drawn.
    const rows = [...root.querySelectorAll<HTMLElement>(".report .row")].filter((el) => el.offsetParent !== null);
    if (rows.length > 0) {
      tl.from(
        rows,
        {
          x: ROW_FROM_X,
          opacity: 0,
          duration: sec("--dur-result-entry"),
          stagger: markStagger,
          ease: ease("--ease-js-arrive"),
        },
        CIRCLES_AT - ROWS_AHEAD,
      );
    }
    // GSAP times the arrival by frames, and a slow frame (a big film on a weak or software GPU)
    // stretches it without end, so rings and letters stayed hidden. A wall-clock cap lands it.
    const cap = window.setTimeout(() => {
      tl.progress(1, false);
      st.scanOn = 0;
      st.expose = 1;
      st.scanAuto = true;
    }, ms("--dur-result-arrival-cap"));
    return () => window.clearTimeout(cap);
  }, root);
}

/** How far the open film fades from while it grows out of its pinned strip. */
const FILM_OPEN_FROM_OPACITY = 0.4;

/**
 * Phone: the film opens out of its pinned strip. It is laid out at full size at once, so the
 * WebGL canvas resizes one time, and a clip that starts at the strip's box opens to show it.
 */
export function openFilm(panel: HTMLElement, from: DOMRect): gsap.core.Tween {
  const to = panel.getBoundingClientRect();
  const top = Math.max(0, from.top - to.top);
  const right = Math.max(0, to.right - from.right);
  const bottom = Math.max(0, to.bottom - from.bottom);
  const left = Math.max(0, from.left - to.left);
  return gsap.fromTo(
    panel,
    { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`, opacity: FILM_OPEN_FROM_OPACITY },
    {
      clipPath: "inset(0px 0px 0px 0px)",
      opacity: 1,
      duration: sec("--dur-result-film-open"),
      ease: ease("--ease-js-arrive"),
      clearProps: "clipPath,opacity",
    },
  );
}

/** The way back: the clip closes onto the pinned strip, then `done` puts the film back in it. */
export function closeFilm(panel: HTMLElement, to: DOMRect, done: () => void): gsap.core.Tween {
  const from = panel.getBoundingClientRect();
  const top = Math.max(0, to.top - from.top);
  const right = Math.max(0, from.right - to.right);
  const bottom = Math.max(0, from.bottom - to.bottom);
  const left = Math.max(0, to.left - from.left);
  return gsap.to(panel, {
    clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`,
    opacity: FILM_OPEN_FROM_OPACITY,
    duration: sec("--dur-result-film-close"),
    ease: ease("--ease-js-arrive"),
    onComplete: () => {
      gsap.set(panel, { clearProps: "clipPath,opacity" });
      done();
    },
  });
}
