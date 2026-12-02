import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { aliveAt, catalogue, exampleCatalogue } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RevivalView } from "../../lib/view";
import { navigate, type Route } from "../../router";
import { useGuide, useScanHome, type Mood } from "../../shell/app-state";
import { useSkippedToast } from "../../shell/data";
import { useAsync, useReducedMotion, useScreenHeading, useWait } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { classes } from "../../ui/classes";
import { BlankFilm } from "../../ui/Film";
import { SearchIcon } from "../../ui/icons";
import { TinyFilm } from "../../ui/TinyFilm";
import { playFilms } from "./timeline";
import "./afterlife.css";

// The afterlife catalogue: the film archive. A lit wall of healed films, one
// per revival, each labelled in grease pencil with its status, the projects
// that pass it, its recorded calls and the last nightly check. Search, the
// status filter and the sort live in the address, so a wall can be shared.
// Until the first real revival is published, the wall hangs the sample
// afterlife under the SAMPLE stamp and says so in one line.

type Status = RevivalView["status"];
type Filter = "all" | Status;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "alive", label: "Alive" },
  { id: "not alive", label: "Not alive" },
  { id: "retired", label: "Retired" },
];

type Sort = "projects" | "newest" | "name";
const SORTS: { id: Sort; label: string }[] = [
  { id: "projects", label: "Most projects" },
  { id: "newest", label: "Newest" },
  { id: "name", label: "Name" },
];
const DEFAULT_SORT: Sort = "projects";

const byName = (a: RevivalView, b: RevivalView) => a.pkg.localeCompare(b.pkg);
const ORDER: Record<Sort, (a: RevivalView, b: RevivalView) => number> = {
  projects: (a, b) => b.projects - a.projects || byName(a, b),
  // A film without a publish date goes after the dated ones.
  newest: (a, b) => (b.revivedAt ?? "").localeCompare(a.revivedAt ?? "") || byName(a, b),
  name: byName,
};

// Each film hangs at its own angle and height, as in X.
const TILT = [-1.2, 0.9, -0.5, 1.4, -0.8, 0.4];
const DROP = [0, 18, 6, 22, 4, 14];
// The loading wall holds one blank film for each hanging slot.
const BLANK_SLOTS = TILT.map((_, i) => i);
const NO_REVIVALS: RevivalView[] = [];

// The no-match state shows a name that is not in the afterlife.
const NO_MATCH_SEARCH = "leftpad-ng";
const PREFIX = /^@lich-afterlife\//;

function searchFor(state: string | null, q: string | null): string {
  return state === "nomatch" ? NO_MATCH_SEARCH : (q ?? "");
}

function addr(q: string, status: Filter, sort: Sort): string {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (status !== "all") p.set("status", status);
  if (sort !== DEFAULT_SORT) p.set("sort", sort);
  const s = p.toString();
  return "/afterlife" + (s ? `?${s}` : "");
}

function hang(tilt: string, drop: string): CSSProperties {
  return { ["--r" as string]: tilt, ["--d" as string]: drop };
}

function slotStyle(i: number, at = 0): CSSProperties {
  // --at is the film's place in the arrival, so its status lamp blinks once it has landed.
  return { ...hang(`${TILT[i % TILT.length]}deg`, `${DROP[i % DROP.length]}px`), ["--at" as string]: at };
}

export function Afterlife({ route }: { route: Route }) {
  const home = useScanHome();
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const heading = useScreenHeading();
  const st = route.state;
  const read = useAsync("catalogue", catalogue);
  // A failed read shows on the wall itself, so no Toast repeats it.
  useSkippedToast(read.status === "ready");
  const loading = st === "loading" || read.status === "loading";
  const long = useWait(loading) === "long";

  // A new Screen_State that forces a search sets it during render, so the
  // first paint already shows it.
  const [searchState, setSearchState] = useState(st);
  const [q, setQ] = useState(() => searchFor(st, route.query.get("q")));
  if (searchState !== st) {
    setSearchState(st);
    if (st === "nomatch") setQ(NO_MATCH_SEARCH);
  }

  const sp = route.query.get("status");
  const status: Filter = FILTERS.find((f) => f.id === sp)?.id ?? "all";

  // The real catalogue has no entry yet: the sample afterlife hangs in its place, stamped.
  // ?state=empty shows that state on any catalogue.
  const example = st === "empty" || (read.status === "ready" && read.value.views.length === 0);
  const shelf = example ? exampleCatalogue() : read.status === "ready" ? read.value : null;
  const all = shelf?.views ?? NO_REVIVALS;
  const totals = shelf?.totals ?? { revivals: 0, projects: 0 };
  // A failed read is its own state: it never claims the archive is empty.
  const failed = read.status === "error" && st !== "empty";
  const sample = all.some((r) => r.sample);
  const souls = all.reduce((n, r) => n + (r.souls ?? 0), 0);

  // Newest is offered only when the films carry a publish date to sort by.
  const sorts = SORTS.filter((s) => s.id !== "newest" || all.some((r) => r.revivedAt !== null));
  const sort: Sort = sorts.find((s) => s.id === route.query.get("sort"))?.id ?? DEFAULT_SORT;

  const needle = q.trim().toLowerCase().replace(PREFIX, "");
  const shown = all
    .filter((r) => (status === "all" || r.status === status) && (needle === "" || r.pkg.includes(needle)))
    .sort(ORDER[sort]);
  const none = !loading && !failed && shown.length === 0;

  let note = "Every film here has a pulse.";
  let mood: Mood = "idle";
  if (loading) {
    note = long ? "Pulling the films from the shelves." : "Fetching the films.";
    mood = "loading";
  } else if (failed) {
    note = "The shelves are stuck.";
    mood = "error";
  } else if (none) {
    note = "Not on file. Check the spelling.";
    mood = "empty";
  } else if (example) {
    note = "Sample films, until a real one.";
    mood = "empty";
  }
  useGuide(note, mood, "br");

  // The films are clipped up one by one, again when the status or the order changes.
  useLayoutEffect(() => {
    const el = root.current;
    if (reduced || loading || el === null) return;
    const ctx = playFilms(el);
    return () => ctx.revert();
  }, [reduced, loading, status, sort]);

  const count = (f: Filter): number => all.filter((r) => f === "all" || r.status === f).length;
  const go = (next: { q?: string; status?: Filter; sort?: Sort }) =>
    navigate(addr(next.q ?? q.trim(), next.status ?? status, next.sort ?? sort), { replace: true });

  return (
    <main className="archive" id="main" tabIndex={-1} ref={root}>
      <header className="ar-head">
        <div>
          <h1 className="display-2" tabIndex={-1} ref={heading}>
            The afterlife.
          </h1>
          <p className="ar-lede">
            Every revival Lich has proven, published as <code>@lich-afterlife/&lt;name&gt;</code>.{" "}
            {failed || example
              ? ""
              : `${formatNumber(totals.revivals)} revivals protect ${formatNumber(totals.projects)} projects${
                  souls > 0 ? `, checked against ${formatNumber(souls)} recorded calls` : ""
                }.`}
          </p>
          {example && !failed && (
            <p className="ar-honest" role="note">
              <b>0 real revivals yet.</b> The first goes up when its proof passes. Until then the wall shows the sample
              afterlife.
            </p>
          )}
        </div>
        {sample && !failed && <SampleStamp className="ar-stamp" tilt={-4} />}
      </header>

      {!failed && (
        <div className="ar-tools">
          <label className="field ar-search">
            <SearchIcon />
            <span className="sr-only">Search the archive</span>
            <input
              type="search"
              value={q}
              placeholder="Find a package by name"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setQ(e.target.value);
                go({ q: e.target.value.trim() });
              }}
            />
          </label>
          <div className="ar-order">
            <div className="ar-filter" role="radiogroup" aria-label="Status">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="radio"
                  aria-checked={status === f.id}
                  className={classes("ar-tab", status === f.id && "on")}
                  onClick={() => go({ status: f.id })}
                >
                  {f.label} <b>{formatNumber(count(f.id))}</b>
                </button>
              ))}
            </div>
            <label className="ar-sort">
              <span className="mono-label">Sort</span>
              <select value={sort} onChange={(e) => go({ sort: e.target.value as Sort })}>
                {sorts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}
      <div className="panel ar-wall">
        {failed ? (
          <div className="ar-none" role="alert">
            <div className="film ar-none-film" aria-hidden="true">
              <span className="ar-none-x hand-note">!</span>
            </div>
            <div>
              <h2 className="ar-none-h">The archive did not answer.</h2>
              <p>{read.status === "error" ? `${read.error.message} ${read.error.nextStep}` : ""}</p>
              <div className="ar-none-actions">
                <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                  Try again
                </button>
              </div>
            </div>
          </div>
        ) : loading ? (
          <ul className="ar-films" aria-busy="true" aria-label="Fetching the films">
            {BLANK_SLOTS.map((i) => (
              <li key={i} className="ar-film is-blank" style={slotStyle(i)}>
                <span className="ar-clip" aria-hidden="true" />
                <BlankFilm className="ar-blank" />
              </li>
            ))}
          </ul>
        ) : none ? (
          <div className="ar-none" role="status">
            <div className="film ar-none-film" aria-hidden="true">
              <span className="ar-none-x hand-note">?</span>
            </div>
            <div>
              <h2 className="ar-none-h">Nothing in the archive by that name.</h2>
              <p>If it is dead in your repo, scan it and revive it. Its film goes on this wall once the proof passes.</p>
              <div className="ar-none-actions">
                <a className="btn btn-primary" href={home.href}>
                  Scan a repo
                </a>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setQ("");
                    navigate("/afterlife", { replace: true });
                  }}
                >
                  Show every film
                </button>
              </div>
            </div>
          </div>
        ) : (
          <ul className="ar-films">
            {shown.map((r, at) => {
              const i = all.indexOf(r);
              const slug = r.status.replace(" ", "-");
              return (
                <li key={r.pkg} className={classes("ar-film", `s-${slug}`)} style={slotStyle(i, at)}>
                  <a href={`/afterlife/${r.pkg}`} className="ar-link">
                    {/* The light box behind the film, switched on while the film is pointed at. */}
                    <span className="ar-glow" aria-hidden="true" />
                    <span className="ar-clip" aria-hidden="true" />
                    <span className="ar-sheet">
                      <TinyFilm variant={i} dim={r.status === "not alive"} />
                      <span className="ar-edge" aria-hidden="true">
                        <span className="ar-edge-pkg">
                          <span className="ar-edge-scope">@lich-afterlife/</span>
                          {r.pkg}
                        </span>
                        <span className="ar-edge-ver">{r.version}</span>
                      </span>
                      <span className="ar-name hand-note">{r.pkg}</span>
                      {r.status !== "alive" && (
                        <span className={classes("ar-stampmark", r.status === "retired" && "grey")}>{r.status}</span>
                      )}
                    </span>
                    <span className="ar-meta">
                      <span className="ar-facts">
                        <span>
                          <b>{formatNumber(r.projects)}</b> {r.projects === 1 ? "project passes" : "projects pass"}
                        </span>
                        <span>
                          {r.souls === null ? (
                            "Calls not counted yet"
                          ) : (
                            <>
                              <b>{formatNumber(r.souls)}</b> recorded calls
                            </>
                          )}
                        </span>
                      </span>
                      <span className="ar-check">
                        <span className={classes("ar-status", slug)}>
                          <i className={classes("ar-lamp", r.checkedLastNight && "is-fresh")} aria-hidden="true" />
                          {r.status}
                        </span>
                        {r.checkedOn !== null && (
                          <span className="ar-checked">
                            {r.checkedLastNight ? "Checked last night" : `Checked ${r.checkedOn}`}
                          </span>
                        )}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
            {status === "all" && needle === "" && (
              // The slot after the last film: how a film gets on this wall, and the way in.
              <li className="ar-film ar-intake" style={hang("0.5deg", "0px")}>
                <span className="ar-clip" aria-hidden="true" />
                <div className="ar-intake-sheet">
                  <p className="mono-label">Intake · not on the wall yet</p>
                  <h2 className="ar-intake-h">Room for one more.</h2>
                  <ol className="ar-intake-steps">
                    <li>Revive a dead package from its drawer.</li>
                    <li>Lich replays calls from {formatNumber(aliveAt())} or more projects.</li>
                    <li>If every call matches, its film goes up here.</li>
                  </ol>
                  <div className="ar-intake-actions">
                    <a className="btn btn-primary" href={home.href}>
                      Scan a repo
                    </a>
                    <a className="ar-intake-link" href="/how-it-works">
                      How it works
                    </a>
                  </div>
                </div>
              </li>
            )}
          </ul>
        )}
      </div>
    </main>
  );
}
