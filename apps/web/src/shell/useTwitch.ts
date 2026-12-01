import { useEffect } from "react";
import { ms } from "../motion/tokens";
import type { RouteName } from "../router";
import { useReducedMotion } from "./hooks";

// One quiet scare per page. When the visitor stops moving, one thing in the
// room moves by itself, once: the toe tag swings, a dead film shudders, the
// lamp flickers. The landing, the soul and the not-found page already have
// their own idle moments, so they have none here. Each motion uses the
// individual translate, rotate and scale properties, or opacity, so it adds
// to the element's own transform instead of replacing it.

type Kind = "swing" | "sway" | "shudder" | "thud" | "peek" | "flicker";

type Target = { selector: string; kind: Kind };

/** What moves on each screen: the first target with a match on screen. */
const TARGETS: Partial<Record<RouteName, readonly Target[]>> = {
  "sign-in": [{ selector: ".hand", kind: "shudder" }],
  install: [{ selector: ".consent", kind: "sway" }],
  repos: [
    { selector: ".jacket-film", kind: "peek" },
    { selector: ".drawer-front", kind: "shudder" },
  ],
  scanning: [{ selector: ".machine-film", kind: "shudder" }],
  result: [{ selector: ".entry .thumb", kind: "shudder" }],
  package: [{ selector: ".tag-wrap", kind: "swing" }],
  proof: [{ selector: ".dr-sheet", kind: "sway" }],
  revival: [{ selector: ".dr-stamp", kind: "thud" }],
  afterlife: [
    { selector: ".ar-film:not(.is-blank)", kind: "sway" },
    { selector: ".ar-none .film", kind: "sway" },
  ],
  how: [{ selector: ".hw-lamp", kind: "flicker" }],
};

function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
}

export function useTwitch(name: RouteName, key: string): void {
  const reduced = useReducedMotion();

  useEffect(() => {
    const targets = TARGETS[name];
    if (reduced || !targets) return;
    let idle = 0;
    let off = 0;
    let done = false;

    const twitch = () => {
      if (done || document.hidden || document.querySelector("dialog[open]")) return arm();
      for (const { selector, kind } of targets) {
        const el = [...document.querySelectorAll<HTMLElement>(selector)].find(onScreen);
        if (!el) continue;
        done = true;
        el.dataset.twitch = kind;
        off = window.setTimeout(() => delete el.dataset.twitch, ms("--dur-twitch"));
        return;
      }
      arm();
    };
    const arm = () => {
      window.clearTimeout(idle);
      if (!done) idle = window.setTimeout(twitch, ms("--dur-twitch-wait"));
    };

    const events = ["pointermove", "pointerdown", "keydown", "scroll", "wheel", "touchstart"] as const;
    // Capture, so a scroll inside any panel counts too; scroll does not bubble.
    for (const e of events) window.addEventListener(e, arm, { passive: true, capture: true });
    arm();
    return () => {
      window.clearTimeout(idle);
      window.clearTimeout(off);
      for (const e of events) window.removeEventListener(e, arm, { capture: true });
      for (const el of document.querySelectorAll<HTMLElement>("[data-twitch]")) delete el.dataset.twitch;
    };
  }, [name, key, reduced]);
}
