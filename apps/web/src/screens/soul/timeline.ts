import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The ledger is written in: the book slides in from the left, then its lines
// follow one by one. Durations, delays, staggers and eases are motion tokens;
// the numbers below are X's distances.

const BOOK_FROM_X = -40;
const BOOK_FROM_ROTATE = -1.5;
const ROW_FROM_X = -10;

/** Plays the entrance inside `root`. Revert the returned context on unmount. */
export function playLedger(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".sl-book", {
      x: BOOK_FROM_X,
      rotate: BOOK_FROM_ROTATE,
      opacity: 0,
      duration: sec("--dur-soul-book"),
      ease: ease("--ease-js-arrive"),
      delay: sec("--dur-soul-book-delay"),
    });
    gsap.from(".sl-row", {
      opacity: 0,
      x: ROW_FROM_X,
      duration: sec("--dur-soul-row"),
      stagger: sec("--dur-soul-row-stagger"),
      ease: ease("--ease-js-arrive"),
      delay: sec("--dur-soul-row-delay"),
    });
  }, root);
}
