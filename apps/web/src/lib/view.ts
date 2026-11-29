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

/** One line of a diff: its mark, then the text. */
export type DiffLine = readonly [" " | "+" | "-", string];
export type DiffFile = { path: string; note?: string; lines: DiffLine[] };
/** The skeleton bone the revival's plate shows. */
export type PlateBone = "url-regex" | "request" | "left-pad";
/** Everything the revival page shows about one revival. */
export type RevivalDetail = {
  pkg: string;
  /** The published name, @lich-afterlife/<pkg>. */
  name: string;
  version: string;
  /** The version of the original that this revival fixes. */
  original: string;
  status: RevivalView["status"];
  projects: number;
  /** Recorded calls in the whole pile, all projects together. */
  calls: number;
  revivedOn: string;
  /** When the fixed original version was released, as month and year. */
  releasedOn: string;
  cause: string;
  fix: string;
  /** The Repo_Path of the revival's Kiro spec in the afterlife repo. */
  spec: string;
  plate: PlateBone;
  /** Set when the original released its own fix. */
  retiredBy: { version: string; note: string } | null;
  diff: DiffFile[];
  /** The quarter, 0 to 51 from 2014 Q1, where the original's activity stops. */
  beatFrom: number;
  /** The quarter where the revival's activity starts. */
  beatRevival: number;
  /** The proof report in a sample repo, for the one revival that has it. */
  proofHref: string | null;
};
/** The numbers the how-it-works screen states. */
export type HowFacts = {
  packages: number;
  osvQueries: number;
  fractures: number;
  calls: number;
  tests: number;
  inputs: number;
  proofProjects: number;
  credits: number;
  revivals: number;
  projects: number;
  aliveAt: number;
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
