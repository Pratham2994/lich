import { useRef } from "react";
import { aliveAt, catalogue, exampleRevival } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RevivalDetail } from "../../lib/view";
import type { Route } from "../../router";
import { useGuide, type Mood } from "../../shell/app-state";
import { useFailToast } from "../../shell/data";
import { useAsync, useScreenHeading } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { WayBack } from "../../shell/WayBack";
import { NotFound } from "../not-found";
import { CopyBox, Diff } from "../package/parts";
import { Count, PlateMarks, Sheet, usePlate, usePlateFrame } from "../proof/parts";
import { History } from "./History";
import "./revival.css";

// The public page of one revival: the plate with the old film ghosted over
// the fixed one, the numbers, the souls from independent projects, the diff,
// the spec, the history as a second Heartbeat strip, the override to install
// it, and its status.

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

function Page({ detail }: { detail: RevivalDetail }) {
  const { pkg, status, retiredBy } = detail;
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
  const override = `"overrides": {\n  "${pkg}": "npm:@lich-afterlife/${pkg}@${detail.version}"\n}`;
  const [note, mood] = GUIDE[status];
  useGuide(note, mood, "br");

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
          </div>
          <div className="dr-slip-row">
            <Count
              n={count}
              total={detail.calls ?? 0}
              label={`calls ${phase === "set" ? "match" : "replayed"}`}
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
