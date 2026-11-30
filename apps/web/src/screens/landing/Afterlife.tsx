import type { CSSProperties } from "react";
import { catalogue } from "../../lib/api";
import { useFailToast } from "../../shell/data";
import { useAsync } from "../../shell/hooks";
import { TinyFilm } from "../../ui/TinyFilm";
import "./afterlife.css";

// The afterlife wall: one small healed film per revival, clipped up by hand,
// each opening that revival's page.

/** Each film hangs at its own small angle, in degrees, so the wall looks clipped up by hand. */
const TILTS = [-1.4, 0.8, -0.4, 1.2, -0.9, 0.5];

// Before the first revival is published, the wall shows the three empty frames a revival passes
// through to get here, so the section explains itself instead of standing empty.
const STEPS = [
  { title: "A project revives it", line: "Someone scans a repo and picks Revive. Kiro writes the smallest fix." },
  { title: "Every call is replayed", line: "Lich replays the calls the project's tests made. Same answers, except the bug." },
  { title: "It goes up on this wall", line: "Published as @lich-afterlife/<name> with its proof. Each new project adds its calls." },
];

/** Takes the visitor back up to the public scan on the hero, with the field ready to type in. */
function toScan(): void {
  const field = document.querySelector<HTMLInputElement>(".public-scan input");
  window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  field?.focus({ preventScroll: true });
}

export function Afterlife() {
  const read = useAsync("catalogue", catalogue);
  useFailToast(read);
  const list = read.status === "ready" ? read.value.views : [];
  const totals = read.status === "ready" ? read.value.totals : { revivals: 0, projects: 0 };
  return (
    <section className="after" aria-labelledby="after-h">
      <header className="sec-head after-head">
        <h2 className="display-2" id="after-h">
          The afterlife.
        </h2>
        <p className="sec-lede">
          Each revival is published as <code>@lich-afterlife/&lt;name&gt;</code> with its proof. Every project that
          installs one adds its own soul, so the next proof is stricter for everyone.
        </p>
      </header>
      <div className="after-wall">
        {read.status === "ready" && list.length === 0 && (
          <ol className="after-row is-empty">
            {STEPS.map((step, i) => {
              const style: CSSProperties = { ["--r" as string]: `${TILTS[i % TILTS.length] ?? 0}deg` };
              return (
                <li key={step.title} className="af af-empty" style={style}>
                  <span className="af-clip" aria-hidden="true" />
                  <span className="af-blank" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="af-name">{step.title}</span>
                  <span className="af-meta">{step.line}</span>
                </li>
              );
            })}
          </ol>
        )}
        <ul className="after-row">
          {list.map((r, i) => {
            const style: CSSProperties = { ["--r" as string]: `${TILTS[i % TILTS.length] ?? 0}deg` };
            return (
              <li key={r.pkg} className={`af af-${r.status.replace(" ", "-")}`} style={style}>
                <span className="af-clip" aria-hidden="true" />
                <a className="af-link" href={`/afterlife/${encodeURIComponent(r.pkg)}`}>
                  <TinyFilm variant={i} dim={r.status !== "alive"} />
                  <span className="af-name">{r.pkg}</span>
                  <span className="af-meta">
                    {r.version} · {r.projects} {r.projects === 1 ? "project" : "projects"}
                  </span>
                  <span className="af-status">{r.status}</span>
                </a>
              </li>
            );
          })}
        </ul>
        <div className="after-sum">
          {read.status === "ready" && list.length === 0 ? (
            <>
              <p>
                <b>No revivals yet.</b> The first goes up here when its proof passes.
              </p>
              <span className="after-links">
                <button type="button" className="text-link" onClick={toScan}>
                  Scan a repo
                </button>
                <a className="text-link" href="/how-it-works">
                  How it works
                </a>
              </span>
            </>
          ) : (
            <>
              <p>
                <b>{totals.revivals} revivals.</b> {totals.projects} projects protected.
              </p>
              <a className="text-link" href="/afterlife">
                See every revival
              </a>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
