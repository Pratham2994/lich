import type { RouteName } from "../router";
import { lazyScreen, type LazyScreen, type Screen } from "../shell/lazy";
// The Landing is the first thing most visitors see, so it is in the main
// chunk and never waits on a fetch.
import { Landing } from "./landing";

// Each screen folder has one entry module, its index.ts, with a named export
// per screen. A screen task replaces what sits behind that export and never
// needs to touch this file.

// Both screens of the sign-in folder come from one import, so they share a chunk.
const signIn = lazyScreen(() => import("./sign-in").then((m) => m.SignIn));
const callback = lazyScreen(() => import("./sign-in").then((m) => m.Callback));
const install = lazyScreen(() => import("./install").then((m) => m.Install));
const repos = lazyScreen(() => import("./repos").then((m) => m.Repos));
const scanning = lazyScreen(() => import("./scanning").then((m) => m.Scanning));
const result = lazyScreen(() => import("./result").then((m) => m.Result));
const afterlife = lazyScreen(() => import("./afterlife").then((m) => m.Afterlife));
const revival = lazyScreen(() => import("./revival").then((m) => m.Revival));
const how = lazyScreen(() => import("./how").then((m) => m.How));
const unknown = lazyScreen(() => import("./not-found").then((m) => m.NotFound));

const pkg = lazyScreen(() => import("./package").then((m) => m.Package));
// Revive and Live come from one folder, so they share a chunk.
const revive = lazyScreen(() => import("./revive").then((m) => m.Revive));
const live = lazyScreen(() => import("./revive").then((m) => m.Live));
const soul = lazyScreen(() => import("./soul").then((m) => m.Soul));
const proof = lazyScreen(() => import("./proof").then((m) => m.Proof));
const LAZY: readonly LazyScreen[] = [signIn, callback, install, repos, scanning, result, pkg, revive, live, soul, proof, afterlife, revival, how, unknown];

/** The screen for each route name. Every route has its screen. */
export const SCREENS: Readonly<Record<RouteName, Screen>> = {
  landing: Landing,
  "sign-in": signIn,
  callback,
  install,
  repos,
  scanning,
  result,
  package: pkg,
  revive,
  live,
  soul,
  proof,
  afterlife,
  revival,
  how,
  unknown,
};

/**
 * Fetches every screen chunk not loaded yet. Never rejects: a chunk that
 * fails here is fetched again when its screen is opened.
 */
export function preloadScreens(): Promise<void> {
  return Promise.allSettled(LAZY.map((screen) => screen.preload())).then(() => undefined);
}
