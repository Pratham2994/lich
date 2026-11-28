import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFilm } from "../../film/useFilm";
import type { ScanView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath, useRoute, type Route } from "../../router";
import { useGuide, type Mood } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { LockfileDialog } from "./LockfileDialog";
import { Machine, MACHINE_TURN, machineFrame, plainFor } from "./Machine";
import { StepLog } from "./StepLog";
import { playFailNote, showStopped } from "./timeline";

// A scan that stopped: the film as far as it got, a note saying what went
// wrong and what to do next, and the step it stopped on crossed out.

export type Failure = "no-lockfile" | "access-lost" | "rate-limited" | "error";

type FailureCopy = {
  title: string;
  body: string;
  guide: string;
  mood: Mood;
  /** The step the scan stopped on, counted from 0. */
  step: number;
  /** What the log says on that step. */
  detail: string;
  /** How much of the Skeleton shows, how exposed the film is and how fogged. */
  film: { reveal: number; expose: number; fog: number };
  edge: string;
};

// X's copy and X's film for each failure.
const FAILURES: Record<Failure, FailureCopy> = {
  "no-lockfile": {
    title: "The film came out blank.",
    body: "This repo has no package-lock.json, so there was nothing to read. Nothing in the repo changed.",
    guide: "Blank film. Add a lockfile, then scan again.",
    mood: "error",
    step: 0,
    detail: "No package-lock.json found.",
    film: { reveal: 0, expose: 0, fog: 1 },
    edge: "Exposure failed",
  },
  "access-lost": {
    title: "We lost the patient.",
    body: "The GitHub App is no longer installed on this repo, so Lich cannot read its lockfile. Install it again to finish the scan.",
    guide: "The patient left. Install the app again.",
    mood: "error",
    step: 2,
    detail: "App removed. 403 from GitHub.",
    film: { reveal: 0.45, expose: 0.28, fog: 0 },
    edge: "Exposure stopped",
  },
  "rate-limited": {
    title: "GitHub needs a rest.",
    body: "GitHub limits how fast apps may ask. The scan stopped halfway and kept nothing. Try again in 2 minutes.",
    guide: "Even GitHub needs a lie-down. Two minutes.",
    mood: "empty",
    step: 3,
    detail: "Rate limit reached. 429 from GitHub.",
    film: { reveal: 0.55, expose: 0.8, fog: 0 },
    edge: "Exposure stopped",
  },
  error: {
    title: "Something went wrong in the machine room.",
    body: "Your repo is fine. Lich read nothing and changed nothing. Scanning again usually works.",
    guide: "Not your fault. Probably. Scan again.",
    mood: "error",
    step: 1,
    detail: "Stopped. 500 from the scanner.",
    film: { reveal: 0.3, expose: 0.8, fog: 0.62 },
    edge: "Exposure stopped",
  },
};

function isFailure(state: string): state is Failure {
  return Object.hasOwn(FAILURES, state);
}

/** The failure to show: the address's ?state= first, then the repo's last scan, as in X. */
export function failureOf(state: string | null, failed: "no-lockfile" | null): Failure | null {
  if (state !== null && isFailure(state)) return state;
  return failed;
}

const MS_PER_SECOND = 1000;

function clock(msLeft: number): string {
  const s = Math.ceil(msLeft / MS_PER_SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Props = { scan: ScanView; failure: Failure };

export function ScanFailed({ scan, failure }: Props) {
  const reduced = useReducedMotion();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const copy = FAILURES[failure];
  const { repo, steps } = scan;
  const deadIds = scan.dead.map((d) => d.id);
  const scanHref = `${repoPath(repo.owner, repo.name)}/scanning`;

  useGuide(copy.guide, copy.mood);

  // The Dialog belongs to the history entry it was opened on, so Back and
  // Forward always show the screen with it closed.
  const live = useRoute();
  const [openOn, setOpenOn] = useState<Route | null>(null);
  const closeHow = useCallback(() => setOpenOn(null), []);

  const [left, setLeft] = useState(() => ms("--dur-scan-rate-limit"));
  const counting = failure === "rate-limited" && left > 0;
  useEffect(() => {
    if (!counting) return;
    const tick = ms("--dur-scan-countdown-tick");
    const id = window.setInterval(() => setLeft((n) => Math.max(0, n - tick)), tick);
    return () => window.clearInterval(id);
  }, [counting]);

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      frame: machineFrame,
      pose: { plain: plainFor(deadIds), rotY: MACHINE_TURN, reveal: copy.film.reveal },
    }),
    [reduced],
  );

  useLayoutEffect(() => {
    if (view) showStopped(view, copy.film);
  }, [view, copy]);

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playFailNote(root.current);
    return () => ctx.revert();
  }, [reduced]);

  const wait = clock(left);

  return (
    <main className="scanning" id="main" tabIndex={-1} ref={root}>
      <Machine
        canvasRef={canvasRef}
        markRef={noMark}
        patient={repo.slug}
        dead={scan.dead}
        found={[]}
        lit={false}
        status={copy.edge}
      />

      {/* Not a live region, unlike the running scan: the countdown button
          would be read out every second, and the Guide_Note already says
          what happened. */}
      <section className="scan-side">
        <StepLine step={1} dark />
        <h1 className="scan-patient" tabIndex={-1} ref={heading}>
          {repo.slug}
        </h1>
        <div className="scan-fail">
          <h2 className="display-3">{copy.title}</h2>
          <p className="scan-fail-body">{copy.body}</p>
          <div className="scan-fail-actions">
            {failure === "no-lockfile" && (
              <button type="button" className="btn btn-primary" onClick={() => setOpenOn(live)}>
                Show how to add one
              </button>
            )}
            {failure === "access-lost" && (
              <a className="btn btn-primary" href="/install">
                Install again
              </a>
            )}
            {failure === "rate-limited" &&
              (counting ? (
                <button type="button" className="btn btn-primary" disabled>
                  Try again in {wait}
                </button>
              ) : (
                <a className="btn btn-primary" href={scanHref}>
                  Try again
                </a>
              ))}
            {failure === "error" && (
              <a className="btn btn-primary" href={scanHref}>
                Scan again
              </a>
            )}
            <a className="btn btn-ghost" href="/repos">
              Back to repos
            </a>
          </div>
          {failure === "rate-limited" && (
            <p className="countdown">
              <span className="mono-label">GitHub opens again in</span>
              <span className="cd-num">{wait}</span>
            </p>
          )}
        </div>

        <StepLog steps={steps} done={copy.step} running={false} failed={copy.detail} />

        <WayBack href="/repos" label="Your repos" className="scan-back" />
      </section>

      {failure === "no-lockfile" && (
        <LockfileDialog open={openOn !== null && openOn === live} onClose={closeHow} scanHref={`${scanHref}?state=retry`} />
      )}
    </main>
  );
}

// A stopped scan circles nothing, so its rings never need placing.
function noMark(): void {}
