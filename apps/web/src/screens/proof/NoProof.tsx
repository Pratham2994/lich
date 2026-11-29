import { deadPackages, proofFor } from "../../lib/api";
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

export function NoProof({ repo, f }: { repo: RepoView; f: DeadView }) {
  const heading = useScreenHeading();
  useGuide("No plate in the tray yet.", "empty", "br");
  const base = `${repoPath(repo.owner, repo.name)}/${encodeURIComponent(f.id)}`;
  // A package that has a proof in the sample: the link points at it.
  const sample = deadPackages().find((d) => d.id !== f.id && proofFor(d.id) !== null);
  return (
    <main className="darkroom dr-none" id="main">
      <div className="dr-none-in">
        <h1 className="dr-title" tabIndex={-1} ref={heading}>
          No proof yet.
        </h1>
        <p className="dr-verdict">
          A proof is made when {f.id} is revived: Lich replays every recorded call against the fixed copy.{" "}
          {f.advised === "revive"
            ? `${f.id} has not been revived in this repo yet. Revive it from its drawer and the proof develops here.`
            : `The recommended fix for ${f.id} is ${f.advised === "replace" ? "Replace" : "Remove"}, which needs no proof.`}
        </p>
        <div className="dr-actions">
          <a className="btn btn-primary" href={base}>
            Back to {f.id}
          </a>
          {sample && (
            <a className="btn btn-ghost" href={`${repoPath(SAMPLE_REPO.owner, SAMPLE_REPO.name)}/${encodeURIComponent(sample.id)}/proof`}>
              See the {sample.id} proof
            </a>
          )}
        </div>
      </div>
      <EmptyTray />
    </main>
  );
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
