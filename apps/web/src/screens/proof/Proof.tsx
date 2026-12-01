import { useEffect, useRef, useState, type MouseEvent } from "react";
import { catalogue, exampleRevival, proofFor, replaySample, sheetFor } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { DeadView, PackageSheet, ProofView, RepoView } from "../../lib/view";
import { repoPath } from "../../router";
import { useGuide, type Mood, useScanHome } from "../../shell/app-state";
import { useFailToast, useScan } from "../../shell/data";
import { NARROW, useAsync, useMedia, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow } from "../../ui/icons";
import { NotFound } from "../not-found";
import { BlankFilm } from "../../ui/Film";
import { Diff, useCopy, useSampleLink } from "../package/parts";
import { NoProof } from "./NoProof";
import { AttackBars, Count, PlateMarks, Sheet, SpecExcerpt, usePlate, usePlateFrame } from "./parts";
import { ReplayGrid } from "./Replay";

// 3.12 The proof report: the darkroom. The plate holds the old film and the
// fixed film; as the replay count runs to 12,408 of 12,408 they lock into
// line, and the pencil ring lands on the one bone that differs. A mismatch
// leaves the ghost shifted at the failing call. Below the plate, the report
// answers a reviewer's questions in order: did anything change, what changed
// on purpose, is anything slower, what code changed, and which Kiro spec it
// came from. A rail beside it on a wide screen jumps between them.

type State = "fail" | "loading" | null;

const QUESTIONS = [
  { id: "dr-q-change", label: "Did anything change?" },
  { id: "dr-q-purpose", label: "What changed on purpose?" },
  { id: "dr-q-slow", label: "Is anything slower?" },
  { id: "dr-q-code", label: "What code changed?" },
  { id: "dr-q-spec", label: "Which Kiro spec?" },
] as const;
const QUESTION_IDS = QUESTIONS.map((x) => x.id);

// How long the copy button says "Copied" before it reads its label again.
const COPIED_MS = 1600;
// A question counts as current once its top passes this share of the screen height.
const SPY_LINE = 0.25;

export function Proof({ route }: ScreenProps) {
  const pkg = route.params.pkg ?? "";
  const read = useScan(route);
  useFailToast(read);
  if (read.status === "loading") return null;
  const scan = read.status === "ready" ? read.value : null;
  const f = scan?.dead.find((d) => d.id === pkg);
  if (!scan || !f) return <NotFound />;
  const q = route.state;
  const state: State = q === "fail" || q === "loading" ? q : null;
  // The sample proof belongs to the sample package only.
  const proof = f.sample ? proofFor(pkg) : null;
  if (!f.revival || q === "none" || proof === null) return <NoProof key={route.key} repo={scan.repo} f={f} />;
  return <Plate key={route.key + (state ?? "pass")} repo={scan.repo} f={f} proof={proof} state={state} sheet={sheetFor(scan, f)} />;
}

function guideFor(state: State, phase: string, long: boolean, total: number): [string, Mood] {
  if (state === "loading") return long ? [`Replaying ${formatNumber(total)} calls.`, "loading"] : ["Developing the plate.", "loading"];
  if (state === "fail") return phase === "fail" ? ["One call disagrees. Read it below.", "error"] : ["Watch the ghost.", "loading"];
  return phase === "set" ? ["Not a bone out of place. Bar one.", "success"] : ["Hold still. Two films, one patient.", "loading"];
}

/** The question whose section is on screen now, for the rail. */
function useCurrent(ids: readonly string[], on: boolean): string {
  const [current, setCurrent] = useState<string>(ids[0] ?? "");
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    // The current question is the last one whose top has passed the reading line, so a
    // short section that a rail link scrolled to the top is the one marked.
    const read = () => {
      raf = 0;
      const line = window.innerHeight * SPY_LINE;
      let now = ids[0] ?? "";
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) now = id;
      }
      setCurrent(now);
    };
    const onScroll = () => {
      if (raf === 0) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ids, on]);
  return current;
}

function CopyLink() {
  const copy = useCopy();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(t);
  }, [copied]);
  // The link without a forced Screen_State, so it opens the proof as it is.
  const link = () => window.location.origin + window.location.pathname;
  return (
    <>
      <button type="button" className="btn btn-ghost dr-copy" onClick={() => void copy(link()).then(setCopied)}>
        {copied ? "Copied" : "Copy proof link"}
      </button>
      <span className="sr-only" role="status">
        {copied ? "Proof link copied." : ""}
      </span>
    </>
  );
}

function Plate({
  repo,
  f,
  proof,
  state,
  sheet,
}: {
  repo: RepoView;
  f: DeadView;
  proof: ProofView;
  state: State;
  sheet: PackageSheet | null;
}) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const narrow = useMedia(NARROW);
  const sample = useSampleLink();
  const heroRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const heading = useScreenHeading();
  const fail = state === "fail";
  const loading = state === "loading";
  const long = useWait(loading) === "long";
  const total = proof.replayed;
  const matching = fail ? total - 1 : total;
  const frame = usePlateFrame(heroRef);
  const { room, count, phase } = usePlate(canvasRef, { plate: f.id, tray: true }, frame, loading ? null : { total, stopAt: matching, fail });
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(f.id)}`;
  const revivePlan = sheet?.sheets.revive;
  const prName = revivePlan?.kind === "plan" ? `Pull request #${revivePlan.pr.number}` : "The pull request";
  // The revival page opens for a real revival and, until one exists, for the stamped example,
  // so the last step always leads somewhere. Its count is the afterlife's own when it has one.
  const listed = useAsync("catalogue", catalogue);
  const revival = (listed.status === "ready" ? listed.value.details.get(f.id) : undefined) ?? exampleRevival(f.id);
  const protects = revival?.projects ?? proof.projects;
  const current = useCurrent(QUESTION_IDS, !loading && !narrow);

  const [note, mood] = guideFor(state, phase, long, total);
  useGuide(note, mood, "br");

  const done = phase === "set" || phase === "fail";

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  return (
    <main className={`darkroom ${fail ? "is-fail" : ""}`} id="main">
      <div
        className="dr-hero"
        ref={heroRef}
        onPointerMove={(e) => {
          const el = heroRef.current;
          if (!room || !el || e.pointerType === "touch") return;
          const r = el.getBoundingClientRect();
          room.pointer((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5);
        }}
        onPointerLeave={() => room?.pointer(0, 0)}
      >
        <div className="dr-plate">
          <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
          <PlateMarks room={room} show={done && !loading} fail={fail} note={fail ? "Here. One call." : "Only the attack differs."} />
        </div>
        <p className="sr-only">
          Picture of the old and the fixed {f.id} laid over each other.{" "}
          {fail ? "They do not line up: one call gives a different answer." : "They line up as the calls are replayed."}
        </p>
        {repo.sample && <SampleStamp className="dr-stamp" tilt={-5} />}
      </div>

      <div className="dr-report">
        {/* the report's first sheet is pegged to the plate: verdict, count, the way on */}
        <section className="dr-sheet dr-slip on-paper" aria-labelledby="dr-h1">
          <span className="dr-pin" aria-hidden="true" />
          <StepLine step={5} links={{ 1: home.href, 2: resultPath, 3: base, 4: `${base}/live` }} />
          <h1 className="dr-title" id="dr-h1" tabIndex={-1} ref={heading}>
            {loading ? (
              <>Developing the plate.</>
            ) : fail ? (
              <>
                One call <span className="dr-red">disagrees.</span>
              </>
            ) : (
              <>
                Same answers. <span className="dr-red">Except the bug.</span>
              </>
            )}
          </h1>
          {loading ? (
            <div className="dr-blank" aria-busy="true">
              <BlankFilm />
              <span className="mono-label">Replaying {formatNumber(total)} recorded calls</span>
            </div>
          ) : (
            <div className="dr-slip-row">
              <div aria-live="off">
                {/* while the plate develops the count is calls replayed, so a glance never reads "0 match" */}
                <Count n={count} total={total} label={done ? "calls match" : "calls replayed"} />
              </div>
              <p className="sr-only" role="status">
                {done ? `${formatNumber(matching)} of ${formatNumber(total)} calls match.` : ""}
              </p>
              <div className="dr-slip-text">
                <p className="dr-verdict">
                  {fail
                    ? "One call disagrees. I would not open that pull request."
                    : `${f.id} ${f.version} against ${proof.to}, replayed with your calls and souls from ${proof.projects} projects. The only difference is the attack input, and the rule allows it.`}
                </p>
                <div className="flow-nav dr-flow">
                  <WayBack href={`${base}/soul`} label="Back to the soul" inRow />
                  {!narrow && <CopyLink />}
                  {fail ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-big flow-next"
                      onClick={() => document.getElementById("dr-fail")?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" })}
                    >
                      Read the failing call
                      <Arrow />
                    </button>
                  ) : (
                    <button type="button" className="btn btn-primary btn-big flow-next" onClick={() => sample(prName)}>
                      See the pull request
                      <Arrow />
                    </button>
                  )}
                </div>
                {narrow && (
                  <div className="dr-share">
                    <CopyLink />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {!loading && (
          <div className="dr-qs">
            <nav className="dr-rail" aria-label="Questions in this report">
              <ol>
                {QUESTIONS.map((x, i) => (
                  <li key={x.id}>
                    <a
                      href={`#${x.id}`}
                      className={current === x.id ? "on" : undefined}
                      aria-current={current === x.id ? "location" : undefined}
                      onClick={(e) => jump(e, x.id)}
                    >
                      <span className="dr-rail-n">{i + 1}</span>
                      {x.label}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>

            {fail && (
              <Sheet title="The shortest failing example" className="dr-fail-sheet" id="dr-fail">
                <dl className="dr-failcall">
                  <div className="wide">
                    <dt>The call</dt>
                    <dd>
                      <code>{proof.fail.call}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Input</dt>
                    <dd>
                      <code>{proof.fail.input}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {f.id} {proof.from} said
                    </dt>
                    <dd>
                      <code>{proof.fail.oldAnswer}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>The revival says</dt>
                    <dd>
                      <code className="bad">{proof.fail.newAnswer}</code>
                    </dd>
                  </div>
                </dl>
                <p className="dr-p">
                  Recorded from <code>{proof.fail.test}</code>. {proof.fail.why} Kiro can try again with this call added to the spec, or you
                  can keep {f.id} {proof.from} for now.
                </p>
                <p className="dr-note hand-note">One call disagrees. I would not open that pull request.</p>
              </Sheet>
            )}

            <Sheet title="Did anything change?" id="dr-q-change">
              <p className="dr-p">
                {fail
                  ? `Yes. ${formatNumber(matching)} of ${formatNumber(total)} recorded calls give the same answer; one does not.`
                  : `Only what the rule allows. Every recorded call was replayed against both copies: ${formatNumber(
                      total,
                    )} of ${formatNumber(total)} match, the attack input included.`}
              </p>
              <ReplayGrid proof={proof} rows={replaySample().rows} total={total} count={count} done={done} fail={fail} />
              <dl className="dr-nums">
                <div>
                  <dt>Calls replayed</dt>
                  <dd>{formatNumber(total)}</dd>
                </div>
                <div>
                  <dt>Calls matching</dt>
                  <dd className={fail ? "bad" : ""}>{formatNumber(matching)}</dd>
                </div>
                <div>
                  <dt>Souls from</dt>
                  <dd>{proof.projects} projects</dd>
                </div>
                <div>
                  <dt>Shared calls</dt>
                  <dd>{formatNumber(proof.pileCalls)} calls</dd>
                </div>
              </dl>
            </Sheet>

            <Sheet title="What changed on purpose?" id="dr-q-purpose">
              <h3 className="dr-h3">The attack input</h3>
              <p className="dr-p">
                <code>{proof.attack.call}</code>
              </p>
              <AttackBars before={proof.attack.before} after={proof.attack.after} note={proof.attack.beforeNote} />
              <h3 className="dr-h3">The rule that allows it</h3>
              <p className="dr-rule">
                <b>{proof.rule.name}:</b> {proof.rule.line}
              </p>
              <p className="dr-small">{proof.rule.detail}</p>
            </Sheet>

            <Sheet title="Is anything slower?" id="dr-q-slow">
              <p className="dr-p">
                {proof.slow.length} recorded {proof.slow.length === 1 ? "call runs" : "calls run"} a little slower.{" "}
                {proof.slow.every((s) => s.within) ? "All within the slow-case rule." : "Not all are within the slow-case rule."}
              </p>
              <table className="dr-table">
                <thead>
                  <tr>
                    <th scope="col">Call</th>
                    <th scope="col">Before</th>
                    <th scope="col">After</th>
                  </tr>
                </thead>
                <tbody>
                  {proof.slow.map((s) => (
                    <tr key={s.call}>
                      <td>
                        <code>{s.call}</code>
                      </td>
                      <td>{s.before}</td>
                      <td>{s.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="dr-small">{proof.slowRule}</p>
            </Sheet>

            <Sheet title="What code changed?" id="dr-q-code" className="dr-fix">
              <p className="dr-p">
                One line of {f.id} changes. Your code still imports {f.id}; the override installs the revival in its place.
              </p>
              <Diff files={proof.diff} />
            </Sheet>

            <Sheet title="Which Kiro spec?" id="dr-q-spec">
              <SpecExcerpt path={proof.spec.path} lines={proof.spec.lines} />
              <h3 className="dr-h3">Audit trail</h3>
              <ol className="dr-audit">
                {proof.audit.map((a) => (
                  <li key={a.t + a.tool}>
                    <span className="t">{a.t}</span>
                    <code className="tool">{a.tool}</code>
                    <span className="what">{a.what}</span>
                  </li>
                ))}
              </ol>
              <p className="dr-small">
                {proof.audit.length} tool calls. {proof.credits} Kiro credits, on your own Kiro plan. Lich spent none.
              </p>
              <p className="dr-links">
                <a className="text-link-ink" href={base}>
                  Back to {f.id}
                </a>
              </p>
            </Sheet>

            {!fail && revival !== null && (
              <section className="dr-sheet dr-next on-paper" aria-labelledby="dr-next-h">
                <span className="dr-pin" aria-hidden="true" />
                <h2 className="dr-next-h" id="dr-next-h">
                  <code>{revival.name}</code> now protects {formatNumber(protects)} {protects === 1 ? "project" : "projects"}.
                </h2>
                <p className="dr-p">Every night its souls are replayed again, so a later fix has to pass them too.</p>
                <div className="dr-next-go">
                  <a className="btn btn-primary btn-big" href={`/afterlife/${encodeURIComponent(f.id)}`}>
                    See it in the afterlife
                    <Arrow />
                  </a>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
