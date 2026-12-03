// The Replay_Engine. It sorts the calls of one soul into a call plan, runs the plan on the old and
// the new side at the same time, each in a fresh Side_Process, checks the old side against the
// recording, and compares old with new by fixed rules. Every value comparison goes through
// `equalTagged`, so the answer is plain code and the same on every machine.
//
// Outcomes are final only when the soul ends, because promise settlements and iterator yields
// arrive after a call returns and Behaviour_Match needs the later calls. So the checks against the
// recording and the comparisons all run after both sides have finished.
import { DecodeError, behaviourIdsOf, equalTagged } from "@lich/core";
import type {
  NotProvableEntry,
  NotProvableReason,
  SoulCall,
  SoulDocument,
  SoulEnvironment,
  TaggedValue,
  ValueTable,
} from "@lich/core";
import { CheckError } from "./errors.js";
import type {
  CallOutcome,
  EnvironmentMismatchResult,
  InstalledSides,
  Invocation,
  Limits,
  LiveEnv,
  NotRunReason,
  ReplayedCall,
  Restriction,
  SideFolder,
  SoulReplay,
} from "./protocol.js";
import { runSide } from "./side.js";
import type { SideOptions, SideProcessSet, SideRun } from "./side.js";

export interface ReplayOptions {
  // False for a soul an Extension built, such as generated variants. Such a soul has no
  // recording, so nothing is checked against it and each `result` is only the template the
  // Worker reads to know where to keep Instance_Ids, what to wait for and how far to pull.
  readonly againstRecording: boolean;
  readonly processes: SideProcessSet;
  // Extension overrides. Each field of `limits` replaces the one given to replaySoul.
  readonly limits?: Partial<Limits>;
  readonly nodePath?: string; // both sides run on this Node
  readonly newSide?: SideFolder; // in place of the installed New_Side, such as a mutant
  readonly collectRegExps?: boolean; // both sides report the RegExps their package builds
}

// The Soul_Call the two outcomes belong to. Its soul gives the Value_Table and the Behaviour_Ids.
export interface CompareContext {
  readonly soul: SoulDocument;
  readonly position: number;
}

const UNDEFINED: TaggedValue = { t: "undefined" };
const NO_IDS: ReadonlySet<string> = new Set();

// ---------------------------------------------------------------------------------------------
// The entry point

export async function replaySoul(
  soul: SoulDocument,
  sides: InstalledSides,
  limits: Limits,
  options: ReplayOptions,
): Promise<SoulReplay | EnvironmentMismatchResult> {
  const used = mergeLimits(limits, options.limits);
  const plan = buildPlan(soul);
  const shared = {
    soul,
    limits: used,
    processes: options.processes,
    ...(options.nodePath === undefined ? {} : { nodePath: options.nodePath }),
  };
  const collect = options.collectRegExps === true ? { collectRegExps: true } : {};
  const oldOptions: SideOptions = { ...shared, side: "old", folder: sides.old, ...collect };
  const newOptions: SideOptions = { ...shared, side: "new", folder: options.newSide ?? sides.new, ...collect };
  // Both sides settle before anything is thrown, so a failure on one side never leaves the other
  // starting processes after the caller has begun to stop them.
  const [oldSettled, newSettled] = await Promise.allSettled([
    runSide(oldOptions, { positions: plan.send }),
    runSide(newOptions, { positions: plan.send }),
  ]);
  if (oldSettled.status === "rejected") throw oldSettled.reason;
  if (newSettled.status === "rejected") throw newSettled.reason;
  const oldRun = oldSettled.value;
  const newRun = newSettled.value;

  if (options.againstRecording) {
    // runSide gives the env only at the end, so the check comes after both sides ran. Every
    // restart of a side must report the same env as its first process, which side.ts checks.
    for (const run of [oldRun, newRun]) {
      if (run.kind !== "ran") continue;
      const fields = envFields(soul.env, run.env);
      if (fields.length > 0) return { kind: "environment-mismatch", soulChecksum: soul.checksum, fields };
    }
    if (oldRun.kind === "load-failed") {
      throw new CheckError(
        "old-load-failed",
        `The old version ${sides.old.name}@${sides.old.version} failed to load: ${oldRun.error}`,
      );
    }
  }

  const oldOutcomes = sideOutcomes(oldRun, plan, soul);
  const newOutcomes = sideOutcomes(newRun, plan, soul);

  if (options.againstRecording) {
    const mismatch = checkAgainstRecording(soul, plan, oldOutcomes, used);
    if (mismatch !== undefined) return mismatch;
  }

  const ownMatched = plan.calls.map(
    (planned, position) =>
      planned.group === "replayed" &&
      compareOutcomes(outcomeAt(oldOutcomes, position), outcomeAt(newOutcomes, position), { soul, position }),
  );
  const { matched, failedThrough } = applyBehaviourMatch(soul, plan, ownMatched);

  const calls: ReplayedCall[] = plan.calls.map((planned, position) => {
    const through = failedThrough.get(position);
    return {
      position,
      group: planned.group,
      old: outcomeAt(oldOutcomes, position),
      new: outcomeAt(newOutcomes, position),
      matched: matched[position] === true,
      ownMatched: ownMatched[position] === true,
      ...(through === undefined ? {} : { failedThrough: through }),
    };
  });
  const oldRegExps = oldRun.kind === "ran" ? oldRun.regexps : undefined;
  const newRegExps = newRun.kind === "ran" ? newRun.regexps : undefined;
  return {
    soul,
    calls,
    addedNotProvable: plan.added,
    ...(options.collectRegExps === true && oldRegExps !== undefined ? { oldRegExps } : {}),
    ...(options.collectRegExps === true && newRegExps !== undefined ? { newRegExps } : {}),
  };
}

// Extension overrides come from code outside the Check_Function's own Limits check, so each field
// gets the same rule here.
function mergeLimits(limits: Limits, override: Partial<Limits> | undefined): Limits {
  if (override === undefined) return limits;
  const out: { -readonly [K in keyof Limits]: Limits[K] } = { ...limits };
  for (const field of Object.keys(limits) as (keyof Limits)[]) {
    const value = override[field];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new CheckError("bad-limits", `The Limits field ${field} must be a whole number of 1 or more, found ${String(value)}`);
    }
    out[field] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The call plan

type Group = ReplayedCall["group"];

type PlannedCall =
  // Sent to both sides in Call_Position order, so the calls on one Instance_Id keep their
  // Sequence_Number order.
  | { readonly group: Group; readonly how: "send" }
  // A recorded `callback` call: the k-th recorded call of its Callback_Id, answered by the k-th
  // live invocation of that Callback_Id.
  | { readonly group: Group; readonly how: "callback"; readonly callbackId: string; readonly index: number }
  // Made by the app from inside a callback. Never sent until a later spec runs such calls.
  | { readonly group: Group; readonly how: "nested" }
  // Never sent, with the reason it could not run.
  | { readonly group: Group; readonly how: "unsent"; readonly reason: NotRunReason };

interface Plan {
  readonly calls: readonly PlannedCall[]; // one per Call_Position
  readonly send: readonly number[]; // ascending
  readonly added: readonly NotProvableEntry[]; // one per orphan
}

function buildPlan(soul: SoulDocument): Plan {
  const creators = creatorsOf(soul);
  const callbackCounts = new Map<string, number>();
  // Each call that made no live object although its result names some, with the reason that a
  // call on one of those objects inherits.
  const unmade = new Map<number, NotProvableReason>();
  const calls: PlannedCall[] = [];
  const send: number[] = [];
  const added: NotProvableEntry[] = [];

  soul.calls.forEach((call, position) => {
    const entry = namingEntry(soul, call, position);
    const id = call.instanceId;
    const creator = id === undefined ? undefined : creators.get(id);
    const lost = creator === undefined || creator >= position ? undefined : unmade.get(creator);

    if (call.kind === "callback") {
      // Counted over every recorded callback call, as the Worker's Callback_Stand_In counts them.
      const callbackId = call.callbackId ?? "";
      const index = callbackCounts.get(callbackId) ?? 0;
      callbackCounts.set(callbackId, index + 1);
      calls.push({ group: entry === undefined ? "replayed" : "excluded", how: "callback", callbackId, index });
      return;
    }

    if (entry !== undefined) {
      if (call.duringCall !== undefined) {
        calls.push({ group: "excluded", how: "nested" });
      } else if (lost !== undefined) {
        // Its target was never made, so sending it would change nothing.
        calls.push({ group: "excluded", how: "unsent", reason: "missing-instance" });
        unmade.set(position, entry.reason);
      } else if (hasMarker(call.args, soul.valueTable)) {
        // A marker decodes to a stand-in, so the call would not be the one the app made.
        calls.push({ group: "excluded", how: "unsent", reason: "not-provable" });
        unmade.set(position, entry.reason);
      } else {
        // Run without counting it, so later calls see the same state on both sides (15.2).
        calls.push({ group: "excluded", how: "send" });
        send.push(position);
      }
      return;
    }

    if (lost !== undefined && id !== undefined && creator !== undefined) {
      calls.push({ group: "orphan", how: "unsent", reason: "missing-instance" });
      unmade.set(position, lost);
      added.push({
        call: position,
        reason: lost,
        detail: `call ${position} targets Instance_Id ${JSON.stringify(id)}, which call ${creator} made, and call ${creator} did not run`,
      });
      return;
    }

    if (call.duringCall !== undefined) {
      calls.push({ group: "replayed", how: "nested" });
      return;
    }
    calls.push({ group: "replayed", how: "send" });
    send.push(position);
  });
  return { calls, send, added };
}

// The first Not_Provable_Entry of the soul that names the call, by Call_Position or by an equal
// export path.
function namingEntry(soul: SoulDocument, call: SoulCall, position: number): NotProvableEntry | undefined {
  const path = call.exportPath;
  return soul.notProvable.find((entry) => {
    if (entry.call !== undefined) return entry.call === position;
    const named = entry.exportPath;
    return (
      named !== undefined &&
      path !== undefined &&
      entry.subpath === call.subpath &&
      named.length === path.length &&
      named.every((part, i) => part === path[i])
    );
  });
}

// The creating call of each Instance_Id that a later call targets: the first call whose result
// carries it.
function creatorsOf(soul: SoulDocument): Map<string, number> {
  const creators = new Map<string, number>();
  soul.calls.forEach((_call, position) => {
    for (const id of behaviourIds(soul, position)) {
      if (!creators.has(id)) creators.set(id, position);
    }
  });
  return creators;
}

// ---------------------------------------------------------------------------------------------
// Outcomes per side

function sideOutcomes(run: SideRun, plan: Plan, soul: SoulDocument): CallOutcome[] {
  if (run.kind === "load-failed") {
    // No call ran on this side, so no outcome of it says anything about the package's calls.
    return plan.calls.map(() => ({ kind: "not-run", reason: "load-failed" }));
  }
  const live = new Map<string, Invocation>();
  const extras: Invocation[] = [];
  for (const invocation of run.invocations) {
    if (invocation.extra === true) extras.push(invocation);
    else live.set(invocationKey(invocation.callbackId, invocation.index), invocation);
  }

  const outcomes: CallOutcome[] = plan.calls.map((planned, position): CallOutcome => {
    switch (planned.how) {
      case "send": {
        const outcome = run.outcomes.get(position);
        if (outcome === undefined) throw new Error(`the side gave no outcome for call ${position}, which was sent`);
        return outcome;
      }
      case "callback": {
        const invocation = live.get(invocationKey(planned.callbackId, planned.index));
        const call = soul.calls[position];
        if (invocation === undefined || call === undefined) return { kind: "not-run", reason: "missing-callback" };
        // The Callback_Stand_In answered with the recorded result or thrown value, so that is the
        // value here, and the live arguments are what this call compares.
        return { ...recordedValue(call), args: invocation.args };
      }
      case "nested":
        return { kind: "not-run", reason: "nested-call" };
      case "unsent":
        return { kind: "not-run", reason: planned.reason };
    }
  });

  // An invocation past the recorded count is a difference in the call that was running (7.5).
  // One with no running call is charged to the first Replayed_Call, so it can never pass unseen.
  const firstReplayed = plan.calls.findIndex((planned) => planned.group === "replayed");
  for (const extra of extras) {
    const position = extra.during ?? (firstReplayed === -1 ? undefined : firstReplayed);
    const outcome = position === undefined ? undefined : outcomes[position];
    if (position === undefined || outcome === undefined) continue;
    outcomes[position] = { ...outcome, extraInvocations: [...(outcome.extraInvocations ?? []), extra] };
  }
  return outcomes;
}

function invocationKey(callbackId: string, index: number): string {
  return `${index}\u0000${callbackId}`;
}

function outcomeAt(outcomes: readonly CallOutcome[], position: number): CallOutcome {
  const outcome = outcomes[position];
  if (outcome === undefined) throw new Error(`no outcome for call ${position}`);
  return outcome;
}

// ---------------------------------------------------------------------------------------------
// The old side against the recording (12.4 to 12.6, 13.3)

// The Recorded_Outcome: the result or thrown value, the Instance_State and, for a callback call,
// the recorded arguments. The callback calls made during a call are Replayed_Calls of their own.
function recordedOutcome(call: SoulCall): CallOutcome {
  return {
    ...recordedValue(call),
    ...(call.stateBefore === undefined ? {} : { stateBefore: call.stateBefore }),
    ...(call.stateAfter === undefined ? {} : { stateAfter: call.stateAfter }),
    ...(call.kind === "callback" ? { args: call.args } : {}),
  };
}

// A call with neither a result nor a thrown value is excluded with `unfinished-call` in a recorded
// soul. In a soul an Extension built, it means the call is expected to give `undefined`.
function recordedValue(call: SoulCall): Extract<CallOutcome, { kind: "returned" | "threw" }> {
  if (call.thrown !== undefined) return { kind: "threw", value: call.thrown };
  return { kind: "returned", value: call.result ?? UNDEFINED };
}

function checkAgainstRecording(
  soul: SoulDocument,
  plan: Plan,
  oldOutcomes: readonly CallOutcome[],
  limits: Limits,
): EnvironmentMismatchResult | undefined {
  for (const [position, planned] of plan.calls.entries()) {
    // A nested call is never run on either side, so its `not-run` says nothing about the
    // environment. It still counts as replayed and not matched.
    if (planned.group !== "replayed" || planned.how === "nested") continue;
    const call = soul.calls[position];
    if (call === undefined) continue;
    const old = outcomeAt(oldOutcomes, position);
    if (old.kind === "blocked") throw sandboxBlocked(soul, position, old.restriction, old.detail);
    const attempt = old.networkAttempts?.[0];
    if (attempt !== undefined) throw sandboxBlocked(soul, position, "network", `${attempt.api} ${attempt.target}`);
    const recorded = recordedOutcome(call);
    if (compareOutcomes(recorded, old, { soul, position })) continue;
    const limitReached = limitOf(old, limits);
    return {
      kind: "environment-mismatch",
      soulChecksum: soul.checksum,
      call: { position, recorded, live: old, ...(limitReached === undefined ? {} : { limitReached }) },
    };
  }
  return undefined;
}

function sandboxBlocked(soul: SoulDocument, position: number, restriction: Restriction, detail: string): CheckError {
  // The network check is the in-process guard, so its message names the guard instead of the sandbox.
  const what =
    restriction === "network"
      ? "Network blocked by a guard in the old version"
      : `The sandbox blocked the old version (${restriction})`;
  return new CheckError("sandbox-blocked", `${what} in soul ${soul.checksum} at call ${position}: ${detail}`);
}

// A plain crash, such as an uncaught exception, reached no limit, so it names none.
function limitOf(outcome: CallOutcome, limits: Limits): string | undefined {
  if (outcome.kind === "timeout") return `Per_Call_Limit ${outcome.limitMs} ms`;
  if (outcome.kind === "crashed" && outcome.heapOverflow === true) return `Memory_Limit ${limits.memoryMb} MB`;
  return undefined;
}

// The platform is left out, so a soul recorded on one OS can be checked on another (12.3).
function envFields(recorded: SoulEnvironment, live: LiveEnv): NonNullable<EnvironmentMismatchResult["fields"]> {
  const major = (version: string): string => version.replace(/^v/, "").split(".", 1)[0] ?? "";
  const fields: { field: "node" | "locale" | "timeZone"; recorded: string; live: string }[] = [];
  if (major(recorded.node) !== major(live.node)) fields.push({ field: "node", recorded: recorded.node, live: live.node });
  if (recorded.locale !== live.locale) fields.push({ field: "locale", recorded: recorded.locale, live: live.locale });
  if (recorded.timeZone !== live.timeZone) {
    fields.push({ field: "timeZone", recorded: recorded.timeZone, live: live.timeZone });
  }
  return fields;
}

// ---------------------------------------------------------------------------------------------
// Behaviour_Match (14.6)

interface BehaviourMatch {
  readonly matched: readonly boolean[];
  // For each call that Behaviour_Match turned unmatched, the call whose own outcomes differed.
  readonly failedThrough: ReadonlyMap<number, number>;
}

// From the last Call_Position to the first, so each later call is final before an earlier one
// reads it, and one pass is enough. The raw matches stay as they are, because the First_Difference
// must name a call whose own outcomes differed.
function applyBehaviourMatch(soul: SoulDocument, plan: Plan, ownMatched: readonly boolean[]): BehaviourMatch {
  const matched = [...ownMatched];
  const failedThrough = new Map<number, number>();
  // For each Instance_Id with an unmatched Replayed_Call after the current position that targets
  // it, the smallest Call_Position among the calls whose own outcomes differed and caused it. An
  // Instance_Id with no entry has only matched calls after the current position.
  const laterCause = new Map<string, number>();
  for (let position = plan.calls.length - 1; position >= 0; position -= 1) {
    if (plan.calls[position]?.group !== "replayed") continue;
    const own = ownMatched[position] === true;
    let cause: number | undefined;
    if (own) {
      for (const id of behaviourIds(soul, position)) {
        const later = laterCause.get(id);
        if (later !== undefined && (cause === undefined || later < cause)) cause = later;
      }
    }
    const match = own && cause === undefined;
    matched[position] = match;
    if (own && cause !== undefined) failedThrough.set(position, cause);
    const target = soul.calls[position]?.instanceId;
    if (target === undefined || match) continue;
    // A call that differed on its own is its own cause. One made unmatched by a later call passes
    // that call on, so a chain of objects made by objects still ends at the call that went wrong.
    const mine = own ? cause : position;
    const known = laterCause.get(target);
    if (mine !== undefined && (known === undefined || mine < known)) laterCause.set(target, mine);
  }
  return { matched, failedThrough };
}

// ---------------------------------------------------------------------------------------------
// Comparison rules (Requirement 14)

// True only when every rule holds. Each rule treats both sides the same way, and `equalTagged` is
// symmetric, so the answer is the same in either order (14.10).
export function compareOutcomes(a: CallOutcome, b: CallOutcome, context: CompareContext): boolean {
  // Rule 1: a timeout, a crash, a block or a call that did not run equals nothing, not even
  // another of its kind, because it shows no behaviour to compare.
  if (a.kind !== b.kind) return false;
  if (a.kind !== "returned" && a.kind !== "threw") return false;
  if (b.kind !== "returned" && b.kind !== "threw") return false;
  // Rule 5: an invocation past the recorded count is a difference in this call.
  if ((a.extraInvocations?.length ?? 0) > 0 || (b.extraInvocations?.length ?? 0) > 0) return false;
  const { soul, position } = context;
  try {
    // Rules 2 and 3. Thrown errors compare by name, message and own fields, never the stack,
    // which is equalTagged's own rule.
    if (!equalValues(a.value, b.value, soul, behaviourIds(soul, position))) return false;
    // Rule 4.
    if (!equalState(a.stateBefore, b.stateBefore, soul) || !equalState(a.stateAfter, b.stateAfter, soul)) return false;
    // Rule 6. Each argument is its own Tagged_Value with its own Reference_Ids, so they are
    // compared one by one and never joined into one array.
    return equalArgs(a.args, b.args, soul);
  } catch (error) {
    // A malformed value describes no value, so it matches nothing.
    if (error instanceof DecodeError) return false;
    throw error;
  }
}

function equalValues(x: TaggedValue, y: TaggedValue, soul: SoulDocument, ids: ReadonlySet<string>): boolean {
  const table = tableFor(soul, ids);
  return equalTagged(setSourceAside(x, ids), setSourceAside(y, ids), ids.size === 0 ? { table } : { table, behaviourIds: ids });
}

function equalState(
  x: Readonly<Record<string, TaggedValue>> | undefined,
  y: Readonly<Record<string, TaggedValue>> | undefined,
  soul: SoulDocument,
): boolean {
  if (x === undefined || y === undefined) return x === y;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  return keys.every((member) => {
    const xv = x[member];
    const yv = Object.hasOwn(y, member) ? y[member] : undefined;
    return xv !== undefined && yv !== undefined && equalValues(xv, yv, soul, NO_IDS);
  });
}

function equalArgs(x: readonly TaggedValue[] | undefined, y: readonly TaggedValue[] | undefined, soul: SoulDocument): boolean {
  if (x === undefined || y === undefined) return x === y;
  if (x.length !== y.length) return false;
  return x.every((arg, i) => {
    const other = y[i];
    return other !== undefined && equalValues(arg, other, soul, NO_IDS);
  });
}

// ---------------------------------------------------------------------------------------------
// Behaviour_Ids, cached per soul because the plan, the comparisons and Behaviour_Match all ask

const behaviourCache = new WeakMap<SoulDocument, Map<number, ReadonlySet<string>>>();

function behaviourIds(soul: SoulDocument, position: number): ReadonlySet<string> {
  let cache = behaviourCache.get(soul);
  if (cache === undefined) {
    cache = new Map();
    behaviourCache.set(soul, cache);
  }
  let ids = cache.get(position);
  if (ids === undefined) {
    // behaviourIdsOf reads every later call for each position it is asked about, so a result
    // that carries no Instance_Id at all skips it.
    const result = soul.calls[position]?.result;
    const carries = result !== undefined && someNode([result], soul.valueTable, (node) => typeof node.instanceId === "string");
    ids = carries ? behaviourIdsOf(soul, position) : NO_IDS;
    cache.set(position, ids);
  }
  return ids;
}

// ---------------------------------------------------------------------------------------------
// Setting RegExp sources aside (14.4, 14.9)

// A RegExp part is compared by its flags and lastIndex only, because a revival may rewrite the
// pattern. `equalTagged` skips a part that carries a Behaviour_Id, so such a RegExp part gets this
// Instance_Id in the copy: it is in no Behaviour_Id set, so `equalTagged` compares the part in
// full, which with the source set aside is its flags and lastIndex (14.5). Both sides get the same
// rewrite, so the rule stays symmetric. The NUL keeps it apart from any recorded Instance_Id.
const BEHAVIOUR_REGEXP = "\u0000behaviour";

// A copy of the value with "" as the source of every RegExp part. A tableRef is left as it is,
// because the table from `tableFor` holds its entry with the same rewrite.
function setSourceAside(value: TaggedValue, ids: ReadonlySet<string>): TaggedValue {
  if (!someNode([value], undefined, isRegExpNode)) return value;
  const copy = structuredClone(value);
  rewriteRegExps(copy, ids);
  return copy;
}

interface SoulTables {
  readonly base: ValueTable; // every entry with its sources set aside
  // The Instance_Ids of the RegExp parts written in each entry, not counting other entries.
  readonly regExpIds: ReadonlyMap<string, ReadonlySet<string>>;
  readonly byIds: Map<string, ValueTable>;
}

const tableCache = new WeakMap<SoulDocument, SoulTables>();

// The soul's Value_Table with the same rewrite as the values, made once per soul and once per set
// of Behaviour_Ids that touches an entry. Only the touched entries are copied again, because a
// tableRef inside an entry is looked up by key in this same table.
function tableFor(soul: SoulDocument, ids: ReadonlySet<string>): ValueTable {
  let tables = tableCache.get(soul);
  if (tables === undefined) {
    const regExpIds = new Map<string, ReadonlySet<string>>();
    for (const [key, entry] of Object.entries(soul.valueTable)) {
      const found = new Set<string>();
      someNode([entry], undefined, (node) => {
        if (isRegExpNode(node) && typeof node.instanceId === "string") found.add(node.instanceId);
        return false;
      });
      if (found.size > 0) regExpIds.set(key, found);
    }
    const base = Object.fromEntries(Object.entries(soul.valueTable).map(([key, entry]) => [key, setSourceAside(entry, NO_IDS)]));
    tables = { base, regExpIds, byIds: new Map() };
    tableCache.set(soul, tables);
  }
  if (ids.size === 0) return tables.base;
  const touched = [...tables.regExpIds].filter(([, found]) => [...found].some((id) => ids.has(id))).map(([key]) => key);
  if (touched.length === 0) return tables.base;
  const signature = [...ids].sort().join("\u0000");
  let table = tables.byIds.get(signature);
  if (table === undefined) {
    const base = tables.base;
    table = Object.fromEntries([
      ...Object.entries(base),
      ...touched.map((key) => [key, setSourceAside(soul.valueTable[key] ?? UNDEFINED, ids)] as const),
    ]);
    tables.byIds.set(signature, table);
  }
  return table;
}

// Every part of a Tagged_Value is a JSON object with a `t` field, and no wrapper inside one (an
// entry, a promise state, a yield or an iterator end) has one, so a walk over every field finds
// every part.
function isRegExpNode(node: Record<string, unknown>): boolean {
  return node.t === "regexp";
}

// Edits the copy in place. A shared part is one object in the copy, as in the original, so the
// visited set rewrites it once.
function rewriteRegExps(root: TaggedValue, ids: ReadonlySet<string>): void {
  someNode([root], undefined, (node) => {
    if (!isRegExpNode(node)) return false;
    node.source = "";
    if (typeof node.instanceId === "string" && ids.has(node.instanceId)) node.instanceId = BEHAVIOUR_REGEXP;
    return false;
  });
}

// True when `test` is true for some part. With a table, a tableRef stands for its entry. An
// explicit stack, so a value nested to the Depth_Limit cannot overflow.
function someNode(
  roots: readonly TaggedValue[],
  table: ValueTable | undefined,
  test: (node: Record<string, unknown>) => boolean,
): boolean {
  const visited = new Set<object>();
  const stack: unknown[] = [...roots];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) stack.push(item);
      continue;
    }
    const node = value as Record<string, unknown>;
    if (node.t === "tableRef" && table !== undefined) {
      const key = node.key;
      if (typeof key === "string" && Object.hasOwn(table, key)) stack.push(table[key]);
      continue;
    }
    if (typeof node.t === "string" && test(node)) return true;
    for (const child of Object.values(node)) stack.push(child);
  }
  return false;
}

// The markers that stop a call a Not_Provable_Entry names from running (15.2).
function hasMarker(args: readonly TaggedValue[], table: ValueTable): boolean {
  return someNode(args, table, (node) => node.t === "unsupported" || node.t === "redacted");
}
