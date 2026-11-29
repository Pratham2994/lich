import type { CSSProperties } from "react";
import { sampleAfterlifeTotals, sampleRevivals } from "../../lib/api";
import { TinyFilm } from "../../ui/TinyFilm";
import "./afterlife.css";

// The afterlife wall: one small healed film per revival, clipped up by hand,
// each opening that revival's page.

/** Each film hangs at its own small angle, in degrees, so the wall looks clipped up by hand. */
const TILTS = [-1.4, 0.8, -0.4, 1.2, -0.9, 0.5];

export function Afterlife() {
  const list = sampleRevivals();
  const totals = sampleAfterlifeTotals();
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
          <p>
            <b>{totals.revivals} revivals.</b> {totals.projects} projects protected.
          </p>
          <a className="text-link" href="/afterlife">
            See every revival
          </a>
        </div>
      </div>
    </section>
  );
}
