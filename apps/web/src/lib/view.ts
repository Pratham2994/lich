// The types the screens read. They are shaped for what each screen shows and
// never import @lich/core, so a change to the core types stays inside api.ts.

export type FixKindView = "remove" | "replace" | "revive";

export type ReasonWord = "advisory" | "deprecated" | "archived" | "stale";

export type UserView = { login: string; name: string; initials: string };

export type RepoView = {
  owner: string;
  name: string;
  /** "acme/linkboard" */
  slug: string;
  visibility: "private" | "public";
  /** "27 Nov 2026", or null when the repo was never scanned */
  lastScan: string | null;
  packages: number;
  /** Dead package names, or null when there is no scan result */
  dead: string[] | null;
  failed: "no-lockfile" | null;
};

export type DeadView = {
  id: string;
  letter: string;
  version: string;
  pulse: number;
  reasons: ReasonWord[];
  reasonText: string;
  note: string;
  /** The Forecast sentence the result screen shows */
  forecast: string;
  /** "April 2019" */
  lastRelease: string;
  callSites: number;
  direct: boolean;
  parent: string | null;
  advised: FixKindView;
  fixes: Record<FixKindView, { label: string; detail: string }>;
  revival: { name: string; version: string; projects: number } | null;
  /** 52 quarters from 2014 Q1 to 2026 Q4, each from 0 to 1 */
  beat: number[];
};

export type ScanStep = {
  id: "lock" | "osv" | "npm" | "gh" | "e18e";
  label: string;
  detail: string;
};

export type ScanView = {
  repo: RepoView;
  total: number;
  dead: DeadView[];
  steps: ScanStep[];
};

export type RevivalView = {
  pkg: string;
  version: string;
  projects: number;
  souls: number;
  status: "alive" | "not alive" | "retired";
};

export type SkeletonTree = {
  /** The skull: the project itself */
  root: string;
  /** 5 neck bones */
  cervical: string[];
  /** 8 chest vertebrae, one rib per child package */
  thoracic: { name: string; children: string[] }[];
  /** 5 lower-back bones */
  lumbar: string[];
};

export type ReplayRow = {
  call: string;
  before: string;
  after: string;
  bug?: boolean;
};
