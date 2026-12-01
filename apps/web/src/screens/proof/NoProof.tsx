import { deadPackages, peek, proofFor, pullKey, type RevivePull } from "../../lib/api";
import type { DeadView, RepoView } from "../../lib/view";
import { repoPath } from "../../router";
import { useGuide } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";
import "./proof.css";

// X's state for a package with no proof: nothing is developing. The tray under
// the safelight is still and the pegs on the drying line hold no film.

const SAMPLE_REPO = { owner: "acme", name: "linkboard" };

// The drying line: three pegs, the middle one holds a torn corner.
const PEGS = [
  { id: "left", x: 112, y: 62, r: -4 },
  { id: "middle", x: 262, y: 74, r: 2 },
  { id: "right", x: 412, y: 62, r: 5 },
];

/**
 * `what` names the screen that has nothing to show: the proof report, the
 * live check that runs on the pull request, or the recorded soul.
 */
type What = "proof" | "live" | "soul";

const TITLE: Record<What, string> = { proof: "No proof yet.", live: "No check running.", soul: "No soul recorded." };

export function NoProof({ repo, f, what = "proof" }: { repo: RepoView; f: DeadView; what?: What }) {
  const heading = useScreenHeading();
  useGuide(what === "live" ? "Nothing on the slab yet." : what === "soul" ? "The ledger is blank." : "No plate in the tray yet.", "empty", "br");
  // For a real repo the live check runs on GitHub: if Lich opened the CI pull request in this
  // tab, the way to watch it is that pull request's checks.
  const pull = what === "live" && !repo.sample ? peek<RevivePull>(pullKey(repo.owner, repo.name, f.id, "ci")) : undefined;
  const base = `${repoPath(repo.owner, repo.name)}/${encodeURIComponent(f.id)}`;
  // Inside the tour, a package that has a sample proof: the link points at it.
  // A real repo never links into the sample; it links to How it works.
  const sample = repo.sample ? deadPackages().find((d) => d.id !== f.id && proofFor(d.id) !== null) : undefined;
  return (
    <main className="darkroom dr-none" id="main">
      <div className="dr-none-in">
        <h1 className="dr-title" tabIndex={-1} ref={heading}>
          {TITLE[what]}
        </h1>
        <p className="dr-verdict">
          {what === "live"
            ? pull
              ? `The check for ${f.id} runs on GitHub, on pull request #${pull.number}: it replays your recorded calls against the fixed copy.`
              : `The live check runs on the pull request that reviving ${f.id} opens: it replays your recorded calls against the fixed copy.`
            : what === "soul"
              ? `A soul is recorded when ${f.id} is revived: Lich runs your tests and writes down every call they make into it.`
              : `A proof is made when ${f.id} is revived: Lich replays every recorded call against the fixed copy.`}{" "}
          {pull ? "Watch it there; this page shows the sample's live check only." : nextLine(f, what)}
        </p>
        <div className="dr-actions">
          {pull ? (
            <a className="btn btn-primary" href={`${pull.url}/checks`} target="_blank" rel="noreferrer">
              Watch the check on GitHub
            </a>
          ) : (
            <a className="btn btn-primary" href={base}>
              Back to {f.id}
            </a>
          )}
          {pull && (
            <a className="btn btn-ghost" href={base}>
              Back to {f.id}
            </a>
          )}
          {sample ? (
            <a className="btn btn-ghost" href={`${repoPath(SAMPLE_REPO.owner, SAMPLE_REPO.name)}/${encodeURIComponent(sample.id)}/proof`}>
              See the {sample.id} proof
            </a>
          ) : (
            <a className="btn btn-ghost" href="/how-it-works">
              How the proof works
            </a>
          )}
        </div>
      </div>
      <EmptyTray />
    </main>
  );
}

// What the visitor can do next, from the step the scan advises.
function nextLine(f: DeadView, what: What): string {
  const here = what === "live" ? "the check runs on its pull request" : what === "soul" ? "the soul is recorded" : "the proof develops here";
  if (f.step === "revive") return `${f.id} has not been revived in this repo yet. Revive it from its drawer and ${here}.`;
  if (f.step === "use-revival") return `A revival of ${f.id} exists. Use it from its drawer and ${here}.`;
  if (f.step === "fine") return `${f.id} needs nothing done, so there is nothing to check.`;
  const step = f.stepLabel.charAt(0).toLowerCase() + f.stepLabel.slice(1);
  return `The advised step for ${f.id} is to ${step}, which needs no ${what === "live" ? "replay" : what === "soul" ? "soul" : "proof"}.`;
}

// The darkroom with nothing developing: pegs on the drying line hold no film
// (one holds a torn corner), and the tray under the safelight is still.
function EmptyTray() {
  return (
    <svg className="dr-empty" viewBox="0 0 520 470" aria-hidden="true">
      <path className="dre-line" d="M-10 40 Q260 96 530 40" />
      {PEGS.map((p, i) => (
        <g key={p.id} transform={`translate(${p.x} ${p.y}) rotate(${p.r})`}>
          {i === 1 && <path className="dre-corner" d="M-12 18 L22 18 L4 50 Z" />}
          <rect className="dre-peg" x="-7" y="-12" width="14" height="40" rx="2" />
          <path className="dre-spring" d="M-9 4 h18" />
          <circle className="dre-spring" cx="0" cy="4" r="4" />
        </g>
      ))}
      <path className="dre-tray" d="M70 336 L450 336 L496 438 L24 438 Z" />
      <path className="dre-bath" d="M88 346 L432 346 L470 426 L50 426 Z" />
      <ellipse className="dre-ripple" cx="262" cy="388" rx="120" ry="16" />
      <ellipse className="dre-ripple" cx="262" cy="388" rx="60" ry="8" />
      <path className="dre-lip" d="M24 438 L496 438 L496 448 L24 448 Z" />
    </svg>
  );
}
