// The types the screens read. They are shaped for what each screen shows and
// never import @lich/core, so a change to the core types stays inside api.ts.

export type FixKindView = "remove" | "replace" | "revive";

/** What the scan advises for one package. Wider than the three doors. */
export type StepView =
  | "update"
  | "upgrade"
  | "update-parent"
  | "override"
  | "replace"
  | "remove"
  | "revive"
  | "use-revival"
  | "watch"
  | "fine";

/** The group a finding sits in on the result screen. */
export type TierView = "dead" | "fix-now" | "plan" | "fine";

/**
 * One line of the Pulse breakdown: points off the health score and the evidence. Identical
 * lines (three high-risk holes fixed in the same version) are one line with a count, the
 * total points, and every advisory's link.
 */
export type PulseLine = { points: number; label: string; source: string | null; count: number; more: string[] };

export type ReasonWord = "advisory" | "deprecated" | "archived" | "stale";

export type UserView = { login: string; name: string; initials: string; sample: boolean };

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
  sample: boolean;
  /** When code was last pushed (ISO time), or null when GitHub has none */
  pushedAt: string | null;
  /** GitHub's main language, or null */
  language: string | null;
  archived: boolean;
  /** Which lockfile the repo has at its root, once the cabinet has asked; see api/_lib/lockfiles.ts */
  lock?: "npm" | "other" | "none" | "unknown";
};

export type DeadView = {
  id: string;
  letter: string;
  version: string;
  /** Every version the lockfile installs, the first one being `version` */
  versions: string[];
  /** When several versions are installed: each one with the dependency path to that copy. */
  copies: { version: string; path: string[]; parents: string[] }[];
  /** The advisories against the installed versions, each with a page to read it on */
  advisories: { id: string; url: string; severity: string; range: string; fixed: string }[];
  /** Health from 0 to 100, 100 healthy */
  pulse: number;
  /** Every point taken off the health score, with its source */
  breakdown: PulseLine[];
  tier: TierView;
  step: StepView;
  /** The verb for the advised step: "Update", "Upgrade", "Update simple-git", "Override" */
  stepLabel: string;
  /** What to run or change, when one line says it */
  command: string | null;
  /** Why this step, in one or two sentences */
  advice: string;
  /** The package to move to, when the step names one */
  target: string | null;
  /** Installed only for development */
  dev: boolean;
  reasons: ReasonWord[];
  reasonText: string;
  /** null when the API gives no note */
  note: string | null;
  /** The Forecast sentence the result screen shows, or null */
  forecast: string | null;
  /** "April 2019", or null */
  lastRelease: string | null;
  /** null when the scan does not count call sites */
  callSites: number | null;
  direct: boolean;
  parent: string | null;
  /** The chain from a direct package down to this one, empty when direct */
  path: string[];
  /** The replacements the scan names. Empty on a sample and when it names none. */
  replacements: string[];
  /** The door that holds the advised step, or null when nothing needs doing */
  advised: FixKindView | null;
  /** The advised line is always set. The other two are null on a real scan. */
  fixes: Record<FixKindView, { label: string; detail: string | null }>;
  revival: { name: string; version: string; projects: number } | null;
  /** 52 quarters from 2014 Q1 to 2026 Q4, each from 0 to 1 */
  beat: number[];
  sample: boolean;
};

export type ScanStep = {
  id: "lock" | "osv" | "npm" | "gh" | "e18e";
  label: string;
  detail: string;
};

/** What the scan read and which sources answered, as the film's foot states it. */
export type ScanFacts = {
  /** "package-lock v3" */
  lockfile: string;
  packages: number;
  /** The sources asked, by the name the screens use, split by whether they answered */
  answered: string[];
  silent: string[];
  /** Packages that a source could not check */
  notChecked: number;
  incomplete: boolean;
};

export type ScanView = {
  repo: RepoView;
  total: number;
  dead: DeadView[];
  steps: ScanStep[];
  /** Direct dependencies Forecast flags for a closer look, with a score from 0 to 100. */
  watch: { name: string; version: string; score: number }[];
  sample: boolean;
  /** Left out where no scan result stands behind the view, such as the empty board while it loads */
  facts?: ScanFacts;
};

export type RevivalView = {
  pkg: string;
  version: string;
  projects: number;
  /** null when the catalogue does not give it */
  souls: number | null;
  sample: boolean;
  status: "alive" | "not alive" | "retired";
  /** The day of the last nightly check, as "27 Nov 2026", or null */
  checkedOn: string | null;
  /** True when that check ran today or last night */
  checkedLastNight: boolean;
  /** The day the revival was published, as "2026-11-02", or null when the catalogue does not give it */
  revivedAt: string | null;
};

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
  calls: number | null;
  revivedOn: string | null;
  /** When the fixed original version was released, as month and year. */
  releasedOn: string | null;
  cause: string;
  fix: string | null;
  /** The Repo_Path of the revival's Kiro spec in the afterlife repo. */
  spec: string;
  plate: PlateBone;
  /** Set when the original released its own fix. */
  retiredBy: { version: string; note: string } | null;
  diff: DiffFile[];
  sample: boolean;
  /** The quarter, 0 to 51 from 2014 Q1, where the original's activity stops. */
  beatFrom: number;
  /** The quarter where the revival's activity starts. */
  beatRevival: number;
  /** The proof report in a sample repo, for the one revival that has it. */
  proofHref: string | null;
  /** The day of the last nightly check, as "27 Nov 2026", or null */
  checkedOn: string | null;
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
/** A change Lich can open as a pull request through the lich-fix workflow. */
export type FixRequest =
  | { kind: "update"; command: string }
  | { kind: "replace"; target: string }
  | { kind: "remove"; instead?: string };
export type RedirectSheet = {
  kind: "redirect";
  title: string;
  line: string;
  why: string[];
  /** What to run or change, shown with a copy button */
  command?: string;
  /** The fix the popup offers instead. Left out where the sheet only informs. */
  instead?: FixKindView;
  insteadLabel?: string;
  /** Signed in, Lich opens this change as a pull request instead of the user running it. */
  fix?: FixRequest;
  sites?: { label: string; list: CallSite[] };
  /**
   * Each installed version, the path to every copy of it, and the advisories whose range covers it,
   * for a fix the person must review.
   */
  copies?: { version: string; count: number; parents: string[]; holes: { id: string; url: string; severity: string; fixed: string }[] }[];
  /** The one plain next step after a review of the copies. */
  next?: string;
};
export type ChooseSheet = { kind: "choose" };
export type FixSheet = PlanSheet | RedirectSheet | ChooseSheet;
/** What the package screen shows for one dead package. */
export type PackageSheet = {
  /** Which drawer of the morgue holds it */
  drawer: number;
  cause: string;
  causeShort: string;
  /** null when the scan gives no release date */
  died: string | null;
  found: string;
  sites: CallSite[];
  sheets: Record<FixKindView, FixSheet>;
};
export type LiveStep = { id: "pr" | "ci" | "soul" | "check" | "post"; label: string };
/** One step of the Lich job on a pull request, from GitHub. Times are ISO times. */
export type CheckStepView = { name: string; state: "wait" | "run" | "done" | "fail" | "skip"; startedAt: string | null; endedAt: string | null };
/** The live check of one pull request in the user's repo, as GET /api/revive reads it from GitHub. */
export type ReviveCheck = {
  pull: { number: number; url: string; branch: string; state: "open" | "closed" | "merged"; openedAt: string | null };
  /** The newest run of lich-revive.yml or lich.yml on the branch, or null when none ran yet */
  run: {
    workflow: "lich-revive" | "lich";
    state: "queued" | "running" | "done";
    conclusion: string | null;
    /** The job on GitHub */
    url: string;
    startedAt: string | null;
    endedAt: string | null;
    steps: CheckStepView[];
    /** The first line GitHub gives for a failure, or null */
    failure: string | null;
  } | null;
  /** With no run yet: the Lich workflow on the pull request that GitHub should start, or null when it carries none */
  waitsFor: "lich-revive" | "lich" | null;
  /** The proof report the pull request carries in .lich/proof/, or null */
  proof: { verdict: string; matched: number; replayed: number } | null;
  /**
   * After a Lich revive pull request is merged: "shared" when its soul goes to the afterlife,
   * "private" or "missing" when it does not. Null before the merge and for other pull requests.
   */
  afterlife: "shared" | "private" | "missing" | null;
};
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
  /** Other recorded calls of the same shape, with what each returned */
  more?: { example: string; result: string }[];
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
