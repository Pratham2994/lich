import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, closeCiPull, reviveCheck } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { CheckStepView, ReviveCheck } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath } from "../../router";
import { useApp, useGuide, useScanHome, type Mood } from "../../shell/app-state";
import { FailNote } from "../../shell/FailNote";
import { NARROW, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow, ExtIcon } from "../../ui/icons";
import { doorsFor } from "../package/doors";
import { Board } from "../package/parts";
import { useMorgue } from "../package/useMorgue";
import { ChartSteps, PulseLine, useBreaths, type ChartRow } from "./chart";
import { useSlabFrame, type Patient } from "./shared";
import { playBoard, playResult, type StepState } from "./timeline";

// The live check of a real pull request: the newest lich-revive.yml or lich.yml run on it, read
// from GitHub every few seconds while it runs, mapped onto the chart's five rows with GitHub's
// own times. Every number here comes from GitHub.

type Workflow = "lich-revive" | "lich";
type RowId = "pr" | "ci" | "soul" | "check" | "post";
type Run = NonNullable<ReviveCheck["run"]>;

/** Why a check failed, which picks the fix the chart offers. */
type Reason = "secret" | "mocked" | "no-calls" | "tests" | "check" | "cancelled" | "other";

type Outcome =
  | { kind: "waiting" }
  | { kind: "running" }
  | { kind: "pass" }
  | { kind: "fail"; reason: Reason; step: string | null }
  | { kind: "none" }
  | { kind: "closed" };

// The job steps behind each row. The steps before the soul's are the workflow starting up.
const ROW_STEP: Record<Workflow, Record<"soul" | "check" | "post", RegExp>> = {
  "lich-revive": { soul: /^Record the soul/, check: /^Kiro writes the fix/, post: /^Put the checked revival/ },
  // lich.yml records, replays and comments inside its one Lich check step.
  lich: { soul: /lich-check/, check: /lich-check/, post: /lich-check/ },
};

const LABEL: Record<Workflow | "laptop", Record<RowId, string>> = {
  "lich-revive": {
    pr: "Pull request opened",
    ci: "lich-revive.yml running",
    soul: "Recording the soul",
    check: "Kiro writes the fix, Lich checks it",
    post: "Fix pushed to the pull request",
  },
  lich: {
    pr: "Pull request opened",
    ci: "lich.yml running",
    soul: "Recording the soul",
    check: "Checking against the revival",
    post: "Result posted on the pull request",
  },
  laptop: {
    pr: "Pull request opened",
    ci: "No Lich workflow",
    soul: "Soul recorded on your laptop",
    check: "Checked on your laptop",
    post: "Proof in the pull request",
  },
};

const SECRET = "KIRO_API_KEY";

/** One state for several job steps, as one row of the chart. */
function groupState(steps: readonly CheckStepView[]): StepState {
  if (steps.length === 0) return "wait";
  if (steps.some((s) => s.state === "fail")) return "fail";
  if (steps.some((s) => s.state === "run")) return "run";
  if (steps.every((s) => s.state === "skip")) return "skip";
  if (steps.every((s) => s.state === "done" || s.state === "skip")) return "done";
  // Some steps done and the next not started yet: the row is still going.
  return steps.some((s) => s.state === "done") ? "run" : "wait";
}

function lastEnd(steps: readonly CheckStepView[]): string | null {
  return steps.reduce<string | null>((end, s) => (s.endedAt !== null && (end === null || s.endedAt > end) ? s.endedAt : end), null);
}

/** Minutes and seconds from the run's start to `to`, as the chart's clock shows them. */
function clock(from: string | null, to: string | null): ReactNode {
  if (from === null || to === null) return "";
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (!Number.isFinite(s)) return "";
  return <time dateTime={to}>{`${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`}</time>;
}

function timeOfDay(iso: string | null): ReactNode {
  if (iso === null || !Number.isFinite(Date.parse(iso))) return "";
  return <time dateTime={iso}>{new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>;
}

/** The rows of a run: each row's job steps and the row's state. */
function runRows(run: Run): Record<Exclude<RowId, "pr">, { state: StepState; steps: CheckStepView[] }> {
  const want = ROW_STEP[run.workflow];
  const at = run.steps.findIndex((s) => want.soul.test(s.name));
  const ci = at < 0 ? run.steps.filter((s) => !/^(Post |Complete job)/.test(s.name)) : run.steps.slice(0, at);
  const pick = (re: RegExp) => run.steps.filter((s) => re.test(s.name));
  const rows = {
    ci: { steps: ci, state: groupState(ci) },
    soul: { steps: pick(want.soul), state: groupState(pick(want.soul)) },
    check: { steps: pick(want.check), state: groupState(pick(want.check)) },
    post: { steps: pick(want.post), state: groupState(pick(want.post)) },
  };
  // Queued: GitHub has the run but no runner yet. Ended: a row whose steps never ran was skipped.
  if (run.state === "queued") rows.ci.state = "run";
  if (run.state === "done") for (const row of Object.values(rows)) if (row.state === "wait" || row.state === "run") row.state = "skip";
  return rows;
}

function reasonOf(run: Run): { reason: Reason; step: string | null } {
  const step = run.steps.find((s) => s.state === "fail")?.name ?? null;
  const line = run.failure ?? "";
  if (run.conclusion === "cancelled") return { reason: "cancelled", step };
  if ((step !== null && /Kiro key/i.test(step)) || line.includes(SECRET)) return { reason: "secret", step };
  if (/mock/i.test(line)) return { reason: "mocked", step };
  if (/no calls|never loaded|recorded 0 calls/i.test(line)) return { reason: "no-calls", step };
  if (step !== null && /^(Record the soul|Run npm ci)/.test(step)) return { reason: "tests", step };
  if (step !== null && /^Kiro writes the fix|lich-check/.test(step)) return { reason: "check", step };
  return { reason: "other", step };
}

function outcomeOf(check: ReviveCheck, gaveUp: boolean): Outcome {
  const { pull, run, proof } = check;
  // A closed pull request changes nothing, whatever its check said.
  if (pull.state === "closed") return { kind: "closed" };
  if (run !== null) {
    if (run.state !== "done") return { kind: "running" };
    if (run.conclusion === "success" || run.conclusion === "neutral") {
      return proof !== null && proof.verdict !== "pass" ? { kind: "fail", reason: "check", step: null } : { kind: "pass" };
    }
    return { kind: "fail", ...reasonOf(run) };
  }
  if (check.waitsFor !== null) return gaveUp ? { kind: "none" } : { kind: "waiting" };
  if (proof !== null) return proof.verdict === "pass" ? { kind: "pass" } : { kind: "fail", reason: "check", step: null };
  return { kind: "none" };
}

const ended = (o: Outcome | null) => o !== null && o.kind !== "running" && o.kind !== "waiting";

/**
 * Reads the check every few seconds while it runs or GitHub has yet to start it. It stops when
 * the run ends, on a failure, and while the tab is hidden; `again` starts it once more.
 */
function useLiveCheck(owner: string, repo: string, pkg: string, pr: number) {
  const [check, setCheck] = useState<ReviveCheck | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let stopped = false;
    let busy = false;
    let timer = 0;
    const since = performance.now();
    const ask = () => {
      timer = 0;
      // A hidden tab asks nothing; the visibility listener picks it up again.
      if (!alive || stopped || busy || document.hidden) return;
      busy = true;
      reviveCheck(owner, repo, pkg, pr).then(
        (c) => {
          busy = false;
          if (!alive) return;
          setCheck(c);
          setError(null);
          const running = c.run !== null && c.run.state !== "done";
          const starting = c.run === null && c.waitsFor !== null && c.pull.state === "open";
          const patient = performance.now() - since < ms("--dur-revive-poll-give-up");
          // A passed check waits for the merge on GitHub, so the page keeps asking, slowly, and
          // at once when the visitor comes back to this tab.
          const toMerge = !running && !starting && c.pull.state === "open" && outcomeOf(c, false).kind === "pass";
          if (running || (starting && patient)) {
            timer = window.setTimeout(ask, ms("--dur-revive-poll"));
          } else if (toMerge) {
            timer = window.setTimeout(ask, ms("--dur-revive-merge-poll"));
          } else {
            stopped = true;
            setGaveUp(starting);
          }
        },
        (e: unknown) => {
          busy = false;
          if (!alive) return;
          stopped = true;
          setError(e instanceof ApiError ? e : new ApiError(0, "Lich could not read the check.", "Try again in a moment."));
        },
      );
    };
    const onVisible = () => {
      if (document.hidden || stopped) return;
      window.clearTimeout(timer);
      ask();
    };
    ask();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [owner, repo, pkg, pr, attempt]);
  const again = () => {
    setGaveUp(false);
    setError(null);
    setAttempt((n) => n + 1);
  };
  return { check, error, gaveUp, again };
}

/** The GitHub page where the app's owner accepts its new permissions, at the end of the 403's next step. */
const PERMISSION_URL = /https:\/\/github\.com\/apps\/[^/\s]+\/installations\/new$/;

function guideFor(o: Outcome | null, failed: boolean, merged: boolean, needsPermission: boolean): [string, Mood] {
  if (needsPermission) return ["Lich needs one more permission on GitHub.", "error"];
  if (failed) return ["I could not read the chart.", "error"];
  switch (o?.kind) {
    case undefined:
    case "waiting":
      return ["Waiting for GitHub to start.", "loading"];
    case "running":
      return ["Hold a mirror under its nose.", "loading"];
    case "pass":
      return merged ? ["It's alive. The fix is in your main branch.", "success"] : ["It's breathing. Merge when ready.", "success"];
    case "fail":
      return o.reason === "secret" ? ["It needs a key to wake. Add KIRO_API_KEY.", "error"] : ["It stays dead. The reason is on the chart.", "error"];
    case "none":
      return ["Nothing to watch on this one.", "empty"];
    case "closed":
      return ["Pull request closed. Nothing changed.", "idle"];
  }
}

export function RealCheck({ patient, pr }: { patient: Patient; pr: number }) {
  const home = useScanHome();
  const { toast } = useApp();
  const { scan, f, body } = patient;
  const { repo } = scan;
  const slug = repo.slug;
  const reduced = useReducedMotion();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useSlabFrame(root, boardRef);
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(f.id)}`;
  const { check, error, gaveUp, again } = useLiveCheck(repo.owner, repo.name, f.id, pr);
  const outcome = check ? outcomeOf(check, gaveUp) : null;
  const merged = check?.pull.state === "merged";
  // An install made before the app asked for Actions and Checks keeps the old permissions until
  // its owner accepts the new ones on GitHub.
  const needsPermission = error !== null && check === null && error.status === 403 && PERMISSION_URL.test(error.nextStep);
  const [note, mood] = guideFor(outcome, error !== null && check === null, merged, needsPermission);
  const permissionUrl = needsPermission ? (PERMISSION_URL.exec(error.nextStep)?.[0] ?? null) : null;
  const corner = useMedia(NARROW) ? "br" : "bl";
  useGuide(note, mood, corner);

  const morgue = useMorgue(
    canvasRef,
    () => ({
      mode: "slab",
      target: body.drawer,
      doors: doorsFor(scan),
      occupied: true,
      reduced,
      entrance: true,
      frame: () => fxRef.current,
    }),
    reduced,
    [],
  );

  const pullUrl = check?.pull.url ?? `https://github.com/${repo.owner}/${repo.name}/pull/${pr}`;
  const run = check?.run ?? null;
  const proof = check?.proof ?? null;
  const workflow: Workflow | "laptop" = run?.workflow ?? check?.waitsFor ?? (proof ? "laptop" : "lich-revive");
  const label = LABEL[workflow];
  const rows = run ? runRows(run) : null;
  const failed = outcome?.kind === "fail";
  const reason = outcome?.kind === "fail" ? outcome.reason : null;
  const secretsHref = `https://github.com/${repo.owner}/${repo.name}/settings/secrets/actions/new`;
  const checksHref = run?.url || `${pullUrl}/checks`;

  // The row states, from the run, or from the proof a laptop pull request carries.
  const states: Record<RowId, StepState> = !check
    ? { pr: "wait", ci: "wait", soul: "wait", check: "wait", post: "wait" }
    : rows
      ? { pr: "done", ci: rows.ci.state, soul: rows.soul.state, check: rows.check.state, post: rows.post.state }
      : check.waitsFor !== null && !gaveUp && check.pull.state === "open"
        ? { pr: "done", ci: "run", soul: "wait", check: "wait", post: "wait" }
        : proof
          ? { pr: "done", ci: "skip", soul: "done", check: proof.verdict === "pass" ? "done" : "fail", post: "done" }
          : { pr: "done", ci: "skip", soul: "skip", check: "skip", post: "skip" };
  const order: readonly RowId[] = ["pr", "ci", "soul", "check", "post"];
  const list = order.map((id) => states[id]);

  // The slab follows the run: a breath as steps end, a stutter on a fail, steady breathing on a pass.
  useBreaths(morgue, list);
  const kind = outcome?.kind;
  useEffect(() => {
    if (!morgue || !kind) return;
    if (kind === "fail") morgue.stutter();
    morgue.setBreathing(kind === "pass");
  }, [morgue, kind]);

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playBoard(root.current);
    return () => ctx.revert();
  }, [reduced]);

  // The result rises in when the run ends while the visitor watches, not when the page opens on it.
  const sawRunning = useRef(false);
  if (outcome && !ended(outcome)) sawRunning.current = true;
  const done = ended(outcome);
  useLayoutEffect(() => {
    if (!done || reduced || !sawRunning.current || !root.current) return;
    const ctx = playResult(root.current);
    return () => ctx.revert();
  }, [done, reduced]);

  // The undo for a pull request opened by mistake: Lich closes it, and nothing else changes.
  const [closing, setClosing] = useState(false);
  const [closeFailure, setCloseFailure] = useState<string | null>(null);
  const canClose = check?.pull.state === "open" && workflow === "lich-revive";
  const closePull = () => {
    if (closing) return;
    setClosing(true);
    setCloseFailure(null);
    closeCiPull(repo.owner, repo.name, f.id, "ci").then(
      (n) => {
        setClosing(false);
        toast({ text: n === null ? "That pull request was already closed." : `Pull request #${n} is closed. Nothing else changed.` });
        again();
      },
      (e: unknown) => {
        setClosing(false);
        setCloseFailure(e instanceof ApiError ? `${e.error} ${e.nextStep}` : "The pull request did not close. Close it on GitHub instead.");
      },
    );
  };

  const stepDetail = (id: RowId): ReactNode | null => {
    const s = states[id];
    if (!check) return id === "pr" ? `Reading #${pr} on GitHub` : null;
    const failedStep = id !== "pr" && rows ? rows[id].steps.find((x) => x.state === "fail")?.name : undefined;
    if (failedStep) return `Stopped at “${failedStep}”`;
    switch (id) {
      case "pr":
        return (
          <>
            <a className="lv-pr" href={check.pull.url} target="_blank" rel="noreferrer">
              {`#${check.pull.number}`}
            </a>{" "}
            {`on ${check.pull.branch}`}
            {check.pull.state === "merged" ? ", merged" : ""}
          </>
        );
      case "ci":
        if (workflow === "laptop" || (!run && check.waitsFor === null)) return "No lich.yml or lich-revive.yml on this pull request";
        if (!run) return gaveUp ? `GitHub has not started ${workflow}.yml` : `Waiting for GitHub to start ${workflow}.yml`;
        if (run.state === "queued") return "Queued on GitHub";
        return s === "done" ? "Set up on ubuntu-latest" : s === "run" ? "Setting up Node and the project" : "Waits for GitHub";
      case "soul":
        if (workflow === "laptop") return "Kiro recorded the calls your tests make";
        return s === "run" ? "Running your tests with the recorder" : s === "done" ? "Recorded from your tests" : s === "skip" ? "Did not run" : "Waits for the run";
      case "check":
        if (proof && (s === "done" || s === "fail")) return `${formatNumber(proof.matched)} of ${formatNumber(proof.replayed)} recorded calls match`;
        if (s === "run") return workflow === "lich-revive" ? "Kiro writes the fix, then every recorded call is replayed" : "Every recorded call is replayed";
        return s === "done" ? "Passed" : s === "skip" ? "Did not run" : "Waits for the soul";
      case "post":
        if (workflow === "laptop") return `.lich/proof/ on ${check.pull.branch}`;
        if (s === "done") return workflow === "lich-revive" ? "The fix, its proof and the override are on the pull request" : `Comment and check on #${check.pull.number}`;
        return s === "skip" ? "Did not run" : s === "run" ? "Pushing" : "Waits for the check";
    }
  };

  const rowTime = (id: RowId): ReactNode => {
    if (!check) return "";
    if (id === "pr") return timeOfDay(check.pull.openedAt);
    if (!rows || !run) return "";
    const s = states[id];
    return s === "done" || s === "fail" ? clock(run.startedAt, lastEnd(rows[id].steps)) : "";
  };

  const chart: ChartRow[] = order.map((id) => ({ id, label: label[id], state: states[id], detail: stepDetail(id), time: rowTime(id) }));

  const title =
    error && !check
      ? needsPermission
        ? "Lich needs one more permission."
        : "The chart could not be read."
      : !outcome || outcome.kind === "waiting"
        ? "Waiting for GitHub."
        : outcome.kind === "running"
          ? workflow === "lich-revive"
            ? `Reviving ${f.id}.`
            : `Checking ${f.id}.`
          : outcome.kind === "pass"
            ? merged
              ? `${f.id} is revived.`
              : `${f.id} is breathing.`
            : outcome.kind === "fail"
              ? reason === "secret"
                ? "The check could not start."
                : `${f.id} stays dead.`
              : outcome.kind === "closed"
                ? "Pull request closed."
                : "No check on this pull request.";

  // A fix that needs a new run: lich-revive starts from the Actions tab, lich.yml on the next push.
  const rerun =
    workflow === "lich-revive"
      ? `Run lich-revive again: in ${slug} open Actions, pick lich-revive, then Run workflow on ${check?.pull.branch ?? "the pull request's branch"}.`
      : "Push the change to the pull request. lich.yml runs again on it.";

  const failLine = run?.failure ? <p className="lv-said">{`GitHub says: ${run.failure}`}</p> : null;

  const result = (): ReactNode => {
    if (error && !check) return null;
    if (!outcome || !done) {
      return canClose ? (
        <div className="lv-result r-wait" role="status">
          <p className="rv-hint">
            {`Opened it by mistake, or no paid Kiro plan? Close it here. Nothing else in ${slug} changes. `}
            <button type="button" className="text-link-ink rv-switch" onClick={closePull} disabled={closing} aria-busy={closing}>
              {closing ? "Closing the pull request" : "Close this pull request"}
            </button>
          </p>
          {closeFailure && <FailNote failure={{ text: closeFailure, signIn: false }} />}
        </div>
      ) : null;
    }
    if (outcome.kind === "pass" && merged) {
      const soulLine =
        check?.afterlife === "shared"
          ? `Its soul and the fix go to the afterlife: Lich opens a pull request there, which checks the fix against every soul, merges itself and publishes it to npm, so the next project that depends on ${f.id} can use it. Nothing more to do.`
          : check?.afterlife === "private"
            ? `${slug} is private, so its soul stays with you and is not shared.`
            : check?.afterlife === "missing"
              ? "The merge did not include the soul file, so nothing went to the afterlife."
              : null;
      return (
        <div className="lv-result r-pass" role="status">
          <p className="lv-verdict">
            {`Pull request #${pr} is merged, so the revival is in your main branch.`}
            {proof ? ` ${formatNumber(proof.matched)} of ${formatNumber(proof.replayed)} recorded calls matched.` : ""}
          </p>
          {soulLine && <p className="rv-hint">{soulLine}</p>}
          {check?.afterlife === "shared" && (
            <div className="lv-actions">
              <a className="btn btn-ghost btn-small" href={pullUrl} target="_blank" rel="noreferrer">
                Open it on GitHub
                <ExtIcon />
              </a>
            </div>
          )}
        </div>
      );
    }
    if (outcome.kind === "pass") {
      return (
        <div className="lv-result r-pass" role="status">
          <p className="lv-verdict">
            {workflow === "laptop" && proof
                ? `Kiro checked it on your laptop: ${formatNumber(proof.matched)} of ${formatNumber(proof.replayed)} recorded calls match. Merge when ready.`
                : proof
                  ? `${formatNumber(proof.matched)} of ${formatNumber(proof.replayed)} recorded calls match. Merge when ready.`
                  : `The ${workflow}.yml check passed. Merge when ready.`}
          </p>
          <div className="lv-actions">
            <a className="btn btn-ghost btn-small" href={`${pullUrl}/checks`} target="_blank" rel="noreferrer">
              See the checks on GitHub
              <ExtIcon />
            </a>
          </div>
        </div>
      );
    }
    if (outcome.kind === "none") {
      return (
        <div className="lv-result r-none" role="status">
          <p className="lv-verdict">
            {gaveUp
              ? `${workflow === "laptop" ? "The Lich workflow" : `${workflow}.yml`} is on pull request #${pr}, but GitHub has not started it. Check that Actions is turned on for ${slug}.`
              : `Pull request #${pr} has no lich.yml or lich-revive.yml and no proof report, so there is nothing to follow here.`}
          </p>
          <div className="lv-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={again}>
              Check again
            </button>
            <a className="btn btn-ghost btn-small" href={`${base}/revive`}>
              Paste another link
            </a>
          </div>
        </div>
      );
    }
    if (outcome.kind === "closed") {
      return (
        <div className="lv-result r-none" role="status">
          <p className="lv-verdict">{`Pull request #${pr} is closed. Nothing in ${slug} changed.`}</p>
        </div>
      );
    }
    // A failure: the reason, its fix, and the other way out.
    const steps: ReactNode[] =
      reason === "secret"
        ? [
            "In Kiro, open Settings, then API keys, and make a key. It needs the paid plan.",
            <>
              Add it to <code>{slug}</code> as a repository secret named <code>{SECRET}</code>.
            </>,
            <>
              Re-run the failed check on GitHub, then press Check again here.{" "}
              <a className="text-link-ink" href={checksHref} target="_blank" rel="noreferrer">
                Open the check
                <ExtIcon />
              </a>
            </>,
          ]
        : reason === "mocked"
          ? [`Find the jest.mock or vi.mock of ${f.id} and let at least one test call the real package.`, rerun]
          : reason === "no-calls"
            ? [`Add a test that calls ${f.id} the way your code does.`, rerun]
            : reason === "tests"
              ? [`Make npm test pass on ${check?.pull.branch ?? "the pull request's branch"}.`, rerun]
              : reason === "cancelled"
                ? ["Re-run the check on GitHub, then press Check again here."]
                : reason === "check"
                  ? ["Read the failing call in the check log on GitHub.", "If the fix cannot keep that answer, replace the package instead."]
                  : ["Read the check log on GitHub to see why that step failed.", rerun];
    const verdict =
      reason === "secret"
        ? `${SECRET} is missing from ${slug}, so Kiro could not start.`
        : reason === "mocked"
          ? `Your tests mock ${f.id}, so they recorded fake answers, not the real ones.`
          : reason === "no-calls"
            ? `No test called ${f.id}, so there was nothing to record.`
            : reason === "tests"
              ? "Your tests did not finish, so no soul was recorded."
              : reason === "cancelled"
                ? "The check was cancelled on GitHub."
                : reason === "check"
                  ? proof
                    ? `${formatNumber(proof.matched)} of ${formatNumber(proof.replayed)} recorded calls match. The fix does not keep every answer.`
                    : "The fixed copy did not give the same answer to every recorded call."
                  : `The check failed at “${outcome.step ?? "a step"}”.`;
    return (
      <div className="lv-result r-fail" role="status">
        <p className="lv-verdict">{verdict}</p>
        {failLine}
        <ol className="lv-fix-steps">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        <div className="lv-actions">
          <button type="button" className="btn btn-ghost btn-small" onClick={again}>
            Check again
          </button>
          <a className="btn btn-ghost btn-small" href={`${base}?fix=replace`}>
            Try Replace instead
          </a>
          {reason === "secret" && (
            <a className="btn btn-ghost btn-small" href={`${base}/revive`}>
              Use my laptop instead
            </a>
          )}
          {canClose && (
            <button type="button" className="btn btn-ghost btn-small" onClick={closePull} disabled={closing} aria-busy={closing}>
              {closing ? "Closing the pull request" : "Close this pull request"}
            </button>
          )}
        </div>
        {closeFailure && <FailNote failure={{ text: closeFailure, signIn: false }} />}
      </div>
    );
  };

  // The one next action, at the foot of the chart.
  const next = (): ReactNode => {
    if (needsPermission && permissionUrl !== null) {
      return (
        <a className="btn btn-primary btn-big flow-next" href={permissionUrl} target="_blank" rel="noreferrer">
          Open GitHub
          <ExtIcon />
        </a>
      );
    }
    if (error && !check) {
      return (
        <button type="button" className="btn btn-primary btn-big flow-next" onClick={again}>
          Try again
          <Arrow />
        </button>
      );
    }
    const out = (href: string, text: string) => (
      <a className="btn btn-primary btn-big flow-next" href={href} target="_blank" rel="noreferrer">
        {text}
        <ExtIcon />
      </a>
    );
    if (!outcome || !done) return out(checksHref, "Watch it on GitHub");
    if (outcome.kind === "pass" && merged && check?.afterlife === "shared") {
      return (
        <a className="btn btn-primary btn-big flow-next" href="/afterlife">
          See the afterlife
          <Arrow />
        </a>
      );
    }
    if (outcome.kind === "pass") return merged ? out(pullUrl, "Open it on GitHub") : out(`${pullUrl}/files`, "Review the change on GitHub");
    if (outcome.kind === "fail") return reason === "secret" ? out(secretsHref, "Add the secret on GitHub") : out(checksHref, "Read the check log");
    if (outcome.kind === "none") return out(pullUrl, "Open the pull request");
    return (
      <a className="btn btn-primary btn-big flow-next" href={`${base}/revive`}>
        Revive it again
        <Arrow />
      </a>
    );
  };

  return (
    <main className="morgue slab live" id="main" ref={root}>
      <div className="mg-scene">
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      </div>
      <p className="sr-only">{`The morgue. ${f.id} lies under a sheet on the steel slab while its check runs on GitHub.`}</p>

      <div className="mg-board mg-board-wide" ref={boardRef}>
        <Board label="Observation chart">
          <StepLine step={merged && outcome?.kind === "pass" ? 5 : 4} links={{ 1: home.href, 2: resultPath, 3: base }} />
          <header className="co-head">
            <p className="mono-label">{`Observation chart · ${slug} · ${f.id} · pull request #${pr}`}</p>
            <h1 className="co-title co-title-s" tabIndex={-1} ref={heading}>
              {title}
            </h1>
          </header>

          {error && !check ? (
            needsPermission && permissionUrl !== null ? (
              <div className="lv-result r-fail">
                <FailNote failure={{ text: `${error.error} ${error.nextStep.replace(PERMISSION_URL, "").replace(/:\s*$/, ".")}`, signIn: false }} />
                <div className="lv-actions">
                  <button type="button" className="btn btn-ghost btn-small" onClick={again}>
                    Try again
                  </button>
                </div>
              </div>
            ) : (
              <div className="lv-result r-fail">
                <FailNote failure={{ text: `${error.error} ${error.nextStep}`, signIn: error.status === 401 }} />
                <div className="lv-actions">
                  <a className="btn btn-ghost btn-small" href={`${pullUrl}/checks`} target="_blank" rel="noreferrer">
                    Watch it on GitHub
                    <ExtIcon />
                  </a>
                </div>
              </div>
            )
          ) : (
            <>
              <PulseLine states={list} dead={failed} />
              <ChartSteps rows={chart} />
              {result()}
              {error && (
                <>
                  <FailNote failure={{ text: `${error.error} ${error.nextStep}`, signIn: error.status === 401 }} />
                  <button type="button" className="btn btn-ghost btn-small" onClick={again}>
                    Check again
                  </button>
                </>
              )}
            </>
          )}

          <div className="flow-nav">
            <WayBack href={base} label={`Back to ${f.id}`} inRow />
            {next()}
          </div>
        </Board>
      </div>
    </main>
  );
}
