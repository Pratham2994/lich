import { useApp, useGuide } from "../../shell/app-state";
import { Hero } from "./Hero";
import "./landing.css";

// 3.1 Landing: the front page. It is in the main chunk, and its first
// viewport is plain markup, so the headline and both buttons show before
// the film engine has loaded. The sections below the fold follow the hero
// inside the same main, each in its own file in this folder.
export function Landing() {
  const { session } = useApp();
  useGuide("Hold still. This won’t hurt.");
  const scanHref = session.signedIn ? "/repos" : "/sign-in";
  return (
    <main className="landing" id="main" tabIndex={-1}>
      <Hero scanHref={scanHref} />
    </main>
  );
}
