import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The install screen's motion. The distances, turns and scales are X's; every
// duration and ease is a motion token.

/** How far each consent form rises from, in px. */
const FORM_RISE = 50;
/** How far each form is turned as it arrives, in degrees: left form one way, right form the other. */
const FORM_TURN = 3;
/** How far the filed slip rises from, in px. */
const SLIP_RISE = 30;
/** How large the Filed stamp starts before it lands. */
const STAMP_FROM_SCALE = 1.8;

// The signature is uncovered from left to right. The clip reaches past the
// name above and below, so the pencil's tall letters are never cut.
const SIGN_HIDDEN = "inset(-30% 100% -30% 0)";
const SIGN_SHOWN = "inset(-30% 0% -30% 0)";

/** Set on the screen while the forms arrive; install.css turns their transitions off. */
const ARRIVING = "is-arriving";

/** The two consent forms arrive inside `root`. Revert the context to undo. */
export function playForms(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    // A from() tween takes its end from the form's computed transform. If a
    // revert and a replay come close together (React runs effects twice in
    // development), the CSS transition is still easing the form back, and
    // the tween would end on that half-way tilt and stay there.
    root.classList.add(ARRIVING);
    gsap.from(".consent", {
      y: FORM_RISE,
      opacity: 0,
      rotate: (i: number) => (i ? FORM_TURN : -FORM_TURN),
      duration: sec("--dur-install-forms"),
      stagger: sec("--dur-install-forms-stagger"),
      ease: ease("--ease-js-arrive"),
      onComplete: () => root.classList.remove(ARRIVING),
    });
    return () => root.classList.remove(ARRIVING);
  }, root);
}

/** The filed slip slides in and the Filed stamp lands on it. */
export function playFiled(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".inst-done-slip", {
      y: SLIP_RISE,
      opacity: 0,
      duration: sec("--dur-lobby-paper"),
      ease: ease("--ease-js-arrive"),
    });
    gsap.from(".inst-done .stamp", {
      scale: STAMP_FROM_SCALE,
      opacity: 0,
      duration: sec("--dur-lobby-stamp"),
      delay: sec("--dur-install-stamp-delay"),
      ease: ease("--ease-js-stamp"),
    });
  }, root);
}

/** The visitor's name writes itself on the chosen form's signature line. */
export function playSignature(name: Element): gsap.core.Tween {
  return gsap.fromTo(
    name,
    { clipPath: SIGN_HIDDEN },
    { clipPath: SIGN_SHOWN, duration: sec("--dur-install-sign"), ease: ease("--ease-js-install-sign") },
  );
}
