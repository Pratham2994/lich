import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import type { Skeleton } from "../../film/skeleton";
import { engineModule, loadEngine } from "../../film/load";
import { placeDead } from "../../film/place";
import { useFilm } from "../../film/useFilm";
import { peek, scanFor, scanKey } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RepoView, ScanView, TierView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { navigate, parse, repoPath, useRoute, type Route } from "../../router";
import { useApp, useGuide, useScanHome } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { NotFound } from "../not-found";
import { Machine, MACHINE_TURN, machineFrame, plainFor } from "./Machine";
import { emptyScan, failureOf, ScanFailed } from "./ScanFailed";
import { StepLog } from "./StepLog";
import { playScan, showFinished } from "./timeline";
import { useScanLeft } from "./useScanLeft";
import "./scanning.css";

// 3.5 Scanning: the X-ray machine draws the Skeleton bone by bone as the
// lockfile is read, and circles each fracture the moment it shows. When the
// film is ready it is carried to the lightbox, the Result_Screen.

export function Scanning({ route }: ScreenProps) {
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  const result = useAsync(scanKey(owner, name), () => scanFor(owner, name));
  useScanLeft(owner, name, result.status === "loading");

  if (result.status === "error") {
    // With an error in hand, failureOf always answers.
    const failure = failureOf(route.state, null, result.error) ?? "error";
    return (
      <ScanFailed
        key={`${route.key}:${failure}`}
        scan={emptyScan(owner, name)}
        failure={failure}
        error={result.error}
      />
    );
  }
  if (result.status === "loading") return <Reading slug={`${owner}/${name}`} />;
  const scan = result.value;
  if (scan === null) return <NotFound />;
  const failure = failureOf(route.state, scan.repo.failed);
  // A new failure, or none, is a new exposure, as X keys it.
  if (failure !== null) return <ScanFailed key={`${route.key}:${failure}`} scan={scan} failure={failure} />;
  return <ScanRoom key={route.key} route={route} scan={scan} />;
}

// The wait for the scan to answer, before the exposure can start: the machine is already on,
// its beam sweeping a faint film, with the five steps the scan works through and how long it has
// taken so far. The scan gives no progress until it answers, so no count is shown before then,
// and every step reads as asked: the server answers them all in one reply.
const LONG_WAIT_S = 2;

/** The package count from this repo's last scan, when the repo list has one. */
function lastCount(owner: string, name: string): number {
  return peek<RepoView[]>("repos")?.find((r) => r.owner === owner && r.name === name)?.packages ?? 0;
}

function Reading({ slug }: { slug: string }) {
  const home = useScanHome();
  const heading = useScreenHeading();
  const reduced = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slash = slug.indexOf("/");
  const wait = emptyScan(slug.slice(0, slash), slug.slice(slash + 1));
  const known = lastCount(wait.repo.owner, wait.repo.name);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  useGuide("Breathe in. Hold it.", "loading");
  const film = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      frame: machineFrame,
      pose: { plain: true, rotY: MACHINE_TURN, reveal: 1 },
      autoScan: !reduced,
    }),
    [reduced],
  );
  // The whole Skeleton, under-exposed, while the beam sweeps; the answer then develops it bright,
  // bone by bone, with the fractures circled.
  useEffect(() => {
    if (!film) return;
    film.state.expose = WAIT_EXPOSE;
    film.invalidate();
  }, [film]);
  return (
    <main className="scanning" id="main" tabIndex={-1} aria-busy="true">
      <Machine
        canvasRef={canvasRef}
        markRef={noMark}
        patient={slug}
        sample={false}
        dead={[]}
        found={[]}
        lit
        status="Exposing"
      />
      <section className="scan-side" aria-live="polite">
        <StepLine step={1} dark />
        <h1 className="scan-patient" tabIndex={-1} ref={heading}>
          {slug}
        </h1>
        <p className="scan-what">
          {known > 0
            ? `${formatNumber(known)} packages at the last scan. Lich checks each one with OSV, npm and GitHub.`
            : "Lich reads the lockfile, then checks every package in it with OSV, npm and GitHub."}{" "}
          The answer comes back in one piece.
        </p>
        <p className="mono-label scan-wait">
          {seconds < LONG_WAIT_S ? "Asking now." : `${seconds} s so far. A large lockfile can take a minute or two.`}
        </p>
        <StepLog steps={wait.steps} done={0} running asking />
        <WayBack href={home.href} label={home.label} className="scan-back" />
      </section>
    </main>
  );
}

// The faint film under the waiting beam: the whole body, dim, nothing found yet. Showing only the
// top of the body read as a broken film.
const WAIT_EXPOSE = 0.5;
const noMark = (): void => undefined;

// Each finding is named for its tier, so the list agrees with the report.
const TIER_WORD: Record<TierView, string> = { dead: "Dead", "fix-now": "Fix now", plan: "Plan", fine: "Fine" };

function isHere(route: Route): boolean {
  return parse(window.location).key === route.key;
}

function ScanRoom({ route, scan }: { route: Route; scan: ScanView }) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const { toastLater } = useApp();
  const heading = useScreenHeading();
  // A leaving page keeps its old route, so the live route tells it that the
  // visitor has moved on and the exposure should stop where it is.
  const live = useRoute().key === route.key;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tubeRef = useRef<HTMLDivElement>(null);
  const marks = useRef(new Map<string, HTMLDivElement>());

  const { repo, steps } = scan;
  const deadIds = scan.dead.map((d) => d.id);
  const resultPath = repoPath(repo.owner, repo.name);

  const instant = reduced;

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
      frame: machineFrame,
      pose: {
        plain: plainFor(deadIds),
        rotY: MACHINE_TURN,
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
      if (view) {
        placeDead(scan.dead);
        showFinished(view);
      }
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
    // The findings go on their bones first, so each is circled as the exposure reaches it.
    if (view) placeDead(scan.dead);
    const skeleton: Skeleton | null = view ? (engineModule()?.Engine.get()?.skeleton ?? null) : null;
    const tl = playScan(
      { view, skeleton, dead: deadIds, packages: repo.packages, steps: steps.length, tube: tubeRef.current },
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

  // Carries the film to the lightbox. The result takes this entry's place, so
  // after "Scan again" the history is as long as before it.
  const moveOn = useCallback(() => {
    if (!isHere(route)) return;
    // The result's chunk loads first, so the address never runs ahead of a page still on screen.
    void import("../result")
      .catch(() => undefined)
      .then(() => {
        if (isHere(route)) navigate(resultPath, { replace: true });
      });
  }, [resultPath, route]);

  useEffect(() => {
    if (!done || !live || !isHere(route)) return;
    const wait = ms(reduced ? "--dur-scan-done-wait-reduced" : "--dur-scan-done-wait");
    const timer = window.setTimeout(moveOn, wait);
    return () => window.clearTimeout(timer);
  }, [done, live, reduced, moveOn, route]);

  // Leaving before the film is ready: the scan carries on out of sight and
  // says how it went a little later.
  const leaveEarly = useCallback(() => {
    if (doneRef.current || leftRef.current) return;
    leftRef.current = true;
    const n = scan.dead.filter((d) => d.tier !== "fine").length;
    const verdict = scan.facts?.incomplete ? "scan incomplete" : n === 0 ? "clean film" : `${n} ${n === 1 ? "fracture" : "fractures"} found`;
    toastLater(ms("--dur-scan-left-toast"), {
      text: `${repo.slug}: ${verdict}.`,
      action: { label: "See the film", href: resultPath },
    });
  }, [repo.slug, resultPath, scan.dead, toastLater]);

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
        sample={scan.sample}
        dead={scan.dead}
        found={found}
        lit={!done}
        status={done ? "Exposure complete" : "Exposing"}
        tubeRef={tubeRef}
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

        <ul className="scan-found" aria-label="Findings">
          {found.map((id) => {
            const d = scan.dead.find((x) => x.id === id);
            if (!d) return null;
            return (
              <li key={id}>
                <span className={`hand-note tier-${d.tier}`}>{TIER_WORD[d.tier]}</span>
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
        {/* The result is already in when this screen shows, so the film can be opened at once;
            the exposure is only the picture of what the scan found. */}
        <div className="scan-ready">
          <p className="scan-ready-line">{done ? "Film ready. Taking it to the lightbox." : "The result is in."}</p>
          <a className="btn btn-primary" href={resultPath} onClick={openNow}>
            Open the film
          </a>
        </div>
        <WayBack href={home.href} label={home.label} className="scan-back" />
      </section>
    </main>
  );
}
