import { use, type ComponentType } from "react";
import type { Route } from "../router";

// Each screen gets its route as a prop rather than reading useRoute(),
// because a leaving page keeps showing the route it was opened for.
export type ScreenProps = { route: Route };
export type Screen = ComponentType<ScreenProps>;
export type LazyScreen = Screen & {
  /** Fetches the screen's chunk once. A failed fetch is forgotten, so the next call tries again. */
  preload: () => Promise<Screen>;
};

// React's `use` reads `status` and `value` off a promise before it suspends.
// Marking the promise fulfilled ourselves means a chunk fetched by an idle
// preload renders straight away, even though React never saw that promise.
type Tracked<T> = Promise<T> & { status?: "fulfilled"; value?: T };

/**
 * A screen in its own chunk. Not React.lazy: that suspends for a tick even
 * when the chunk is already loaded, which flashes an empty frame in the
 * middle of a page transition.
 */
export function lazyScreen(load: () => Promise<Screen>): LazyScreen {
  let cached: Tracked<Screen> | null = null;

  function preload(): Promise<Screen> {
    if (cached !== null) return cached;
    const pending: Tracked<Screen> = load().then(
      (screen) => {
        pending.status = "fulfilled";
        pending.value = screen;
        return screen;
      },
      (error: unknown) => {
        // Forget the failure so a later visit fetches again, and rethrow so
        // the error boundary round the page sees it.
        if (cached === pending) cached = null;
        throw error;
      },
    );
    cached = pending;
    return pending;
  }

  function Lazy(props: ScreenProps) {
    // Suspends on the one fetch until the chunk arrives; the Page_Stage's
    // Suspense fallback is empty, so a deep link shows nothing until then.
    const Loaded = use(preload());
    return <Loaded {...props} />;
  }

  return Object.assign(Lazy, { preload });
}
