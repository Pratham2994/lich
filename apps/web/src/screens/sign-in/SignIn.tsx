import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isSampleSite, today } from "../../lib/api";
import { TOUR_PATH } from "../../router";
import { useGuide, type Mood } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import type { ScreenProps } from "../../shell/lazy";
import { classes } from "../../ui/classes";
import { Clips } from "../../ui/Film";
import { Hand } from "../../ui/Hand";
import { GithubMark } from "../../ui/icons";
import { PencilArrow } from "../../ui/Pencil";
import { playSignIn } from "./timeline";

// The admissions desk: one paper form that says what Lich reads, stores and
// changes before the visitor signs in. The button goes to GitHub through the
// API, or straight to the callback on a sample site.

type StateCopy = { stamp: string; title: string; body: string; button: string; guide: string; mood: Mood };

// The two states GitHub can send the visitor back with. Any other ?state=
// shows the default form.
type StateName = "cancelled" | "error";

const STATES: Record<StateName, StateCopy> = {
  cancelled: {
    stamp: "Walked out",
    title: "Sign in again when you are ready.",
    body: "You walked out of admissions. GitHub says you cancelled, so nothing was shared.",
    button: "Sign in with GitHub",
    guide: "The door is still open. Sign in when ready.",
    mood: "empty",
  },
  error: {
    stamp: "No answer",
    title: "GitHub did not answer.",
    body: "Try again in a minute. Nothing was shared and nothing was stored.",
    button: "Try again",
    guide: "GitHub is on its lunch break. Try again.",
    mood: "error",
  },
};

// The heading says why this visitor is signing in, from the page they came from.
function reasonFor(to: string | null): string {
  if (to === null) return "Sign in to scan a repo.";
  const [path = "", query = ""] = to.split("?");
  const parts = path.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  if (parts[0] === "repos") return "Sign in to open your film cabinet.";
  if (parts[0] === "repo" && parts.length >= 3) {
    const slug = `${parts[1]}/${parts[2]}`;
    const pkg = parts[3];
    if (pkg && pkg !== "scanning") return query.includes("fix=") || parts[4] === "revive" ? `Sign in to open the pull request for ${pkg}.` : `Sign in to fix ${pkg} in ${slug}.`;
    return `Sign in to scan ${slug}.`;
  }
  return "Sign in to scan a repo.";
}

export function SignIn({ route }: ScreenProps) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const state: StateName | null = route.state === "cancelled" || route.state === "error" ? route.state : null;
  const s = state === null ? null : STATES[state];
  // The page the visitor signed in from; the server checks it and sends them back there.
  const to = route.query.get("to");
  const loginHref = to ? `/api/auth/login?to=${encodeURIComponent(to)}` : "/api/auth/login";
  const heading = useScreenHeading(state);
  // GitHub can take a moment to answer, so the button says it is on its way. Back from
  // GitHub can show this page from the browser's cache, so a shown page starts idle.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const reset = () => setLeaving(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  useGuide(s ? s.guide : "Name, repo, lockfile. In that order.", s ? s.mood : "idle");

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playSignIn(root.current, state !== null);
    return () => ctx.revert();
  }, [reduced, state]);

  return (
    <main className="adm" id="main" tabIndex={-1} ref={root}>
      <div className="panel adm-panel">
        <Clips />
        <div className="film adm-film">
          <Hand className="adm-hand" />
          <article className={classes("adm-card on-paper", s !== null && "has-state")} aria-labelledby="adm-h">
            <div className="adm-clip" aria-hidden="true" />
            <header className="adm-head">
              <span className="mono-label">Lich admissions · Form A-1</span>
              <span className="mono-label">{today()}</span>
            </header>
            <StepLine step={1} />
            <h1 className="adm-title" id="adm-h" tabIndex={-1} ref={heading}>
              {s ? s.title : reasonFor(to)}
            </h1>
            {s ? (
              <p className="adm-state-body">{s.body}</p>
            ) : (
              <dl className="adm-facts">
                <div>
                  <dt>Lich reads</dt>
                  <dd>
                    Your <code>package-lock.json</code>, through the GitHub App, when you scan.
                  </dd>
                </div>
                <div>
                  <dt>Lich stores</dt>
                  <dd>Nothing. It keeps no copy of your code or your lockfile.</dd>
                </div>
                <div>
                  <dt>Lich changes</dt>
                  <dd>Nothing, until you merge a pull request it opened.</dd>
                </div>
              </dl>
            )}
            <div className="adm-actions">
              <a
                className="btn btn-primary btn-big"
                href={isSampleSite ? (to ? `/auth/callback?to=${encodeURIComponent(to)}` : "/auth/callback") : loginHref}
                aria-busy={leaving}
                onClick={() => setLeaving(true)}
              >
                <GithubMark />
                {leaving ? "Opening GitHub" : s ? s.button : "Sign in with GitHub"}
              </a>
              <a className="btn btn-ghost btn-big" href={TOUR_PATH}>
                Take the tour, no sign-in
              </a>
            </div>
            <p className="adm-small">
              Next, GitHub shows one page: Authorize Lich. Lich gets your GitHub name and nothing else from your account.
              Repos come later, when you pick them.
            </p>
            {s && (
              <div className="adm-stamp stamp" aria-hidden="true">
                <span className="stamp-main">{s.stamp}</span>
              </div>
            )}
          </article>
          {!s && (
            <div className="adm-pencil hand-note" aria-hidden="true">
              <span>Only the lockfile.</span>
              <PencilArrow d="M150 20 C 120 40, 80 70, 30 120" head="M44 98 L28 124 L58 120" />
            </div>
          )}
          <span className="edge adm-edge" aria-hidden="true">
            Visitors sign in at desk 1 · Ward B1 radiology
          </span>
        </div>
      </div>
    </main>
  );
}
