import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, closeCiPull, promptFor } from "../../lib/api";
import { navigate, repoPath, signInHref } from "../../router";
import { useApp, useGuide, useScanHome } from "../../shell/app-state";
import { NARROW, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { FailNote } from "../../shell/FailNote";
import { useRevivePull } from "../../shell/use-pull";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow, ExtIcon } from "../../ui/icons";
import { NotFound } from "../not-found";
import { doorsFor, queryWith } from "../package/doors";
import { Board, CopyBox, useSampleLink } from "../package/parts";
import { useMorgue } from "../package/useMorgue";
import {
  CREDIT_LINE,
  REVIVAL_CHECK_LINE,
  REVIVAL_PULL_LINE,
  WAYS,
  liveHref,
  noRevivalLine,
  openedLine,
  pullNumberFrom,
  type Way,
} from "./order";
import { planOf, usePatient, useSlabFrame, type Patient } from "./shared";
import { playBoard } from "./timeline";
import powersPanel from "../../assets/kiro-powers-panel.webp";
import "./revive.css";

// 3.9 The revival order: the body on the slab and the one order form, in three states from the
// data. A revival exists: one pull request with the override. No revival yet: Kiro writes the
// fix, on the visitor's laptop or in their CI.

const KIRO_HOME = "https://kiro.dev/";
// Kiro imports a Power from a folder of a public repo.
const POWER_URL = "https://github.com/Pratham2994/lich/tree/main/packages/lich-power";
const SECRET_NAME = "KIRO_API_KEY";

export function Revive({ route }: ScreenProps) {
  const read = usePatient(route);
  if (read.status === "loading") return null;
  const patient = read.status === "ready" ? read.value : null;
  if (patient === null) return <NotFound />;
  return <Slab key={route.key} route={route} patient={patient} />;
}

function Slab({ route, patient }: { route: ScreenProps["route"]; patient: Patient }) {
  const home = useScanHome();
  const { scan, f, body } = patient;
  const reduced = useReducedMotion();
  const { toast, session } = useApp();
  const sample = useSampleLink();
  const heading = useScreenHeading();
  const root = useRef<HTMLElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const fxRef = useSlabFrame(root, boardRef);
  const revived = f.revival !== null;
  const way: Way = route.query.get("path") === "ci" ? "ci" : "laptop";
  const { repo } = scan;
  const slug = repo.slug;
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(f.id)}`;
  const prNumber = planOf(body)?.pr.number ?? 0;
  // Only a real repo, signed in, gets a pull request from Lich.
  const live = !scan.sample && session.signedIn;

  // Bottom left beside the slab on a desktop. On a small screen the paper is
  // below the scene, so the guide takes the same corner as every other room.
  const corner = useMedia(NARROW) ? "br" : "bl";
  useGuide(revived ? "A fix is ready. One pull request." : "Two ways to wake it. Both use Kiro.", "idle", corner);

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

  // The pull request Lich opens: the override of the revival, or the one that adds lich-revive.yml.
  // Each is held per package, so the package screen's Revive popup shows the same one.
  const revival = useRevivePull(repo.owner, repo.name, f.id);
  const ci = useRevivePull(repo.owner, repo.name, f.id, "ci");
  const { pull, sending, failure, open: openPull } = revived ? revival : ci;
  // The CI way only works with a paid Kiro key in the repo's secrets, and Lich cannot read
  // secrets, so the visitor confirms it before the pull request opens.
  const [haveKey, setHaveKey] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeFailure, setCloseFailure] = useState<string | null>(null);
  const secretsHref = `https://github.com/${repo.owner}/${repo.name}/settings/secrets/actions/new`;

  // The laptop way ends with the pull request Kiro opened: its link leads to the live check.
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const watchPasted = (e: FormEvent) => {
    e.preventDefault();
    const n = pullNumberFrom(link, repo.owner, repo.name);
    if (n === null) {
      setLinkError(`That is not a pull request in ${slug}. Paste its address from GitHub, such as https://github.com/${slug}/pull/12.`);
      linkRef.current?.focus();
      return;
    }
    navigate(liveHref(base, n));
  };

  const copyPrompt = () => {
    navigator.clipboard.writeText(promptFor(f)).then(
      () => toast({ text: "Prompt copied. Paste it into Kiro with the Lich Power added." }),
      () => toast({ text: "Copying was blocked. Select the prompt in step 4 and copy it." }),
    );
  };

  // The undo for a pull request opened by mistake. Both ways open it on the same lich/ branch.
  const closePull = () => {
    if (closing) return;
    setClosing(true);
    setCloseFailure(null);
    closeCiPull(repo.owner, repo.name, f.id, revived ? undefined : "ci").then(
      (n) => {
        setClosing(false);
        setHaveKey(false);
        toast({ text: n === null ? "That pull request was already closed." : `Pull request #${n} is closed. Nothing else changed.` });
      },
      (e: unknown) => {
        setClosing(false);
        setCloseFailure(e instanceof ApiError ? `${e.error} ${e.nextStep}` : "The pull request did not close. Close it on GitHub instead.");
      },
    );
  };

  // The sample opens no pull request: it says so and runs the recorded check.
  const openSamplePr = () => {
    toast({
      text: `Pull request #${prNumber} is open.`,
      action: { label: "Open on GitHub", onClick: () => sample(`Pull request #${prNumber}`) },
    });
    navigate(revived ? `${base}/live` : `${base}/live?via=ci`);
  };

  const closeBlock = (hint: string) => (
    <>
      <p className="rv-hint">{hint}</p>
      <div className="rv-open-actions">
        <button type="button" className="btn btn-ghost btn-small" onClick={closePull} disabled={closing} aria-busy={closing}>
          {closing ? "Closing the pull request" : "Close this pull request"}
        </button>
        {!revived && (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => pick("laptop")}>
            Use my laptop instead
          </button>
        )}
      </div>
      {closeFailure && <FailNote failure={{ text: closeFailure, signIn: false }} />}
    </>
  );

  const opened = pull && (
    <div className="rv-open" role="status">
      <p className="co-cause">
        {openedLine(pull, slug)} {revived && REVIVAL_CHECK_LINE}{" "}
        <a className="text-link-ink" href={pull.url} target="_blank" rel="noreferrer">
          Open it on GitHub
        </a>
      </p>
      {closeBlock(
        revived
          ? `Opened it by mistake? Close it here. Nothing else in ${slug} changes.`
          : `If its check stops with “Add a repository secret”, add ${SECRET_NAME} and re-run the check on GitHub. Opened it by mistake, or no paid plan? Close it here and use your laptop. Nothing else in ${slug} changes.`,
      )}
    </div>
  );

  // What the revival's pull request holds, from the same sheet the package screen's popup shows.
  const order = body.sheets.revive;

  const revivalPanel = (
    <div className="rv-panel">
      {pull ? (
        opened
      ) : (
        <>
          {order.kind === "plan" && order.contains && (
            <ol className="rv-steps">
              {order.contains.map((c) => (
                <li key={c.label}>
                  <code>{c.label}</code> {c.detail}
                </li>
              ))}
            </ol>
          )}
          {order.kind === "redirect" && order.why.length > 0 && (
            <ul className="rv-facts">
              {order.why.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          <p className="rv-hint">
            {REVIVAL_PULL_LINE} Nothing in your repo changes until you merge it.
            {order.kind === "plan" && (
              <>
                {" "}
                <a className="text-link-ink" href={`${base}?fix=revive`}>
                  See the full plan and the diff
                </a>
              </>
            )}
          </p>
        </>
      )}
      {failure && !pull && <FailNote failure={failure} />}
    </div>
  );

  const laptopPanel = (
    <div className="rv-panel" role="tabpanel" id="panel-laptop" aria-labelledby="tab-laptop">
      <ol className="rv-steps">
        <li>
          Install Kiro, the AI code editor from AWS, and sign in. The free plan is enough.{" "}
          <a className="text-link-ink" href={KIRO_HOME} target="_blank" rel="noreferrer">
            Get Kiro
            <ExtIcon />
          </a>
        </li>
        <li>
          Get <code>{slug}</code> on your laptop and make sure its tests pass: Lich checks the fix against the calls they make. Use a copy you
          can push to (your own repo, or a fork), so Kiro can open the pull request. <b>Install both Node 22 and Node 24</b> (with nvm, fnm or Volta, for
          example): Lich checks the fix on both, and Kiro stops if one is missing.
          <CopyBox text={`git clone https://github.com/${slug}.git\ncd ${repo.name}\nnpm install\nnpm test`} label="Commands that get the project" />
        </li>
        <li>
          Open the project folder itself in Kiro, the one that holds <code>package.json</code> (File, then Open Folder). A parent folder
          does not work: Kiro reads Lich&rsquo;s hooks only from the folder it has open. If the bar at the bottom says <b>Restricted Mode</b>, click it, trust the folder,
          then reload the window (Command Palette, then Developer: Reload Window). Kiro runs Lich&rsquo;s safety hooks only in a trusted
          folder, and asks you to approve every step until you trust it.
        </li>
        <li>
          Add the Lich Power, which teaches Kiro these steps. In the left bar, click the ghost with a gear (<b>Kiro Settings</b>). Under{" "}
          <b>Powers</b>, click <b>Add Custom Power</b>, then Import power from a repository URL, paste this and install it:
          <CopyBox text={POWER_URL} label="Lich Power address" />
          <figure className="rv-shot">
            <img
              src={powersPanel}
              width={400}
              height={545}
              loading="lazy"
              alt="Kiro's left bar with the ghost-and-gear icon selected, and the Kiro Settings panel open at Powers, showing Add Custom Power."
            />
          </figure>
          Lich then shows under Installed. Skip its Try it out button: Kiro made it for older Powers, and it stops at once for this one.
          The prompt below starts the revive.
        </li>
        <li>
          Open a chat in Kiro. In the menu at the bottom right of the chat box, pick <b>Approve for me</b> (older Kiro versions call it{" "}
          <b>Autopilot</b>), so Kiro runs each step without asking first. When Kiro still asks to approve a Lich tool, press{" "}
          <b>Always allow</b>. The default model works. If Kiro says the selected model cannot continue, pick another model in the same row
          and type <code>continue</code>.
        </li>
        <li>
          Ask Kiro to revive the package. Type this:
          <CopyBox text={promptFor(f)} label="Prompt for Kiro" />
        </li>
        <li>
          Kiro sets up Lich, records the calls your tests make, looks up the advisory, writes the smallest fix and checks it until the
          answer is <code>Verdict: pass</code>. Then it puts the fix in your project and opens a pull request: a proposed change on GitHub.
          Nothing changes until you merge it.
        </li>
        {!scan.sample && (
          <li>
            <label htmlFor="rv-pr-link">Paste your pull request link. Lich follows its check here.</label>
            <form id="rv-pr" className="rv-paste" onSubmit={watchPasted} noValidate>
              <input
                id="rv-pr-link"
                ref={linkRef}
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder={`https://github.com/${slug}/pull/12`}
                aria-invalid={linkError !== null}
                aria-describedby={linkError ? "rv-pr-error" : undefined}
                value={link}
                onChange={(e) => {
                  setLink(e.target.value);
                  if (linkError) setLinkError(null);
                }}
              />
            </form>
            {linkError && (
              <p className="rv-paste-error" id="rv-pr-error" role="alert">
                {linkError}
              </p>
            )}
          </li>
        )}
      </ol>
    </div>
  );

  const ciPanel = (
    <div className="rv-panel" role="tabpanel" id="panel-ci" aria-labelledby="tab-ci">
      <ol className="rv-steps">
        <li>In Kiro, open Settings, then API keys, and make a key. It needs the paid plan.</li>
        <li>
          On GitHub, open <code>{slug}</code>, then Settings, Secrets and variables, Actions, and add a repository secret with this name:
          <CopyBox text={SECRET_NAME} label="Secret name" />
          {!scan.sample && (
            <a className="text-link-ink" href={secretsHref} target="_blank" rel="noreferrer">
              Open the secrets page of {slug}
              <ExtIcon />
            </a>
          )}
        </li>
        <li>
          Lich opens a pull request that adds <code>.github/workflows/lich-revive.yml</code>. It records your tests&rsquo; calls, Kiro writes
          the fix, Lich checks it against those calls, and the checked fix is pushed to the same pull request.
        </li>
      </ol>
      {pull
        ? opened
        : live && (
            <div className="rv-confirm">
              <label className="rv-check">
                <input type="checkbox" checked={haveKey} onChange={(e) => setHaveKey(e.target.checked)} />I added {SECRET_NAME} to {slug}
              </label>
              <p className="rv-hint">
                No paid Kiro plan?{" "}
                <button type="button" className="text-link-ink rv-switch" onClick={() => pick("laptop")}>
                  Use Kiro on your laptop
                </button>
                . It is free.
              </p>
            </div>
          )}
      {failure && !pull && <FailNote failure={failure} />}
    </div>
  );

  // The one next action at the foot of the order.
  const openButton = (
    <button
      type="button"
      className="btn btn-primary btn-big flow-next"
      onClick={openPull}
      disabled={sending || (!revived && !haveKey)}
      aria-busy={sending}
      title={revived || haveKey ? undefined : `Tick "I added ${SECRET_NAME}" first`}
    >
      {sending ? "Opening the pull request" : failure && !failure.signIn ? "Try again" : "Open the pull request"}
      <Arrow />
    </button>
  );
  const signIn = (
    <a className="btn btn-primary btn-big flow-next" href={signInHref()}>
      Sign in to open it
      <Arrow />
    </a>
  );
  const watch = (href: string) => (
    <a className="btn btn-primary btn-big flow-next" href={href}>
      Watch the check
      <Arrow />
    </a>
  );
  const next = scan.sample ? (
    revived || way === "ci" ? (
      <button type="button" className="btn btn-primary btn-big flow-next" onClick={openSamplePr}>
        Open the pull request
        <Arrow />
      </button>
    ) : (
      watch(`${base}/live`)
    )
  ) : revived || way === "ci" ? (
    pull ? (
      watch(liveHref(base, pull.number))
    ) : live ? (
      openButton
    ) : (
      signIn
    )
  ) : link.trim() !== "" ? (
    // A pasted link turns the next action into following that pull request.
    <button type="submit" form="rv-pr" className="btn btn-primary btn-big flow-next">
      Watch the check
      <Arrow />
    </button>
  ) : (
    // Until then the laptop way goes on in Kiro, so the next action is the prompt to paste there.
    <button type="button" className="btn btn-primary btn-big flow-next" onClick={copyPrompt}>
      Copy the prompt for Kiro
      <Arrow />
    </button>
  );

  return (
    <main className="morgue slab" id="main" ref={root}>
      <div className="mg-scene">
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
      </div>
      <p className="sr-only">{`The morgue. ${f.id} lies under a sheet on the steel slab in front of the drawers.`}</p>
      {scan.sample && <SampleStamp className="mg-stamp" tilt={-5} />}

      <div className="mg-board mg-board-wide" ref={boardRef}>
        <Board label="Revival order">
          <StepLine step={3} links={{ 1: home.href, 2: resultPath }} />
          <header className="co-head">
            <p className="mono-label">{`Revival order · ${slug} · ${f.id} ${f.version}`}</p>
            <h1 className="co-title co-title-s" tabIndex={-1} ref={heading}>
              {revived ? "A revival exists." : "No revival yet."}
            </h1>
            <p className="co-cause">{revived ? (order.kind === "choose" ? REVIVAL_PULL_LINE : order.line) : noRevivalLine(f.id)}</p>
            {f.advised !== "revive" && f.fixes.revive.detail && <p className="co-warn">{f.fixes.revive.detail}</p>}
          </header>

          {revived ? (
            revivalPanel
          ) : (
            <>
              <div className="rv-tabs" role="tablist" aria-label="Where Kiro runs">
                {WAYS.map((t) => (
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
              {way === "laptop" ? laptopPanel : ciPanel}
            </>
          )}

          <div className="flow-nav">
            <WayBack href={base} label={`Back to ${f.id}`} inRow />
            {next}
          </div>
          {!revived && <p className="rv-credit">{CREDIT_LINE}</p>}
        </Board>
      </div>
    </main>
  );
}
