import { useSyncExternalStore } from "react";

// Real paths through the History API, with the same paths as X's hash routes.
// No router library: the app needs one table, one parser and one link
// listener, and this file is all three.

export type Room = "lobby" | "radiology" | "morgue" | "seance" | "darkroom" | "archive";
export type Floor = "G" | "B1" | "B2" | "B3" | "B4" | "B5";

export type RouteName =
  | "landing"
  | "sign-in"
  | "callback"
  | "install"
  | "repos"
  | "scanning"
  | "result"
  | "package"
  | "revive"
  | "live"
  | "soul"
  | "proof"
  | "afterlife"
  | "revival"
  | "how"
  | "unknown";

export type Params = { owner?: string; name?: string; pkg?: string };

export type Route = {
  name: RouteName;
  /** The path as the address writes it, with no trailing slash except "/". */
  path: string;
  params: Params;
  /** The ?state= value. A screen shows its default state for one it does not know. */
  state: string | null;
  query: URLSearchParams;
  room: Room;
  /** name + ":" + path, so it changes only when the screen changes, not its state. */
  key: string;
  /** False where the Being_Built_Screen stands in for a room a later spec builds. */
  built: boolean;
};

type TitleParts = { owner: string; name: string; pkg: string };

/** One row of the route table. A row that is not built names its Being_Built_Screen. */
export type RouteRow = {
  /** The pattern: a part starting with ":" is a parameter. "" for the fallback. */
  path: string;
  room: Room;
  floor: Floor;
  title: (p: TitleParts) => string;
} & ({ built: true } | { built: false; beingBuilt: string });

// The whole table lives here so that no screen task needs to edit this file.
export const ROUTES: Readonly<Record<RouteName, RouteRow>> = {
  landing: {
    path: "/",
    room: "radiology",
    floor: "B1",
    title: () => "Lich: dead npm packages, revived with proof",
    built: true,
  },
  "sign-in": {
    path: "/sign-in",
    room: "lobby",
    floor: "G",
    title: () => "Sign in · Lich",
    built: true,
  },
  callback: {
    path: "/auth/callback",
    room: "lobby",
    floor: "G",
    title: () => "Signing in · Lich",
    built: true,
  },
  install: {
    path: "/install",
    room: "lobby",
    floor: "G",
    title: () => "Install the GitHub App · Lich",
    built: true,
  },
  repos: {
    path: "/repos",
    room: "radiology",
    floor: "B1",
    title: () => "Your repos · Lich",
    built: true,
  },
  scanning: {
    path: "/repo/:owner/:name/scanning",
    room: "radiology",
    floor: "B1",
    title: (p) => `Scanning ${p.owner}/${p.name} · Lich`,
    built: true,
  },
  result: {
    path: "/repo/:owner/:name",
    room: "radiology",
    floor: "B1",
    title: (p) => `${p.owner}/${p.name} · Lich`,
    built: true,
  },
  package: {
    path: "/repo/:owner/:name/:pkg",
    room: "morgue",
    floor: "B2",
    title: (p) => `${p.pkg} · ${p.owner}/${p.name} · Lich`,
    built: true,
  },
  revive: {
    path: "/repo/:owner/:name/:pkg/revive",
    room: "morgue",
    floor: "B2",
    title: (p) => `Revive ${p.pkg} · Lich`,
    built: true,
  },
  live: {
    path: "/repo/:owner/:name/:pkg/live",
    room: "morgue",
    floor: "B2",
    title: (p) => `Reviving ${p.pkg} · Lich`,
    built: true,
  },
  soul: {
    path: "/repo/:owner/:name/:pkg/soul",
    room: "seance",
    floor: "B3",
    title: (p) => `The soul of ${p.pkg} · Lich`,
    built: true,
  },
  proof: {
    path: "/repo/:owner/:name/:pkg/proof",
    room: "darkroom",
    floor: "B4",
    title: (p) => `Proof report: ${p.pkg} · Lich`,
    built: true,
  },
  afterlife: {
    path: "/afterlife",
    room: "archive",
    floor: "B5",
    title: () => "The afterlife · Lich",
    built: true,
  },
  revival: {
    path: "/afterlife/:pkg",
    room: "archive",
    floor: "B5",
    title: (p) => `@lich-afterlife/${p.pkg} · Lich`,
    built: true,
  },
  how: {
    path: "/how-it-works",
    room: "lobby",
    floor: "G",
    title: () => "How Lich works",
    built: true,
  },
  unknown: {
    path: "",
    room: "radiology",
    floor: "B1",
    title: () => "Lich",
    built: true,
  },
};

// X's order. It matters where two patterns fit one path: /scanning has to be
// tried before /:pkg, or a scan would open as a package.
const ORDER: readonly Exclude<RouteName, "unknown">[] = [
  "landing",
  "sign-in",
  "callback",
  "install",
  "repos",
  "afterlife",
  "revival",
  "how",
  "scanning",
  "revive",
  "live",
  "soul",
  "proof",
  "package",
  "result",
];

const PARAM_KEYS = new Set<string>(["owner", "name", "pkg"]);

function isParamKey(key: string): key is keyof Params {
  return PARAM_KEYS.has(key);
}

// Raw (still encoded) parameter values when the path fits the pattern, or null.
function capture(pattern: string, parts: readonly string[]): Params | null {
  const want = pattern.split("/").slice(1);
  if (want.length !== parts.length) return null;
  const raw: Params = {};
  for (const [i, w] of want.entries()) {
    const part = parts[i] ?? "";
    if (w.startsWith(":")) {
      const key = w.slice(1);
      // An empty part never fills a parameter, as in X's [^/]+.
      if (part === "" || !isParamKey(key)) return null;
      raw[key] = part;
    } else if (w !== part) {
      return null;
    }
  }
  return raw;
}

function decodeParams(raw: Params): Params | null {
  const params: Params = {};
  try {
    for (const key of ["owner", "name", "pkg"] as const) {
      const value = raw[key];
      if (value !== undefined) params[key] = decodeURIComponent(value);
    }
  } catch {
    // A malformed escape such as %E0%A4 cannot name a screen.
    return null;
  }
  return params;
}

function routeOf(
  name: RouteName,
  path: string,
  params: Params,
  state: string | null,
  query: URLSearchParams,
): Route {
  const row = ROUTES[name];
  return { name, path, params, state, query, room: row.room, key: `${name}:${path}`, built: row.built };
}

export function parse(location: { pathname: string; search: string }): Route {
  const pathname = location.pathname || "/";
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const query = new URLSearchParams(location.search);
  // "?state=" with no value is the same as no state.
  const state = query.get("state") || null;
  const parts = path.split("/").slice(1);

  for (const name of ORDER) {
    const raw = capture(ROUTES[name].path, parts);
    if (raw === null) continue;
    const params = decodeParams(raw);
    if (params === null) break;
    return routeOf(name, path, params, state, query);
  }
  // No params, so the Being_Built_Screen offers no way back to a repo that is not there.
  return routeOf("unknown", path, {}, state, query);
}

/** The document title for a route. */
export function titleOf(route: Route): string {
  const p = route.params;
  return ROUTES[route.name].title({ owner: p.owner ?? "", name: p.name ?? "", pkg: p.pkg ?? "" });
}

export function repoPath(owner: string, name: string): string {
  return `/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

/**
 * The sign-in page, set to bring the visitor back to this page once GitHub signs them in,
 * with its query, so an open fix popup (?fix=) opens again. From the landing it goes on to the repos.
 */
export function signInHref(): string {
  const { pathname, search } = location;
  if (pathname.startsWith("/sign-in")) return pathname + search;
  if (pathname === "/" || pathname.startsWith("/auth/")) return "/sign-in";
  return `/sign-in?to=${encodeURIComponent(pathname + search)}`;
}

/**
 * Same path, new Screen_State. Keeps every other query value, such as ?pick=,
 * and drops ?state= for null.
 */
export function withState(route: Route, state: string | null): string {
  const q = new URLSearchParams(route.query);
  if (state) q.set("state", state);
  else q.delete("state");
  const s = q.toString();
  return route.path + (s ? `?${s}` : "");
}

// History entries.

/** What each history entry carries. idx counts up from the first entry of the visit. */
export type EntryState = { idx: number };

function readEntry(state: unknown): EntryState | null {
  if (typeof state !== "object" || state === null) return null;
  const { idx } = state as Record<string, unknown>;
  return typeof idx === "number" ? { idx } : null;
}

/** The current entry's state. An entry this app did not write counts as idx 0. */
export function currentEntry(): EntryState {
  return readEntry(history.state) ?? { idx: 0 };
}

const listeners = new Set<() => void>();
let started = false;
let snapshot: { href: string; route: Route } | null = null;

function here(): string {
  return location.pathname + location.search;
}

function notify(): void {
  for (const listener of listeners) listener();
}

// useSyncExternalStore needs the same object back while the address is the
// same, or it would re-render for ever.
function currentRoute(): Route {
  const href = here();
  if (snapshot === null || snapshot.href !== href) {
    snapshot = { href, route: parse(location) };
  }
  return snapshot.route;
}

// Short addresses for a screen. /tour opens the sample patient, the only place sample data
// lives; How it works links there and nothing else does.
export const TOUR_PATH = "/tour";
const ALIASES: Readonly<Record<string, string>> = { [TOUR_PATH]: "/repo/acme/linkboard" };
const unalias = (pathname: string): string => ALIASES[pathname.replace(/\/$/, "") || "/"] ?? pathname;

// Started on first use rather than on import, so importing the table alone
// touches no browser global.
function start(): void {
  if (started) return;
  started = true;
  const real = unalias(location.pathname);
  if (real !== location.pathname) history.replaceState(history.state, "", real + location.search + location.hash);
  if (readEntry(history.state) === null) history.replaceState({ idx: 0 }, "");
  window.addEventListener("popstate", notify);
  document.addEventListener("click", onLinkClick);
}

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current route. Re-renders on every history change. */
export function useRoute(): Route {
  return useSyncExternalStore(subscribe, currentRoute);
}

/**
 * Push a new entry, or replace the current one for a move the app makes by
 * itself. A replace keeps the entry's idx.
 */
export function navigate(href: string, opts: { replace?: boolean } = {}): void {
  start();
  const url = new URL(href, location.href);
  url.pathname = unalias(url.pathname);
  const target = url.pathname + url.search + url.hash;
  const { idx } = currentEntry();
  if (opts.replace) {
    history.replaceState({ idx }, "", target);
  } else {
    // A double click must not add a second entry for the same screen.
    if (url.pathname + url.search === here()) return;
    history.pushState({ idx: idx + 1 }, "", target);
  }
  notify();
}

export function back(): void {
  history.back();
}

// Screens write plain <a href>. Only a plain left click on a link into the
// app is taken over; every other click stays with the browser, so a modifier
// key or the middle button still opens a new tab.
function onLinkClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest("a") : null;
  if (!(a instanceof HTMLAnchorElement) || !a.hasAttribute("href")) return;
  if (a.hasAttribute("target") || a.hasAttribute("download")) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;
  // A fragment of the page already shown is the browser's to scroll to.
  if (url.hash !== "" && url.pathname + url.search === here()) return;
  e.preventDefault();
  navigate(url.pathname + url.search + url.hash);
}
