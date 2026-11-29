// Types only. The parent (check, replay, side) and the Worker share them, and src/index.ts
// exports them so that later specs can write Extensions against the same shapes.
import type {
  AdvisoryResult,
  DeadReasonEntry,
  FailureEntry,
  MutationResult,
  NodeCompatResult,
  NotProvableEntry,
  ProofReport,
  ReportDiff,
  SafetyCheck,
  Seed,
  SoulDocument,
  TaggedValue,
} from "@lich/core";

// ---------------------------------------------------------------------------------------------
// Call_Outcome

export type CallOutcome =
  | (OutcomeParts & { readonly kind: "returned"; readonly value: TaggedValue })
  | (OutcomeParts & { readonly kind: "threw"; readonly value: TaggedValue })
  | (OutcomeParts & { readonly kind: "timeout"; readonly limitMs: number })
  | (OutcomeParts & {
      readonly kind: "crashed";
      readonly exitCode?: number;
      readonly signal?: string;
      // Set when the stderr tail says the heap ran out, so a mismatch can name the Memory_Limit.
      readonly heapOverflow?: boolean;
    })
  | (OutcomeParts & {
      readonly kind: "blocked";
      readonly restriction: Restriction;
      readonly detail: string; // one line
    })
  | (OutcomeParts & { readonly kind: "not-run"; readonly reason: NotRunReason });

// `process` covers child processes, threads, WASI and addons, which the permission model also refuses.
// `network` is the Network_Guard: network blocked by a guard, not a hard boundary.
export type Restriction = "file-access" | "code-generation" | "network" | "process";

// `rebuild-failed`: after a restart, every call of the soul that already ran on that side runs
// again. When one of those Rebuild_Calls times out or crashes, every later call of the soul on
// that side gets this reason and is never sent.
// `not-provable`: a call a Not_Provable_Entry names whose arguments hold a marker, so it cannot be
// rebuilt and is never sent. It is outside the counts, but an Extension still reads its outcome.
export type NotRunReason =
  | "missing-instance"
  | "missing-callback"
  | "nested-call"
  | "rebuild-failed"
  | "load-failed"
  | "not-provable";

export interface OutcomeParts {
  readonly stateBefore?: Readonly<Record<string, TaggedValue>>;
  readonly stateAfter?: Readonly<Record<string, TaggedValue>>;
  readonly args?: readonly TaggedValue[]; // live arguments of a callback call
  readonly extraInvocations?: readonly Invocation[];
  // Kept even when the package caught the guard's error, so a swallowed attempt still shows.
  readonly networkAttempts?: readonly NetworkAttempt[];
  readonly ms?: number; // run time measured in the Side_Process
}

export interface NetworkAttempt {
  readonly api: string;
  readonly target: string;
}

// One live invocation of a Callback_Stand_In. Each argument is its own Tagged_Value from its own
// `encode` call, so the arguments never share Reference_Ids.
export interface Invocation {
  readonly callbackId: string;
  readonly index: number; // k for the k-th invocation of this Callback_Id
  readonly args: readonly TaggedValue[];
  readonly during?: number; // Call_Position running at the time, or else the last one started
  readonly extra?: true; // past the recorded count, so it is a difference in `during`
}

// A regular expression a package built while its calls ran.
export interface RegExpSource {
  readonly source: string;
  readonly flags: string;
}

// ---------------------------------------------------------------------------------------------
// Messages over the IPC channel. Every package value in them is a Tagged_Value in JSON.

export type ParentMessage =
  | LoadMessage
  | RunMessage
  | RebuildMessage
  | ResumeMessage
  | FinishMessage;

export type WorkerMessage =
  | ReadyMessage
  | LoadFailedMessage
  | RunningMessage
  | RanMessage
  | RebuiltMessage
  | FinishedMessage;

// The soul goes to the Worker once per Side_Process, so later messages carry only positions.
export interface LoadMessage {
  readonly op: "load";
  readonly packageName: string;
  readonly soul: SoulDocument;
  readonly perCallMs: number; // bounds the Worker's own wait for settlements
  // True on both sides of a replay that asks for the RegExps the package builds.
  readonly collectRegExps?: boolean;
}

export interface RunMessage {
  readonly op: "run";
  readonly positions: readonly number[];
  readonly single: boolean; // true: one call, with a `running` message before it starts
}

export interface RebuildMessage {
  readonly op: "rebuild";
  readonly positions: readonly number[];
  readonly single: boolean;
}

export interface ResumeMessage {
  readonly op: "resume";
  readonly next: number; // the Call_Position of the next call to send, the new Started
  readonly callbackCounts: Readonly<Record<string, number>>; // live invocations per Callback_Id
}

export interface FinishMessage {
  readonly op: "finish";
}

export interface LiveEnv {
  readonly node: string; // process.versions.node
  readonly locale: string;
  readonly timeZone: string;
}

export interface ReadyMessage {
  readonly op: "ready";
  readonly env: LiveEnv;
}

export interface LoadFailedMessage {
  readonly op: "load-failed";
  readonly error: string; // the first line of the load error
}

export interface RunningMessage {
  readonly op: "running";
  readonly position: number;
}

// A promise or iterator result that moved on since the last reply. The parent keeps the latest
// value per position.
export interface ValueUpdate {
  readonly position: number;
  readonly value: TaggedValue;
}

export interface RanMessage {
  readonly op: "ran";
  readonly outcomes: readonly CallOutcome[]; // one per position sent, in the same order
  readonly invocations: readonly Invocation[];
  readonly updates: readonly ValueUpdate[];
  readonly regexps?: readonly RegExpSource[]; // new since the last reply
}

export interface RebuiltMessage {
  readonly op: "rebuilt";
  readonly ms: readonly number[]; // run time per Rebuild_Call, in the order sent
}

export interface FinishedMessage {
  readonly op: "finished";
  readonly invocations: readonly Invocation[];
  readonly updates: readonly ValueUpdate[];
  readonly regexps?: readonly RegExpSource[]; // new since the last reply
}

// ---------------------------------------------------------------------------------------------
// Check input and result

export interface CheckInput {
  readonly souls: readonly SoulDocument[]; // non-empty
  readonly oldPackage: OldPackage;
  readonly newDir: string; // path of the New_Dir
  readonly aiCredits: number; // finite, 0 or more
  readonly limits?: Partial<Limits>;
  readonly extensions?: readonly Extension[];
}

export interface OldPackage {
  readonly name: string;
  readonly version: string; // exact
  readonly pins: readonly DependencyPin[];
  readonly tarballCache?: string; // folder
  readonly registry?: string; // default "https://registry.npmjs.org"
}

// One dependency as the project's lockfile gives it.
export interface DependencyPin {
  readonly name: string;
  readonly version: string;
  readonly integrity: string; // SRI token
}

export interface Limits {
  readonly perCallMs: number; // default 1,000
  readonly batchMs: number; // default 3,000
  readonly batchSize: number; // default 250
  readonly memoryMb: number; // default 64
  readonly failureLimit: number; // default 100
}

export type CheckResult = ReportResult | EnvironmentMismatchResult;

export interface ReportResult {
  readonly kind: "report";
  readonly report: ProofReport;
  readonly firstDifference?: FirstDifference;
}

export interface FirstDifference {
  readonly soulChecksum: string;
  readonly call: number;
}

// The live old version did not behave as the recording did, so the revival is not blamed and
// there is no ProofReport.
export interface EnvironmentMismatchResult {
  readonly kind: "environment-mismatch";
  readonly soulChecksum: string;
  readonly fields?: readonly {
    readonly field: "node" | "locale" | "timeZone";
    readonly recorded: string;
    readonly live: string;
  }[];
  readonly call?: {
    readonly position: number;
    readonly recorded: CallOutcome;
    readonly live: CallOutcome;
    readonly limitReached?: string; // for example "Per_Call_Limit 1000 ms"
  };
}

// ---------------------------------------------------------------------------------------------
// Replay results

export interface SoulReplay {
  readonly soul: SoulDocument;
  readonly calls: readonly ReplayedCall[]; // one per Call_Position
  readonly addedNotProvable: readonly NotProvableEntry[]; // for calls on objects never made
  // The RegExps each side built, when the replay asked for them.
  readonly oldRegExps?: readonly RegExpSource[];
  readonly newRegExps?: readonly RegExpSource[];
}

export interface ReplayedCall {
  readonly position: number;
  readonly group: "replayed" | "excluded" | "orphan";
  readonly old: CallOutcome;
  readonly new: CallOutcome;
  readonly matched: boolean; // after Behaviour_Match; false for excluded and orphan
  // The raw match of this call's own outcomes, before Behaviour_Match. False for excluded and
  // orphan. The First_Difference reads this, so it names a call that went wrong on its own.
  readonly ownMatched: boolean;
  // Set only when ownMatched is true and matched is false: the Call_Position of the earliest later
  // Replayed_Call whose own outcomes differed and that made this one unmatched through
  // Behaviour_Match, followed through a chain of objects made by objects.
  readonly failedThrough?: number;
}

// ---------------------------------------------------------------------------------------------
// Installed sides

export interface InstalledSides {
  readonly workFolder: string; // real path
  readonly dependencyFolder: string; // <workFolder>/node_modules, shared by both sides
  readonly old: SideFolder;
  readonly new: SideFolder;
}

// `folder` is the side's root, such as <workFolder>/old. The package itself sits in
// <folder>/node_modules/<name>, so Node finds it and then the shared dependencies by plain lookup.
export interface SideFolder {
  readonly folder: string;
  readonly name: string;
  readonly version: string;
  readonly packageJson: Readonly<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------------------------
// Extension hooks. Later specs add variants, advisories, safety checks and mutation testing as
// Extensions, so the replay code never changes for them.

export interface Extension {
  readonly name: string; // stepMs key "ext:<name>"
  run(context: ExtensionContext): Promise<ExtensionResult>;
}

export interface ExtensionContext {
  readonly sides: InstalledSides;
  readonly limits: Limits;
  readonly replays: readonly SoulReplay[];
  // Runs a soul the Extension built on fresh Side_Processes, with no check against a recording.
  replay(soul: SoulDocument, options?: ExtensionReplayOptions): Promise<SoulReplay>;
  prepareNewSide(dir: string): Promise<SideFolder>;
  compare(a: CallOutcome, b: CallOutcome, soul: SoulDocument, position: number): boolean;
}

export interface ExtensionReplayOptions {
  readonly limits?: Partial<Limits>; // for example a longer Per_Call_Limit for timing
  readonly nodePath?: string; // replay on another Node
  readonly newSide?: SideFolder; // for example a mutant from prepareNewSide
  readonly collectRegExps?: boolean; // fills SoulReplay.oldRegExps and newRegExps from both sides
}

export interface ExtensionResult {
  readonly patch?: ReportPatch;
  readonly failures?: readonly FailureEntry[]; // `from` must be { variant }
  // `pass` never lifts a `fail` that the replay or the safety entries give.
  readonly verdict?: "pass" | "fail" | "weak";
}

export interface ReportPatch {
  readonly variantsRun?: number;
  readonly variantsMatched?: number;
  readonly seed?: Seed;
  readonly deadReasons?: readonly DeadReasonEntry[];
  readonly advisories?: readonly AdvisoryResult[];
  readonly safety?: readonly SafetyCheck[]; // merged by `name`
  readonly mutation?: MutationResult;
  readonly nodeCompat?: NodeCompatResult;
  readonly diff?: ReportDiff;
  readonly specRef?: string;
}
