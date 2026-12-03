// Groups the recorded calls of one or more souls into Call_Groups (Requirement 3). Two passes
// over the calls: the first builds the instanceId index, the second counts each call in one group.
import type { SoulCall, SoulDocument, TaggedValue } from "@lich/core";
import type { SoulInput } from "./index.js";

export interface CallGroup {
  readonly key: string; // the Group_Key text, e.g. "call default"
  readonly first: SoulCall; // first call with this key, in reading order
  readonly firstSoul: SoulDocument; // the soul that holds `first`, for its Value_Table
  readonly creator?: SoulCall; // the call that created the instance `first` acts on, when recorded
  readonly count: number; // calls in the group, across all souls
}

interface GroupBuilder {
  readonly key: string;
  readonly first: SoulCall;
  readonly firstSoul: SoulDocument;
  readonly creator?: SoulCall;
  count: number;
}

// A Value_Table entry may itself be a tableRef, so the chain is followed. A chain longer than the
// table must loop, so the walk stops there instead of running forever on a broken soul.
function resolve(value: TaggedValue, soul: SoulDocument): TaggedValue | undefined {
  const table = soul.valueTable;
  let node: TaggedValue = value;
  let steps = 0;
  while (node.t === "tableRef") {
    if (!Object.hasOwn(table, node.key) || steps > Object.keys(table).length) return undefined;
    const next = table[node.key];
    if (next === undefined) return undefined;
    node = next;
    steps += 1;
  }
  return node;
}

function instanceIdOf(node: TaggedValue | undefined): string | undefined {
  if (node === undefined || !("instanceId" in node)) return undefined;
  const id: unknown = node.instanceId;
  return typeof id === "string" && id !== "" ? id : undefined;
}

// An empty exportPath is the module itself. A sub-path names a module inside the package (bug 19).
function pathText(exportPath: readonly string[], subpath?: string): string {
  const path = exportPath.length === 0 ? "default" : exportPath.join(".");
  return subpath === undefined ? path : `${subpath}:${path}`;
}

function creatorOf(call: SoulCall, position: number, index: ReadonlyMap<string, SoulCall>): SoulCall | undefined {
  if (call.kind === "callback" || call.instanceId === undefined) return undefined;
  if (call.kind === "call" || call.kind === "construct" || (call.kind === "get" && call.exportPath !== undefined)) {
    return undefined;
  }
  return index.get(`${position}:${call.instanceId}`);
}

function groupKey(call: SoulCall, creator: SoulCall | undefined): string {
  if (call.kind === "callback") return "callback";
  if (call.kind === "call" || call.kind === "construct" || (call.kind === "get" && call.exportPath !== undefined)) {
    return `${call.kind} ${pathText(call.exportPath ?? [], call.subpath)}`;
  }
  const member = call.member ?? "";
  // A creator with no exportPath (a method or callback) has no export to name the group by.
  if (creator?.exportPath === undefined) return `${call.kind} #${member}`;
  return `${call.kind} ${pathText(creator.exportPath, creator.subpath)}#${member}`;
}

export function groupCalls(souls: readonly SoulInput[]): CallGroup[] {
  // Keyed by `<soul position>:<instanceId>`, so ids from two souls never mix. First creator wins.
  const index = new Map<string, SoulCall>();
  souls.forEach(({ soul }, position) => {
    for (const call of soul.calls) {
      if (call.result === undefined) continue;
      const id = instanceIdOf(resolve(call.result, soul));
      if (id === undefined) continue;
      const key = `${position}:${id}`;
      if (!index.has(key)) index.set(key, call);
    }
  });

  // A Map keeps insertion order, so groups come out in order of first appearance.
  const groups = new Map<string, GroupBuilder>();
  souls.forEach(({ soul }, position) => {
    for (const call of soul.calls) {
      const creator = creatorOf(call, position, index);
      const key = groupKey(call, creator);
      const group = groups.get(key);
      if (group !== undefined) group.count += 1;
      else if (creator === undefined) groups.set(key, { key, first: call, firstSoul: soul, count: 1 });
      else groups.set(key, { key, first: call, firstSoul: soul, creator, count: 1 });
    }
  });
  return [...groups.values()];
}
