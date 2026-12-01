import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { deadPackages, fixName, sheetFor } from "../../lib/api";
import type { DeadView, FixKindView, FixSheet, PackageSheet, PlanSheet, ScanView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { back, navigate, parse, repoPath } from "../../router";
import { useApp, useGuide, useScanHome } from "../../shell/app-state";
import { useFailToast, useScan } from "../../shell/data";
import { NARROW, TOUCH, useMedia, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { NotFound } from "../not-found";
import { ALIVE, doorsFor, queryWith } from "./doors";
import { Arrow } from "../../ui/icons";
import { Board, FixDialog, FixRows, KIND_LABEL, ToeTag, revivalLine, useSampleLink } from "./parts";
import type { DoorInfo, MorguePoints } from "./scene";
import { playClipboard, swingTag } from "./timeline";
import { useMorgue } from "./useMorgue";

// 3.7 Package detail and 3.8 the fix popups: the morgue. A wall of steel
// drawers in 3D; the package's drawer slides out with the body under a sheet.
// The toe tag carries the data; the three fixes are on the coroner's clipboard.

const KINDS: readonly FixKindView[] = ["remove", "replace", "revive"];
/** The drawer an empty (alive) package opens. */
const EMPTY_DRAWER = 8;
/** X's first framing, until the layout is measured. */
const FRAME_START = { fx: 0.36, fy: 0.5, boardLeft: 900, stacked: false };
const BLANK_ROWS = [1, 2, 3];
/** The tag may not sit closer than this to the edge of the room. */
const TAG_MARGIN = 24;

function asKind(value: string | null): FixKindView | null {
  return KINDS.find((k) => k === value) ?? null;
}

// The large-monitor root zoom, from --z on :root, or 1. Pointer positions are
// in screen pixels, and the scene's CSS pixels are scaled by it.
function rootZoom(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
}

export function Package({ route }: ScreenProps) {
  const pkg = route.params.pkg ?? "";
  const read = useScan(route);
  useFailToast(read);
  if (read.status === "loading") return null;
  const scan = read.status === "ready" ? read.value : null;
  if (scan === null) return <NotFound />;
  const dead = scan.dead.find((d) => d.id === pkg) ?? null;
  const body = dead ? sheetFor(scan, dead) : null;
  // A package with a pulse in this repo, or one the sample skeleton knows,
  // opens its drawer. Anything else has no drawer here.
  const known = dead !== null || ALIVE.has(pkg) || deadPackages().some((d) => d.id === pkg);
  if (!known || (dead !== null && body === null)) return <NotFound />;
  const found = dead !== null && body !== null ? { f: dead, body } : null;
  return <Drawer key={route.key} route={route} scan={scan} found={found} pkg={pkg} />;
}

type Found = { f: DeadView; body: PackageSheet };

function Drawer({ route, scan, found, pkg }: { route: ScreenProps["route"]; scan: ScanView; found: Found | null; pkg: string }) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const { toast } = useApp();
  const sample = useSampleLink();
  const heading = useScreenHeading(route.state);
  const root = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<{ fx: number; fy: number; boardLeft: number; stacked: boolean }>(FRAME_START);
  const swung = useRef(false);
  const [tip, setTip] = useState<DoorInfo | null>(null);
  const touch = useMedia(TOUCH);

  const f = found?.f ?? null;
  const body = found?.body ?? null;
  const { repo } = scan;
  const state = route.state;
  const loading = state === "loading";
  const noRevival = state === "no-revival";
  const readOnly = route.query.get("access") === "read";
  const asked = asKind(route.query.get("fix"));
  const fix = f && asked && !loading ? asked : null;
  // ?pick= comes from the result screen: the drawer opens first, the picked
  // fix is circled on the clipboard, and its button opens the popup.
  const wanted = asKind(route.query.get("pick"));
  const picked = f && wanted && !fix && !loading && state !== "opened" ? wanted : null;
  const revival = f && !noRevival ? f.revival : null;
  const plan = body ? Object.values(body.sheets).find((s): s is PlanSheet => s.kind === "plan") : undefined;
  const opened: FixKindView | null = f && plan && state === "opened" && f.advised !== "revive" ? f.advised : null;
  const patient = repo.slug;
  const resultPath = repoPath(repo.owner, repo.name);
  const base = `${resultPath}/${encodeURIComponent(pkg)}`;
  const target = body ? body.drawer : EMPTY_DRAWER;
  const others = scan.dead.filter((d) => d.id !== f?.id);

  let sheet: FixSheet | null = f && body && fix ? body.sheets[fix] : null;
  if (f && fix === "revive" && !revival) sheet = { kind: "choose" };

  useGuide(
    loading
      ? "Pulling the drawer."
      : !f
        ? "This one still has a pulse. Back to the film."
        : opened
          ? `Released to pull request #${plan?.pr.number ?? 0}.`
          : picked
            ? `Drawer ${String(target).padStart(2, "0")}. ${KIND_LABEL[picked]} is on the clipboard.`
            : "Cause of death: nobody looked.",
    loading ? "loading" : !f ? "empty" : opened ? "success" : "idle",
    "br",
  );

  // Where the scene centres: the free space left of the clipboard.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const b = boardRef.current?.getBoundingClientRect();
      const left = b ? b.left - r.left : r.width * 0.64;
      const wide = r.width / Math.max(1, window.innerHeight) > 1.2;
      // phone and tablet: the scene sits above the clipboard, not beside it
      const stacked = window.matchMedia(NARROW).matches;
      fxRef.current = stacked
        ? { fx: 0.58, fy: 0.3, boardLeft: r.width, stacked }
        : { fx: wide ? Math.max(0.28, (left * 0.5) / r.width + 0.06) : 0.5, fy: 0.37, boardLeft: left, stacked };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onFrame = useCallback((p: MorguePoints) => {
    const tag = tagRef.current;
    const svg = svgRef.current;
    const path = pathRef.current;
    const area = root.current;
    if (!tag || !svg || !path || !area) return;
    const out = p.open > 0.72;
    tag.classList.toggle("is-out", out);
    svg.classList.toggle("is-out", out);
    const tw = tag.offsetWidth;
    const th = tag.offsetHeight;
    const rect = area.getBoundingClientRect();
    const fr = fxRef.current;
    let hx: number;
    let hy: number;
    if (fr.stacked) {
      // stacked: the tag hangs below the toe, inside the scene, above the clipboard
      const sh = sceneRef.current?.offsetHeight ?? rect.height;
      hx = Math.min(rect.width - 12 - tw / 2, Math.max(12 + tw / 2, p.toe.x - tw * 0.18));
      hy = Math.min(sh - th - 12, Math.max(56, p.toe.y + 34));
    } else {
      const maxX = Math.max(TAG_MARGIN, fr.boardLeft - tw - 28);
      // the tag hangs down and to the left of the toe, clear of the drawer front
      hx = Math.min(maxX + tw / 2, Math.max(TAG_MARGIN + tw / 2, p.toe.x - 190));
      hy = Math.min(rect.height - th - 14, Math.max(70, p.toe.y + 30));
    }
    tag.style.transform = `translate3d(${(hx - tw / 2).toFixed(1)}px, ${hy.toFixed(1)}px, 0)`;
    const holeY = hy + 22;
    const midX = (p.toe.x + hx) / 2;
    // a hanging string never dips below the hole it runs into; when it runs
    // down into the hole it lies over the tag, otherwise it goes behind it
    const below = holeY > p.toe.y + 12;
    svg.classList.toggle("is-over", below);
    const sag = below ? holeY : Math.max(p.toe.y, holeY) + 26;
    path.setAttribute("d", `M${p.toe.x.toFixed(1)} ${p.toe.y.toFixed(1)} Q${midX.toFixed(1)} ${sag.toFixed(1)} ${hx.toFixed(1)} ${holeY.toFixed(1)}`);
    if (out && !swung.current) {
      swung.current = true;
      const inner = tag.querySelector(".tag");
      if (inner && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) swingTag(inner);
    }
  }, []);

  const morgue = useMorgue(
    canvasRef,
    () => ({
      mode: "drawer",
      target,
      doors: f ? doorsFor(scan) : [...doorsFor(scan), { no: EMPTY_DRAWER, name: pkg }],
      occupied: !!f,
      shut: loading,
      reduced,
      entrance: true,
      frame: () => fxRef.current,
      ...(f ? { onFrame } : {}),
    }),
    reduced,
    [loading],
  );

  // After a pick on the result screen, focus waits on the picked fix's
  // button. Stacked (phone, tablet): once the drawer is out, the circled
  // button is brought up into view, unless the visitor has scrolled already.
  const pickedAtStart = useRef(picked);
  useEffect(() => {
    const btn = pickedAtStart.current ? root.current?.querySelector<HTMLElement>(".fx.is-picked .btn") : null;
    if (!btn) return;
    btn.focus({ preventScroll: true });
    const timer = window.setTimeout(() => {
      const r = btn.getBoundingClientRect();
      if (window.scrollY > 4 || r.bottom < window.innerHeight - 90) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      btn.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    }, ms("--dur-package-scroll-wait"));
    return () => window.clearTimeout(timer);
  }, []);

  // The sheet twitches once, a few seconds after the drawer opens.
  useEffect(() => {
    if (!morgue || !f || loading || reduced) return;
    const timer = window.setTimeout(() => morgue.twitch(), ms("--dur-package-twitch-wait"));
    return () => window.clearTimeout(timer);
  }, [morgue, f, loading, reduced]);

  // The pencil writes the fixes onto the clipboard. Under reduced motion the
  // clipboard is shown as it rests.
  useLayoutEffect(() => {
    if (reduced || !root.current) return;
    const ctx = playClipboard(root.current);
    return () => ctx.revert();
  }, [reduced, loading]);

  // The labelled drawer under a client point, other than the open one, and
  // the tip that names it.
  const aim = (clientX: number, clientY: number, place: (left: number, top: number, zoom: number) => string) => {
    const scene = sceneRef.current;
    if (!morgue || !scene) return;
    const d = morgue.pick(clientX, clientY);
    const door = d && d.pkg !== f?.id ? d : null;
    morgue.setHover(door);
    setTip(door);
    const r = scene.getBoundingClientRect();
    const t = tipRef.current;
    if (t) t.style.transform = place(clientX - r.left, clientY - r.top, rootZoom());
  };

  // With touch, a tap on another labelled drawer opens it (the click that
  // follows the tap reads the drawer picked here).
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    const width = sceneRef.current?.getBoundingClientRect().width ?? 0;
    aim(e.clientX, e.clientY, (left, top, z) => `translate3d(${Math.min(left / z, width / z - 230)}px, ${top / z + 18}px, 0)`);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const r = sceneRef.current?.getBoundingClientRect();
    if (!r) return;
    morgue?.pointer((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5);
    aim(e.clientX, e.clientY, (left, top, z) => `translate3d(${left / z + 16}px, ${top / z + 14}px, 0)`);
  };

  // Popups live in the address (?fix=), so a link or the state picker can open one.
  // Opening one from the page adds a history entry, so the browser's Back
  // closes the popup instead of leaving the page; closing it goes back over
  // that entry. Always read the current address: a close can follow a navigation.
  const pushedFix = useRef(false);
  const setFix = (k: FixKindView | null) => {
    const r = parse(window.location);
    if (r.path !== route.path) return;
    // A real package with no revival has nothing to preview: the revive screen shows the Kiro prompt.
    if (k === "revive" && f && !f.sample && !f.revival) {
      navigate(`${base}/revive`);
      return;
    }
    const open = r.query.get("fix");
    if (!k && !open) return;
    if (!k && pushedFix.current) {
      pushedFix.current = false;
      back();
      return;
    }
    if (k && !open) pushedFix.current = true;
    navigate(queryWith(r, { fix: k, pick: null }), { replace: Boolean(open) || !k });
  };

  // Leave the page from inside a popup. The popup's own entry is replaced, so
  // Back from the next screen lands on this page with the popup closed, once.
  const leaveDialog = (href: string) => {
    if (pushedFix.current) {
      pushedFix.current = false;
      navigate(href, { replace: true });
      return;
    }
    navigate(queryWith(parse(window.location), { fix: null }), { replace: true });
    navigate(href);
  };

  const onOpenPr = (k: FixKindView, p: PlanSheet) => {
    const n = p.pr.number;
    toast({ text: `Pull request #${n} is open.`, action: { label: "Open on GitHub", onClick: () => sample(`Pull request #${n}`) } });
    if (k === "revive") {
      leaveDialog(`${base}/live`);
    } else {
      pushedFix.current = false;
      navigate(queryWith(parse(window.location), { fix: null, state: "opened" }), { replace: true });
    }
  };


  // The one clear way on: the advised fix, the pull request once it is open, or back to the film
  // when nothing is advised. The rows above only show each plan.
  const nextButton = f && (
    <>
      {opened ? (
        <button type="button" className="btn btn-primary btn-big flow-next" onClick={() => sample(`Pull request #${plan?.pr.number ?? 0}`)}>
          {`See pull request #${plan?.pr.number ?? 0}`}
          <Arrow />
        </button>
      ) : f.advised === null ? (
        <a className="btn btn-primary btn-big flow-next" href={resultPath}>
          Back to the film
          <Arrow />
        </a>
      ) : (
        <button type="button" className="btn btn-primary btn-big flow-next" onClick={() => f.advised && setFix(f.advised)}>
          {fixName(f.fixes[f.advised].label, f.id)}
          <Arrow />
        </button>
      )}
    </>
  );
  return (
    <main className={`morgue ${loading ? "is-loading" : ""}`} id="main" ref={root}>
      <div
        className={`mg-scene ${tip ? "is-pointing" : ""}`}
        ref={sceneRef}
        onPointerMove={onMove}
        onPointerDown={onDown}
        onPointerLeave={(e) => {
          if (e.pointerType !== "mouse") return;
          morgue?.setHover(null);
          morgue?.pointer(0, 0);
          setTip(null);
        }}
        onClick={() => {
          if (tip?.pkg) navigate(`${resultPath}/${encodeURIComponent(tip.pkg)}`);
        }}
      >
        <canvas ref={canvasRef} className="film-canvas" aria-hidden="true" />
        <div className={`mg-tip ${tip ? "on" : ""}`} ref={tipRef} aria-hidden="true">
          {tip && (
            <>
              <b>
                Drawer {String(tip.no).padStart(2, "0")} · {tip.name}
              </b>
              <span>{touch ? "Also dead. Opening it." : "Also dead. Click to open it."}</span>
            </>
          )}
        </div>
      </div>
      <p className="sr-only">
        {f
          ? `Picture of ${f.id} in drawer ${target}, one drawer for each dead package in ${patient}.`
          : `Picture of an empty drawer ${target}: ${pkg} is not dead.`}
      </p>
      {repo.sample && <SampleStamp className="mg-stamp" tilt={-5} />}

      {f && body && !loading && (
        <>
          <svg className="mg-string" aria-hidden="true" ref={svgRef}>
            <path ref={pathRef} />
          </svg>
          <ToeTag f={f} body={body} released={opened && plan ? plan.pr.number : null} tagRef={tagRef} />
        </>
      )}

      <div className="mg-board" ref={boardRef}>
        <Board label="Coroner's report">
          <StepLine step={3} links={{ 1: home.href, 2: resultPath }} />
          {loading ? (
            <>
              <header className="co-head">
                <p className="mono-label">{patient}</p>
                <h1 className="co-title" tabIndex={-1} ref={heading}>
                  Pulling the drawer.
                </h1>
              </header>
              <div className="co-blank" aria-busy="true">
                {BLANK_ROWS.map((i) => (
                  <div key={i} className="co-blank-row">
                    <span className="blank-film">
                      <span className="scanbar" />
                    </span>
                    <span className="mono-label">
                      Reading entry {i} of {BLANK_ROWS.length}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : f && body ? (
            <>
              <header className="co-head">
                <p className="mono-label">
                  {patient} · {f.direct || f.parent === null ? "direct dependency" : `via ${f.parent}`}
                  {f.dev ? " · development only" : ""}
                </p>
                <h1 className="co-title" tabIndex={-1} ref={heading} data-guide-avoid>
                  {f.id} <span className="co-ver">{f.version}</span>
                </h1>
                <p className="co-cause">
                  {body.causeShort}
                  {/[.!?]["”]?$/.test(body.causeShort) ? "" : "."} Pulse {f.pulse}.
                  {f.callSites !== null
                    ? ` ${f.callSites} ${f.callSites === 1 ? "call site" : "call sites"}.`
                    : body.sites.length === 0 && " Call sites show after Lich records the soul."}
                </p>
              </header>
              <h2 className="co-sub">Treatment</h2>
              <FixRows
                f={f}
                onPick={setFix}
                opened={opened}
                {...(plan ? { openedPr: plan.pr.number } : {})}
                onOpenedPr={() => sample(`Pull request #${plan?.pr.number ?? 0}`)}
                picked={picked}
              />
              <div className={`co-after ${revival ? "yes" : "no"}`}>
                <span className={`badge-after ${revival ? "yes" : "no"}`}>{revival ? "Revival exists" : "No revival yet"}</span>
                <p>{revivalLine(f, revival)}</p>
              </div>
              <div className="flow-nav">
                <WayBack href={resultPath} label={`Back to ${repo.name}`} inRow />
                {nextButton}
              </div>
              {others.length > 0 && (
                <p className="co-others">
                  Also dead in {patient}:{" "}
                  {others.map((d, i) => (
                    <span key={d.id}>
                      {i > 0 && ", "}
                      <a href={`${resultPath}/${encodeURIComponent(d.id)}`}>{d.id}</a>
                    </span>
                  ))}
                  .
                </p>
              )}
            </>
          ) : (
            <>
              <header className="co-head">
                <p className="mono-label">{patient}</p>
                <h1 className="co-title" tabIndex={-1} ref={heading}>
                  Empty drawer.
                </h1>
                <p className="co-cause">
                  <code>{pkg}</code> is alive. Lich found no advisory, no deprecation and no archived repository for it, so nobody is in
                  this drawer.
                </p>
              </header>
              <div className="flow-nav">
                <WayBack href={resultPath} label={`Back to ${repo.name}`} inRow />
              </div>
              {scan.dead.length > 0 && (
                <p className="co-others">
                  Dead in {patient}:{" "}
                  {scan.dead.map((d, i) => (
                    <span key={d.id}>
                      {i > 0 && ", "}
                      <a href={`${resultPath}/${encodeURIComponent(d.id)}`}>{d.id}</a>
                    </span>
                  ))}
                  .
                </p>
              )}
            </>
          )}
        </Board>
      </div>

      {f && body && (
        <FixDialog
          f={f}
          body={body}
          kind={fix}
          sheet={sheet}
          repo={patient}
          readOnly={readOnly}
          onClose={() => setFix(null)}
          onSwitch={(k) => setFix(k)}
          onOpenPr={onOpenPr}
          onChoose={(path) => leaveDialog(`${base}/revive?path=${path}`)}
        />
      )}
    </main>
  );
}
