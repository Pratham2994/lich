import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ms } from "../motion/tokens";

// A custom property cannot be read inside a media query, so the CSS writes
// these numbers in each @media rule. The queries here use the same numbers,
// each named after its token, so script and CSS switch layout together.
export const BREAKPOINTS = {
  /** --bp-narrow: phone and tablet, max-width. */
  narrow: 1023,
  /** --bp-phone: phone, max-width. */
  phone: 640,
  /** --bp-short: short screens, max-height. */
  short: 800,
} as const;

/** Phone or tablet layout: one column, the page scrolls. */
export const NARROW = `(max-width: ${BREAKPOINTS.narrow}px)`;
/** Phone layout: the lift row sits along the bottom edge. */
export const PHONE = `(max-width: ${BREAKPOINTS.phone}px)`;
/** Short screens: the rooms tighten their vertical space. */
export const SHORT = `(max-height: ${BREAKPOINTS.short}px)`;
/** No mouse to hover with: rooms use their touch or idle version. */
export const TOUCH = "(hover: none), (pointer: coarse)";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Whether a media query matches now. Re-renders when it changes. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

export function useReducedMotion(): boolean {
  return useMedia(REDUCED_MOTION);
}

export type Wait = "none" | "blank" | "long";

/**
 * How long a wait has run: "blank" once it passes --dur-wait-blank, so the
 * screen shows blank films, and "long" once it passes --dur-wait-long, so the
 * Guide_Note says what is happening. "none" while nothing is waited on.
 */
export function useWait(active: boolean): Wait {
  const [wait, setWait] = useState<Wait>("none");
  useEffect(() => {
    if (!active) return;
    const blank = window.setTimeout(() => setWait("blank"), ms("--dur-wait-blank"));
    const long = window.setTimeout(() => setWait("long"), ms("--dur-wait-long"));
    return () => {
      window.clearTimeout(blank);
      window.clearTimeout(long);
      // The next wait starts from the beginning, not where this one stopped.
      setWait("none");
    };
  }, [active]);
  return active ? wait : "none";
}

/**
 * Moves focus to the screen's main heading when the screen appears, and again
 * when `screenState` changes. preventScroll keeps the Page_Stage in charge of
 * scrolling. Give the returned ref to the `h1`, which needs tabIndex={-1}.
 */
export function useScreenHeading(screenState?: unknown): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [screenState]);
  return heading;
}
