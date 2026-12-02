import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { placeDead } from "../../film/place";
import { useFilm } from "../../film/useFilm";
import type { Frame } from "../../film/view";
import { deadPackages, evictScan, scanFor, scanKey } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { DeadView, ScanView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { navigate, repoPath } from "../../router";
import { useApp, useGuide, useScanHome } from "../../shell/app-state";
import { PHONE, TOUCH, useAsync, useMedia, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import type { ScreenProps } from "../../shell/lazy";
import { StepLine } from "../../shell/StepLine";
import { WayBack } from "../../shell/WayBack";
import { Arrow } from "../../ui/icons";
import { PencilCircle } from "../../ui/Pencil";
import { NotFound } from "../not-found";
import { emptyScan, failureOf, ScanFailed } from "../scanning/ScanFailed";
import { useScanLeft } from "../scanning/useScanLeft";
import { Entry } from "./Entry";
import { Lightbox } from "./Lightbox";
import {
  FIX_GROUPS,
  fixOf,
  groupsOf,
  matches,
  NO_FILTER,
  reportOrder,
  SORTS,
  startReason,
  TIERS,
  type Filter,
  type FixGroup,
  type Scope,
  type SortKey,
} from "./order";
import { UpdateAll, updatesOf } from "./UpdateAll";
import { closeFilm, openFilm, playArrival } from "./timeline";
import "./result.css";

const COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

// The url-regex revival in the tour: the one place a checked revival can be seen, stamped as sample data.
const EXAMPLE_PROOF = "/repo/acme/linkboard/url-regex/proof";

// Only a package that goes away takes the packages under it along. A revival keeps them.
const BREAKING: ReadonlySet<DeadView["step"]> = new Set(["replace", "remove"]);

// A short report reads at a glance; sorting and filtering earn their row from this many findings.
const TOOLS_FROM = 6;

// The ring around the letter in the line that says where to start.
const START_RING = { rx: 17, ry: 15, stroke: 2.6 };

// One change that clears several findings: replacing a package also clears the findings
// it pulls in, and one parent update can clear several of its children.
type PlanItem = { label: string; clears: string[] };

function planOf(list: readonly DeadView[]): PlanItem[] {
  const items: PlanItem[] = [];
  const taken = new Set<string>();
  for (const d of list) {
    if (!BREAKING.has(d.step)) continue;
    const under = list.filter((o) => o.id !== d.id && o.path.includes(d.id)).map((o) => o.id);
    if (under.length === 0) continue;
    items.push({ label: `${d.stepLabel} (${d.id})`, clears: [d.id, ...under] });
    for (const id of [d.id, ...under]) taken.add(id);
  }
  const byCommand = new Map<string, DeadView[]>();
  for (const d of list) {
    if (taken.has(d.id) || d.step !== "update-parent" || d.command === null) continue;
    byCommand.set(d.command, [...(byCommand.get(d.command) ?? []), d]);
  }
  for (const group of byCommand.values()) {
    const head = group[0];
    if (head && group.length > 1) items.push({ label: head.stepLabel, clears: group.map((d) => d.id) });
  }
  return items.sort((a, b) => b.clears.length - a.clears.length);
}

// 3.6 Scan result: the lightbox board. The film on the left, slowly turning
// with each fracture circled and lettered; the radiologist's report clipped
// beside it on the right, one row per finding. The two work as one: a row in
// focus lights its bone, and a click on a bone finds its row.

// X's framing: a tall film gives the Skeleton a little more width.
const TALL = 0.9;
const FRAME_TALL: Frame = { cx: 0.5, cy: 0.5, h: 0.88, wMax: 0.9 };
const FRAME_WIDE: Frame = { cx: 0.5, cy: 0.51, h: 0.9, wMax: 0.86 };
const TURN = { base: -0.06, amp: 0.38, speed: 0.16 };
// The dark film while it develops, as X sets it, drawn for a few frames so a
// still view shows the change.
const DEVELOPING_EXPOSE = 0.05;
const DEVELOPING_FRAMES = 4;
const BLANK_ENTRIES = 3;

export function Result({ route }: ScreenProps) {
  const owner = route.params.owner ?? "";
  const name = route.params.name ?? "";
  const result = useAsync(scanKey(owner, name), () => scanFor(owner, name));
  const scan = result.status === "ready" ? result.value : null;
  const failed = scan !== null && scan.repo.failed !== null;
  useScanLeft(owner, name, result.status === "loading");

  // A repo whose last scan failed has no film to show, so its Scanning_Screen
  // takes this entry's place. Back then skips this address, so it cannot send
  // the visitor here and straight on again.
  useEffect(() => {
    if (failed) navigate(`${repoPath(owner, name)}/scanning`, { replace: true });
  }, [failed, owner, name]);

  if (result.status === "error") {
    const failure = failureOf(null, null, result.error) ?? "error";
    return (
      <ScanFailed
        key={`${route.key}:${failure}`}
        scan={emptyScan(owner, name)}
        failure={failure}
        error={result.error}
      />
    );
  }
  if (result.status === "ready" && result.value === null) return <NotFound />;
  if (failed) return null;
  // While the scan loads, the board shows its own loading state.
  const loading = result.status === "loading" || route.state === "loading";
  return <Board key={route.key} scan={scan ?? emptyScan(owner, name)} loading={loading} />;
}

/** The film's panel and the strip it is pinned in on a phone. */
function filmParts(root: HTMLElement | null): { panel: HTMLElement | null; strip: HTMLElement | null } {
  return {
    panel: root?.querySelector<HTMLElement>(".rs-panel") ?? null,
    strip: root?.querySelector<HTMLElement>(".rs-film-col") ?? null,
  };
}

function Board({ scan, loading }: { scan: ScanView; loading: boolean }) {
  const home = useScanHome();
  const { toast } = useApp();
  const reduced = useReducedMotion();
  const touch = useMedia(TOUCH);
  const phone = useMedia(PHONE);
  const heading = useScreenHeading(loading);
  const wait = useWait(loading);
  const root = useRef<HTMLElement>(null);
  const reportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marks = useRef(new Map<string, HTMLDivElement>());
  const [active, setActive] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [sort, setSort] = useState<SortKey>("tier");
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [found, setFound] = useState<string | null>(null);
  const [filmOpen, setFilmOpenNow] = useState(false);

  const { repo, dead: all } = scan;
  const incomplete = scan.facts?.incomplete === true;
  const unavailable = scan.facts?.silent.filter((source) => source !== "GitHub") ?? [];
  const notChecked = scan.facts?.notChecked ?? 0;
  // Fine packages sit in their own folded group and never count as fractures.
  const dead = all.filter((d) => d.tier !== "fine");
  // The report's own order, which the rings on the film follow too.
  const ordered = reportOrder(dead);
  const n = dead.length;
  const first = ordered[0];
  const deadIds = dead.map((d) => d.id);
  const plan = planOf(dead);
  const updates = updatesOf(dead);
  const gone = all.filter((d) => d.tier === "dead");
  const updateAll = updates.length > 1 && <UpdateAll owner={repo.owner} name={repo.name} list={updates} all={dead} />;
  const tierCount = (t: DeadView["tier"]) => all.filter((d) => d.tier === t).length;
  const resultPath = repoPath(repo.owner, repo.name);
  const packagePath = useCallback((id: string) => `${resultPath}/${encodeURIComponent(id)}`, [resultPath]);
  const groups = groupsOf(all, sort, filter);
  const shownCount = groups.reduce((sum, g) => sum + g.rows.length, 0);
  const filtered = filter.scope !== "all" || filter.fix !== "all";

  // The count in words up to ten, as X writes it, and in digits above that.
  const count = n <= 10 ? COUNT_WORDS[n] ?? formatNumber(n) : formatNumber(n);
  useGuide(
    loading
      ? wait === "long" && repo.packages > 0
        ? `Reading ${formatNumber(repo.packages)} packages.`
        : "Developing the film."
      : incomplete
        ? null
        : first === undefined
          ? "Clean film. Nothing to set."
          : `${formatNumber(repo.packages)} bones. ${count} broken. Start with ${first.letter}.`,
    loading ? "loading" : first === undefined && !incomplete ? "success" : "idle",
    "bl",
  );

  const view = useFilm(
    canvasRef,
    () => ({
      mode: "full",
      reduced,
      frame: (w, h) => (w / h < TALL ? FRAME_TALL : FRAME_WIDE),
      turn: TURN,
      autoScan: true,
      pose: {
        // Only this repo's dead packages show as broken.
        plain: n === 0 ? true : deadPackages().map((d) => d.id).filter((id) => !deadIds.includes(id)),
      },
      onFrame: (points, w) => {
        // The skull marks the skeleton's middle: a ring left of it writes its
        // letter on the left, one right of it on the right, so letters on
        // either side of the spine never meet.
        const middle = points["skull"]?.x ?? w / 2;
        for (const [id, el] of marks.current) {
          const p = points[id];
          if (!p) continue;
          el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
          const side = p.x < middle ? "l" : "r";
          if (el.dataset["side"] !== side) el.dataset["side"] = side;
        }
      },
    }),
    // A fresh view for each state, so leaving the loading state starts from
    // a full exposure.
    [reduced, loading],
  );

  // Each finding goes on a bone of its kind, so every one has its ring on the film, real scans too.
  const placedFor = deadIds.join(",");
  useLayoutEffect(() => {
    if (!view || loading) return;
    if (placeDead(dead)) view.invalidate();
    // Placed again only when the film or the list of findings changes.
  }, [view, loading, placedFor]);

  // The bone under the pointer, or the row in focus, lights on the film.
  useEffect(() => {
    if (!view) return;
    view.pose.hover = active;
    view.invalidate();
  }, [active, view]);

  // While developing, the film stays almost unexposed and only its own scan
  // passes run. Under reduced motion the board is shown as it rests, with no
  // arrival.
  useLayoutEffect(() => {
    if (!view || !root.current) return;
    if (loading) {
      view.state.expose = DEVELOPING_EXPOSE;
      view.state.scanAuto = !reduced;
      view.invalidate(DEVELOPING_FRAMES);
      return;
    }
    if (reduced) return;
    const ctx = playArrival(root.current, view);
    return () => ctx.revert();
  }, [view, reduced, loading]);

  const markRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) marks.current.set(id, el);
    else marks.current.delete(id);
  }, []);

  // A row under the pointer or in focus gives its ring a small knock and redraws it, so the eye
  // finds the bone. It is a data attribute, not a class, because React rewrites the mark's class
  // as the row lights; it comes off and back on, so the next entry starts the motion again.
  const knock = useCallback(
    (id: string) => {
      const el = marks.current.get(id);
      if (!el || reduced) return;
      delete el.dataset["knock"];
      void el.offsetWidth;
      el.dataset["knock"] = "";
    },
    [reduced],
  );
  const onEnter = useCallback(
    (id: string) => {
      setActive(id);
      knock(id);
    },
    [knock],
  );
  const onLeave = useCallback(() => setActive(null), []);
  const onToggle = useCallback((id: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  // A click on a ringed bone brings its row into view. A filter that hides it is cleared first.
  const onPick = useCallback(
    (id: string) => {
      const d = all.find((x) => x.id === id);
      if (!d) return;
      if (!matches(d, filter)) setFilter(NO_FILTER);
      setFound(id);
    },
    [all, filter],
  );
  useEffect(() => {
    if (found === null) return;
    const row = reportRef.current?.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(found)}"]`);
    if (row) {
      row.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
      row.querySelector<HTMLElement>("[data-row-link]")?.focus({ preventScroll: true });
    }
    const t = window.setTimeout(() => setFound(null), ms("--dur-result-found"));
    return () => window.clearTimeout(t);
  }, [found, filter, reduced]);

  // Up and Down step through the rows, A, B, C, as they show.
  const onReportKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target as HTMLElement;
    if (target.closest("select")) return;
    const rows = [...(reportRef.current?.querySelectorAll<HTMLElement>(".row") ?? [])].filter(
      (el) => el.offsetParent !== null,
    );
    if (rows.length === 0) return;
    const at = rows.findIndex((el) => el.contains(target));
    const next = at === -1 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    const link = rows[next]?.querySelector<HTMLElement>("[data-row-link]");
    if (!link) return;
    e.preventDefault();
    link.focus({ preventScroll: true });
    rows[next]?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  };

  // Phone: the pinned film opens over the report and closes back into its strip.
  const setFilmOpen = useCallback(
    (open: boolean) => {
      const { panel, strip } = filmParts(root.current);
      if (open || reduced || !panel || !strip) {
        setFilmOpenNow(open);
        return;
      }
      closeFilm(panel, strip.getBoundingClientRect(), () => setFilmOpenNow(false));
    },
    [reduced],
  );
  useLayoutEffect(() => {
    const { panel, strip } = filmParts(root.current);
    if (!filmOpen || reduced || !panel || !strip) return;
    const tween = openFilm(panel, strip.getBoundingClientRect());
    return () => void tween.kill();
  }, [filmOpen, reduced]);
  useEffect(() => {
    if (!phone) setFilmOpenNow(false);
  }, [phone]);

  // A new scan of the same repo takes this entry's place, and the finished
  // scan puts the result back in it, so Back still leads to the repos.
  const scanAgain = (e: MouseEvent<HTMLAnchorElement>) => {
    // A modified click opens a new tab as usual.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // The sample has no repo to read, so the scan replays the same result. Say so, or it looks like nothing changed.
    if (scan.sample) toast({ text: "This is an example, so the scan replays the same result." });
    // A scan started on purpose asks the server again.
    evictScan(repo.owner, repo.name);
    navigate(`${resultPath}/scanning`, { replace: true });
  };

  // The filters offer only the choices this scan has, each with its count.
  const scopes: { scope: Scope; label: string; count: number }[] = [
    { scope: "all", label: "All", count: all.length },
    { scope: "direct", label: "Direct", count: all.filter((d) => d.direct).length },
    { scope: "indirect", label: "Indirect", count: all.filter((d) => !d.direct).length },
  ];
  const fixes: { fix: FixGroup | "all"; label: string; count: number }[] = [
    { fix: "all", label: "Any fix", count: all.length },
    ...FIX_GROUPS.filter((g) => g.fix !== "none")
      .map((g) => ({ fix: g.fix, label: g.title, count: all.filter((d) => fixOf(d) === g.fix).length }))
      .filter((g) => g.count > 0),
  ];
  const showScopes = scopes.every((s) => s.count > 0);
  const showFixes = fixes.length > 2;

  const rowsOf = (rows: readonly DeadView[]) => (
    <ol className="rows">
      {rows.map((d) => (
        <Entry
          key={d.id}
          dead={d}
          href={packagePath(d.id)}
          repoDead={deadIds}
          active={active === d.id}
          onEnter={onEnter}
          onLeave={onLeave}
          open={opened.has(d.id)}
          onToggle={onToggle}
          showTier={sort !== "tier"}
          found={found === d.id}
          reduced={reduced}
        />
      ))}
    </ol>
  );

  return (
    <main className="result" id="main" tabIndex={-1} ref={root}>
      <Lightbox
        canvasRef={canvasRef}
        markRef={markRef}
        view={view}
        dead={ordered}
        patient={repo.slug}
        sample={scan.sample}
        onPick={onPick}
        active={active}
        setActive={setActive}
        touch={touch}
        loading={loading}
        facts={scan.facts}
        phone={phone}
        open={filmOpen}
        setOpen={setFilmOpen}
      />

      <section className="sheet on-paper" aria-labelledby="rs-h">
        <div className="sheet-clip" aria-hidden="true" />
        <StepLine step={2} links={{ 1: home.href }} />
        <header className="sheet-head">
          <div className="sheet-title">
            <span className="mono-label">Radiologist’s report · {repo.slug}</span>
            <h1 id="rs-h" tabIndex={-1} ref={heading}>
              {loading
                ? "Developing."
                : incomplete
                  ? "Scan incomplete."
                  : first === undefined
                    ? "Clean film."
                    : n === 1
                      ? "One fracture."
                      : `${count} fractures.`}
            </h1>
          </div>
          <div className="sheet-scan">
            <a className={`btn ${incomplete ? "btn-primary" : "btn-ghost"} btn-small`} href={`${resultPath}/scanning`} onClick={scanAgain}>
              Scan again
            </a>
            <span className="mono-label">
              Last scanned <span className="sheet-date">{repo.lastScan ?? "today"}</span>
            </span>
          </div>
        </header>

        {!loading && incomplete && (
          <p className="sheet-sum">
            {unavailable.length > 0 && `${unavailable.join(" and ")} did not answer. `}
            {notChecked > 0 && `${formatNumber(notChecked)} ${notChecked === 1 ? "package" : "packages"} could not be fully checked. `}
            Scan again to retry.
          </p>
        )}

        {loading ? (
          <ol className="rows" aria-busy="true">
            {Array.from({ length: BLANK_ENTRIES }, (_, i) => (
              <li key={i} className="row is-blank">
                <div className="row-line">
                  <span className="row-letter" aria-hidden="true" />
                  <span className="mono-label">
                    Developing film {i + 1} of {BLANK_ENTRIES}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        ) : first === undefined ? (
          <div className="clean">
            <p className="clean-sum">
              {formatNumber(repo.packages)} packages read. No actionable findings in the checks that ran.
            </p>
            {!incomplete && <p className="clean-note hand-note">Nothing to set.</p>}
            <dl className="clean-checks">
              {scan.steps.map((s) => (
                <div key={s.id}>
                  <dt>{s.label}</dt>
                  <dd>{s.detail}</dd>
                </div>
              ))}
            </dl>
            {!incomplete && (
              <div className="clean-actions">
                <a className="btn btn-primary" href={home.href}>
                  Scan another repo
                </a>
                <a className="btn btn-ghost" href="/afterlife">
                  Browse the afterlife
                </a>
              </div>
            )}
          </div>
        ) : (
          <>
            <p className="sheet-sum sheet-lead">
              {formatNumber(repo.packages)} packages read.{" "}
              {TIERS.filter((t) => tierCount(t.tier) > 0)
                .map((t) => `${formatNumber(tierCount(t.tier))} ${t.title.toLowerCase()}`)
                .join(", ")}
              .
            </p>

            {/* One line that says what to do first, and the way to do it. */}
            <section className="next sheet-lead" aria-label="Where to start">
              {gone.length === 0 && updates.length > 1 ? (
                <p className="next-line">
                  Nothing to revive. One pull request updates {formatNumber(updates.length)} of {formatNumber(n)}.
                </p>
              ) : (
                <>
                  <p
                    className="next-line"
                    onPointerEnter={() => onEnter(first.id)}
                    onPointerLeave={onLeave}
                  >
                    {gone.length === 0 && "Nothing to revive. "}Start with{" "}
                    <span className="next-mark">
                      <PencilCircle rx={START_RING.rx} ry={START_RING.ry} stroke={START_RING.stroke} seed={7} />
                      <span className="hand-note">{first.letter}</span>
                    </span>
                    : {startReason(first)}
                  </p>
                  <div className="next-actions">
                    <a className="btn btn-primary btn-small" href={first.advised ? `${packagePath(first.id)}?pick=${first.advised}` : packagePath(first.id)}>
                      Start with {first.id}
                    </a>
                    {!scan.sample && gone.length > 0 && (
                      <a className="next-link" href={EXAMPLE_PROOF}>
                        See a checked revival (example)
                      </a>
                    )}
                  </div>
                </>
              )}
            </section>
            {gone.length === 0 && updateAll}

            <div className="report" ref={reportRef} onKeyDown={onReportKey}>
              {all.length >= TOOLS_FROM && (
                <div className="tools sheet-lead">
                  <label className="tool-sort">
                    <span className="mono-label">Sort</span>
                    <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                      {SORTS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {showScopes && (
                    <div className="tool-seg" role="group" aria-label="Where it sits">
                      {scopes.map((s) => (
                        <button
                          key={s.scope}
                          type="button"
                          aria-pressed={filter.scope === s.scope}
                          onClick={() => setFilter((f) => ({ ...f, scope: s.scope }))}
                        >
                          {s.label} <span className="tool-n">{formatNumber(s.count)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {showFixes && (
                    <div className="tool-seg" role="group" aria-label="Advised fix">
                      {fixes.map((f) => (
                        <button
                          key={f.fix}
                          type="button"
                          aria-pressed={filter.fix === f.fix}
                          onClick={() => setFilter((cur) => ({ ...cur, fix: f.fix }))}
                        >
                          {f.label} <span className="tool-n">{formatNumber(f.count)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {filtered && (
                    <p className="tool-count" role="status">
                      {formatNumber(shownCount)} of {formatNumber(all.length)} shown.{" "}
                      <button type="button" className="tool-clear" onClick={() => setFilter(NO_FILTER)}>
                        Show all
                      </button>
                    </p>
                  )}
                </div>
              )}

              <div className="cols sheet-lead">
                <span className="col-name">Finding</span>
                <span className="col-pulse">
                  <span className="tip-word" tabIndex={0} aria-describedby="pulse-tip">
                    Pulse
                  </span>
                  <span className="tip" role="tooltip" id="pulse-tip">
                    Pulse scores package health from 0 to 100. Lower means more concerns. Fix now and Plan tell you when
                    to act, based on the risk and where the package is used.
                  </span>
                </span>
                <span className="col-fix">Advised fix</span>
              </div>

              {groups.length === 0 && <p className="rows-none">No finding matches these filters.</p>}
              {groups.map((g) =>
                g.title === "" ? (
                  <div key={g.key} className="group">
                    {rowsOf(g.rows)}
                  </div>
                ) : g.folded ? (
                  <details key={g.key} className={`group group-${g.key}`}>
                    <summary className="group-head">
                      <span className="group-title">{g.title}</span>{" "}
                      <span className="group-count">{formatNumber(g.rows.length)}</span>
                      {g.note !== null && <span className="group-note">{g.note}</span>}
                    </summary>
                    {rowsOf(g.rows)}
                  </details>
                ) : (
                  <section key={g.key} className={`group group-${g.key}`} aria-label={g.title}>
                    <h2 className="group-head">
                      <span className="group-title">{g.title}</span>{" "}
                      <span className="group-count">{formatNumber(g.rows.length)}</span>
                      {g.note !== null && <span className="group-note">{g.note}</span>}
                    </h2>
                    {rowsOf(g.rows)}
                  </section>
                ),
              )}
            </div>

            {gone.length > 0 && updateAll}
            {plan.length > 0 && (
              <section className="plan" aria-labelledby="plan-h">
                <h2 id="plan-h" className="mono-label">
                  Fewest changes
                </h2>
                <ol>
                  {plan.map((p) => (
                    <li key={p.label}>
                      <b>{p.label}</b> clears {p.clears.length}: {p.clears.join(", ")}.
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {(scan.watch.length > 0 || scan.forecastNote) && (
              <section className="group group-watch" aria-label="Watch">
                <h2 className="group-head">
                  <span className="group-title">Watch</span>{" "}
                  <span className="group-count">{formatNumber(scan.watch.length)}</span>
                  <span className="group-note">
                    {scan.watch.length > 0
                      ? "Healthy today, but Forecast expects these direct dependencies to stop getting releases within a year."
                      : "Forecast expects none of your healthy direct dependencies to stop getting releases within a year."}
                  </span>
                </h2>
                {scan.watch.length > 0 && (
                  <ul className="watch-list">
                    {scan.watch.map((w) => (
                      <li key={w.name}>
                        <code>{w.name}</code> {w.version} <span className="watch-chance">{w.chance}% chance</span>
                      </li>
                    ))}
                  </ul>
                )}
                {scan.forecastNote && <p className="watch-note">{scan.forecastNote}</p>}
              </section>
            )}
          </>
        )}

        {/* Hidden while the film develops. It sits at the end of the report, not stuck to the
            screen: a sticky bar hung over the middle of the list and covered each row's own
            buttons, and every row already opens its package. */}
        {!loading && (
          <div className="flow-nav result-end">
            <WayBack href={home.href} label={home.label} inRow />
            {first !== undefined && (
              <a className="btn btn-primary btn-big flow-next" href={packagePath(first.id)}>
                Open {first.id}
                <Arrow />
              </a>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
