import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFilm } from "../../film/useFilm";
import { isSampleSite, type ApiError } from "../../lib/api";
import type { RepoView, ScanStep, ScanView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath, signInHref, useRoute, type Route } from "../../router";
import { useGuide, type Mood, useScanHome } from "../../shell/app-state";
import { useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { CopyBox } from "../package/parts";
import { LockfileDialog } from "./LockfileDialog";
import { Machine, MACHINE_TURN, machineFrame, plainFor } from "./Machine";
import { StepLog } from "./StepLog";
import { playFailNote, showStopped } from "./timeline";

// A scan that stopped: the film as far as it got, a note saying what went
// wrong and what to do next, and the step it stopped on crossed out.

export type Failure = "no-lockfile" | "unsupported-lockfile" | "invalid-project" | "access-lost" | "rate-limited" | "error" | "signed-out" | "too-large" | "bad-address";

// The failures the address can ask for with ?state=. The rest come only from
// a failed request, so they always have its answer to show.
const STATE_FAILURES: ReadonlySet<string> = new Set(["no-lockfile", "access-lost", "rate-limited", "error"]);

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
  "unsupported-lockfile": {
    title: "This lockfile format is unsupported.",
    body: "Lich reads npm lockfiles.",
    guide: "Try a repo with a package-lock.json.",
    mood: "empty",
    step: 0,
    detail: "Unsupported lockfile format.",
    film: { reveal: 0, expose: 0, fog: 1 },
    edge: "Exposure stopped",
  },
  "invalid-project": {
    title: "Lich could not read the project files.",
    body: "Check package-lock.json and package.json, then scan again.",
    guide: "Check the project files.",
    mood: "error",
    step: 0,
    detail: "Invalid project file.",
    film: { reveal: 0, expose: 0, fog: 1 },
    edge: "Exposure stopped",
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
    title: "Too many scans from this address.",
    body: "Try again in N s.",
    guide: "Too many scans from here. Wait, then scan again.",
    mood: "empty",
    step: 3,
    detail: "Rate limit reached. 429 from Lich.",
    film: { reveal: 0.55, expose: 0.8, fog: 0 },
    edge: "Exposure stopped",
  },
  "signed-out": {
    title: "Your GitHub sign-in ran out.",
    body: "Lich reads private repos as you, so it needs you signed in. Sign in again and the scan starts over.",
    guide: "Signed out. Sign in, then scan again.",
    mood: "error",
    step: 0,
    detail: "Signed out. 401 from Lich.",
    film: { reveal: 0, expose: 0.28, fog: 0 },
    edge: "Exposure stopped",
  },
  "too-large": {
    title: "Too big for the web scan.",
    body: "The web scan stops at 5 MB or 3,000 packages. The scan on your machine has no such limit.",
    guide: "Big one. Scan it on your machine.",
    mood: "empty",
    step: 0,
    detail: "Lockfile too large. 413 from Lich.",
    film: { reveal: 0, expose: 0.5, fog: 0.3 },
    edge: "Exposure stopped",
  },
  "bad-address": {
    title: "That is not a repo address.",
    body: "Lich reads addresses like https://github.com/owner/repo.",
    guide: "Check the address, then scan again.",
    mood: "error",
    step: 0,
    detail: "Not a repo address. 400 from Lich.",
    film: { reveal: 0, expose: 0, fog: 1 },
    edge: "Exposure failed",
  },
  error: {
    title: "Lich could not finish the scan.",
    body: "Try scanning again.",
    guide: "Try scanning again.",
    mood: "error",
    step: 1,
    detail: "Stopped. 500 from the scanner.",
    film: { reveal: 0.3, expose: 0.8, fog: 0.62 },
    edge: "Exposure stopped",
  },
};

function isFailure(state: string): state is Failure {
  return STATE_FAILURES.has(state);
}

// What a failed request means for the screen. The scan API answers 400 for an
// address it cannot read, 401 when the sign-in is gone, 403 or 404 when GitHub
// will not show the repo, 413 for a lockfile past the web limits, 422 when it
// read no lockfile, and 429 for too many scans. Anything else is the machine.
function failureOfStatus(status: number): Failure {
  if (status === 400) return "bad-address";
  if (status === 401) return "signed-out";
  if (status === 403 || status === 404) return "access-lost";
  if (status === 413) return "too-large";
  if (status === 422) return "no-lockfile";
  if (status === 429) return "rate-limited";
  return "error";
}

/**
 * The failure to show: the address's ?state= first, then a failed request,
 * then the repo's last scan, as in X.
 */
export function failureOf(
  state: string | null,
  failed: "no-lockfile" | null,
  error: ApiError | null = null,
): Failure | null {
  if (state !== null && isFailure(state)) return state;
  if (error !== null) {
    if (error.code === "unsupported-lockfile" || error.code === "invalid-project") return error.code;
    return failureOfStatus(error.status);
  }
  return failed;
}

// The five steps by name, for a scan that failed before it returned any.
const STUB_STEPS: ScanStep[] = [
  { id: "lock", label: "Lockfile read", detail: "" },
  { id: "osv", label: "OSV", detail: "" },
  { id: "npm", label: "npm registry", detail: "" },
  { id: "gh", label: "GitHub", detail: "" },
  { id: "e18e", label: "Known replacements", detail: "" },
];

/** A scan with nothing in it, for a repo whose request failed. */
export function emptyScan(owner: string, name: string): ScanView {
  const repo: RepoView = {
    owner,
    name,
    slug: `${owner}/${name}`,
    visibility: "public",
    lastScan: null,
    packages: 0,
    dead: null,
    failed: null,
    sample: false,
    pushedAt: null,
    language: null,
    archived: false,
  };
  return { repo, total: 0, dead: [], steps: STUB_STEPS, watch: [], forecastNote: null, sample: false };
}

const MS_PER_SECOND = 1000;

function clock(msLeft: number): string {
  const s = Math.ceil(msLeft / MS_PER_SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

type Props = { scan: ScanView; failure: Failure; error?: ApiError | null };

export function ScanFailed({ scan, failure, error = null }: Props) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const copy = FAILURES[failure];
  const { repo, steps } = scan;
  const deadIds = scan.dead.map((d) => d.id);
  const scanHref = `${repoPath(repo.owner, repo.name)}/scanning`;

  useGuide(error !== null && failure === "access-lost" ? "Check the repo address or access." : copy.guide, copy.mood);

  // The Dialog belongs to the history entry it was opened on, so Back and
  // Forward always show the screen with it closed.
  const live = useRoute();
  const [openOn, setOpenOn] = useState<Route | null>(null);
  const closeHow = useCallback(() => setOpenOn(null), []);

  // The wait is the server's Retry-After. Only the sample ?state= has no
  // answer to read, so it uses the fixed two minutes.
  const retryAfter = error === null ? ms("--dur-scan-rate-limit") / MS_PER_SECOND : error.retryAfter;
  const [left, setLeft] = useState(() => (retryAfter ?? 0) * MS_PER_SECOND);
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
  const unseen = failure === "access-lost" && error !== null;
  const publicUnavailable = error?.code === "repo-unavailable";
  let title = copy.title;
  let body = copy.body;
  if (unseen) {
    title = publicUnavailable ? error.error : "Lich could not access this repo.";
    body = publicUnavailable
      ? error.nextStep
      : "Check the address. For a private repo, give the Lich GitHub App access to it.";
  } else if (failure === "error" && error !== null) {
    body = error.error === title ? error.nextStep : `${error.error} ${error.nextStep}`;
  } else if (failure === "too-large" && error !== null) {
    body = `${error.error} ${copy.body}`;
  } else if (failure === "rate-limited") {
    if (retryAfter !== null) body = `Try again in ${retryAfter} s.`;
    else if (error !== null) body = error.nextStep;
  } else if (error !== null && failure !== "signed-out" && failure !== "bad-address") {
    body = `${error.error} ${error.nextStep}`;
  }
  // A failed request gives no word on how far the scan got, so the log claims no step past the
  // first; only the sample's ?state= shows a scan that got further.
  const step = error !== null ? 0 : copy.step;
  const detail = error !== null && !STATUS_DETAIL.has(failure) ? `Stopped. ${error.status === 0 ? "No answer" : error.status} from Lich.` : copy.detail;

  return (
    <main className="scanning" id="main" tabIndex={-1} ref={root}>
      <Machine
        canvasRef={canvasRef}
        markRef={noMark}
        patient={repo.slug}
        sample={scan.sample}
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
          <h2 className="display-3">{title}</h2>
          <p className="scan-fail-body">{body}</p>
          <div className="scan-fail-actions">
            {failure === "no-lockfile" && (
              <button type="button" className="btn btn-primary" onClick={() => setOpenOn(live)}>
                Show how to add a lockfile
              </button>
            )}
            {failure === "unsupported-lockfile" && (
              <a className="btn btn-primary" href="/">
                Scan another public repo
              </a>
            )}
            {failure === "access-lost" && !publicUnavailable && (
              <a className="btn btn-primary" href={isSampleSite ? "/install" : "/api/auth/install"}>
                {unseen ? "Install the GitHub App" : "Install again"}
              </a>
            )}
            {unseen && (
              <a className={publicUnavailable ? "btn btn-primary" : "btn btn-ghost"} href="/">
                Check the address
              </a>
            )}
            {failure === "signed-out" && (
              <a className="btn btn-primary" href={signInHref()}>
                Sign in again
              </a>
            )}
            {failure === "bad-address" && (
              <a className="btn btn-primary" href={home.href}>
                Check the address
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
            {(failure === "error" || failure === "invalid-project") && (
              <a className="btn btn-primary" href={scanHref}>
                Scan again
              </a>
            )}
          </div>
          {failure === "too-large" && <CopyBox text="npx lich-cli scan" label="Command that scans the project on your machine" />}
          {failure === "rate-limited" && retryAfter !== null && (
            <p className="countdown">
              <span className="mono-label">You can scan again in</span>
              <span className="cd-num">{wait}</span>
            </p>
          )}
        </div>

        <StepLog steps={steps} done={step} running={false} failed={detail} />

        <WayBack href={home.href} label={home.label} className="scan-back" />
      </section>

      {failure === "no-lockfile" && (
        <LockfileDialog open={openOn !== null && openOn === live} onClose={closeHow} scanHref={`${scanHref}?state=retry`} />
      )}
    </main>
  );
}

// The failures whose log line already names the status the request got.
const STATUS_DETAIL: ReadonlySet<Failure> = new Set<Failure>(["signed-out", "too-large", "bad-address"]);

// A stopped scan circles nothing, so its rings never need placing.
function noMark(): void {}
