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

function Forms({ route, heading }: FormsProps) {
  const reduced = useReducedMotion();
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
          What may Lich do?
        </h1>
        <p>
          One set of permissions, only on the repos you pick. GitHub asks which repos next, and you can change them later in
          your GitHub settings.
        </p>
      </header>
      <div className="consents is-one">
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
      </div>
      <div className="inst-go is-one">
        <button type="button" className="btn btn-primary btn-big" onClick={toGitHub} disabled={leaving}>
          <GithubMark />
          {leaving ? "Opening GitHub" : "Continue to GitHub"}
        </button>
        <WayBack href="/" label="Back to the front page" />
        <p>
          {isSampleSite
            ? "This is the tour: GitHub is skipped and you come straight back."
            : "Lich never pushes to your own branches. You review every pull request and merge it yourself."}
        </p>
      </div>
    </main>
  );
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
          Installed on {repos.length} repos.
        </h1>
        <p>
          GitHub sent you back with the app installed on {repos.map((r) => r.name).join(", ")}. Lich has not read
          anything yet. It reads a lockfile only when you scan.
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
