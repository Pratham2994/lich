import { useRef } from "react";
import { aliveAt, catalogue, exampleRevival } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RevivalDetail } from "../../lib/view";
import type { Route } from "../../router";
import { useGuide, useScanHome, type Mood } from "../../shell/app-state";
import { useFailToast } from "../../shell/data";
import { useAsync, useScreenHeading } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { WayBack } from "../../shell/WayBack";
import { Arrow } from "../../ui/icons";
import { NotFound } from "../not-found";
import { CopyBox, Diff } from "../package/parts";
import { Count, PlateMarks, Sheet, usePlate, usePlateFrame } from "../proof/parts";
import { issueUrl, useUpstream, type Upstream } from "./upstream";
import { History } from "./History";
import "./revival.css";

// The public page of one revival: the plate with the old film ghosted over
// the fixed one, its status, the original and revival versions, the line to
// install it, the numbers, the history as a second Heartbeat strip, how a
// project adds its soul, the diff and the spec. The catalogue holds no nightly
// results yet, only the date of the last check, so the page shows that date.

const STAMP_TILT = -5;
const NOT_PROVABLE = "not provable yet";
// Where the plate sits in the hero: a little high, so the first sheet pegs over its frame.
const PLATE_FY = 0.38;
const GUIDE: Record<RevivalDetail["status"], readonly [string, Mood]> = {
  alive: ["Alive again. Papers in order.", "success"],
  retired: ["The original woke up. Use that.", "idle"],
  "not alive": ["One witness. Lich wants two.", "empty"],
};

export function Revival({ route }: { route: Route }) {
  const read = useAsync("catalogue", catalogue);
  useFailToast(read);
  if (read.status === "loading") return null;
  const pkg = route.params.pkg ?? "";
  // A real revival wins; the example patient's revival opens as the stamped example until then.
  const detail = read.status === "ready" ? (read.value.details.get(pkg) ?? exampleRevival(pkg)) : null;
  if (detail === null) return <NotFound />;
  return <Page key={detail.pkg} detail={detail} />;
}

const projectWord = (n: number) => (n === 1 ? "project" : "projects");

function statusLine(d: RevivalDetail, needs: number): string {
  if (d.status === "alive") return `Alive. Passing souls from ${d.projects} independent projects; it needs ${needs}.`;
  if (d.status === "retired") return `Retired. ${d.retiredBy?.note ?? ""}`;
  return `Not alive yet. Souls from ${d.projects} ${projectWord(d.projects)}; it needs ${needs} before Lich recommends it.`;
}

// Offering the fix to the original: a ready-made issue when its repo takes one, and a plain
// reason when it does not. The sample's numbers are made up, so it never opens a real issue.
function UpstreamOffer({ detail, upstream, retry }: { detail: RevivalDetail; upstream: Upstream; retry: () => void }) {
  const { pkg } = detail;
  if (detail.status === "retired") {
    return <p className="dr-p">The original already released its own fix, so there is nothing to offer back.</p>;
  }
  if (upstream.state === "loading") return <p className="dr-p">Looking up where {pkg} lives on GitHub.</p>;
  if (upstream.state === "error") {
    return (
      <>
        <p className="dr-p">npm or GitHub did not answer just now, so Lich could not find {pkg}&rsquo;s repo.</p>
        <div className="rv-join-go">
          <button type="button" className="btn btn-ghost" onClick={retry}>
            Look again
          </button>
        </div>
      </>
    );
  }
  if (upstream.state === "none") {
    return <p className="dr-p">{pkg} names no GitHub repo on npm, so there is no place upstream to offer the fix.</p>;
  }
  const slug = `${upstream.repo.owner}/${upstream.repo.repo}`;
  if (upstream.state === "closed") {
    return (
      <>
        <p className="dr-p">
          {pkg} lives at <code>{slug}</code>, which {upstream.why === "archived" ? "is archived" : "has issues turned off"}, so it takes no
          issues. The revival stays the fix.
        </p>
        <p className="dr-links">
          <a className="rv-text-link" href={upstream.url} target="_blank" rel="noreferrer">
            See {slug} on GitHub
          </a>
        </p>
      </>
    );
  }
  if (detail.sample) {
    return (
      <>
        <p className="dr-p">
          On a real revival this opens a ready-made issue on <code>{slug}</code>, pointing to the revival, its proof and the diff, so a
          maintainer who comes back can take the fix. This sample&rsquo;s numbers are made up, so it opens nothing here.
        </p>
        <p className="dr-links">
          <a className="rv-text-link" href={upstream.url} target="_blank" rel="noreferrer">
            See {slug} on GitHub
          </a>
        </p>
      </>
    );
  }
  return (
    <>
      <p className="dr-p">
        {pkg} lives at <code>{slug}</code>. If its maintainer comes back, they can take the fix into {pkg} itself. This opens a ready-made
        issue there that points to the revival and its proof.
      </p>
      <div className="rv-join-go">
        <a className="btn btn-primary" href={issueUrl(upstream.url, detail)} target="_blank" rel="noreferrer">
          Open the issue on GitHub
          <Arrow />
        </a>
      </div>
      <p className="dr-p rv-small">Nothing is sent until you read it and press Submit on GitHub.</p>
    </>
  );
}

function Page({ detail }: { detail: RevivalDetail }) {
  const { pkg, status, retiredBy } = detail;
  const home = useScanHome();
  const heading = useScreenHeading();
  const heroRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frame = usePlateFrame(heroRef, PLATE_FY);
  const { room, count, phase } = usePlate(canvasRef, { plate: detail.plate, tray: false }, frame, {
    total: detail.calls ?? 0,
    stopAt: detail.calls ?? 0,
    fail: false,
  });
  const line = statusLine(detail, aliveAt());
  const callsText = detail.calls === null ? NOT_PROVABLE : formatNumber(detail.calls);
  // npm installs the revival under the original's name, so no import changes.
  const install = `npm install ${pkg}@npm:@lich-afterlife/${pkg}@${detail.version}`;
  const override = `"overrides": {\n  "${pkg}": "npm:@lich-afterlife/${pkg}@${detail.version}"\n}`;
  const [note, mood] = GUIDE[status];
  useGuide(note, mood, "br");
  const { upstream, run: lookAgain } = useUpstream(pkg, !detail.sample);

  return (
    <main className="darkroom revival" id="main">
      <div
        className="dr-hero rv-hero"
        ref={heroRef}
        onPointerMove={(e) => {
          const el = heroRef.current;
          if (!room || !el || e.pointerType === "touch") return;
          const box = el.getBoundingClientRect();
          room.pointer((e.clientX - box.left) / box.width - 0.5, (e.clientY - box.top) / box.height - 0.5);
        }}
        onPointerLeave={() => room?.pointer(0, 0)}
      >
        <div className="dr-plate">
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          <PlateMarks room={room} show={phase === "set"} fail={false} note="Healed." />
        </div>
        <p className="sr-only">
          A brass plate frame holds the old film of {pkg} {detail.original} and the film of the revival, locked in line.
        </p>
        {detail.sample && <SampleStamp className="dr-stamp" tilt={STAMP_TILT} />}
      </div>

      <div className="dr-report">
        {/* The first sheet is pegged to the plate: the name, its status, the count, how to install it. */}
        <section className="dr-sheet dr-slip rv-slip on-paper" aria-labelledby="rv-h1">
          <span className="dr-pin" aria-hidden="true" />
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
            <dl className="rv-vers">
              <div>
                <dt>Original</dt>
                <dd>
                  <code>
                    {pkg} {detail.original}
                  </code>
                  {detail.releasedOn !== null && <span>Released {detail.releasedOn}</span>}
                </dd>
              </div>
              <div>
                <dt>Revival</dt>
                <dd>
                  <code>
                    {detail.name} {detail.version}
                  </code>
                  {detail.revivedOn !== null && <span>Revived {detail.revivedOn}</span>}
                </dd>
              </div>
              {detail.checkedOn !== null && (
                <div>
                  <dt>Last nightly check</dt>
                  <dd>
                    <code>{detail.checkedOn}</code>
                    <span>Every soul replayed</span>
                  </dd>
                </div>
              )}
            </dl>
          </div>
          <div className="dr-slip-row">
            <Count
              n={count}
              total={detail.calls ?? 0}
              label={`calls ${phase === "set" ? "match" : "replayed"}`}
            />
            {detail.sample ? (
              // A sample revival is not on npm, so its lines are an example with nothing to copy.
              <div className="rv-install">
                <p className="mono-label">How a real revival installs</p>
                <p className="rv-small">
                  This sample is not published, so these lines would fail if you ran them. A real revival shows them with
                  Copy buttons.
                </p>
                <div className="copybox is-example">
                  <pre aria-label={`Example install line for ${pkg}`}>{install}</pre>
                </div>
                <p className="mono-label rv-deep">Pulled in by another package? The override would look like this</p>
                <div className="copybox is-example">
                  <pre aria-label={`Example override for ${pkg}`}>{override}</pre>
                </div>
                {status === "retired" && retiredBy !== null && (
                  <p className="rv-retired">
                    Or better: <code>npm install {pkg}@{retiredBy.version}</code>, the original’s own fix.
                  </p>
                )}
              </div>
            ) : (
              <div className="rv-install">
                <p className="mono-label">Install it</p>
                <CopyBox text={install} label={`The install line for ${pkg}`} />
                <p className="mono-label rv-deep">Pulled in by another package? Add an override to package.json</p>
                <CopyBox text={override} label={`The override for ${pkg}`} />
                {status === "retired" && retiredBy !== null && (
                  <p className="rv-retired">
                    Or better: <code>npm install {pkg}@{retiredBy.version}</code>, the original’s own fix.
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flow-nav">
            <WayBack href="/afterlife" label="All revivals" inRow />
          </div>
        </section>

        <Sheet title="The record" id="rv-rec">
          <dl className="dr-nums">
            <div>
              <dt>Calls replayed</dt>
              <dd>{callsText}</dd>
            </div>
            <div>
              <dt>Matching</dt>
              <dd>{callsText}</dd>
            </div>
            <div>
              <dt>Independent projects</dt>
              <dd>{detail.projects}</dd>
            </div>
            {detail.revivedOn !== null && (
              <div>
                <dt>Revived</dt>
                <dd>{detail.revivedOn}</dd>
              </div>
            )}
          </dl>
          <h3 className="dr-h3">Cause of death</h3>
          <p className="dr-p">
            <code>{pkg}</code> {detail.original}: {detail.cause}
            {detail.releasedOn !== null && ` Version ${detail.original} was released ${detail.releasedOn}.`}
          </p>
          <h3 className="dr-h3">History</h3>
          <History detail={detail} />
          {status === "retired" && retiredBy !== null && (
            <p className="dr-links">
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

        <Sheet title="Add your soul" id="rv-join">
          <p className="dr-p">Every project that joins gives the next fix more calls to pass. A project joins in two steps.</p>
          <ol className="rv-join">
            <li>
              <b>Revive {pkg} from your repo with Lich.</b> <code>lich.yml</code> records every call your tests make into
              it. That record is your soul.
            </li>
            <li>
              <b>Merge the Lich pull request.</b> In a public repo, Lich sends the soul (and the fix, when it is new) to the
              afterlife, where it is checked, merged and published by itself; the nightly check at 03:17 UTC replays it
              against every later version. Private repos keep their souls.
            </li>
          </ol>
          <div className="rv-join-go">
            <a className="btn btn-primary" href={home.href}>
              Scan a repo
              <Arrow />
            </a>
          </div>
        </Sheet>

        <Sheet title="Offer the fix upstream" id="rv-upstream">
          <UpstreamOffer detail={detail} upstream={upstream} retry={lookAgain} />
        </Sheet>

        <Sheet title="The fix" id="rv-fix" className="dr-fix">
          {detail.fix !== null && <p className="dr-p">{detail.fix}</p>}
          <Diff files={detail.diff} />
          <h3 className="dr-h3">The Kiro spec it came from</h3>
          <p className="dr-p">
            <code>{detail.spec}</code> in the public <code>lich-afterlife</code> repo: requirements, design and tasks, with
            the audit trail of every tool call.
          </p>
          <p className="dr-links">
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
