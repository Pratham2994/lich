import { useEffect, useRef } from "react";
import { useApp, useGuide } from "../../shell/app-state";
import type { ScreenProps } from "../../shell/lazy";
import { Afterlife } from "./Afterlife";
import { Footer } from "./Footer";
import { Story } from "./Story";
import "./landing.css";

// 3.1 Landing: the front page. It is in the main chunk, and its first
// viewport is plain markup, so the headline and both buttons show before
// the film engine has loaded. The scroll story holds the hero and the steps
// from the scan to the afterlife; the afterlife wall and the footer follow.
export function Landing({ route }: ScreenProps) {
  const { session } = useApp();
  useGuide("Hold still. This won’t hurt.");
  const main = useRef<HTMLElement>(null);
  const scanHref = session.signedIn ? "/repos" : "/sign-in";

  // ?to=proof opens the page at the proof step. The Page_Stage scrolls a
  // new screen to the top before it mounts, so this runs after that.
  useEffect(() => {
    if (route.query.get("to") === "proof") main.current?.querySelector("#proof")?.scrollIntoView();
  }, [route]);

  return (
    <main className="landing" id="main" tabIndex={-1} ref={main}>
      <Story scanHref={scanHref} signedIn={session.signedIn} />
      <Afterlife />
      <Footer scanHref={scanHref} />
    </main>
  );
}
