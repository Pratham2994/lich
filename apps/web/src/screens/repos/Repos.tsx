import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listRepos, lockfileKinds, refreshRepos, scanFor, type LockKind } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import type { RepoView } from "../../lib/view";
import { ms } from "../../motion/tokens";
import { repoPath, type Route } from "../../router";
import { useApp, useGuide, type Mood } from "../../shell/app-state";
import { useAsync, useReducedMotion, useScreenHeading } from "../../shell/hooks";
import { SampleStamp } from "../../shell/SampleStamp";
import { StepLine } from "../../shell/StepLine";
import { classes } from "../../ui/classes";
import { BlankFilm } from "../../ui/Film";
import { SearchIcon } from "../../ui/icons";
import { PublicScan } from "../landing/PublicScan";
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

// The search, sort and filters live for the tab, so opening a scan and coming back keeps them.
const KEPT_KEY = "lich:cabinet";
type Kept = { q: string; sort: Sort; show: Show; status: Status };

function kept(): Partial<Kept> {
  try {
    const raw = sessionStorage.getItem(KEPT_KEY);
    return raw ? (JSON.parse(raw) as Partial<Kept>) : {};
  } catch {
    return {};
  }
}

function searchFor(state: string | null): string {
  return state === "nomatch" ? NO_MATCH_SEARCH : "";
}

// Installing the app on more repos happens on GitHub; the API sends the visitor there.
const INSTALL_HREF = "/api/auth/install";

type Sort = "oldest" | "newest" | "name" | "dead";
type Show = "all" | "private" | "public";
type Status = "all" | "waiting" | "dead" | "clean" | "npm";

// Lich reads npm lockfiles, so a repo whose main language is not one of these probably has none.
const NPM_LANGUAGES = new Set(["JavaScript", "TypeScript", "Vue", "Svelte", "Astro", "CoffeeScript"]);
// The root listing settles it when the cabinet has it; until then the language is the hint.
const npmLike = (r: RepoView): boolean =>
  r.lock === "npm" ? true : r.lock === "other" || r.lock === "none" ? false : r.language === null || NPM_LANGUAGES.has(r.language);

const pushedTime = (r: RepoView): number => (r.pushedAt === null ? Number.NaN : Date.parse(r.pushedAt));
// Repos with no push time go last in both date orders.
function byTime(a: RepoView, b: RepoView, dir: 1 | -1): number {
  const x = pushedTime(a);
  const y = pushedTime(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
  return (x - y) * dir;
}
const deadCount = (r: RepoView): number => (r.dead === null ? -1 : r.dead.length);

const SORTS: Record<Sort, { label: string; compare: (a: RepoView, b: RepoView) => number }> = {
  oldest: { label: "Oldest push first", compare: (a, b) => byTime(a, b, 1) || a.slug.localeCompare(b.slug) },
  newest: { label: "Newest push first", compare: (a, b) => byTime(a, b, -1) || a.slug.localeCompare(b.slug) },
  name: { label: "Name, A to Z", compare: (a, b) => a.slug.localeCompare(b.slug) },
  dead: { label: "Most findings first", compare: (a, b) => deadCount(b) - deadCount(a) || a.slug.localeCompare(b.slug) },
};

const STATUSES: Record<Status, { label: string; keep: (r: RepoView) => boolean }> = {
  all: { label: "Every repo", keep: () => true },
  waiting: { label: "Not scanned", keep: (r) => r.lastScan === null && r.failed === null },
  dead: { label: "Has findings", keep: (r) => deadCount(r) > 0 },
  clean: { label: "Clean", keep: (r) => deadCount(r) === 0 },
  npm: { label: "Has package-lock.json", keep: npmLike },
};

/** How many repos "Scan the oldest" takes in one go: enough to see a pattern, few enough to wait for. */
const BATCH = 5;

// How long ago the last push was, in the words a person would use.
function pushedAgo(iso: string | null, now: number): string {
  if (iso === null) return "No pushes yet";
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000);
  if (Number.isNaN(days)) return "No push date";
  if (days < 1) return "Pushed today";
  if (days < 2) return "Pushed yesterday";
  if (days < 45) return `Pushed ${days} days ago`;
  const months = Math.round(days / 30.44);
  if (months < 18) return `Pushed ${months} months ago`;
  return `Untouched for ${Math.round(days / 365.25)} years`;
}

// The first repo worth a scan: never scanned, npm, not archived. Old repos break first.
// A real repo needs a confirmed package-lock.json; the sample has no API, so its language decides.
const worthScan = (r: RepoView): boolean =>
  r.lastScan === null && r.failed === null && !r.archived && (r.sample ? npmLike(r) : r.lock === "npm");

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

function verdict(r: RepoView, developing: boolean): { note: string; act: string } {
  if (developing) return { note: "Developing", act: "Watch it" };
  if (r.failed !== null) return { note: "No lockfile", act: "See why it failed" };
  // Before a scan nobody has read the lockfile, so there is no count to give.
  if (r.lastScan === null && r.lock === "none") return { note: "No lockfile", act: "How to add one" };
  if (r.lastScan === null && r.lock === "other") return { note: "Yarn or pnpm", act: "How to add one" };
  if (r.lastScan === null) return { note: npmLike(r) ? "Not scanned yet" : "Likely no npm", act: "Start the scan" };
  const n = r.dead?.length ?? 0;
  if (n === 0) return { note: "Clean film", act: "Open the film" };
  // "Dead" is one tier of the report; the card counts every finding, as the report's total does.
  return { note: `${n} ${n === 1 ? "finding" : "findings"}`, act: "Open the film" };
}

// One plain line under the verdict: the scan's numbers once there are some, else the repo's age
// and language, which say how likely it is to have dead packages.
function factLine(r: RepoView, now: number): string {
  if (r.failed !== null) return "Last scan found no package-lock.json.";
  if (r.lastScan !== null) {
    const n = r.dead?.length ?? 0;
    return `${formatNumber(r.packages)} packages, ${n === 0 ? "nothing to fix" : `${formatNumber(n)} ${n === 1 ? "finding" : "findings"}`}. Scanned ${r.lastScan}.`;
  }
  if (r.lock === "none") return "No package-lock.json at its root, so Lich has nothing to read.";
  if (r.lock === "other") return "Lich reads package-lock.json only, for now.";
  const lang = r.language === null ? "" : npmLike(r) ? ` ${r.language}.` : ` ${r.language}: Lich reads npm lockfiles.`;
  return `${pushedAgo(r.pushedAt, now)}.${lang}`;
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

function Jacket({ repo, slot, now, start, developing }: { repo: RepoView; slot: number; now: number; start: boolean; developing: boolean }) {
  const v = verdict(repo, developing);
  // The first repo worth a scan says so in its own pencil note, where nothing can cover it.
  const note = start && !developing ? "Start here" : v.note;
  const line = start && !developing ? `${factLine(repo, now)} Old repos break first.` : factLine(repo, now);
  const lit = repo.lastScan !== null && repo.failed === null;
  return (
    <li
      className={classes(
        "jacket",
        `t${slot % 4}`,
        repo.failed !== null && "is-failed",
        lit && "is-lit",
        lit && (repo.dead?.length ?? 0) > 0 && "is-dead",
        developing && "is-developing",
        !npmLike(repo) && repo.lastScan === null && "is-dim",
        start && "is-start",
      )}
    >
      <a href={jacketTarget(repo)} className="jacket-link">
        <span className="jacket-clip" aria-hidden="true" />
        {/* The film on the light box: the verdict is pencilled on it, the name is printed on its label strip. */}
        <span className="jacket-film">
          <JacketFilm repo={repo} />
          <span className="jk-note hand-note">{note}</span>
          <span className="jacket-tab">
            <span className="jk-name">
              {repo.owner}/<b>{repo.name}</b>
            </span>
            {repo.visibility === "private" && <span className="jk-flag">Private</span>}
            {repo.archived && <span className="jk-flag">Archived</span>}
          </span>
        </span>
        <span className="jacket-body">
          <span className="jk-line">{line}</span>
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
  const [saved] = useState(kept);
  const [query, setQuery] = useState(() => searchFor(st) || (saved.q ?? ""));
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
  const listed = useMemo(() => (fetched.status === "ready" ? fetched.value : []), [fetched]);
  // One request asks GitHub which lockfile each real repo has, so no repo is recommended that
  // Lich cannot scan. Until it answers, nothing is recommended.
  const slugKey = listed.filter((r) => !r.sample).map((r) => r.slug).join(",");
  const [kinds, setKinds] = useState<{ key: string; map: Record<string, LockKind> } | null>(null);
  useEffect(() => {
    if (slugKey === "") return;
    let live = true;
    lockfileKinds(slugKey.split(",")).then(
      (map) => live && setKinds({ key: slugKey, map }),
      () => live && setKinds({ key: slugKey, map: {} }),
    );
    return () => {
      live = false;
    };
  }, [slugKey]);
  const kindsReady = slugKey === "" || kinds?.key === slugKey;
  const all = useMemo(
    () => listed.map((r) => (kinds?.map[r.slug] ? { ...r, lock: kinds.map[r.slug] } : r)),
    [listed, kinds],
  );
  const empty = st === "empty" || (fetched.status === "ready" && all.length === 0);
  const repos = empty ? [] : all;
  const [sort, setSort] = useState<Sort>(saved.sort !== undefined && saved.sort in SORTS ? saved.sort : "oldest");
  const [show, setShow] = useState<Show>(saved.show === "private" || saved.show === "public" ? saved.show : "all");
  const [status, setStatus] = useState<Status>(saved.status !== undefined && saved.status in STATUSES ? saved.status : "all");
  useEffect(() => {
    try {
      sessionStorage.setItem(KEPT_KEY, JSON.stringify({ q: query, sort, show, status } satisfies Kept));
    } catch {
      // Storage refused: the choices last until the page is left.
    }
  }, [query, sort, show, status]);
  const q = query.trim().toLowerCase();
  const shown = repos
    .filter((r) => r.slug.toLowerCase().includes(q) && (show === "all" || r.visibility === show) && STATUSES[status].keep(r))
    .sort(SORTS[sort].compare);
  const filtered = q !== "" || show !== "all" || status !== "all";
  const now = Date.now();
  // The hand note points at the first repo worth a scan, in the oldest-first order only.
  const startAt = sort === "oldest" && kindsReady ? shown.find(worthScan)?.slug : undefined;

  // "Scan the oldest": the next few repos worth a scan among those shown (the search and filter
  // apply), oldest push first, scanned one after another so GitHub's rate limit is not hit at
  // once. Each film develops in place.
  const { toast } = useApp();
  const real = repos.length > 0 && !repos.some((r) => r.sample);
  const queue = kindsReady ? [...shown].filter(worthScan).sort(SORTS.oldest.compare).slice(0, BATCH) : [];
  const [developing, setDeveloping] = useState<string | null>(null);
  const [batchLeft, setBatchLeft] = useState(0);
  // Fixed when the batch starts: the queue shrinks as each repo is scanned.
  const [batchTotal, setBatchTotal] = useState(0);
  const runBatch = async () => {
    if (developing !== null || queue.length === 0) return;
    let found = 0;
    let failedScans = 0;
    const batch = queue;
    setBatchTotal(batch.length);
    for (const [i, r] of batch.entries()) {
      setDeveloping(r.slug);
      setBatchLeft(batch.length - i);
      try {
        const scan = await scanFor(r.owner, r.name);
        found += scan?.dead.length ?? 0;
      } catch {
        failedScans += 1;
      }
      // The list is asked for again so the film shows its result before the next one starts.
      await refreshRepos().catch(() => undefined);
    }
    setDeveloping(null);
    setBatchLeft(0);
    const done = batch.length - failedScans;
    toast({
      text: `${formatNumber(done)} of ${formatNumber(batch.length)} scanned. ${found === 0 ? "Nothing to fix." : `${formatNumber(found)} ${found === 1 ? "finding" : "findings"}.`}${failedScans > 0 ? ` ${formatNumber(failedScans)} could not be read.` : ""}`,
    });
    if (found > 0) setSort("dead");
  };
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
  } else if (developing !== null) {
    note = `Developing ${developing}.`;
    mood = "loading";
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
        {/* Signed out there is nothing to search, sort or filter, so the tools wait for sign-in. */}
        {!signedOut && (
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
            <label className="repos-pick">
              <span className="sr-only">Show only</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as Status)} disabled={empty || loading || failed !== null}>
                {(Object.keys(STATUSES) as Status[]).map((k) => (
                  <option key={k} value={k}>
                    {STATUSES[k].label}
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
        )}
        {real && !loading && failed === null && (queue.length > 0 || developing !== null) && (
          <div className="repos-batch">
            <button type="button" className="btn btn-primary" onClick={() => void runBatch()} disabled={developing !== null} aria-busy={developing !== null}>
              {developing !== null
                ? `Scanning ${formatNumber(batchTotal - batchLeft + 1)} of ${formatNumber(batchTotal)}`
                : `Scan ${formatNumber(queue.length)} oldest ${queue.length === 1 ? "repo" : "repos"}`}
            </button>
            <p className="repos-batch-note">
              {filtered ? "From the repos shown, one" : "One"} after another, oldest push first. Each scan reads only the lockfile and
              changes nothing.
            </p>
          </div>
        )}
        {/* Any public repo can be scanned from here too, not only the ones the app is installed on. */}
        <div className="repos-public">
          <p className="repos-public-h">Or scan any public repo</p>
          <PublicScan />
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
        <div className="drawer-inside is-lightbox">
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
                  <>No repos in the cabinet match those filters.</>
                )}
              </p>
              <div className="ce-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setQuery("");
                    setShow("all");
                    setStatus("all");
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
                <Jacket key={r.slug} repo={r} slot={all.indexOf(r)} now={now} start={r.slug === startAt} developing={r.slug === developing} />
              ))}
            </ul>
          )}
        </div>
        {!empty && failed === null && all.some((r) => r.sample) && <SampleStamp className="repos-stamp" tilt={-5} />}
      </div>
    </main>
  );
}
