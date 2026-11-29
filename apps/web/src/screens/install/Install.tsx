import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { currentUser, listRepos, today } from "../../lib/api";
import { ms } from "../../motion/tokens";
import { navigate, withState, type Route } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow, GithubMark } from "../../ui/icons";
import { PencilCircle } from "../../ui/Pencil";
import { playFiled, playForms, playSignature } from "./timeline";
import "./install.css";

// Install and access: two consent forms, the visitor signs one. GitHub is
// skipped, as in X, so "Continue to GitHub" comes straight back installed.

type Mode = "read" | "pr";

type Form = {
  id: Mode;
  no: string;
  title: string;
  line: string;
  /** What the form lets Lich do, and whether it does. */
  may: readonly (readonly [string, boolean])[];
};

const FORMS: readonly [Form, Form] = [
  {
    id: "read",
    no: "Form C-1",
    title: "Read only",
    line: "Lich reads and gives you a branch or a patch. You apply it yourself.",
    may: [
      ["Read package.json and package-lock.json", true],
      ["Read repo names and visibility", true],
      ["Open pull requests", false],
    ],
  },
  {
    id: "pr",
    no: "Form C-2",
    title: "Read and pull requests",
    line: "Lich opens the pull request for you, with the fix and its proof report.",
    may: [
      ["Read package.json and package-lock.json", true],
      ["Read repo names and visibility", true],
      ["Open pull requests on lich/* branches", true],
    ],
  },
];

export function Install({ route }: { route: Route }) {
  const installed = route.state === "installed";
  const { setInstalled } = useApp();
  const heading = useScreenHeading(installed);
  // Held here, not in the forms, so "Change the access" comes back to the
  // form the visitor signed.
  const [mode, setMode] = useState<Mode>("pr");

  useGuide(
    installed ? "Consent filed. The cabinet is open." : "Sign one. GitHub keeps the carbon copy.",
    installed ? "success" : "idle",
  );

  useEffect(() => {
    if (installed) setInstalled(true);
  }, [installed, setInstalled]);

  return installed ? (
    <Filed heading={heading} />
  ) : (
    <Forms route={route} heading={heading} mode={mode} setMode={setMode} />
  );
}

type FormsProps = {
  route: Route;
  heading: RefObject<HTMLHeadingElement | null>;
  mode: Mode;
  setMode: (mode: Mode) => void;
};

function Forms({ route, heading, mode, setMode }: FormsProps) {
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
  }, [mode, reduced]);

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
    timer.current = window.setTimeout(
      () => {
        timer.current = null;
        navigate(withState(route, "installed"), { replace: true });
      },
      ms(reduced ? "--dur-install-continue-reduced" : "--dur-install-continue"),
    );
  };

  const chosen = FORMS.find((f) => f.id === mode) ?? FORMS[1];

  return (
    <main className="inst" id="main" tabIndex={-1} ref={root}>
      <header className="inst-head">
        <StepLine step={1} dark />
        <h1 className="display-3" tabIndex={-1} ref={heading}>
          What may Lich do?
        </h1>
        <p>
          Pick one. Both read your lockfile through the GitHub App. GitHub then asks which repos to install on, and
          you can change this later in your GitHub settings.
        </p>
      </header>
      <fieldset className="consents">
        <legend className="sr-only">Access for the GitHub App</legend>
        {FORMS.map((f) => (
          <label key={f.id} className={`consent on-paper${mode === f.id ? " on" : ""}`}>
            <input
              type="radio"
              name="access"
              value={f.id}
              checked={mode === f.id}
              onChange={() => setMode(f.id)}
            />
            <span className="consent-clip" aria-hidden="true" />
            <span className="consent-top">
              <span className="mono-label">{f.no}</span>
              {f.id === "pr" && (
                <span className="recommend hand-note">
                  Recommended
                  <PencilCircle rx={64} ry={20} seed={9} stroke={2.6} />
                </span>
              )}
            </span>
            <span className="consent-title">{f.title}</span>
            <span className="consent-line">{f.line}</span>
            <span className="consent-may">
              <span className="mono-label">Lich may</span>
              {f.may.map(([text, ok]) => (
                <span key={text} className={`may ${ok ? "yes" : "no"}`}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1" y="1" width="14" height="14" rx="1.5" strokeWidth="1.5" />
                    <path
                      d={ok ? "M4 8.5l2.6 2.6L12.5 5" : "M4.5 4.5l7 7M11.5 4.5l-7 7"}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span>
                    {text}
                    <span className="sr-only">{ok ? ": yes" : ": no"}</span>
                  </span>
                </span>
              ))}
            </span>
            <span className="sig" aria-hidden="true">
              <span className="sig-line">Signed</span>
              {mode === f.id ? (
                <span className="sig-name">{user?.name ?? ""}</span>
              ) : (
                <span className="sig-hint">Sign this one instead</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="inst-go">
        <button type="button" className="btn btn-primary btn-big" onClick={toGitHub} disabled={leaving}>
          <GithubMark />
          {leaving ? "Opening GitHub" : "Continue to GitHub"}
        </button>
        <WayBack href="/" label="Back to the front page" />
        <p>
          You chose <b>{chosen.title.toLowerCase()}</b>. In this prototype GitHub is skipped and you come straight
          back.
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
          <WayBack href="/install" label="Change the access" kind="ghost" />
        </div>
        <div className="stamp" aria-hidden="true">
          <span className="stamp-main">Filed</span>
        </div>
      </div>
    </main>
  );
}
