import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { gsap } from "gsap";
import { inject } from "@vercel/analytics";
// This package's exports map "./600" to its CSS file and has no "./*.css" entry.
import "@fontsource/big-shoulders-display/600";
import "@fontsource/big-shoulders-display/800";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/martian-mono/400.css";
import "@fontsource/martian-mono/500.css";
import "@fontsource/caveat-brush/400.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/film.css";
import "./styles/shell.css";
import { App } from "./App";
import { startEngine } from "./film/load";
import { ms } from "./motion/tokens";

// Vercel Web Analytics: page views per screen, no cookies. It also follows the router's screen changes.
// Only on the deployed site: Vercel serves the script there, and a local or test server answers 404.
if (location.hostname.endsWith(".vercel.app")) inject();

// The engine chunk downloads while the fonts load. The page never waits for it.
startEngine();

// Screens animate only the parts their current state shows, so a tween whose
// target is not in the page is expected and not worth a warning.
gsap.config({ nullTargetWarn: false });

// The router scrolls to the top on each screen change. The browser's own
// restoration would fight it on Back and Forward.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

// The faces the first screen's headings, notes and labels are set in. Drawing
// before they arrive would let the headings jump when they swap in.
const FIRST_FACES = [
  '800 40px "Big Shoulders Display"',
  '400 20px "Caveat Brush"',
  '400 16px "Atkinson Hyperlegible"',
  '500 12px "Martian Mono"',
];

function mount(): void {
  const container = document.getElementById("root");
  if (container === null) throw new Error("The page has no #root element.");
  createRoot(container, {
    // A page's error boundary already tells the visitor with a Toast. React's
    // default here is a console error, which would report the same failure
    // twice. Errors no boundary catches still go to the console.
    onCaughtError: () => undefined,
  }).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void Promise.race([
  Promise.all(FIRST_FACES.map((face) => document.fonts.load(face))),
  new Promise((resolve) => setTimeout(resolve, ms("--dur-font-wait"))),
])
  // A face that fails to load leaves the fallback in the token's font stack.
  .catch(() => undefined)
  .then(mount);
