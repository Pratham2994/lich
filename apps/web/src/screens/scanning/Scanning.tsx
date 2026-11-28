import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import type { Skeleton } from "../../film/skeleton";
import { engineModule, loadEngine } from "../../film/load";
import { useFilm } from "../../film/useFilm";
import type { Frame } from "../../film/view";
import { deadPackages, scanFor } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { ScanView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { back, currentEntry, navigate, parse, repoPath, useRoute, type Route } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Machine } from "./Machine";
import { StepLog } from "./StepLog";
import { playScan, showFinished } from "./timeline";
import "./scanning.css";

// 3.5 Scanning: the X-ray machine draws the Skeleton bone by bone as the
// lockfile is read, and circles each fracture the moment it shows. When the
// film is ready it is carried to the lightbox, the Result_Screen.

// X's framing: a tall film gives the Skeleton a little more width.
const TALL = 0.9;
const FRAME_TALL: Frame = { cx: 0.5, cy: 0.52, h: 0.86, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.5, cy: 0.52, h: 0.88, wMax: 0.86 };
const TURN = -0.08;

export function Scanning({ route }: ScreenProps) {
  const scan = scanFor(route.params.owner ?? "", route.params.name ?? "");
  // The router sends a repo the Sample_Data does not hold to the unknown route.
  if (scan === null) return null;
  if (scan.repo.failed !== null) return <NotScanned scan={scan} />;
  return <ScanRoom key={route.key} route={route} scan={scan} />;
}

// A repo whose last scan failed. Its failure state is not built yet, so it
// keeps the heading, the Guide_Note and the way back, and never shows a scan
// that could not have run.
function NotScanned({ scan }: { scan: ScanView }) {
  const heading = useScreenHeading();
  useGuide("Blank film. Add a lockfile, then scan again.", "error");
  return (
    <main className="scanning" id="main" tabIndex={-1}>
      <section className="scan-side">
        <StepLine step={1} dark />
        <h1 className="scan-patient" tabIndex={-1} ref={heading}>
          {scan.repo.slug}
        </h1>
        <WayBack href="/repos" label="Your repos" className="scan-back" />
      </section>
    </main>
  );
}

function isHere(route: Route): boolean {
  return parse(window.location).key === route.key;
}

function ScanRoom({ route, scan }: { route: Route; scan: ScanView }) {
  const reduced = useReducedMotion();
  const { toastLater } = useApp();
  const heading = useScreenHeading();
  // A leaving page keeps its old route, so the live route tells it that the
  // visitor has moved on and the exposure should stop where it is.
  const live = useRoute().key === route.key;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marks = useRef(new Map<string, HTMLDivElement>());

  const { repo, steps } = scan;
  const deadIds = scan.dead.map((d) => d.id);
  const resultPath = repoPath(repo.owner, repo.name);

  // Read once: the entry says whether this scan came from "Scan again" and
  // whether it has already finished, when Forward brings the visitor back.
  const [entry] = useState(currentEntry);
  const revisited = entry.done === true;
  const instant = reduced || revisited;

  const [stepsDone, setStepsDone] = useState(instant ? steps.length : 0);
  const [found, setFound] = useState<string[]>(instant ? deadIds : []);
  const [count, setCount] = useState(instant ? repo.packages : 0);
  const [done, setDone] = useState(instant);
  // No WebGL, or no engine: the scan still runs, without a film.
  const [noFilm, setNoFilm] = useState(false);
  const doneRef = useRef(instant);
  const leftRef = useRef(false);

  useGuide(
    done ? "Film ready. Bringing it to the lightbox." : "Breathe in. Hold it.",
    done ? "success" : "loading",
  );

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      frame: (w, h) => (w / h < TALL ? FRAME_TALL : FRAME_WIDE),
      pose: {
        // Only the repo's own dead packages show as broken.
        plain: deadIds.length === 0 ? true : deadPackages().map((d) => d.id).filter((id) => !deadIds.includes(id)),
        rotY: TURN,
        // An exposure starts from a blank film, so its first frame shows no bones.
        reveal: instant ? 1 : 0,
      },
      onFrame: (points) => {
        for (const [id, el] of marks.current) {
          const p = points[id];
          if (p) el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
        }
      },
    }),
    [reduced],
  );

  useEffect(() => {
    let alive = true;
    loadEngine().then(
      (module) => {
        if (alive && !module.Engine.get()) setNoFilm(true);
      },
      () => {
        if (alive) setNoFilm(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const finish = useCallback(() => {
    doneRef.current = true;
    setDone(true);
  }, []);

  // The exposure. It waits for the film, so the bones and the counter start together.
  useLayoutEffect(() => {
    if (instant) {
      if (view) showFinished(view);
      setStepsDone(steps.length);
      setFound(deadIds);
      setCount(repo.packages);
      finish();
      return;
    }
    if (!live || (!view && !noFilm)) return;
    // A new film after the exposure ended (the motion setting changed, say)
    // shows the finished film rather than a second exposure.
    if (doneRef.current) {
      if (view) showFinished(view);
      return;
    }
    const skeleton: Skeleton | null = view ? (engineModule()?.Engine.get()?.skeleton ?? null) : null;
    const tl = playScan(
      { view, skeleton, dead: deadIds, packages: repo.packages, steps: steps.length },
      {
        onStep: setStepsDone,
        onFound: (id) => setFound((list) => (list.includes(id) ? list : [...list, id])),
        onCount: setCount,
        onDone: finish,
      },
    );
    return () => {
      tl.kill();
    };
    // The scan is fixed for this page (it is keyed on the route), so only the
    // film, the motion setting and leaving restart or stop it.
  }, [view, noFilm, instant, live]);

  // Carries the film to the lightbox. After "Scan again" that is the Result
  // entry the visitor came from, so Back never meets a second copy of it.
  const moveOn = useCallback(() => {
    if (!isHere(route)) return;
    if (entry.returnTo !== undefined && entry.idx > 0) back();
    else navigate(entry.returnTo ?? resultPath, { replace: true });
  }, [entry, resultPath, route]);

  useEffect(() => {
    if (!done || revisited || !live || !isHere(route)) return;
    // Marked first, so Forward to this entry shows the finished film and stays.
    const mark = entry.returnTo === undefined ? { done: true } : { returnTo: entry.returnTo, done: true };
    navigate(window.location.pathname + window.location.search, { replace: true, entry: mark });
    const wait = ms(reduced ? "--dur-scan-done-wait-reduced" : "--dur-scan-done-wait");
    const timer = window.setTimeout(moveOn, wait);
    return () => window.clearTimeout(timer);
  }, [done, revisited, live, reduced, entry, moveOn, route]);

  // Leaving before the film is ready: the scan carries on out of sight and
  // says how it went a little later.
  const leaveEarly = useCallback(() => {
    if (doneRef.current || leftRef.current) return;
    leftRef.current = true;
    const n = scan.dead.length;
    const verdict = n === 0 ? "clean film" : `${n} ${n === 1 ? "fracture" : "fractures"} found`;
    toastLater(ms("--dur-scan-left-toast"), {
      text: `${repo.slug}: ${verdict}.`,
      action: { label: "See the film", href: resultPath },
    });
  }, [repo.slug, resultPath, scan.dead.length, toastLater]);

  useEffect(() => {
    if (!live) leaveEarly();
  }, [live, leaveEarly]);

  // A screen change with motion off unmounts the page without a render on
  // the new route. The address tells a real leave from a remount in development.
  useEffect(
    () => () => {
      if (!isHere(route)) leaveEarly();
    },
    [leaveEarly, route],
  );

  const openNow = (e: MouseEvent<HTMLAnchorElement>) => {
    // A modified click opens a new tab as usual.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    moveOn();
  };

  const markRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) marks.current.set(id, el);
    else marks.current.delete(id);
  }, []);

  return (
    <main className="scanning" id="main" tabIndex={-1}>
      <Machine
        canvasRef={canvasRef}
        markRef={markRef}
        patient={repo.slug}
        dead={scan.dead}
        found={found}
        lit={!done}
        status={done ? "Exposure complete" : "Exposing"}
      />

      <section className="scan-side" aria-live="polite">
        <StepLine step={1} dark />
        <h1 className="scan-patient" tabIndex={-1} ref={heading}>
          {repo.slug}
        </h1>
        <div className="scan-count">
          <p className="sc-num">
            <span>{formatNumber(count)}</span>
            <span className="sc-of">of {formatNumber(repo.packages)} packages read</span>
          </p>
        </div>

        <StepLog steps={steps} done={stepsDone} running={!done} />

        <ul className="scan-found" aria-label="Fractures found">
          {found.map((id) => {
            const d = scan.dead.find((x) => x.id === id);
            if (!d) return null;
            return (
              <li key={id}>
                <span className="hand-note">Fracture</span>
                <code>
                  {id} {d.version}
                </code>
                <span>{d.reasons.join(", ")}</span>
              </li>
            );
          })}
          {done && scan.dead.length === 0 && (
            <li>
              <span className="hand-note">Clean</span>
              <span>No dead packages.</span>
            </li>
          )}
        </ul>
        {done && (
          <p className="scan-ready">
            Film ready.{" "}
            <a href={resultPath} onClick={openNow}>
              Open it now
            </a>
          </p>
        )}
        <WayBack href="/repos" label="Your repos" className="scan-back" />
      </section>
    </main>
  );
}
