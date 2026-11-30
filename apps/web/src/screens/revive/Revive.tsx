import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ApiError, openRevivePull, promptFor, type RevivePull } from "../../lib/api";
import { navigate, repoPath } from "../../router";
import { useApp, useGuide } from "../../shell/app-state";
import { NARROW, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow, ExtIcon } from "../../ui/icons";
import { NotFound } from "../not-found";
import { doorsFor, queryWith } from "../package/doors";
import { Board, CopyBox, useSampleLink } from "../package/parts";
import { useMorgue } from "../package/useMorgue";
import { planOf, usePatient, useSlabFrame, type Patient } from "./shared";
import { playBoard } from "./timeline";
import "./revive.css";

// 3.9 No revival yet: the body on the slab and two ways to revive it with Kiro.

type Way = "laptop" | "ci";

const TABS: readonly { id: Way; title: string; plan: string }[] = [
  { id: "laptop", title: "Kiro on your laptop", plan: "Free Kiro plan" },
  { id: "ci", title: "Kiro in your CI", plan: "Paid Kiro plan" },
];

const KIRO_HOME = "https://kiro.dev/";
const KIRO_POWERS = "https://kiro.dev/powers/";
const SECRET_NAME = "KIRO_API_KEY";

export function Revive({ route }: ScreenProps) {
  const read = usePatient(route);
  const patient = read.status === "ready" ? read.value : null;
  // A package that already has a revival is not "no revival yet". Its Revive
  // is the plan popup on the package screen, so this address sends it there.
  const revived = patient?.f.revival != null;
  const popup = patient
    ? `${repoPath(patient.scan.repo.owner, patient.scan.repo.name)}/${encodeURIComponent(patient.f.id)}?fix=revive`
    : "";
  useEffect(() => {
    if (revived) navigate(popup, { replace: true });
  }, [revived, popup]);
  if (read.status === "loading" || revived) return null;
  if (patient === null) return <NotFound />;
  return <Slab key={route.key} route={route} patient={patient} />;
}

function Slab({ route, patient }: { route: ScreenProps["route"]; patient: Patient }) {
  const { scan, f, body } = patient;
  const reduced = useReducedMotion();
  const { toast, session } = useApp();
  const sample = useSampleLink();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useSlabFrame(root, boardRef);
  const way: Way = route.query.get("path") === "ci" ? "ci" : "laptop";
  const { repo } = scan;
  const slug = repo.slug;
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(f.id)}`;
  const prNumber = planOf(body)?.pr.number ?? 0;

  // Bottom left beside the slab on a desktop. On a small screen the paper is
  // below the scene, so the guide takes the same corner as every other room.
  const corner = useMedia(NARROW) ? "br" : "bl";
  useGuide("Two ways to wake it. Both use Kiro.", "idle", corner);

  useMorgue(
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

  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playBoard(root.current);
    return () => ctx.revert();
  }, [reduced]);

  // The way is kept in the address, in this history entry, so Back leaves the screen.
  const pick = (id: Way) => navigate(queryWith(route, { path: id === "laptop" ? null : id }), { replace: true });

  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next: Way = way === "laptop" ? "ci" : "laptop";
    pick(next);
    requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus());
  };

  // A real repo, signed in: Lich opens the pull request that adds lich-revive.yml.
  const [pull, setPull] = useState<RevivePull | null>(null);
  const [sending, setSending] = useState(false);
  const openCiPull = () => {
    setSending(true);
    openRevivePull(repo.owner, repo.name, f.id, "ci").then(
      (p) => {
        setPull(p);
        setSending(false);
      },
      (e: unknown) => {
        setSending(false);
        toast({ text: e instanceof ApiError ? `${e.error} ${e.nextStep}` : "That did not work. Nothing changed. Try again." });
      },
    );
  };

  const openPr = () => {
    toast({
      text: `Pull request #${prNumber} is open.`,
      action: { label: "Open on GitHub", onClick: () => sample(`Pull request #${prNumber}`) },
    });
    navigate(`${base}/live?via=ci`);
  };

  return (
    <main className="morgue slab" id="main" ref={root}>
      <div className="mg-scene">
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      </div>
      <p className="sr-only">{`The morgue. ${f.id} lies under a sheet on the steel slab in front of the drawers.`}</p>
      {scan.sample && <SampleStamp className="mg-stamp" tilt={-5} />}

      <div className="mg-board mg-board-wide" ref={boardRef}>
        <Board label="Revival order">
          <StepLine step={3} links={{ 1: "/repos", 2: resultPath }} />
          <header className="co-head">
            <p className="mono-label">{`Revival order · ${slug} · ${f.id} ${f.version}`}</p>
            <h1 className="co-title co-title-s" tabIndex={-1} ref={heading}>
              No revival yet.
            </h1>
            <p className="co-cause">
              {`Nobody has revived ${f.id} yet. Kiro writes the fix in your project and proves it against your own tests. Pick where it runs.`}
            </p>
            {f.advised !== "revive" && f.fixes.revive.detail && <p className="co-warn">{f.fixes.revive.detail}</p>}
          </header>

          <div className="rv-tabs" role="tablist" aria-label="Where Kiro runs">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={way === t.id}
                aria-controls={`panel-${t.id}`}
                tabIndex={way === t.id ? 0 : -1}
                className={`rv-tab ${way === t.id ? "on" : ""}`}
                onClick={() => pick(t.id)}
                onKeyDown={onTabKey}
              >
                <span className="rv-tab-title">{t.title}</span>
                <span className="rv-tab-plan">{t.plan}</span>
              </button>
            ))}
          </div>

          {way === "laptop" ? (
            <div className="rv-panel" role="tabpanel" id="panel-laptop" aria-labelledby="tab-laptop">
              <ol className="rv-steps">
                <li>
                  Install Kiro and the Lich Power.{" "}
                  <a className="text-link-ink" href={KIRO_HOME} target="_blank" rel="noreferrer">
                    Get Kiro
                    <ExtIcon />
                  </a>{" "}
                  <a className="text-link-ink" href={KIRO_POWERS} target="_blank" rel="noreferrer">
                    Lich Power
                    <ExtIcon />
                  </a>
                </li>
                <li>
                  Open <code>{slug}</code> in Kiro.
                </li>
                <li>
                  Ask Kiro to revive the package. Type this:
                  <CopyBox text={promptFor(f)} label="Prompt for Kiro" />
                </li>
                <li>Kiro records the soul, writes the smallest fix and opens the pull request. Then follow the check.</li>
              </ol>
            </div>
          ) : (
            <div className="rv-panel" role="tabpanel" id="panel-ci" aria-labelledby="tab-ci">
              <ol className="rv-steps">
                <li>In Kiro, open Settings, then API keys, and make a key. It needs the paid plan.</li>
                <li>
                  On GitHub, open <code>{slug}</code>, then Settings, Secrets and variables, Actions, and add a repository secret with this
                  name:
                  <CopyBox text={SECRET_NAME} label="Secret name" />
                </li>
                <li>
                  Lich opens a pull request that adds <code>.github/workflows/lich-revive.yml</code>. It records your tests&rsquo; calls, Kiro
                  writes the fix, Lich checks it against those calls, and the checked fix is pushed to the same pull request.
                </li>
              </ol>
              {pull && (
                <p className="co-cause" role="status">
                  {pull.created ? `Pull request #${pull.number} is open.` : `Pull request #${pull.number} was already open.`}{" "}
                  <a className="text-link-ink" href={pull.url} target="_blank" rel="noreferrer">
                    Open it on GitHub
                  </a>
                </p>
              )}
            </div>
          )}

          <div className="flow-nav">
            <WayBack href={base} label={`Back to ${f.id}`} inRow />
            {!scan.sample ? (
              way === "ci" && pull ? (
                <a className="btn btn-primary btn-big flow-next" href={`${pull.url}/checks`} target="_blank" rel="noreferrer">
                  Watch the check
                  <ExtIcon />
                </a>
              ) : way === "ci" ? (
                session.signedIn ? (
                  <button type="button" className="btn btn-primary btn-big flow-next" onClick={openCiPull} disabled={sending}>
                    {sending ? "Opening the pull request" : "Open the pull request"}
                    <Arrow />
                  </button>
                ) : (
                  <a className="btn btn-primary btn-big flow-next" href="/sign-in">
                    Sign in to open it
                    <Arrow />
                  </a>
                )
              ) : null
            ) : way === "laptop" ? (
              <a className="btn btn-primary btn-big flow-next" href={`${base}/live`}>
                Watch the check
                <Arrow />
              </a>
            ) : (
              <button type="button" className="btn btn-primary btn-big flow-next" onClick={openPr}>
                Open the pull request
                <Arrow />
              </button>
            )}
          </div>
          <p className="rv-credit">Lich never spends its own credits on your fix.</p>
        </Board>
      </div>
    </main>
  );
}
