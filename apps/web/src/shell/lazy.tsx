import { use, type ComponentType } from "react";
import type { Route } from "../router";

// Each screen gets its route as a prop rather than reading useRoute(),
// because a leaving page keeps showing the route it was opened for.
export type ScreenProps = { route: Route };
export type Screen = ComponentType<ScreenProps>;

export type LazyScreen = Screen & {
  /**
   * Fetches the screen's chunk once. After a failed fetch the next call
   * tries again; render never calls this, so a failure is not retried in a loop.
   */
  preload: () => Promise<Screen>;
};

// React's `use` reads `status` and `value` (or `reason`) off a promise before
// it suspends. Marking the promise settled ourselves means a chunk fetched by
// an idle preload renders straight away, even though React never saw that
// promise, and a failed fetch is thrown to the error boundary at once.
type Tracked<T> = Promise<T> & ({ status?: undefined } | Settled<T>);
type Settled<T> = { status: "fulfilled"; value: T } | { status: "rejected"; reason: unknown };

// After a deploy the old chunk files are gone, so an open tab's import fails
// with a 404. A fresh page load gets the new file names. Reload once per
// address, guarded in sessionStorage so a chunk that is really missing cannot
// reload in a loop. Only a screen the visitor opened reloads: the page
// boundary calls this, never the background preload, which would reload the
// page under someone reading it.
const RELOAD_KEY = "lich:chunk-reload";

/** True when `error` is a failed import of a code chunk, not a bug in a screen. */
export function isChunkError(error: unknown): boolean {
  return error instanceof TypeError && /dynamically imported module|module script failed|error loading dynamically/i.test(error.message);
}

export function reloadOnce(): void {
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === location.href) return;
    sessionStorage.setItem(RELOAD_KEY, location.href);
  } catch {
    // Without storage there is no guard, so there is no reload.
    return;
  }
  location.reload();
}

function mark<T>(promise: Tracked<T>, settled: Settled<T>): void {
  const target: { status?: string; value?: T; reason?: unknown } = promise;
  target.status = settled.status;
  if (settled.status === "fulfilled") target.value = settled.value;
  else target.reason = settled.reason;
}

/** True for a screen in its own chunk, which can be fetched ahead of time. */
export function isLazyScreen(screen: Screen): screen is LazyScreen {
  return "preload" in screen && typeof screen.preload === "function";
}

/**
 * A screen in its own chunk. Not React.lazy: that suspends for a tick even
 * when the chunk is already loaded, which flashes an empty frame in the
 * middle of a page transition.
 */
export function lazyScreen(load: () => Promise<Screen>): LazyScreen {
  let cached: Tracked<Screen> | null = null;

  function fetchChunk(): Tracked<Screen> {
    const pending: Tracked<Screen> = load().then(
      (screen) => {
        mark(pending, { status: "fulfilled", value: screen });
        return screen;
      },
      (error: unknown) => {
        // Kept, not forgotten: React renders the suspended screen again when
        // the fetch settles, and a fresh fetch then would suspend again, so
        // the failure would never reach the error boundary.
        mark(pending, { status: "rejected", reason: error });
        throw error;
      },
    );
    cached = pending;
    return pending;
  }

  // Render's way in: the one fetch, whether it is pending, done or failed.
  function current(): Tracked<Screen> {
    return cached ?? fetchChunk();
  }

  // Everyone else's way in (a navigation, the idle preload): a failed fetch is
  // dropped and tried again, so the next visit to the screen loads it.
  function preload(): Promise<Screen> {
    if (cached?.status === "rejected") cached = null;
    return current();
  }

  function Lazy(props: ScreenProps) {
    // Suspends on the one fetch until the chunk arrives; the Page_Stage's
    // Suspense fallback is empty, so a deep link shows nothing until then.
    const Loaded = use(current());
    return <Loaded {...props} />;
  }

  return Object.assign(Lazy, { preload });
}
