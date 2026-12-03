// The Report_Builder. Every count and every outcome in the report comes from the Call_Outcomes
// of this run (16.12). It takes the replays as data and never imports the Replay_Engine.
import {
  PROOF_REPORT_FORMAT_VERSION,
  type AdvisoryResult,
  type DeadReasonEntry,
  type FailureEntry,
  type MutationResult,
  type NodeCompatResult,
  type NotProvableEntry,
  type ProofReport,
  type ReportDiff,
  type SafetyCheck,
  type SafetyName,
  type Seed,
  type SoulCall,
  type SoulUsage,
  type TaggedValue,
  type TObjectEntry,
  type ValueTable,
  type Verdict,
} from "@lich/core";
import type {
  CallOutcome,
  ExtensionResult,
  FirstDifference,
  Invocation,
  ReplayedCall,
  SideFolder,
  SoulReplay,
} from "./protocol.js";

export interface ReportArgs {
  // Soul intake rejects a soul whose package or version differs from these, so they are also
  // the souls' own package and version (2.4).
  readonly oldPackage: { readonly name: string; readonly version: string };
  readonly newSide: SideFolder;
  readonly replays: readonly SoulReplay[]; // one per replayed soul, in Check_Input order
  readonly mocked: readonly MockedSoulEntry[];
  readonly extensions: readonly ExtensionResult[]; // in Extension list order
  readonly aiCredits: number;
  readonly failureLimit: number;
  readonly startedAt: string; // ISO 8601 UTC
  readonly endedAt: string;
  readonly stepMs: Readonly<Record<string, number>>;
}

// The Not_Provable_Entry for a soul left out because the app's tests mocked the package (2.5).
// Its detail is given without the checksum, which the builder adds like every other entry's.
export interface MockedSoulEntry {
  readonly soulChecksum: string;
  readonly entry: NotProvableEntry;
}

const SAFETY_NAMES: readonly SafetyName[] = [
  "redos",
  "no-eval",
  "no-network",
  "no-new-deps",
  "licence",
  "speed",
  "node-versions",
];

// The sha256 of the empty string. validateProofReport checks the commitment against the value.
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function buildReport(args: ReportArgs): ProofReport {
  const souls: SoulUsage[] = args.replays.map(soulUsage);
  const recordedReplayed = souls.reduce((sum, soul) => sum + soul.replayed, 0);
  const recordedMatched = souls.reduce((sum, soul) => sum + soul.matched, 0);
  const patched = applyPatches(args.extensions);

  const failures: FailureEntry[] = [];
  for (const { replay, call } of unmatchedCalls(args.replays)) {
    if (failures.length >= args.failureLimit) break;
    failures.push(failureEntry(replay, call));
  }
  // `from` of these is a variant, so they come after every soul's entries (19.4).
  for (const result of args.extensions) {
    for (const entry of result.failures ?? []) {
      if (failures.length >= args.failureLimit) break;
      failures.push(entry);
    }
  }

  const notProvable: NotProvableEntry[] = [];
  for (const replay of args.replays) {
    const checksum = replay.soul.checksum;
    for (const entry of [...replay.soul.notProvable, ...replay.addedNotProvable]) {
      notProvable.push(withSoul(checksum, entry));
    }
  }
  for (const { soulChecksum, entry } of args.mocked) notProvable.push(withSoul(soulChecksum, entry));

  // Decided after every patch, so a patched safety entry counts (18.3, 19.5).
  const verdict = verdictOf(recordedReplayed, recordedMatched, patched.safety, args.extensions);

  return {
    formatVersion: PROOF_REPORT_FORMAT_VERSION,
    package: args.oldPackage.name,
    oldVersion: args.oldPackage.version,
    // The Installer read these from the New_Side's package.json and checked them (4.6).
    fix: { kind: "revive", name: args.newSide.name, version: args.newSide.version },
    deadReasons: patched.deadReasons,
    advisories: patched.advisories,
    ...(patched.nodeCompat === undefined ? {} : { nodeCompat: patched.nodeCompat }),
    souls,
    totals: {
      recordedReplayed,
      recordedMatched,
      variantsRun: patched.variantsRun,
      variantsMatched: patched.variantsMatched,
    },
    seed: patched.seed,
    failures,
    mutation: patched.mutation,
    safety: patched.safety,
    ...(patched.diff === undefined ? {} : { diff: patched.diff }),
    ...(patched.specRef === undefined ? {} : { specRef: patched.specRef }),
    aiCredits: args.aiCredits,
    startedAt: args.startedAt,
    endedAt: args.endedAt,
    stepMs: { ...args.stepMs },
    notProvable,
    verdict,
  };
}

// The first Replayed_Call whose own outcomes differ, in the same order as the failure list
// (17.6). A call that is unmatched only through Behaviour_Match is skipped, because its own
// outcomes were equal and the author needs the call that went wrong. So the First_Difference can
// come after the first FailureEntry.
export function firstDifference(replays: readonly SoulReplay[]): FirstDifference | undefined {
  for (const { replay, call } of unmatchedCalls(replays)) {
    if (!call.ownMatched) return { soulChecksum: replay.soul.checksum, call: call.position };
  }
  return undefined;
}

// By the soul's place in the input, then by Call_Position (17.4).
function* unmatchedCalls(
  replays: readonly SoulReplay[],
): Generator<{ readonly replay: SoulReplay; readonly call: ReplayedCall }, void, undefined> {
  for (const replay of replays) {
    const calls = replay.calls
      .filter((call) => call.group === "replayed" && !call.matched)
      .toSorted((a, b) => a.position - b.position);
    for (const call of calls) yield { replay, call };
  }
}

function soulUsage(replay: SoulReplay): SoulUsage {
  const replayedCalls = replay.calls.filter((call) => call.group === "replayed");
  const replayed = replayedCalls.length;
  const matched = replayedCalls.filter((call) => call.matched).length;
  return {
    checksum: replay.soul.checksum,
    env: { ...replay.soul.env },
    replayed,
    matched,
    // A soul that replayed nothing has proved nothing, so it never shows as all matched.
    allMatched: replayed > 0 && matched === replayed,
  };
}

// A report entry cannot name its soul, so the checksum starts the detail (15.4).
function withSoul(checksum: string, entry: NotProvableEntry): NotProvableEntry {
  return { ...entry, detail: `${checksum}: ${entry.detail}` };
}

// ---------------------------------------------------------------------------------------------
// Extension patches

interface PatchedFields {
  variantsRun: number;
  variantsMatched: number;
  seed: Seed;
  deadReasons: DeadReasonEntry[];
  advisories: AdvisoryResult[];
  safety: SafetyCheck[];
  mutation: MutationResult;
  nodeCompat: NodeCompatResult | undefined;
  diff: ReportDiff | undefined;
  specRef: string | undefined;
}

// Patches apply in list order and a later patch of a field wins, except `safety`, whose entries
// merge by name so that each Extension can own its own checks (19.4).
function applyPatches(extensions: readonly ExtensionResult[]): PatchedFields {
  const out: PatchedFields = {
    variantsRun: 0,
    variantsMatched: 0,
    seed: { policy: "none", commitment: EMPTY_SHA256, value: "" },
    deadReasons: [],
    advisories: [],
    safety: [],
    mutation: { status: "not run", weakProof: false },
    nodeCompat: undefined,
    diff: undefined,
    specRef: undefined,
  };
  // A Map keeps the first place of each name, so a replaced entry stays where it was.
  const safety = new Map<string, SafetyCheck>(
    SAFETY_NAMES.map((name) => [name, { name, status: "not run", detail: "" }]),
  );
  for (const { patch } of extensions) {
    if (patch === undefined) continue;
    if (patch.variantsRun !== undefined) out.variantsRun = patch.variantsRun;
    if (patch.variantsMatched !== undefined) out.variantsMatched = patch.variantsMatched;
    if (patch.seed !== undefined) out.seed = { ...patch.seed };
    if (patch.deadReasons !== undefined) out.deadReasons = [...patch.deadReasons];
    if (patch.advisories !== undefined) out.advisories = [...patch.advisories];
    if (patch.mutation !== undefined) out.mutation = { ...patch.mutation };
    if (patch.nodeCompat !== undefined) out.nodeCompat = { ...patch.nodeCompat };
    if (patch.diff !== undefined) out.diff = { ...patch.diff };
    if (patch.specRef !== undefined) out.specRef = patch.specRef;
    for (const entry of patch.safety ?? []) safety.set(entry.name, { ...entry });
  }
  out.safety = [...safety.values()];
  return out;
}

// ---------------------------------------------------------------------------------------------
// Verdict (Requirement 18, 19.5)

function verdictOf(
  recordedReplayed: number,
  recordedMatched: number,
  safety: readonly SafetyCheck[],
  extensions: readonly ExtensionResult[],
): Verdict {
  // A timeout, a crash, a block or a skipped Replayed_Call is never a Matched_Call, so any of
  // them makes the counts differ here. Not-provable calls are outside both counts (18.5).
  if (recordedReplayed === 0 || recordedMatched < recordedReplayed) return "fail";
  if (safety.some((entry) => entry.status === "not run" || entry.status === "fail")) return "fail";
  // An Extension that asks for `pass` changes nothing.
  const asked = extensions.map((result) => result.verdict);
  if (asked.includes("fail")) return "fail";
  if (asked.includes("weak")) return "weak";
  return "pass";
}

// ---------------------------------------------------------------------------------------------
// Failure entries (Requirement 17)

function failureEntry(replay: SoulReplay, call: ReplayedCall): FailureEntry {
  const soul = replay.soul;
  const recorded = soul.calls[call.position];
  if (recorded === undefined) {
    throw new Error(`Replayed_Call ${call.position} has no Soul_Call in soul ${soul.checksum}`);
  }
  return {
    from: { soulChecksum: soul.checksum },
    input: inputValue(call, recorded, soul.valueTable),
    oldOutcome: outcomeValue(call.old, soul.valueTable),
    newOutcome: outcomeValue(call.new, soul.valueTable),
  };
}

// FailureEntry has no field for the Call_Position, the target or the call that made this one
// unmatched through Behaviour_Match, so they go in the input (17.2, 17.7).
function inputValue(call: ReplayedCall, recorded: SoulCall, table: ValueTable): TaggedValue {
  const parts = new PartJoiner(table);
  const entries: [string, TaggedValue][] = [
    ["call", num(call.position)],
    ["kind", str(recorded.kind)],
  ];
  if (recorded.exportPath !== undefined) entries.push(["exportPath", list(recorded.exportPath.map(str))]);
  if (recorded.subpath !== undefined) entries.push(["subpath", str(recorded.subpath)]);
  if (recorded.instanceId !== undefined) entries.push(["instanceId", str(recorded.instanceId)]);
  if (recorded.member !== undefined) entries.push(["member", str(recorded.member)]);
  if (recorded.callbackId !== undefined) entries.push(["callbackId", str(recorded.callbackId)]);
  entries.push(["args", list(recorded.args.map((arg) => parts.join(arg)))]);
  if (call.failedThrough !== undefined) entries.push(["failedThrough", num(call.failedThrough)]);
  return object(entries);
}

// A timeout, a crash or a block is not a value, so each outcome is an object with an `outcome`
// entry. The run time `ms` is left out, because it differs from run to run.
function outcomeValue(outcome: CallOutcome, table: ValueTable): TaggedValue {
  const parts = new PartJoiner(table);
  const entries: [string, TaggedValue][] = [["outcome", str(outcome.kind)]];
  switch (outcome.kind) {
    case "returned":
    case "threw":
      entries.push(["value", parts.join(outcome.value)]);
      break;
    case "timeout":
      entries.push(["limitMs", num(outcome.limitMs)]);
      break;
    case "crashed":
      if (outcome.exitCode !== undefined) entries.push(["exitCode", num(outcome.exitCode)]);
      if (outcome.signal !== undefined) entries.push(["signal", str(outcome.signal)]);
      if (outcome.heapOverflow === true) entries.push(["heapOverflow", { t: "boolean", v: true }]);
      break;
    case "blocked":
      entries.push(["restriction", str(outcome.restriction)], ["detail", str(outcome.detail)]);
      break;
    case "not-run":
      entries.push(["reason", str(outcome.reason)]);
      break;
  }
  if (outcome.stateBefore !== undefined) entries.push(["stateBefore", stateValue(outcome.stateBefore, parts)]);
  if (outcome.stateAfter !== undefined) entries.push(["stateAfter", stateValue(outcome.stateAfter, parts)]);
  if (outcome.args !== undefined) entries.push(["args", list(outcome.args.map((arg) => parts.join(arg)))]);
  if (outcome.extraInvocations !== undefined && outcome.extraInvocations.length > 0) {
    entries.push(["extraInvocations", list(outcome.extraInvocations.map((inv) => invocationValue(inv, parts)))]);
  }
  return object(entries);
}

function stateValue(state: Readonly<Record<string, TaggedValue>>, parts: PartJoiner): TaggedValue {
  return object(Object.entries(state).map(([member, value]) => [member, parts.join(value)]));
}

function invocationValue(invocation: Invocation, parts: PartJoiner): TaggedValue {
  const entries: [string, TaggedValue][] = [
    ["callbackId", str(invocation.callbackId)],
    ["index", num(invocation.index)],
    ["args", list(invocation.args.map((arg) => parts.join(arg)))],
  ];
  if (invocation.during !== undefined) entries.push(["during", num(invocation.during)]);
  return object(entries);
}

const str = (v: string): TaggedValue => ({ t: "string", v });
// Every number written here is a count, a position, a limit or an exit code, so it is finite.
const num = (v: number): TaggedValue => ({ t: "number", v });
const list = (items: TaggedValue[]): TaggedValue => ({ t: "array", v: items });
const object = (entries: [string, TaggedValue][]): TaggedValue => ({
  t: "object",
  proto: "object",
  v: entries.map(([key, value]): TObjectEntry => ({ key: str(key), value })),
});

// ---------------------------------------------------------------------------------------------
// Joining parts

// Joins Tagged_Values from separate `encode` calls into one value. Each part numbers its
// Reference_Ids from 0, so each joined part's `id` and `ref` numbers move past the ones already
// used. A report has no Value_Table, so every tableRef is replaced by its entry. An entry shares
// the Reference_Id space of the value around it, as `decode` reads it, so it moves with its part.
class PartJoiner {
  private next = 0;

  constructor(private readonly table: ValueTable) {}

  join(part: TaggedValue): TaggedValue {
    const offset = this.next;
    let top = -1;
    const root: { value?: TaggedValue } = {};
    // An explicit stack, so a part nested to the Depth_Limit cannot overflow (as in core).
    const stack: CopyTask[] = [{ from: part, place: (node) => { root.value = node; }, open: undefined }];
    for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
      const { node, open } = this.resolve(task.from, task.open);
      const copy = shell(node);
      if ("id" in copy && copy.id !== undefined) {
        top = Math.max(top, copy.id);
        copy.id += offset;
      }
      if (copy.t === "ref") copy.ref += offset;
      task.place(copy);
      for (const slot of childSlots(copy)) stack.push({ from: slot.node, place: slot.place, open });
    }
    this.next = offset + top + 1;
    return root.value as TaggedValue;
  }

  // Follows a chain of tableRefs. Intake has run `validateSoul`, so a key is always present; a
  // key that is missing, or that leads back to itself, stays a tableRef instead of looping.
  private resolve(from: TaggedValue, open: OpenKey | undefined): { node: TaggedValue; open: OpenKey | undefined } {
    let node = from;
    let path = open;
    while (node.t === "tableRef") {
      const key = node.key;
      if (!Object.hasOwn(this.table, key) || isOpen(path, key)) break;
      path = { key, up: path };
      node = this.table[key] as TaggedValue;
    }
    return { node, open: path };
  }
}

// The table keys followed to reach a node, so a table that leads back to itself is caught.
interface OpenKey {
  readonly key: string;
  readonly up: OpenKey | undefined;
}

function isOpen(open: OpenKey | undefined, key: string): boolean {
  for (let at = open; at !== undefined; at = at.up) if (at.key === key) return true;
  return false;
}

interface CopyTask {
  readonly from: TaggedValue;
  readonly place: (node: TaggedValue) => void;
  readonly open: OpenKey | undefined;
}

interface Slot {
  readonly node: TaggedValue;
  readonly place: (node: TaggedValue) => void;
}

// A copy of one node with its own containers, whose child Tagged_Values are still the
// originals. The walk then replaces each child with its own copy, so the input is never changed.
function shell(node: TaggedValue): TaggedValue {
  const entries = (list: readonly TObjectEntry[]): TObjectEntry[] => list.map((entry) => ({ ...entry }));
  switch (node.t) {
    case "array": {
      const copy = { ...node, v: [...node.v] };
      if (node.props !== undefined) copy.props = entries(node.props);
      return copy;
    }
    case "object":
      return { ...node, v: entries(node.v) };
    case "class":
      return { ...node, own: entries(node.own) };
    case "error": {
      const copy = { ...node };
      if (node.errors !== undefined) copy.errors = [...node.errors];
      if (node.own !== undefined) copy.own = entries(node.own);
      return copy;
    }
    case "map":
      return { ...node, v: node.v.map(([key, value]): [TaggedValue, TaggedValue] => [key, value]) };
    case "set":
      return { ...node, v: [...node.v] };
    case "promise":
      return { ...node, state: { ...node.state } };
    case "iterator":
      return { ...node, yields: node.yields.map((item) => ({ ...item })), end: { ...node.end } };
    default:
      return { ...node };
  }
}

function entrySlots(list: readonly TObjectEntry[] | undefined, slots: Slot[]): void {
  for (const entry of list ?? []) {
    slots.push({ node: entry.key, place: (node) => { entry.key = node; } });
    const value = entry.value;
    if (value !== undefined) slots.push({ node: value, place: (node) => { entry.value = node; } });
  }
}

// The Tagged_Values directly inside a node. Entry wrappers, Map pairs, holes, promise states,
// yields and iterator ends are not Tagged_Values, so only the values they hold count.
function childSlots(node: TaggedValue): Slot[] {
  const slots: Slot[] = [];
  switch (node.t) {
    case "array":
      node.v.forEach((item, i) => {
        if (!("hole" in item)) slots.push({ node: item, place: (out) => { node.v[i] = out; } });
      });
      entrySlots(node.props, slots);
      break;
    case "object":
      entrySlots(node.v, slots);
      break;
    case "class":
      entrySlots(node.own, slots);
      break;
    case "error": {
      const { code, cause, errors } = node;
      if (code !== undefined) slots.push({ node: code, place: (out) => { node.code = out; } });
      if (cause !== undefined) slots.push({ node: cause, place: (out) => { node.cause = out; } });
      errors?.forEach((item, i) => slots.push({ node: item, place: (out) => { errors[i] = out; } }));
      entrySlots(node.own, slots);
      break;
    }
    case "map":
      for (const pair of node.v) {
        slots.push({ node: pair[0], place: (out) => { pair[0] = out; } });
        slots.push({ node: pair[1], place: (out) => { pair[1] = out; } });
      }
      break;
    case "set":
      node.v.forEach((item, i) => slots.push({ node: item, place: (out) => { node.v[i] = out; } }));
      break;
    case "promise": {
      const state = node.state;
      if (state.status === "fulfilled") slots.push({ node: state.value, place: (out) => { state.value = out; } });
      if (state.status === "rejected") slots.push({ node: state.reason, place: (out) => { state.reason = out; } });
      break;
    }
    case "iterator": {
      for (const item of node.yields) slots.push({ node: item.value, place: (out) => { item.value = out; } });
      const end = node.end;
      if (end.value !== undefined) slots.push({ node: end.value, place: (out) => { end.value = out; } });
      break;
    }
    default:
      break;
  }
  return slots;
}
