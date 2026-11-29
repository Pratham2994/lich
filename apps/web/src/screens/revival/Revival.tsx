import { aliveAt, revivalFor } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RevivalDetail } from "../../lib/view";
import type { Route } from "../../router";
import { useGuide, type Mood } from "../../shell/app-state";
import { useScreenHeading } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { WayBack } from "../../shell/WayBack";
import { NotFound } from "../not-found";
import { CopyBox } from "./CopyBox";
import { Diff } from "./Diff";
import { History } from "./History";
import { Count, Plate, usePlate } from "./Plate";
import { Sheet } from "./Sheet";
import "./revival.css";

// The public page of one revival: the plate with the old film ghosted over
// the fixed one, the numbers, the souls from independent projects, the diff,
// the spec, the history as a second Heartbeat strip, the override to install
// it, and its status.

const STAMP_TILT = -5;
const GUIDE: Record<RevivalDetail["status"], readonly [string, Mood]> = {
  alive: ["Alive again. Papers in order.", "success"],
  retired: ["The original woke up. Use that.", "idle"],
  "not alive": ["One witness. Lich wants two.", "empty"],
};

export function Revival({ route }: { route: Route }) {
  const detail = revivalFor(route.params.pkg ?? "");
  if (detail === null) return <NotFound />;
  return <Page key={detail.pkg} detail={detail} />;
}

const projectWord = (n: number) => (n === 1 ? "project" : "projects");

function statusLine(d: RevivalDetail, needs: number): string {
  if (d.status === "alive") return `Alive. Passing souls from ${d.projects} independent projects; it needs ${needs}.`;
  if (d.status === "retired") return `Retired. ${d.retiredBy?.note ?? ""}`;
  return `Not alive yet. Souls from ${d.projects} ${projectWord(d.projects)}; it needs ${needs} before Lich recommends it.`;
}

function Page({ detail }: { detail: RevivalDetail }) {
  const { pkg, status, retiredBy } = detail;
  const heading = useScreenHeading();
  const plate = usePlate(detail.plate, detail.calls);
  const line = statusLine(detail, aliveAt());
  const override = `"overrides": {\n  "${pkg}": "npm:@lich-afterlife/${pkg}@${detail.version}"\n}`;
  const [note, mood] = GUIDE[status];
  useGuide(note, mood, "br");

  return (
    <main className="rv-room revival" id="main">
      <div className="rv-hero">
        <Plate state={plate} note="Healed." />
        <p className="sr-only">
          A brass plate frame holds the old film of {pkg} {detail.original} and the film of the revival, locked in line.
        </p>
        <SampleStamp className="rv-stamp" tilt={STAMP_TILT} />
      </div>

      <div className="rv-report">
        {/* The first sheet is pegged to the plate: the name, its status, the count, how to install it. */}
        <section className="rv-sheet rv-slip on-paper" aria-labelledby="rv-h1">
          <span className="rv-pin" aria-hidden="true" />
          <div className="rv-head">
            <h1 className="rv-title" id="rv-h1" tabIndex={-1} ref={heading}>
              <span className="rv-scope">@lich-afterlife/</span>
              {pkg}
              <span className="rv-ver">{detail.version}</span>
            </h1>
            <p className={`rv-status s-${status.replace(" ", "-")}`}>
              <b>{status}</b>
              <span>{line}</span>
            </p>
          </div>
          <div className="rv-slip-row">
            <Count
              n={plate.count}
              total={detail.calls}
              label={`calls match, from ${detail.projects} ${projectWord(detail.projects)}`}
            />
            <div className="rv-install">
              <p className="mono-label">Install it in package.json</p>
              <CopyBox text={override} label={`The override for ${pkg}`} />
              {status === "retired" && retiredBy !== null && (
                <p className="rv-retired">
                  Or better: <code>npm install {pkg}@{retiredBy.version}</code>, the original’s own fix.
                </p>
              )}
            </div>
          </div>
          <div className="flow-nav">
            <WayBack href="/afterlife" label="All revivals" inRow />
          </div>
        </section>

        <Sheet title="The record" id="rv-rec">
          <dl className="rv-nums">
            <div>
              <dt>Calls replayed</dt>
              <dd>{formatNumber(detail.calls)}</dd>
            </div>
            <div>
              <dt>Matching</dt>
              <dd>{formatNumber(detail.calls)}</dd>
            </div>
            <div>
              <dt>Independent projects</dt>
              <dd>{detail.projects}</dd>
            </div>
            <div>
              <dt>Revived</dt>
              <dd>{detail.revivedOn}</dd>
            </div>
          </dl>
          <h3 className="rv-h3">Cause of death</h3>
          <p className="rv-p">
            <code>{pkg}</code> {detail.original}: {detail.cause} Version {detail.original} was released {detail.releasedOn}.
          </p>
          <h3 className="rv-h3">History</h3>
          <History detail={detail} />
          <h3 className="rv-h3">Status</h3>
          <p className="rv-p">{line}</p>
          {status === "retired" && retiredBy !== null && (
            <p className="rv-links">
              <a
                className="rv-text-link"
                href={`https://www.npmjs.com/package/${pkg}/v/${retiredBy.version}`}
                target="_blank"
                rel="noreferrer"
              >
                {pkg} {retiredBy.version} on npm
              </a>
            </p>
          )}
        </Sheet>

        <Sheet title="The fix" id="rv-fix" className="rv-fix">
          <p className="rv-p">{detail.fix}</p>
          <Diff files={detail.diff} />
          <h3 className="rv-h3">The Kiro spec it came from</h3>
          <p className="rv-p">
            <code>{detail.spec}</code> in the public <code>lich-afterlife</code> repo: requirements, design and tasks, with
            the audit trail of every tool call.
          </p>
          <p className="rv-links">
            <a className="rv-text-link" href="/afterlife">
              Back to the archive
            </a>
            {detail.proofHref !== null && (
              <a className="rv-text-link" href={detail.proofHref}>
                The proof from acme/linkboard
              </a>
            )}
          </p>
        </Sheet>
      </div>
    </main>
  );
}
