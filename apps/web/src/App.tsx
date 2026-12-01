import { useEffect, useLayoutEffect, type MouseEvent } from "react";
import { loadEngine } from "./film/load";
import { ms } from "./motion/tokens";
import { titleOf, useRoute } from "./router";
import { preloadScreens, SCREENS } from "./screens/registry";
import { AppProvider } from "./shell/app-state";
import { EdgeStrip } from "./shell/EdgeStrip";
import { Guide } from "./shell/Guide";
import { isLazyScreen } from "./shell/lazy";
import { LiftPanel } from "./shell/LiftPanel";
import { PageStage } from "./shell/PageStage";
import { useTwitch } from "./shell/useTwitch";
import { PencilDefs, StampDefs } from "./ui/defs";

// The other screens are fetched while the visitor reads the first one, so
// moving between rooms never waits on the network. The engine goes first,
// because the first film needs it; the screens follow once it is in, or
// after a fixed wait if it is slow.
function usePreloadScreens(): void {
  useEffect(() => {
    let done = false;
    const timers: number[] = [];
    let idle: number | null = null;
    const go = () => {
      if (done) return;
      done = true;
      const run = () => void preloadScreens();
      if ("requestIdleCallback" in window) idle = requestIdleCallback(run);
      else timers.push(setTimeout(run, ms("--dur-idle-fallback")));
    };
    timers.push(window.setTimeout(go, ms("--dur-preload-fallback")));
    loadEngine().then(
      () => {
        if (!done) timers.push(window.setTimeout(go, ms("--dur-preload-after-engine")));
      },
      // No engine: the fallback timer still fetches the screens.
      () => undefined,
    );
    return () => {
      done = true;
      for (const timer of timers) window.clearTimeout(timer);
      if (idle !== null) cancelIdleCallback(idle);
    };
  }, []);
}

function skipToScreen(e: MouseEvent<HTMLAnchorElement>): void {
  // The router leaves fragment links alone, and a jump to #main would only
  // scroll. Focus is what a keyboard visitor needs, so move it by hand.
  e.preventDefault();
  document.getElementById("main")?.focus();
}

function Shell() {
  const route = useRoute();
  usePreloadScreens();
  useTwitch(route.name, route.key);

  useEffect(() => {
    document.title = titleOf(route);
    document.documentElement.dataset.room = route.room;
    document.documentElement.dataset.screen = route.name;
  }, [route]);

  // Each move to a screen asks for its chunk outside render. A chunk that
  // failed before is fetched again here, so the next visit can load it,
  // while a page that failed does not refetch on every retry render. A layout
  // effect runs in the same commit as the Page_Stage's own, before the new
  // page renders, so that page waits on the fresh fetch, not the old failure.
  const screen = SCREENS[route.name];
  useLayoutEffect(() => {
    if (isLazyScreen(screen)) void screen.preload().catch(() => undefined);
  }, [route.key, screen]);

  return (
    <>
      <a className="skip" href="#main" onClick={skipToScreen}>
        Skip to the screen
      </a>
      <PencilDefs />
      <StampDefs />
      <EdgeStrip />
      <LiftPanel />
      <div className="stage">
        <PageStage />
      </div>
      <Guide />
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
