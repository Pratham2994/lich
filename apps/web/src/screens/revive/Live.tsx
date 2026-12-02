import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { liveSteps, peek, proofFor, pullKey, soulFor, type RevivePull } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { repoPath } from "../../router";
import { useGuide, type Mood, useScanHome } from "../../shell/app-state";
import { NARROW, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow } from "../../ui/icons";
import { NotFound } from "../not-found";
import { doorsFor, queryWith } from "../package/doors";
import { Board, useSampleLink } from "../package/parts";
import { NoProof } from "../proof/NoProof";
import { useMorgue } from "../package/useMorgue";
import { ChartSteps, PulseLine, useBreaths } from "./chart";
import { RealCheck } from "./RealCheck";
import { SAMPLE_PKG, planOf, usePatient, useSlabFrame, type Patient } from "./shared";
import { CLOCK, playBoard, playCheck, playResult, type StepState } from "./timeline";
import "./revive.css";

// 3.10 Revive in progress: the live check, step by step. On the sample it is a recorded run, and
// ?state= shows one of the end results at once. On a real repo it is the check of the pull
// request in ?pr=, or of the one Lich opened in this tab, read from GitHub.

type Result = "pass" | "fail" | "no-tests" | "mocked" | "ci-blocked";
const RESULTS: readonly Result[] = ["pass", "fail", "no-tests", "mocked", "ci-blocked"];

// The run and the totals come from the one package the sample has a soul and
// a proof for.
const PROOF = proofFor(SAMPLE_PKG);
const SOUL = soulFor(SAMPLE_PKG);
const TOTAL = PROOF?.replayed ?? 0;
const PILE = PROOF?.pileCalls ?? 0;
const RUN = PROOF?.run ?? 0;
const NODE_MAJOR = SOUL?.node.split(".")[0] ?? "";
const BLANK: readonly StepState[] = ["wait", "wait", "wait", "wait", "wait"];

function finalSteps(r: Result): readonly StepState[] {
  if (r === "ci-blocked") return ["done", "fail", "wait", "wait", "wait"];
  if (r === "no-tests" || r === "mocked") return ["done", "done", "skip", "done", "done"];
  if (r === "fail") return ["done", "done", "done", "fail", "done"];
  return ["done", "done", "done", "done", "done"];
}

function guideFor(r: Result | null, projects: number): [string, Mood] {
  switch (r) {
    case null:
      return ["Hold a mirror under its nose.", "loading"];
    case "pass":
      return ["It's breathing. Merge when ready.", "success"];
    case "fail":
      return ["One call disagrees. See the proof.", "error"];
    case "no-tests":
      return [`No tests. I asked ${projects} other projects.`, "success"];
    case "mocked":
      return ["Your mocks answered for it. I asked the pile.", "success"];
    case "ci-blocked":
      return ["Actions needs a permission slip. Change one setting.", "error"];
  }
}

export function Live({ route }: ScreenProps) {
  const read = usePatient(route);
  if (read.status === "loading") return null;
  const patient = read.status === "ready" ? read.value : null;
  if (patient === null) return <NotFound />;
  const { scan, f } = patient;
  // A real repo follows a real pull request: the one in the address, else the one Lich opened
  // for this package in this tab (Kiro in your CI, or the revival's override).
  if (!scan.sample) {
    const asked = route.query.get("pr") ?? "";
    const opened =
      peek<RevivePull>(pullKey(scan.repo.owner, scan.repo.name, f.id, "ci")) ?? peek<RevivePull>(pullKey(scan.repo.owner, scan.repo.name, f.id));
    const pr = /^[1-9][0-9]{0,8}$/.test(asked) ? Number(asked) : (opened?.number ?? null);
    if (pr !== null) return <RealCheck key={`${route.key}:${pr}`} patient={patient} pr={pr} />;
  }
  // Only the sample package has a recorded run and proof. A sample package with no revival,
  // or a real one with no pull request yet, shows the no-check state.
  if (!scan.sample || !f.sample || !f.revival || proofFor(f.id) === null) {
    return <NoProof repo={scan.repo} f={f} what="live" />;
  }
  const asked = route.query.get("state");
  const result = RESULTS.find((r) => r === asked) ?? null;
  return <Check key={`${route.key}:${result ?? "run"}`} route={route} patient={patient} fixed={result ?? watched(route.path)} />;
}

// A check that ran to the end in this tab is not run again on a reload or on
// the way back: the screen opens on its result.
const WATCHED_KEY = "lich:live:";

function watched(path: string): Result | null {
  try {
    return sessionStorage.getItem(WATCHED_KEY + path) === "pass" ? "pass" : null;
  } catch {
    return null;
  }
}

function markWatched(path: string): void {
  try {
    sessionStorage.setItem(WATCHED_KEY + path, "pass");
  } catch {
    // Storage refused the write: the next visit runs the check again.
  }
}

function Check({ route, patient, fixed }: { route: ScreenProps["route"]; patient: Patient; fixed: Result | null }) {
  const home = useScanHome();
  const { scan, f, body } = patient;
  const reduced = useReducedMotion();
  const sample = useSampleLink();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useSlabFrame(root, boardRef);
  const animate = fixed === null && !reduced;
  const [result, setResult] = useState<Result | null>(fixed ?? (reduced ? "pass" : null));
  const [steps, setSteps] = useState<readonly StepState[]>(result ? finalSteps(result) : BLANK);
  const [rec, setRec] = useState(result ? TOTAL : 0);
  const [match, setMatch] = useState(result ? TOTAL : 0);
  const run = useRef<ReturnType<typeof playCheck> | null>(null);
  const via = route.query.get("via") === "ci" ? "ci" : "laptop";
  const { repo } = scan;
  const slug = repo.slug;
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(f.id)}`;
  const prNumber = planOf(body)?.pr.number ?? 0;
  const pr = `Pull request #${prNumber}`;
  const projects = f.revival?.projects ?? PROOF?.projects ?? 0;
  const [note, mood] = guideFor(result, projects);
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

  // The body answers the result: it breathes on a pass, the tube stutters on a fail.
  useEffect(() => {
    if (!morgue || !result) return;
    if (result === "fail") morgue.stutter();
    morgue.setBreathing(result === "pass" || result === "no-tests" || result === "mocked");
  }, [morgue, result]);

  // The run ends: every step done, both counters full, and the tab remembers
  // it. The result block says it, so no Toast repeats it.
  const path = route.path;
  const finish = useCallback(() => {
    run.current?.kill();
    run.current = null;
    setSteps(finalSteps("pass"));
    setRec(TOTAL);
    setMatch(TOTAL);
    setResult("pass");
    markWatched(path);
  }, [path]);

  // The counters tick over as the check runs.
  useLayoutEffect(() => {
    if (!animate) return;
    const tl = playCheck(TOTAL, {
      step: (i, s) => setSteps((a) => a.map((x, j) => (j === i ? s : x))),
      recorded: setRec,
      matched: setMatch,
      finish,
    });
    run.current = tl;
    return () => {
      tl.kill();
      run.current = null;
    };
  }, [animate, finish]);

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playBoard(root.current);
    return () => ctx.revert();
  }, [reduced]);

  useLayoutEffect(() => {
    if (!result || !animate || !root.current) return;
    const ctx = playResult(root.current);
    return () => ctx.revert();
  }, [result, animate]);

  const pile = result === "no-tests" || result === "mocked";
  const done = result !== null;
  // A breath for each step that ends; the pulse goes flat when the check fails.
  useBreaths(morgue, steps);

  const detail = (id: string, state: StepState): ReactNode => {
    switch (id) {
      case "pr":
        return (
          <>
            <button type="button" className="lv-pr" onClick={() => sample(pr)}>
              {`#${prNumber}`}
            </button>{" "}
            {`lich: revive ${f.id}${via === "ci" ? ", with lich-revive.yml" : ""}`}
          </>
        );
      case "ci":
        return state === "fail"
          ? "Stopped. GitHub Actions may not open pull requests on this repo."
          : via === "ci"
            ? `Actions run ${RUN} · Kiro wrote the fix, +6 −3`
            : `Actions run ${RUN} · ubuntu-latest · Node ${NODE_MAJOR}`;
      case "soul":
        if (result === "no-tests") return "No tests in this repo. Nothing to record.";
        if (result === "mocked") return `Your tests mock ${f.id}. 0 real calls recorded.`;
        return state === "wait"
          ? "Waits for the run"
          : `${formatNumber(rec)} calls · ${SOUL?.tests ?? 0} tests · ${formatNumber(SOUL?.inputs ?? 0)} inputs`;
      case "check":
        if (pile) return `${formatNumber(PILE)} of ${formatNumber(PILE)} match · ${projects} other projects`;
        if (result === "fail") return `${formatNumber(TOTAL - 1)} of ${formatNumber(TOTAL)} match · 1 disagrees`;
        return state === "wait"
          ? `@lich-afterlife/${f.id} · ${projects} projects`
          : `${formatNumber(match)} of ${formatNumber(TOTAL)} match · ${projects} projects`;
      default:
        return state === "wait"
          ? `A comment and a check run on #${prNumber}`
          : result === "fail"
            ? `Red check on #${prNumber}, with the call`
            : `Comment and green check on #${prNumber}`;
    }
  };

  const title = !result
    ? `Reviving ${f.id}.`
    : result === "fail"
      ? `${f.id} stays dead.`
      : result === "ci-blocked"
        ? "The check could not start."
        : pile
          ? "Checked against the pile."
          : `${f.id} is breathing.`;

  return (
    <main className="morgue slab live" id="main" ref={root}>
      <div className="mg-scene">
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      </div>
      <p className="sr-only">{`The morgue. ${f.id} lies under a sheet on the steel slab while the check runs.`}</p>
      {scan.sample && <SampleStamp className="mg-stamp" tilt={-5} />}

      <div className="mg-board mg-board-wide" ref={boardRef}>
        <Board label="Observation chart">
          <StepLine step={4} links={{ 1: home.href, 2: resultPath, 3: base }} />
          <header className="co-head">
            <p className="mono-label">{`Observation chart · ${slug} · ${f.id}`}</p>
            <h1 className="co-title co-title-s" tabIndex={-1} ref={heading}>
              {title}
            </h1>
          </header>

          <PulseLine states={steps} dead={result === "fail" || result === "ci-blocked"} />
          <ChartSteps
            rows={liveSteps().map((st, i) => {
              const s = steps[i] ?? "wait";
              return {
                id: st.id,
                label: st.label,
                state: s,
                detail: result === "ci-blocked" && s === "wait" ? null : detail(st.id, s),
                time: s === "wait" ? "" : (CLOCK[i] ?? ""),
              };
            })}
          />

          {result && (
            <div className={`lv-result r-${result}`} role="status">
              {result === "ci-blocked" ? (
                <>
                  <p className="lv-verdict">GitHub Actions cannot open pull requests on this repo yet.</p>
                  <ol className="lv-fix-steps">
                    <li>
                      On GitHub, open <code>{slug}</code>, then Settings, Actions, General.
                    </li>
                    <li>Under Workflow permissions, tick &ldquo;Allow GitHub Actions to create and approve pull requests&rdquo;.</li>
                    <li>Save, then try again.</li>
                  </ol>
                  <div className="lv-actions">
                    <a className="btn btn-primary btn-small" href={queryWith(route, { state: null })}>
                      I changed it. Try again
                    </a>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => sample("The settings page")}>
                      Open the setting on GitHub
                    </button>
                  </div>
                </>
              ) : result === "fail" ? (
                <>
                  <p className="lv-verdict">One call disagrees. I would not merge this.</p>
                  {PROOF && (
                    <dl className="lv-call">
                      <div className="lv-call-in">
                        <dt>The call</dt>
                        <dd>
                          <code>{PROOF.fail.call}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>{`${f.id} ${f.version} said`}</dt>
                        <dd>
                          <code>{PROOF.fail.oldAnswer}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>The revival says</dt>
                        <dd>
                          <code className="bad">{PROOF.fail.newAnswer}</code>
                        </dd>
                      </div>
                    </dl>
                  )}
                </>
              ) : (
                <>
                  <p className="lv-verdict">
                    {pile
                      ? result === "no-tests"
                        ? `No tests to record from. Checked against ${projects} other projects' souls instead.`
                        : `Your tests mock ${f.id}, so they recorded fake answers. Checked against the shared pile only.`
                      : `${formatNumber(TOTAL)} of ${formatNumber(TOTAL)} calls match. Merge when ready.`}
                  </p>
                  <div className="lv-actions">
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => sample(pr)}>
                      Open the pull request
                    </button>
                    <a className="btn btn-ghost btn-small" href={`${base}/proof`}>
                      Read the proof report
                    </a>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="flow-nav">
            <WayBack href={base} label={`Back to ${f.id}`} inRow />
            {result === "ci-blocked" ? null : result === "fail" ? (
              <a className="btn btn-primary btn-big flow-next" href={`${base}/proof?state=fail`}>
                Read the failing call
                <Arrow />
              </a>
            ) : done ? (
              <a className="btn btn-primary btn-big flow-next" href={`${base}/soul`}>
                See the soul
                <Arrow />
              </a>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-big flow-next"
                onClick={() => {
                  finish();
                  // The button is replaced by "See the soul": focus moves there, not to the page.
                  requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".flow-next")?.focus());
                }}
              >
                Skip to the result
                <Arrow />
              </button>
            )}
          </div>
        </Board>
      </div>
    </main>
  );
}
