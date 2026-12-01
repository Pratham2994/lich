import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The pencil writes the fixes onto the clipboard, and the toe tag swings when
// the drawer is out. Durations, delays and eases are motion tokens; the
// numbers below are X's distances and angles.

const BOARD_FROM_Y = -24;
const BOARD_FROM_ROTATE = 1.5;
const FIX_FROM_Y = 8;
/** A drawn pencil path is one dash long, so an offset of 1 hides it. */
const STROKE_HIDDEN = 1;
const TAG_FROM_ROTATE = 13;

/**
 * Plays the clipboard arrival inside `root`. Revert the returned context on
 * unmount; that also puts every part back where it rests.
 */
export function playClipboard(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".co", {
      y: BOARD_FROM_Y,
      rotate: BOARD_FROM_ROTATE,
      opacity: 0,
      duration: sec("--dur-package-sheet"),
      ease: ease("--ease-js-arrive"),
      delay: sec("--dur-package-sheet-delay"),
    });
    gsap.from(".fx", {
      opacity: 0,
      y: FIX_FROM_Y,
      duration: sec("--dur-package-fix"),
      stagger: sec("--dur-package-fix-stagger"),
      ease: ease("--ease-js-arrive"),
      delay: sec("--dur-package-fix-delay"),
    });
    gsap.from(".fx-rec .stroke", {
      strokeDashoffset: STROKE_HIDDEN,
      duration: sec("--dur-package-rec"),
      ease: ease("--ease-js-package-draw"),
      delay: sec("--dur-package-rec-delay"),
    });
  }, root);
}

/** The toe tag swings on its string and settles. */
export function swingTag(tag: Element): void {
  gsap.fromTo(
    tag,
    { rotate: TAG_FROM_ROTATE },
    { rotate: 0, duration: sec("--dur-package-tag-swing"), ease: ease("--ease-js-package-tag-swing") },
  );
}

/**
 * The tag turns edge-on, `swap` changes what is written on it, and it turns
 * back: Replace swaps the tag. Returns the tween, so the caller can kill it.
 */
export function flipTag(tag: Element, swap: () => void): gsap.core.Timeline {
  const half = sec("--dur-package-tag-flip");
  const how = ease("--ease-js-package-tag-flip");
  return gsap
    .timeline()
    .to(tag, { rotateY: 90, duration: half, ease: how })
    .call(swap)
    .to(tag, { rotateY: 0, duration: half, ease: how });
}
