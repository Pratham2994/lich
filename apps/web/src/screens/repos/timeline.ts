import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The jackets rise into the drawer, then each film settles into its jacket.
// The distances are X's; every duration and ease is a motion token.

/** How far each jacket rises from, in px. */
const JACKET_RISE = 120;
/** How far each film rises inside its jacket, in px. */
const FILM_RISE = 40;

/**
 * Plays the arrival inside `root` and returns the context, so the caller can
 * revert it. The films only rise once the jackets hold real films, not while
 * they are blank.
 */
export function playArrival(root: HTMLElement, withFilms: boolean): gsap.Context {
  return gsap.context(() => {
    gsap.from(".jacket", {
      y: JACKET_RISE,
      opacity: 0,
      duration: sec("--dur-repos-jackets"),
      stagger: sec("--dur-repos-jackets-stagger"),
      ease: ease("--ease-js-arrive"),
    });
    if (withFilms) {
      gsap.from(".jacket .jf", {
        y: FILM_RISE,
        duration: sec("--dur-repos-jackets"),
        stagger: sec("--dur-repos-jackets-stagger"),
        delay: sec("--dur-repos-films-delay"),
        ease: ease("--ease-js-arrive"),
      });
    }
  }, root);
}
