import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useFilm } from "../../film/useFilm";
import type { Frame } from "../../film/view";
import { deadPackages, evictScan, scanFor, scanKey } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { ScanView } from "../../lib/view";
import { navigate, repoPath } from "../../router";
import { useGuide } from "../../shell/app-state";
import { TOUCH, useAsync, useMedia, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { BlankFilm } from "../../ui/Film";
import { Arrow } from "../../ui/icons";
import { NotFound } from "../not-found";
import { emptyScan, failureOf, ScanFailed } from "../scanning/ScanFailed";
import { Entry } from "./Entry";
import { Lightbox } from "./Lightbox";
import { playArrival } from "./timeline";
import "./result.css";

const COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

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
  const reduced = useReducedMotion();
  const touch = useMedia(TOUCH);
  const heading = useScreenHeading(loading);
  const wait = useWait(loading);
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marks = useRef(new Map<string, HTMLDivElement>());
  const [active, setActive] = useState<string | null>(null);

  const { repo, dead } = scan;
  const n = dead.length;
  const first = dead[0];
  const deadIds = dead.map((d) => d.id);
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
      onFrame: (points) => {
        for (const [id, el] of marks.current) {
          const p = points[id];
          if (p) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
        }
      },
    }),
    // A fresh view for each state, so leaving the loading state starts from
    // a full exposure.
    [reduced, loading],
  );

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
        <StepLine step={2} links={{ 1: "/repos" }} />
        <header className="sheet-head">
          <div className="sheet-title">
            <span className="mono-label">Radiologist’s report · {repo.slug}</span>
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
              <a className="btn btn-primary" href="/repos">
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
              {formatNumber(repo.packages)} packages read. {n} {n === 1 ? "is" : "are"} dead. Each fix goes into its own
              pull request with a proof report. <b>Pulse</b> is how dead a package is for this app, from 0 to 100.
            </p>
            <ol className="entries">
              {dead.map((d) => (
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
          </>
        )}

        {/* Hidden while the film develops, as X has it. On a clean film X
            keeps "Scan another repo" with the other actions above, so this
            row holds the way back alone. */}
        {!loading && (
          <div className="flow-nav is-sticky">
            <WayBack href="/repos" label="Your repos" inRow />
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
