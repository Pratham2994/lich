import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { placeDead } from "../../film/place";
import { useFilm } from "../../film/useFilm";
import type { Frame } from "../../film/view";
import { deadPackages, evictScan, scanFor, scanKey } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { DeadView, ScanView, TierView } from "../../lib/view";
import { navigate, repoPath } from "../../router";
import { useApp, useGuide, useScanHome } from "../../shell/app-state";
import { TOUCH, useAsync, useMedia, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { BlankFilm } from "../../ui/Film";
import { Arrow } from "../../ui/icons";
import { NotFound } from "../not-found";
import { emptyScan, failureOf, ScanFailed } from "../scanning/ScanFailed";
import { useScanLeft } from "../scanning/useScanLeft";
import { Entry } from "./Entry";
import { Lightbox } from "./Lightbox";
import { UpdateAll, updatesOf } from "./UpdateAll";
import { playArrival } from "./timeline";
import "./result.css";

const COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

// The groups in the order they show, each with what it asks of the reader.
const TIERS: readonly { tier: TierView; title: string; note: string }[] = [
  { tier: "dead", title: "Dead", note: "No fix exists and nobody maintains it. Revive it or replace it." },
  { tier: "fix-now", title: "Fix now", note: "Malware, or a serious advisory in code that ships." },
  { tier: "plan", title: "Plan", note: "A fix or a replacement exists. Schedule it." },
  { tier: "fine", title: "Fine", note: "Quiet but working. Nothing to do." },
];

// The url-regex revival in the tour: the one place a checked revival can be seen, stamped as sample data.
const EXAMPLE_PROOF = "/repo/acme/linkboard/url-regex/proof";

// Only a package that goes away takes the packages under it along. A revival keeps them.
const BREAKING: ReadonlySet<DeadView["step"]> = new Set(["replace", "remove"]);

// One change that clears several findings: replacing a package also clears the findings
// it pulls in, and one parent update can clear several of its children.
type PlanItem = { label: string; clears: string[] };

function planOf(list: readonly DeadView[]): PlanItem[] {
  const items: PlanItem[] = [];
  const taken = new Set<string>();
  for (const d of list) {
    if (!BREAKING.has(d.step)) continue;
    const under = list.filter((o) => o.id !== d.id && o.path.includes(d.id)).map((o) => o.id);
    if (under.length === 0) continue;
    items.push({ label: `${d.stepLabel} (${d.id})`, clears: [d.id, ...under] });
    for (const id of [d.id, ...under]) taken.add(id);
  }
  const byCommand = new Map<string, DeadView[]>();
  for (const d of list) {
    if (taken.has(d.id) || d.step !== "update-parent" || d.command === null) continue;
    byCommand.set(d.command, [...(byCommand.get(d.command) ?? []), d]);
  }
  for (const group of byCommand.values()) {
    const head = group[0];
    if (head && group.length > 1) items.push({ label: head.stepLabel, clears: group.map((d) => d.id) });
  }
  return items.sort((a, b) => b.clears.length - a.clears.length);
}

// 3.6 Scan result: the lightbox board. The film on the left, slowly turning
// with each fracture circled and lettered; the radiologist's report clipped
// beside it on the right, one entry per dead package.

// X's framing: a tall film gives the Skeleton a little more width.
const TALL = 0.9;
const FRAME_TALL: Frame = { cx: 0.5, cy: 0.5, h: 0.88, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.5, cy: 0.51, h: 0.9, wMax: 0.86 };
const TURN = { base: -0.06, amp: 0.38, speed: 0.16 };
// The dark film while it develops, as X sets it, drawn for a few frames so a
// still view shows the change.
const DEVELOPING_EXPOSE = 0.05;
const DEVELOPING_FRAMES = 4;
const BLANK_ENTRIES = 3;

export function Result({ route }: ScreenProps) {
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  const result = useAsync(scanKey(owner, name), () => scanFor(owner, name));
  const scan = result.status === "ready" ? result.value : null;
  const failed = scan !== null && scan.repo.failed !== null;
  useScanLeft(owner, name, result.status === "loading");

  // A repo whose last scan failed has no film to show, so its Scanning_Screen
  // takes this entry's place. Back then skips this address, so it cannot send
  // the visitor here and straight on again.
  useEffect(() => {
    if (failed) navigate(`${repoPath(owner, name)}/scanning`, { replace: true });
  }, [failed, owner, name]);

  if (result.status === "error") {
    const failure = failureOf(null, null, result.error) ?? "error";
    return (
      <ScanFailed
        key={`${route.key}:${failure}`}
        scan={emptyScan(owner, name)}
        failure={failure}
        error={result.error}
      />
    );
  }
  if (result.status === "ready" && result.value === null) return <NotFound />;
  if (failed) return null;
  // While the scan loads, the board shows its own loading state.
  const loading = result.status === "loading" || route.state === "loading";
  return <Board key={route.key} scan={scan ?? emptyScan(owner, name)} loading={loading} />;
}

function Board({ scan, loading }: { scan: ScanView; loading: boolean }) {
  const home = useScanHome();
  const { toast } = useApp();
  const reduced = useReducedMotion();
  const touch = useMedia(TOUCH);
  const heading = useScreenHeading(loading);
  const wait = useWait(loading);
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marks = useRef(new Map<string, HTMLDivElement>());
  const [active, setActive] = useState<string | null>(null);

  const { repo, dead: all } = scan;
  // Fine packages sit in their own folded group and never count as fractures.
  const dead = all.filter((d) => d.tier !== "fine");
  const fine = all.filter((d) => d.tier === "fine");
  const n = dead.length;
  const first = dead[0];
  const deadIds = dead.map((d) => d.id);
  const plan = planOf(dead);
  const updates = updatesOf(dead);
  const gone = all.filter((d) => d.tier === "dead");
  const goneFirst = gone[0];
  const updateAll = updates.length > 1 && <UpdateAll owner={repo.owner} name={repo.name} list={updates} all={dead} />;
  const tierCount = (t: TierView) => all.filter((d) => d.tier === t).length;
  const resultPath = repoPath(repo.owner, repo.name);
  const packagePath = useCallback((id: string) => `${resultPath}/${encodeURIComponent(id)}`, [resultPath]);

  // The count in words up to ten, as X writes it, and in digits above that.
  const count = n <= 10 ? COUNT_WORDS[n] ?? formatNumber(n) : formatNumber(n);
  useGuide(
    loading
      ? wait === "long" && repo.packages > 0
        ? `Reading ${formatNumber(repo.packages)} packages.`
        : "Developing the film."
      : first === undefined
        ? "Clean film. Nothing to set."
        : `${formatNumber(repo.packages)} bones. ${count} broken. Start with ${first.letter}.`,
    loading ? "loading" : first === undefined ? "success" : "idle",
    "bl",
  );

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      frame: (w, h) => (w / h < TALL ? FRAME_TALL : FRAME_WIDE),
      turn: TURN,
      autoScan: true,
      pose: {
        // Only this repo's dead packages show as broken.
        plain: n === 0 ? true : deadPackages().map((d) => d.id).filter((id) => !deadIds.includes(id)),
      },
      onFrame: (points, w) => {
        // The skull marks the skeleton's middle: a ring left of it writes its
        // letter on the left, one right of it on the right, so letters on
        // either side of the spine never meet.
        const middle = points["skull"]?.x ?? w / 2;
        for (const [id, el] of marks.current) {
          const p = points[id];
          if (!p) continue;
          el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
          const side = p.x < middle ? "l" : "r";
          if (el.dataset["side"] !== side) el.dataset["side"] = side;
        }
      },
    }),
    // A fresh view for each state, so leaving the loading state starts from
    // a full exposure.
    [reduced, loading],
  );

  // Each finding goes on a bone of its kind, so every one has its ring on the film, real scans too.
  const placedFor = deadIds.join(",");
  useLayoutEffect(() => {
    if (!view || loading) return;
    if (placeDead(dead)) view.invalidate();
    // Placed again only when the film or the list of findings changes.
  }, [view, loading, placedFor]);

  // The bone under the pointer, or the entry in focus, lights on the film.
  useEffect(() => {
    if (!view) return;
    view.pose.hover = active;
    view.invalidate();
  }, [active, view]);

  // While developing, the film stays almost unexposed and only its own scan
  // passes run. Under reduced motion the board is shown as it rests, with no
  // arrival.
  useLayoutEffect(() => {
    if (!view || !root.current) return;
    if (loading) {
      view.state.expose = DEVELOPING_EXPOSE;
      view.state.scanAuto = !reduced;
      view.invalidate(DEVELOPING_FRAMES);
      return;
    }
    if (reduced) return;
    const ctx = playArrival(root.current, view);
    return () => ctx.revert();
  }, [view, reduced, loading]);

  const markRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) marks.current.set(id, el);
    else marks.current.delete(id);
  }, []);

  // A new scan of the same repo takes this entry's place, and the finished
  // scan puts the result back in it, so Back still leads to the repos.
  const scanAgain = (e: MouseEvent<HTMLAnchorElement>) => {
    // A modified click opens a new tab as usual.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // The sample has no repo to read, so the scan replays the same result. Say so, or it looks like nothing changed.
    if (scan.sample) toast({ text: "This is an example, so the scan replays the same result." });
    // A scan started on purpose asks the server again.
    evictScan(repo.owner, repo.name);
    navigate(`${resultPath}/scanning`, { replace: true });
  };

  return (
    <main className="result" id="main" tabIndex={-1} ref={root}>
      <Lightbox
        canvasRef={canvasRef}
        markRef={markRef}
        view={view}
        dead={dead}
        patient={repo.slug}
        sample={scan.sample}
        packagePath={packagePath}
        active={active}
        setActive={setActive}
        touch={touch}
        loading={loading}
      />

      <section className="sheet on-paper" aria-labelledby="rs-h">
        <div className="sheet-clip" aria-hidden="true" />
        <StepLine step={2} links={{ 1: home.href }} />
        <header className="sheet-head">
          <div className="sheet-title">
            <span className="mono-label">Radiologist’s report ·&nbsp;{repo.slug}</span>
            <h1 id="rs-h" tabIndex={-1} ref={heading}>
              {loading
                ? "Developing."
                : first === undefined
                  ? "Clean film."
                  : n === 1
                    ? "One fracture."
                    : `${count} fractures.`}
            </h1>
          </div>
          <div className="sheet-scan">
            <a className="btn btn-ghost btn-small" href={`${resultPath}/scanning`} onClick={scanAgain}>
              Scan again
            </a>
            <span className="mono-label">
              Last scanned <span className="sheet-date">{repo.lastScan ?? "today"}</span>
            </span>
          </div>
        </header>

        {loading ? (
          <div className="entries" aria-busy="true">
            {Array.from({ length: BLANK_ENTRIES }, (_, i) => (
              <div key={i} className="entry is-blank">
                <BlankFilm className="thumb" />
                <div className="blank-lines">
                  <span className="mono-label">
                    Developing film {i + 1} of {BLANK_ENTRIES}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : first === undefined ? (
          <div className="clean">
            <p className="clean-sum">
              {formatNumber(repo.packages)} packages read. None is dead: no open advisories without a fix, nothing
              deprecated, nothing archived.
            </p>
            <p className="clean-note hand-note">Nothing to set.</p>
            <dl className="clean-checks">
              {scan.steps.map((s) => (
                <div key={s.id}>
                  <dt>{s.label}</dt>
                  <dd>{s.detail}</dd>
                </div>
              ))}
            </dl>
            <div className="clean-actions">
              <a className="btn btn-primary" href={home.href}>
                Scan another repo
              </a>
              <a className="btn btn-ghost" href="/afterlife">
                Browse the afterlife
              </a>
            </div>
          </div>
        ) : (
          <>
            <p className="sheet-sum">
              {formatNumber(repo.packages)} packages read.{" "}
              {TIERS.filter((t) => tierCount(t.tier) > 0)
                .map((t) => `${formatNumber(tierCount(t.tier))} ${t.title.toLowerCase()}`)
                .join(", ")}
              . <b>Pulse</b> is health from 0 to 100: 100 is healthy.
            </p>
            {/* What only Lich does comes first: an update bot handles the rest. */}
            {goneFirst !== undefined && !scan.sample ? (
              <section className="only-lich" aria-labelledby="only-lich-h">
                <h2 id="only-lich-h" className="mono-label">
                  Only Lich
                </h2>
                <p>
                  {gone.length === 1
                    ? `${goneFirst.id} is dead: nobody maintains it, and no update fixes it.`
                    : `${COUNT_WORDS[gone.length] ?? formatNumber(gone.length)} packages are dead: nobody maintains them, and no update fixes them.`}{" "}
                  An update bot stops here. Lich replaces a dead package, or revives it: a fixed copy, checked against every call your own
                  tests make.
                </p>
                <p className="only-lich-links">
                  <a className="btn btn-primary btn-small" href={packagePath(goneFirst.id)}>
                    Start with {goneFirst.id}
                  </a>
                  <a className="only-lich-link" href={EXAMPLE_PROOF}>
                    See a checked revival (example)
                  </a>
                </p>
              </section>
            ) : (
              !scan.sample && (
                <section className="only-lich is-quiet" aria-labelledby="only-lich-h">
                  <h2 id="only-lich-h" className="mono-label">
                    No dead packages
                  </h2>
                  <p>
                    Every finding here has a fix on npm, so an update bot could open most of them. Lich&rsquo;s own work is the
                    package with no fix at all: it revives it and checks the fix against every call your tests make.
                  </p>
                  <p className="only-lich-links">
                    <a className="only-lich-link" href={EXAMPLE_PROOF}>
                      See a checked revival (example)
                    </a>
                  </p>
                </section>
              )
            )}
            {plan.length > 0 && (
              <section className="plan" aria-labelledby="plan-h">
                <h2 id="plan-h" className="mono-label">
                  Fewest changes
                </h2>
                <ol>
                  {plan.map((p) => (
                    <li key={p.label}>
                      <b>{p.label}</b> clears {p.clears.length}: {p.clears.join(", ")}.
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {gone.length === 0 && updateAll}
            {TIERS.map(({ tier, title, note }) => {
              const group = all.filter((d) => d.tier === tier);
              if (group.length === 0) return null;
              const entries = (
                <ol className="entries">
                  {group.map((d) => (
                    <Entry
                      key={d.id}
                      dead={d}
                      href={packagePath(d.id)}
                      repoDead={deadIds}
                      active={active === d.id}
                      setActive={setActive}
                      reduced={reduced}
                    />
                  ))}
                </ol>
              );
              if (tier === "dead") {
                // Dead first, then the one pull request for every plain update.
                return (
                  <Fragment key={tier}>
                    <section className={`tier tier-${tier}`} aria-label={title}>
                      <h2 className="tier-head">
                        <span className="tier-title">{title}</span> <span className="tier-count">{formatNumber(group.length)}</span>
                        <span className="tier-note">{note}</span>
                      </h2>
                      {entries}
                    </section>
                    {updateAll}
                  </Fragment>
                );
              }
              return tier === "fine" ? (
                <details key={tier} className={`tier tier-${tier}`}>
                  <summary className="tier-head">
                    <span className="tier-title">{title}</span> <span className="tier-count">{formatNumber(fine.length)}</span>
                    <span className="tier-note">{note}</span>
                  </summary>
                  {entries}
                </details>
              ) : (
                <section key={tier} className={`tier tier-${tier}`} aria-label={title}>
                  <h2 className="tier-head">
                    <span className="tier-title">{title}</span> <span className="tier-count">{formatNumber(group.length)}</span>
                    <span className="tier-note">{note}</span>
                  </h2>
                  {entries}
                </section>
              );
            })}
            {(scan.watch.length > 0 || scan.forecastNote) && (
              <section className="tier tier-watch" aria-label="Watch">
                <h2 className="tier-head">
                  <span className="tier-title">Watch</span>{" "}
                  <span className="tier-count">{formatNumber(scan.watch.length)}</span>
                  <span className="tier-note">
                    {scan.watch.length > 0
                      ? "Healthy today, but Forecast expects these direct dependencies to stop getting releases within a year."
                      : "Forecast expects none of your healthy direct dependencies to stop getting releases within a year."}
                  </span>
                </h2>
                {scan.watch.length > 0 && (
                  <ul className="watch-list">
                    {scan.watch.map((w) => (
                      <li key={w.name}>
                        <code>{w.name}</code> {w.version} <span className="watch-chance">{w.chance}% chance</span>
                      </li>
                    ))}
                  </ul>
                )}
                {scan.forecastNote && <p className="watch-note">{scan.forecastNote}</p>}
              </section>
            )}
          </>
        )}

        {/* Hidden while the film develops. It sits at the end of the report, not stuck to the
            screen: a sticky bar hung over the middle of the list and covered each card's own
            buttons, and every card already opens its package. */}
        {!loading && (
          <div className="flow-nav result-end">
            <WayBack href={home.href} label={home.label} inRow />
            {first !== undefined && (
              <a className="btn btn-primary btn-big flow-next" href={packagePath(first.id)}>
                Open {first.id}
                <Arrow />
              </a>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
