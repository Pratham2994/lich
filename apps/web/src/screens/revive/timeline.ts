import { gsap } from "gsap";
import { ease, sec } from "../../motion/tokens";

// The board drops in, and the live check runs step by step. Durations,
// delays and eases are motion tokens; the numbers below are X's distances and
// the positions of each call inside the check timeline, in seconds.

const BOARD_FROM_Y = -24;
const BOARD_FROM_ROTATE = 1.5;
const RESULT_FROM_Y = 14;

export type StepState = "wait" | "run" | "done" | "fail" | "skip";

/** The clock beside each step once it is done. */
export const CLOCK: readonly string[] = ["00:02", "00:41", "01:58", "02:12", "02:14"];

// Positions inside the check timeline. The pull request is done at 0.
const CI_RUN_AT = 0.5;
const CI_DONE_AT = 1.6;
const SOUL_RUN_AT = 1.7;
const SOUL_DONE_AT = 4.2;
const CHECK_RUN_AT = 4.3;
const CHECK_DONE_AT = 6.2;
const POST_DONE_AT = 6.6;
const FINISH_AT = 6.8;

export type CheckHooks = {
  step: (index: number, state: StepState) => void;
  recorded: (n: number) => void;
  matched: (n: number) => void;
  finish: () => void;
};

/** The sheet drops onto the slab. Revert the returned context on unmount. */
export function playBoard(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".co", {
      y: BOARD_FROM_Y,
      rotate: BOARD_FROM_ROTATE,
      opacity: 0,
      duration: sec("--dur-package-sheet"),
      ease: ease("--ease-js-arrive"),
      delay: sec("--dur-package-sheet-delay"),
    });
  }, root);
}

/** The result rises in under the steps. */
export function playResult(root: HTMLElement): gsap.Context {
  return gsap.context(() => {
    gsap.from(".lv-result", {
      y: RESULT_FROM_Y,
      opacity: 0,
      duration: sec("--dur-revive-result"),
      ease: ease("--ease-js-arrive"),
    });
  }, root);
}

/** Runs the check for `total` calls. Kill the returned timeline on unmount. */
export function playCheck(total: number, h: CheckHooks): gsap.core.Timeline {
  const n = { rec: 0, match: 0 };
  return gsap
    .timeline({ delay: sec("--dur-revive-start") })
    .call(() => h.step(0, "done"), [], 0)
    .call(() => h.step(1, "run"), [], CI_RUN_AT)
    .call(() => h.step(1, "done"), [], CI_DONE_AT)
    .call(() => h.step(2, "run"), [], SOUL_RUN_AT)
    .to(
      n,
      {
        rec: total,
        duration: sec("--dur-revive-record"),
        ease: ease("--ease-js-revive-count"),
        onUpdate: () => h.recorded(Math.round(n.rec)),
      },
      SOUL_RUN_AT,
    )
    .call(() => h.step(2, "done"), [], SOUL_DONE_AT)
    .call(() => h.step(3, "run"), [], CHECK_RUN_AT)
    .to(
      n,
      {
        match: total,
        duration: sec("--dur-revive-match"),
        ease: ease("--ease-js-package-draw"),
        onUpdate: () => h.matched(Math.round(n.match)),
      },
      CHECK_RUN_AT,
    )
    .call(() => h.step(3, "done"), [], CHECK_DONE_AT)
    .call(() => h.step(4, "done"), [], POST_DONE_AT)
    .call(h.finish, [], FINISH_AT);
}
