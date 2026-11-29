import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The films are clipped up onto the wall one by one. The distance is X's;
// every duration and ease is a motion token.

/** Where each film starts, above its place on the wall, in px. */
const FILM_START_Y = -36;

/**
 * Plays the arrival inside `root` and returns the context, so the caller can
 * revert it. clearProps hands the transform back to the CSS (tilt, drop and
 * the hover lift). The end state is the same, so nothing jumps.
 */
export function playFilms(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".ar-film", {
      y: FILM_START_Y,
      opacity: 0,
      duration: sec("--dur-archive-films"),
      stagger: sec("--dur-archive-films-stagger"),
      delay: sec("--dur-archive-films-delay"),
      ease: ease("--ease-js-arrive"),
      clearProps: "transform,opacity",
    });
  }, root);
}
