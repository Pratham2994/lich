import { GithubMark } from "../../ui/icons";
import "./footer.css";

// The closing call with both first actions again, and the edge print of
// where else Lich lives.
export function Footer({ scanHref }: { scanHref: string }) {
  return (
    <footer className="foot">
      <div className="foot-call">
        <p className="foot-line">
          Bring the patient in.
          <span className="hand-word"> We’ll read the film.</span>
        </p>
        <div className="foot-actions">
          <a className="btn btn-primary btn-big" href={scanHref}>
            <GithubMark />
            Scan a repo with GitHub
          </a>
          <a className="btn btn-ghost btn-big" href="/how-it-works">
            How it works
          </a>
        </div>
      </div>
      <nav className="foot-edge" aria-label="Lich elsewhere">
        <a href="https://github.com/Pratham2994/lich" target="_blank" rel="noreferrer">
          Source on GitHub
        </a>
        <a href="https://www.npmjs.com/package/lich-cli" target="_blank" rel="noreferrer">
          lich-cli on npm
        </a>
        <a href="https://github.com/Pratham2994/lich/tree/main/packages/lich-power" target="_blank" rel="noreferrer">
          The Lich Power for Kiro
        </a>
        <span>Built with Kiro for Kiroween 2026</span>
      </nav>
    </footer>
  );
}
