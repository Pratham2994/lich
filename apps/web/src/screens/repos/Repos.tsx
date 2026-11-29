import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listRepos } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RepoView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath, type Route } from "../../router";
import { useGuide, type Mood } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { classes } from "../../ui/classes";
import { BlankFilm } from "../../ui/Film";
import { SearchIcon } from "../../ui/icons";
import { JacketFilm } from "./JacketFilm";
import { playArrival } from "./timeline";
import "./repos.css";

// The film cabinet: one jacket per repo where the GitHub App is installed.
// Each jacket is one large link, and the screen has no other way back,
// because X has none here.

// The cabinet takes a moment to pull its files only on the first visit of a
// page load. Later visits open it at once.
let loadedOnce = false;

// The no-match state shows a name that is not in the cabinet.
const NO_MATCH_SEARCH = "acme/payroll";

function searchFor(state: string | null): string {
  return state === "nomatch" ? NO_MATCH_SEARCH : "";
}

// A repo with no film yet goes to the scanner; the others open their film.
function jacketTarget(r: RepoView): string {
  const path = repoPath(r.owner, r.name);
  return r.failed !== null || r.lastScan === null ? `${path}/scanning` : path;
}

function verdict(r: RepoView): { note: string; line: string; act: string } {
  if (r.failed !== null) {
    return { note: "No lockfile", line: "Last scan failed: no package-lock.json.", act: "See why it failed" };
  }
  const packages = formatNumber(r.packages);
  if (r.lastScan === null) return { note: "Not scanned yet", line: `${packages} packages waiting.`, act: "Start the scan" };
  const n = r.dead?.length ?? 0;
  if (n === 0) return { note: "Clean film", line: `${packages} packages. Nothing dead.`, act: "Open the film" };
  return { note: `${n} dead`, line: `${packages} packages. ${n} dead.`, act: "Open the film" };
}

function BlankJackets() {
  return (
    <ul className="jackets" aria-busy="true" aria-label="Loading repos">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className={`jacket is-blank t${i}`}>
          <span className="jacket-tab" />
          <span className="jacket-film">
            <BlankFilm />
          </span>
          <span className="jacket-body" />
        </li>
      ))}
    </ul>
  );
}

function Jacket({ repo, slot }: { repo: RepoView; slot: number }) {
  const v = verdict(repo);
  return (
    <li className={classes("jacket", `t${slot}`, repo.failed !== null && "is-failed")}>
      <a href={jacketTarget(repo)} className="jacket-link">
        <span className="jacket-tab">
          {repo.owner}/<b>{repo.name}</b>
        </span>
        <span className="jacket-film">
          <JacketFilm repo={repo} />
        </span>
        <span className="jacket-body">
          <span className="jk-row">
            <span className="mono-label">Patient</span>
            <span className="jk-name">{repo.slug}</span>
          </span>
          <span className="jk-row">
            <span className="mono-label">Last scan</span>
            <span>{repo.lastScan ?? "Never"}</span>
          </span>
          <span className="jk-row">
            <span className="mono-label">Access</span>
            <span>{repo.visibility === "private" ? "Private repo" : "Public repo"}</span>
          </span>
          <span className="jk-note hand-note">{v.note}</span>
          <span className="jk-line">{v.line}</span>
          <span className="jk-act">{v.act}</span>
        </span>
      </a>
    </li>
  );
}

export function Repos({ route }: { route: Route }) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const heading = useScreenHeading();
  const st = route.state;

  // A new Screen_State starts the search afresh, as X does. Set during render,
  // so the first paint of the new state already shows its search text.
  const [searchState, setSearchState] = useState(st);
  const [query, setQuery] = useState(() => searchFor(st));
  if (searchState !== st) {
    setSearchState(st);
    setQuery(searchFor(st));
  }

  const [firstLoad, setFirstLoad] = useState(() => !loadedOnce);
  useEffect(() => {
    // The explicit loading state holds the first load back until it ends.
    if (st === "loading") return;
    if (firstLoad && !reduced) {
      const timer = window.setTimeout(() => {
        loadedOnce = true;
        setFirstLoad(false);
      }, ms("--dur-repos-loading"));
      return () => window.clearTimeout(timer);
    }
    loadedOnce = true;
    setFirstLoad(false);
  }, [st, reduced, firstLoad]);

  const fetched = useAsync("repos", listRepos);
  const failed = fetched.status === "error" ? fetched.error : null;
  const loading = st === "loading" || (firstLoad && !reduced) || fetched.status === "loading";
  const all = fetched.status === "ready" ? fetched.value : [];
  const empty = st === "empty" || (fetched.status === "ready" && all.length === 0);
  const repos = empty ? [] : all;
  const q = query.trim().toLowerCase();
  const shown = repos.filter((r) => r.slug.includes(q));
  const noMatch = failed === null && !empty && !loading && q !== "" && shown.length === 0;

  let note = "Four patients. One needs surgery.";
  let mood: Mood = "idle";
  if (failed !== null) {
    note = "The cabinet would not open.";
    mood = "error";
  } else if (loading) {
    note = "Pulling the files.";
    mood = "loading";
  } else if (empty) {
    note = "No patients yet. Install the app on a repo.";
    mood = "empty";
  } else if (noMatch) {
    note = "No file by that name. Check the spelling.";
    mood = "empty";
  }
  useGuide(note, mood);

  // Plays when the jackets change between blank, real and none, not on each
  // key typed in the search, as in X.
  useLayoutEffect(() => {
    const el = root.current;
    if (reduced || el === null || el.querySelector(".jacket") === null) return;
    const ctx = playArrival(el, !loading);
    return () => ctx.revert();
  }, [reduced, loading, empty]);

  return (
    <main className="repos" id="main" tabIndex={-1} ref={root}>
      <header className="repos-head">
        <StepLine step={1} dark />
        <h1 className="display-3" tabIndex={-1} ref={heading}>
          Film cabinet.
        </h1>
        <p className="repos-sub">
          {empty
            ? "The GitHub App is not installed on any repo yet."
            : `${repos.length} repos where the GitHub App is installed. Pick one to scan or open.`}
        </p>
        <div className="repos-tools">
          <label className="field repos-search">
            <SearchIcon />
            <span className="sr-only">Find a repo</span>
            <input
              type="search"
              placeholder="Find a repo"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={empty}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <a className="btn btn-ghost" href="/install">
            Install on more repos
          </a>
        </div>
      </header>

      <div className="drawer">
        <div className="drawer-front" aria-hidden="true">
          <span className="drawer-label">
            <b>ACME</b> A to Z
          </span>
          <span className="drawer-pull" />
        </div>
        <div className="drawer-inside">
          {failed !== null ? (
            <div className="cabinet-empty" role="alert">
              <p className="ce-title">{failed.error}</p>
              <p className="ce-body">{failed.nextStep}</p>
            </div>
          ) : loading ? (
            <BlankJackets />
          ) : empty ? (
            <div className="cabinet-empty">
              <p className="ce-title">No patients yet.</p>
              <p className="ce-body">
                Install the app on a repo. Lich reads only that repo’s lockfile, and only when you scan.
              </p>
              <a className="btn btn-primary btn-big" href="/install">
                Install the GitHub App
              </a>
            </div>
          ) : noMatch ? (
            <div className="cabinet-empty" role="status">
              <p className="ce-title">No file by that name.</p>
              <p className="ce-body">
                Nothing in the cabinet matches <code>{query}</code>. Check the spelling, or install the app on that
                repo.
              </p>
              <div className="ce-actions">
                <button type="button" className="btn btn-primary" onClick={() => setQuery("")}>
                  Clear the search
                </button>
                <a className="btn btn-ghost" href="/install">
                  Install on that repo
                </a>
              </div>
            </div>
          ) : (
            <ul className="jackets">
              {shown.map((r) => (
                <Jacket key={r.slug} repo={r} slot={all.indexOf(r)} />
              ))}
            </ul>
          )}
        </div>
        {!empty && failed === null && all.some((r) => r.sample) && <SampleStamp className="repos-stamp" tilt={-5} />}
      </div>
    </main>
  );
}
