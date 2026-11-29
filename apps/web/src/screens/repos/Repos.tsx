import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listRepos, refreshRepos } from "../../lib/api";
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

// Installing the app on more repos happens on GitHub; the API sends the visitor there.
const INSTALL_HREF = "/api/auth/install";

type Sort = "name" | "scanned" | "waiting";
type Show = "all" | "private" | "public";

const SORTS: Record<Sort, { label: string; compare: (a: RepoView, b: RepoView) => number }> = {
  name: { label: "Name, A to Z", compare: (a, b) => a.slug.localeCompare(b.slug) },
  scanned: {
    label: "Scanned first",
    compare: (a, b) => Number(b.lastScan !== null) - Number(a.lastScan !== null) || a.slug.localeCompare(b.slug),
  },
  waiting: {
    label: "Not scanned first",
    compare: (a, b) => Number(a.lastScan !== null) - Number(b.lastScan !== null) || a.slug.localeCompare(b.slug),
  },
};

// The drawer front names whose files it holds: one owner and the letters its repos span, or how
// many owners share it.
function drawerLabel(repos: readonly RepoView[]): { owner: string; span: string } | null {
  if (repos.length === 0) return null;
  const owners = [...new Set(repos.map((r) => r.owner))];
  const names = repos.map((r) => r.name.toUpperCase()).sort();
  const span = `${names[0]?.[0] ?? ""} to ${names[names.length - 1]?.[0] ?? ""}`;
  return { owner: owners.length === 1 ? (owners[0] ?? "") : `${owners.length} owners`, span };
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
  // Before a scan nobody has read the lockfile, so there is no count to give.
  if (r.lastScan === null) return { note: "Not scanned yet", line: "Scan it to read its lockfile.", act: "Start the scan" };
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
            {/* A long name may wrap after the slash, never inside a word. */}
            <span className="jk-name">
              {repo.owner}/<wbr />
              {repo.name}
            </span>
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
  const signedOut = failed?.status === 401;
  const loading = st === "loading" || (firstLoad && !reduced) || fetched.status === "loading";
  const all = fetched.status === "ready" ? fetched.value : [];
  const empty = st === "empty" || (fetched.status === "ready" && all.length === 0);
  const repos = empty ? [] : all;
  const [sort, setSort] = useState<Sort>("name");
  const [show, setShow] = useState<Show>("all");
  const q = query.trim().toLowerCase();
  const shown = repos
    .filter((r) => r.slug.toLowerCase().includes(q) && (show === "all" || r.visibility === show))
    .sort(SORTS[sort].compare);
  const filtered = q !== "" || show !== "all";
  const noMatch = failed === null && !empty && !loading && filtered && shown.length === 0;
  const label = drawerLabel(repos);

  // Back from GitHub after installing the app on more repos, the list is asked for again, so the
  // new repos show without a reload. Two seconds apart at most, since focus can fire twice.
  useEffect(() => {
    let last = 0;
    const again = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 2000) return;
      last = Date.now();
      void refreshRepos().catch(() => undefined);
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);

  const dead = repos.filter((r) => (r.dead?.length ?? 0) > 0).length;
  let note = `${formatNumber(repos.length)} ${repos.length === 1 ? "patient" : "patients"}.${dead > 0 ? ` ${formatNumber(dead)} with something to fix.` : ""}`;
  let mood: Mood = "idle";
  if (signedOut) {
    note = "Sign in to open your cabinet.";
    mood = "empty";
  } else if (failed !== null) {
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
          {signedOut
            ? "Sign in with GitHub to see the repos you gave Lich."
            : loading || failed !== null
              ? "Lich sees only the repos you picked when you installed its GitHub App."
              : empty
                ? "The GitHub App is not installed on any repo yet."
                : `${formatNumber(repos.length)} ${repos.length === 1 ? "repo" : "repos"} you gave Lich. Pick one to scan or open.`}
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
              disabled={empty || loading || failed !== null}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label className="repos-pick">
            <span className="sr-only">Sort the repos</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} disabled={empty || loading || failed !== null}>
              {(Object.keys(SORTS) as Sort[]).map((k) => (
                <option key={k} value={k}>
                  {SORTS[k].label}
                </option>
              ))}
            </select>
          </label>
          <div className="repos-show" role="group" aria-label="Show">
            {(["all", "private", "public"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={show === k ? "btn btn-small btn-primary" : "btn btn-small btn-ghost"}
                aria-pressed={show === k}
                onClick={() => setShow(k)}
                disabled={empty || loading || failed !== null}
              >
                {k === "all" ? "All" : k === "private" ? "Private" : "Public"}
              </button>
            ))}
          </div>
          <a className="btn btn-ghost" href={INSTALL_HREF}>
            Add more repos
          </a>
        </div>
      </header>

      <div className="drawer">
        <div className="drawer-front" aria-hidden="true">
          <span className="drawer-label">
            {label ? (
              <>
                <b>{label.owner}</b> {label.span}
              </>
            ) : (
              <b>Lich</b>
            )}
          </span>
          <span className="drawer-pull" />
        </div>
        <div className="drawer-inside">
          {signedOut ? (
            <div className="cabinet-empty">
              <p className="ce-title">Sign in to open the cabinet.</p>
              <p className="ce-body">
                Your repos stay private to you. Lich sees only the repos you pick when you install its GitHub App.
              </p>
              <a className="btn btn-primary btn-big" href="/sign-in">
                Sign in with GitHub
              </a>
            </div>
          ) : failed !== null ? (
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
                Signing in gives Lich no repos. Install its GitHub App and pick the repos it may read; GitHub
                brings you back here with them listed. Lich reads a repo’s lockfile only when you scan.
              </p>
              <a className="btn btn-primary btn-big" href={INSTALL_HREF}>
                Pick repos on GitHub
              </a>
            </div>
          ) : noMatch ? (
            <div className="cabinet-empty" role="status">
              <p className="ce-title">No file by that name.</p>
              <p className="ce-body">
                {q !== "" ? (
                  <>
                    Nothing in the cabinet matches <code>{query}</code>. Check the spelling, or add that repo on
                    GitHub.
                  </>
                ) : (
                  <>No {show} repos in the cabinet.</>
                )}
              </p>
              <div className="ce-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setQuery("");
                    setShow("all");
                  }}
                >
                  Show all repos
                </button>
                <a className="btn btn-ghost" href={INSTALL_HREF}>
                  Add more repos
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
