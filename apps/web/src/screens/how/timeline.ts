import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The arrival and the drawings. On arrival the lift goes down: each floor's
// lamp strikes in turn, B1 to B5, and its floor name lights up just after.
// Each stop's drawing is drawn in once, when the stop first reaches 30% in
// view. Durations and eases are motion tokens; the numbers below are X's.

/** Gap between one floor lamp and the next. */
const LAMP_STAGGER = 0.24;
/** The floor name lights this long after its lamp starts. */
const FLOOR_AFTER_LAMP = 0.06;
/** The lamp flickers through these opacities. */
const LAMP_UNLIT = 0.1;
const LAMP_FLICKER = [LAMP_UNLIT, 1, 0.3, 0.85];
/** A stop counts as seen at this share of its height. */
const STOP_SEEN = 0.3;
/** A drawn line is one dash long, so an offset of 1 hides it. */
const STROKE_HIDDEN = 1;

/**
 * Plays the arrival inside `root` and watches the stops. Revert the returned
 * context on unmount; that also disconnects the observer and puts every part
 * back where it rests.
 */
export function playArrival(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    // The dim colour the floor names light up from.
    const dim = getComputedStyle(root).getPropertyValue("--lobby-hw-facts-border").trim();
    const tl = gsap.timeline({ delay: sec("--dur-how-lamps-delay") });
    gsap.utils.toArray<HTMLElement>(".hw-board li").forEach((li, i) => {
      const at = i * LAMP_STAGGER;
      tl.fromTo(
        li.querySelector(".hb-lamp"),
        { opacity: LAMP_UNLIT },
        { keyframes: { opacity: LAMP_FLICKER }, duration: sec("--dur-how-lamp"), ease: ease("--ease-js-how-lamp") },
        at,
      ).from(
        li.querySelector(".hb-floor"),
        { color: dim, duration: sec("--dur-how-floor"), ease: ease("--ease-js-arrive") },
        at + FLOOR_AFTER_LAMP,
      );
    });

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          io.unobserve(e.target);
          gsap.fromTo(
            e.target.querySelectorAll(".hw-art .ln"),
            { strokeDashoffset: STROKE_HIDDEN },
            {
              strokeDashoffset: 0,
              duration: sec("--dur-how-draw"),
              stagger: sec("--dur-how-draw-stagger"),
              ease: ease("--ease-js-how-draw"),
            },
          );
        }
      },
      { threshold: STOP_SEEN },
    );
    gsap.utils.toArray<HTMLElement>(".hw-stop").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, root);
}
