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

// The package, revive, live, soul and proof screens.
export type CallSite = { file: string; line: number; code: string };
export type DiffLine = [kind: " " | "-" | "+", text: string];
export type DiffFile = { path: string; note?: string; lines: DiffLine[] };
export type PlanSheet = {
  kind: "plan";
  title: string;
  line: string;
  pr: { number: number; branch: string; title: string };
  sites?: { label: string; list: CallSite[] };
  change: DiffFile[];
  differs?: { title: string; items: string[] };
  contains?: { label: string; detail: string; code?: string }[];
  fullDiff?: DiffFile[];
  same?: string;
  patchName: string;
};
export type RedirectSheet = {
  kind: "redirect";
  title: string;
  line: string;
  why: string[];
  instead: FixKindView;
  insteadLabel: string;
  sites?: { label: string; list: CallSite[] };
};
export type ChooseSheet = { kind: "choose" };
export type FixSheet = PlanSheet | RedirectSheet | ChooseSheet;
/** What the package screen shows for one dead package. */
export type PackageSheet = {
  /** Which drawer of the morgue holds it */
  drawer: number;
  cause: string;
  causeShort: string;
  died: string;
  found: string;
  sites: CallSite[];
  sheets: Record<FixKindView, FixSheet>;
};
export type LiveStep = { id: "pr" | "ci" | "soul" | "check" | "post"; label: string };
export type SoulAnswer =
  | { kind: "yes" }
  | { kind: "no" }
  /** A short value the planchette spells */
  | { kind: "value"; spell: string }
  | { kind: "throws" };
export type SoulCall = {
  id: string;
  name: string;
  what: "call" | "read";
  count: number;
  /** What the planchette spells for it */
  spell: string;
  example: string;
  result: string;
  answer: SoulAnswer;
  note: string;
};
export type SoulFacts = {
  pkg: string;
  version: string;
  calls: number;
  tests: number;
  files: number;
  inputs: number;
  node: string;
  run: number;
  recorded: string;
  aiTests: number;
};
export type SoulView = SoulFacts & { ledger: SoulCall[] };
export type ProofView = {
  pkg: string;
  from: string;
  to: string;
  replayed: number;
  projects: number;
  pileCalls: number;
  run: number;
  date: string;
  attack: { call: string; before: string; beforeNote: string; after: string };
  slowRule: string;
  slow: { call: string; before: string; after: string; within: boolean }[];
  rule: { name: string; line: string; detail: string };
  fail: { call: string; test: string; input: string; oldAnswer: string; newAnswer: string; why: string };
  credits: number;
  spec: { path: string; lines: string[] };
  audit: { t: string; tool: string; what: string }[];
  diff: DiffFile[];
};
