import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The motion of the sign-in desk and the wristband printer, as X plays it.
// Durations and eases are motion tokens. The numbers below are positions and
// distances inside one timeline, which the design lets a timeline file name.

/** The form slides up this far as it lands on the board. */
const CARD_RISE_PX = 40;
/** And turns from this angle to its resting tilt. */
const CARD_TURN_DEG = -4;
/** The cancelled or error stamp starts this much larger and presses down. */
const STAMP_FROM_SCALE = 1.8;

/** The wristband starts this far inside the printer, as a share of its width. */
const BAND_FROM_X_PERCENT = -88;
/** The printed lines start this far into the wristband timeline, in seconds. */
const PRINT_LINES_AT = 0.2;
/** The lamp starts blinking with the wristband. */
const LED_AT = 0;
/** The lamp blinks this many times (yoyo), so it stops as the band settles. */
const LED_BLINKS = 9;
/** The lamp dims to this opacity on each blink. */
const LED_DIM = 0.25;

/**
 * The sign-in form lands, then either the pencil note writes in (default
 * state) or the state stamp presses down (cancelled, error). The returned
 * context is reverted on unmount and on a state change.
 */
export function playSignIn(root: HTMLElement, hasState: boolean): gsap.Context {
  return gsap.context(() => {
    gsap.from(".adm-card", {
      y: CARD_RISE_PX,
      rotate: CARD_TURN_DEG,
      opacity: 0,
      duration: sec("--dur-lobby-paper"),
      ease: ease("--ease-js-arrive"),
    });
    if (hasState) {
      gsap.from(".adm-stamp", {
        scale: STAMP_FROM_SCALE,
        opacity: 0,
        duration: sec("--dur-lobby-stamp"),
        delay: sec("--dur-sign-in-stamp-delay"),
        ease: ease("--ease-js-stamp"),
      });
      return;
    }
    // X gives the fade no ease, so it runs on GSAP's default.
    gsap.from(".adm-pencil", {
      opacity: 0,
      duration: sec("--dur-sign-in-pencil-fade"),
      delay: sec("--dur-sign-in-pencil-fade-delay"),
    });
    gsap.from(".adm-pencil .stroke", {
      strokeDashoffset: 1,
      duration: sec("--dur-sign-in-pencil-draw"),
      delay: sec("--dur-sign-in-pencil-draw-delay"),
      ease: ease("--ease-js-pencil"),
    });
  }, root);
}

/** The wristband prints out in steps, its lines appear one by one and the lamp blinks. */
export function playCallback(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap
      .timeline({ delay: sec("--dur-callback-start") })
      .from(".band", {
        xPercent: BAND_FROM_X_PERCENT,
        duration: sec("--dur-callback-band"),
        ease: ease("--ease-js-callback-band"),
      })
      .from(
        ".band-print > *",
        { opacity: 0, duration: sec("--dur-callback-line"), stagger: sec("--dur-callback-line-stagger") },
        PRINT_LINES_AT,
      )
      .to(
        ".cb-led",
        { opacity: LED_DIM, duration: sec("--dur-callback-led"), repeat: LED_BLINKS, yoyo: true },
        LED_AT,
      );
  }, root);
}
