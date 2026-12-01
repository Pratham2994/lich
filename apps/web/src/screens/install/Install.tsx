import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { currentUser, isSampleSite, listRepos, today } from "../../lib/api";
import { ms } from "../../motion/tokens";
import { navigate, withState, type Route } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow, GithubMark } from "../../ui/icons";
import { playFiled, playForms, playSignature } from "./timeline";
import "./install.css";

// Install and access: one consent form, the permissions the Lich Afterlife
// GitHub App really asks for. A GitHub App has one fixed set, so there is no
// "read only" choice to offer. On the real site "Continue to GitHub" opens
// GitHub's install page; in the tour GitHub is skipped and it comes straight
// back installed.

const INSTALL_HREF = "/api/auth/install";

type Form = {
  no: string;
  title: string;
  line: string;
  /** What the app lets Lich do. */
  may: readonly string[];
};

const FORM: Form = {
  no: "Form C-1",
  title: "Read and pull requests",
  line: "Lich reads your lockfile, and when you ask it to fix a package it opens the pull request, with the fix and its proof.",
  may: [
    "Read package.json and package-lock.json",
    "Read repo names and visibility",
    "Open pull requests from lich/* branches",
    "Add the lich.yml check that tests the fix",
  ],
};

export function Install({ route }: { route: Route }) {
  const installed = route.state === "installed";
  const { setInstalled } = useApp();
  const heading = useScreenHeading(installed);

  useGuide(
    installed ? "Consent filed. The cabinet is open." : "Sign here. GitHub keeps the carbon copy.",
    installed ? "success" : "idle",
  );

  useEffect(() => {
    if (installed) setInstalled(true);
  }, [installed, setInstalled]);

  return installed ? (
    <Filed heading={heading} />
  ) : (
    <Forms route={route} heading={heading} />
  );
}

type FormsProps = {
  route: Route;
  heading: RefObject<HTMLHeadingElement | null>;
};

// GitHub's next page, drawn small, so the choice there is no surprise: all repos, or only some.
function NextOnGitHub() {
  return (
    <aside className="inst-next on-paper" aria-labelledby="inst-next-h">
      <span className="mono-label">Next, on GitHub</span>
      <h2 className="inst-next-h" id="inst-next-h">
        GitHub asks which repos.
      </h2>
      <div className="inst-pick" aria-hidden="true">
        <span className="pick">
          <i />
          All repositories
        </span>
        <span className="pick on">
          <i />
          Only select repositories
        </span>
        <span className="pick-list">
          <b>linkboard</b>
          <b>billing-api</b>
        </span>
        <svg className="pick-ring" viewBox="0 0 240 64" preserveAspectRatio="none">
          <path d="M14 34 C 18 10, 120 4, 220 14 C 238 18, 236 50, 200 56 C 130 64, 30 62, 10 44 C 6 38, 10 30, 24 26" />
        </svg>
      </div>
      <p>Pick only the repos you want scanned. You can add more later from the film cabinet.</p>
    </aside>
  );
}

function Forms({ route, heading }: FormsProps) {
  const reduced = useReducedMotion();
  const { session } = useApp();
  // Already installed: the form is for adding repos, so it says that and offers the cabinet first.
  const again = session.installed;
  const root = useRef<HTMLElement>(null);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number | null>(null);
  const who = useAsync("user", currentUser);
  const user = who.status === "ready" ? who.value : null;

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playForms(root.current);
    return () => ctx.revert();
  }, [reduced]);

  useLayoutEffect(() => {
    if (reduced) return;
    const name = root.current?.querySelector(".consent.on .sig-name");
    if (!name) return;
    const tween = playSignature(name);
    return () => {
      tween.kill();
    };
  }, [reduced]);

  // A visitor who leaves during the wait must not have the page they went to
  // replaced by the installed state.
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const toGitHub = () => {
    setLeaving(true);
    if (!isSampleSite) {
      window.location.assign(INSTALL_HREF);
      return;
    }
    timer.current = window.setTimeout(
      () => {
        timer.current = null;
        navigate(withState(route, "installed"), { replace: true });
      },
      ms(reduced ? "--dur-install-continue-reduced" : "--dur-install-continue"),
    );
  };

  return (
    <main className="inst" id="main" tabIndex={-1} ref={root}>
      <header className="inst-head is-one">
        <StepLine step={1} dark />
        <h1 className="display-3" tabIndex={-1} ref={heading}>
          {again ? "Add more repos?" : "What may Lich do?"}
        </h1>
        <p>
          {again
            ? "Lich is already installed. The same permissions cover any repo you add on GitHub."
            : "One set of permissions, only on the repos you pick. GitHub asks which repos next, and you can change them later in your GitHub settings."}
        </p>
      </header>
      <div className="consents is-one has-next">
        <section className="consent on-paper on" aria-labelledby="consent-title">
          <span className="consent-clip" aria-hidden="true" />
          <span className="consent-top">
            <span className="mono-label">{FORM.no}</span>
          </span>
          <h2 className="consent-title" id="consent-title">
            {FORM.title}
          </h2>
          <span className="consent-line">{FORM.line}</span>
          <span className="consent-may">
            <span className="mono-label">Lich may</span>
            {FORM.may.map((text) => (
              <span key={text} className="may yes">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="1" y="1" width="14" height="14" rx="1.5" strokeWidth="1.5" />
                  <path d="M4 8.5l2.6 2.6L12.5 5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{text}</span>
              </span>
            ))}
          </span>
          <span className="sig" aria-hidden="true">
            <span className="sig-line">Signed</span>
            <span className="sig-name">{user?.name || user?.login || ""}</span>
          </span>
        </section>
        <NextOnGitHub />
      </div>
      <div className="inst-go is-one">
        <button type="button" className="btn btn-primary btn-big" onClick={toGitHub} disabled={leaving}>
          <GithubMark />
          {leaving ? "Opening GitHub" : again ? "Add repos on GitHub" : "Continue to GitHub"}
        </button>
        {again ? (
          <a className="btn btn-ghost btn-big" href="/repos">
            Open the film cabinet
          </a>
        ) : (
          <WayBack href="/" label="Back to the front page" />
        )}
        <p>
          {isSampleSite
            ? "This is the tour: GitHub is skipped and you come straight back."
            : "Lich never pushes to your own branches. You review every pull request and merge it yourself."}
        </p>
      </div>
    </main>
  );
}

// A few names, then how many more, so 48 repos do not become a paragraph.
function namesOf(names: readonly string[]): string {
  const shown = names.slice(0, 4).join(", ");
  return names.length > 4 ? `${shown} and ${names.length - 4} more` : shown;
}

function Filed({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const found = useAsync("repos", listRepos);
  const repos = found.status === "ready" ? found.value : [];

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playFiled(root.current);
    return () => ctx.revert();
  }, [reduced]);

  return (
    <main className="inst inst-done" id="main" tabIndex={-1} ref={root}>
      <div className="inst-done-slip on-paper">
        <span className="mono-label">Lich admissions · Consent filed · {today()}</span>
        <h1 className="inst-done-h" tabIndex={-1} ref={heading}>
          {found.status !== "ready" ? "Installed." : `Installed on ${repos.length} ${repos.length === 1 ? "repo" : "repos"}.`}
        </h1>
        <p>
          {repos.length > 0 ? `GitHub sent you back with the app installed on ${namesOf(repos.map((r) => r.name))}. ` : ""}
          Lich has not read anything yet. It reads a lockfile only when you scan.
        </p>
        <div className="inst-done-actions">
          <a className="btn btn-primary btn-big" href="/repos">
            Open the film cabinet
            <Arrow />
          </a>
          <WayBack href={isSampleSite ? "/install" : INSTALL_HREF} label="Pick other repos" kind="ghost" />
        </div>
        <div className="stamp" aria-hidden="true">
          <span className="stamp-main">Filed</span>
        </div>
      </div>
    </main>
  );
}
