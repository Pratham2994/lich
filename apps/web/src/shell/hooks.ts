import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ApiError, cached, peek, subscribeCache } from "../lib/api";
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

export type Async<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; error: ApiError };

/**
 * Reads data through the cache. It starts ready when the cache already holds
 * the value, and ignores a result that arrives after the screen has left or
 * the key has changed.
 */
export function useAsync<T>(key: string, load: () => Promise<T>): Async<T> {
  const [result, setResult] = useState<{ key: string; state: Async<T> } | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  // Subscribed, so a value refreshed or dropped elsewhere re-renders this screen.
  const stored = useSyncExternalStore(subscribeCache, () => peek<T>(key));

  useEffect(() => {
    if (peek<T>(key) !== undefined) return;
    let current = true;
    cached(key, () => loadRef.current()).then(
      (value) => {
        if (current) setResult({ key, state: { status: "ready", value } });
      },
      (reason: unknown) => {
        const error =
          reason instanceof ApiError
            ? reason
            : new ApiError(0, "Something went wrong.", "Reload the page and try again.");
        if (current) setResult({ key, state: { status: "error", error } });
      },
    );
    return () => {
      current = false;
    };
  }, [key]);

  if (stored !== undefined) return { status: "ready", value: stored };
  if (result?.key === key) return result.state;
  return { status: "loading" };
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
// The first screen of a visit keeps focus at the top of the document, so the first Tab reaches
// "Skip to the screen" and the side panel. Each later screen moves focus to its heading, so a
// screen reader announces where the move went.
let firstScreen = true;

export function useScreenHeading(screenState?: unknown): RefObject<HTMLHeadingElement | null> {
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (firstScreen) {
      firstScreen = false;
      return;
    }
    heading.current?.focus({ preventScroll: true });
  }, [screenState]);
  return heading;
}

/** The cached value for a key, if one has settled. It never starts a request. */
export function usePeeked<T>(key: string): T | undefined {
  return useSyncExternalStore(subscribeCache, () => peek<T>(key));
}
