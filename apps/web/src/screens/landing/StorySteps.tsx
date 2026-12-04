import type { MutableRefObject, RefObject } from "react";
import type { DeadView } from "../../lib/view";
import { formatNumber } from "../../lib/format";
import { GithubMark } from "../../ui/icons";
import { PublicScan } from "./PublicScan";

// The copy of the scroll story, one step per screen. Each step lines up with
// what the film beside it shows. Everything about acme/linkboard is an
// example and says so; the counts start at their totals, so the page reads
// whole even when the film never draws.

/** What each fix does when Lich opens it as a pull request. */
const FIXES = [
  {
    kind: "Update",
    line: "A newer release has the fix. The pull request updates it in CI and runs your test script if you have one.",
  },
  {
    kind: "Replace",
    line: "A maintained package does the same job. Kiro rewrites every call to it in your CI.",
  },
  {
    kind: "Remove",
    line: "Your code barely needs it. Kiro swaps the calls for plain code, such as String.prototype.padStart.",
  },
  {
    kind: "Revive",
    line: "No fix upstream and nothing gives the same answers. Lich keeps the package and fixes it, with proof.",
  },
];

/** Takes the visitor back up to the public scan, with the field ready to type in. */
export function toScan(): void {
  const field = document.querySelector<HTMLInputElement>(".public-scan input");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  field?.focus({ preventScroll: true });
}

type Props = {
  scanHref: string;
  signedIn: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  steps: MutableRefObject<(HTMLElement | null)[]>;
  recordedRef: RefObject<HTMLSpanElement | null>;
  matchedRef: RefObject<HTMLSpanElement | null>;
  findings: DeadView[];
  total: number;
};

export function StorySteps({ scanHref, signedIn, heading, steps, recordedRef, matchedRef, findings, total }: Props) {
  const at = (k: number) => (el: HTMLElement | null) => {
    steps.current[k] = el;
  };
  const example = <p className="step-example mono-label">Example: acme/linkboard is a made-up repo, not a real scan.</p>;

  return (
    <div className="story-steps">
      <div className="story-step step-hero" ref={at(0)}>
        <div className="hero-copy story-copy">
          <h1 className="headline" id="hero-h" tabIndex={-1} ref={heading}>
            <span className="hl-line">Dead packages</span>
            <span className="hl-line">get a second</span>
            <span className="hl-line">
              life, <em className="hand-word">with proof.</em>
            </span>
          </h1>
          <p className="lede">
            For Node.js teams with a dead npm package: no maintainer, no fix coming, and sometimes an open security
            advisory. Lich finds each one and fixes it.
            <span className="lede-more">
              {" "}
              Remove it, replace it, or revive it and prove the fixed copy answers every call your code makes.
            </span>
          </p>
          <PublicScan />
          <p className="hero-way">Scan any public repo. A scan leaves the repo untouched.</p>
          <div className="hero-actions">
            <a className="btn btn-ghost" href={scanHref}>
              <GithubMark />
              {signedIn ? "Your repos" : "Sign in with GitHub"}
            </a>
            <a className="btn btn-ghost" href="/how-it-works">
              Take the tour
            </a>
            <p className="hero-way">
              {signedIn
                ? "Scan a private repo or open a fix in a repo you gave Lich access to."
                : "Sign in to scan private repos and open fixes as pull requests."}
            </p>
          </div>
          <p className="hero-way">
            <a className="text-link" href="/how-it-works#try-it">
              Try the whole flow in ten minutes. No Kiro needed.
            </a>
          </p>
        </div>
      </div>

      <section className="story-step" ref={at(1)} aria-labelledby="scan-h">
        <div className="step-copy story-copy">
          <h2 className="step-h" id="scan-h">
            Every package is a bone.
            <br />
            Dead ones break.
          </h2>
          <p className="sec-lede">
            Lich reads your lockfile and draws the whole tree as an X-ray: the skull is your project, the spine your
            direct dependencies, the ribs what they pull in. It checks every package against OSV, npm and GitHub. A
            dead one shows as a fracture.
          </p>
          <ul className="step-sheet">
            {findings.map((f) => (
              <li key={f.id}>
                <b>
                  {f.id} <span>{f.version}</span>
                </b>
                <span className="step-pulse" aria-label={`Pulse ${f.pulse} out of 100`}>
                  <i style={{ width: `${f.pulse}%` }} aria-hidden="true" />
                  <span aria-hidden="true">Pulse {f.pulse}</span>
                </span>
                <span className="step-why">{f.reasonText}</span>
              </li>
            ))}
          </ul>
          <p className="step-note">
            <b>Pulse</b> is health from 0 to 100. <b>Forecast</b>, a model in the scanner, names the healthy direct
            dependencies likely to stop getting releases within a year and puts them on a watch list.
          </p>
          {example}
        </div>
      </section>

      <section className="story-step" ref={at(2)} aria-labelledby="fixes-h">
        <div className="step-copy story-copy">
          <h2 className="step-h" id="fixes-h">
            Pick a fix.
            <br />
            Lich opens the PR.
          </h2>
          <p className="sec-lede">
            Each finding comes with one advised fix in plain words. Pick it and Lich opens a pull request in your
            repo. Nothing changes until you merge it.
          </p>
          <dl className="step-fixes">
            {FIXES.map((f) => (
              <div key={f.kind}>
                <dt className="hand-note">{f.kind}</dt>
                <dd>{f.line}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="story-step" ref={at(3)} aria-labelledby="soul-h">
        <div className="step-copy story-copy">
          <h2 className="step-h" id="soul-h">
            Revive it.
            <br />
            First, the soul.
          </h2>
          <p className="sec-lede">
            While your tests run, Lich records every call your code makes into the dead package: the input, the
            answer, any error. That record is the soul. Secrets are taken out before it is saved.
          </p>
          <p className="step-cmd">
            <code>npx lich-cli record url-regex -- npm test</code>
          </p>
          <p className="step-count">
            <span className="step-num" ref={recordedRef}>
              {formatNumber(total)}
            </span>
            <span className="step-of">calls recorded, in the url-regex example</span>
          </p>
        </div>
      </section>

      <section className="story-step" id="proof" ref={at(4)} aria-labelledby="proof-h">
        <div className="step-copy story-copy">
          <h2 className="step-h" id="proof-h">
            Same answers.
            <br />
            <span className="step-red">Except the bug.</span>
          </h2>
          <p className="sec-lede">
            Kiro writes the smallest fix it can. Then plain code replays every recorded call against the fixed copy.
            The fix passes only if every answer matches and the attack input stops hanging.
          </p>
          <p className="step-count">
            <span className="step-num" ref={matchedRef}>
              {formatNumber(total)}
            </span>
            <span className="step-of">of {formatNumber(total)} calls match, in the url-regex example</span>
          </p>
          <dl className="step-attack">
            <div>
              <dt>Attack input, before</dt>
              <dd>
                <span className="bar bar-long" /> over 10 s
              </dd>
            </div>
            <div>
              <dt>After</dt>
              <dd>
                <span className="bar bar-short" /> 2 ms
              </dd>
            </div>
          </dl>
          <a className="text-link" href="/how-it-works">
            How the proof works
          </a>
        </div>
      </section>

      <section className="story-step" ref={at(5)} aria-labelledby="rise-h">
        <div className="step-copy story-copy">
          <h2 className="step-h" id="rise-h">
            Then it joins
            <br />
            the afterlife.
          </h2>
          <p className="sec-lede">
            Merge the revive pull request in a public repo and its soul goes to the shared afterlife. There the fixed
            copy is checked again and published as <code>@lich-afterlife/url-regex</code>, with its proof. Every
            project that installs it adds its own soul, so the next proof is stricter for everyone.
          </p>
          <div className="step-actions">
            <button type="button" className="btn btn-primary" onClick={toScan}>
              Scan your repo
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
