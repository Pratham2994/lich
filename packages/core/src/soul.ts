// Soul_Document types. Each one is the `Static` type of its definition in `schema-defs.ts`,
// so the type and the JSON Schema cannot drift apart.
import type { Static } from "typebox";
import { canonicalJson, type JsonValue } from "./checksum.js";
import { sha256Hex } from "./sha256.js";
import type {
  CiProvenanceDef,
  InstanceStateDef,
  NotProvableEntryDef,
  NotProvableReasonDef,
  RecorderInfoDef,
  SoulCallDef,
  SoulCallKindDef,
  SoulDocumentDef,
  SoulEnvironmentDef,
  SoulSourceDef,
} from "./schema-defs.js";
import { VALUE_TABLE_THRESHOLD, type TaggedValue, type TObjectEntry } from "./tagged.js";

export type SoulEnvironment = Static<typeof SoulEnvironmentDef>;
export type CiProvenance = Static<typeof CiProvenanceDef>;
export type SoulSource = Static<typeof SoulSourceDef>;
export type RecorderInfo = Static<typeof RecorderInfoDef>;
export type NotProvableReason = Static<typeof NotProvableReasonDef>;
export type NotProvableEntry = Static<typeof NotProvableEntryDef>;
export type SoulCallKind = Static<typeof SoulCallKindDef>;
export type InstanceState = Static<typeof InstanceStateDef>;
export type SoulCall = Static<typeof SoulCallDef>;
export type SoulDocument = Static<typeof SoulDocumentDef>;

// A place in the copied soul that holds one Tagged_Value, and how to write a new value there.
interface Slot {
  readonly node: TaggedValue;
  readonly place: (node: TaggedValue) => void;
}

// A function on the work stack measures a node once all of its children are done.
type InternWork = Slot | (() => void);

function entrySlots(entries: readonly TObjectEntry[] | undefined, slots: Slot[]): void {
  for (const entry of entries ?? []) {
    slots.push({ node: entry.key, place: (node) => { entry.key = node; } });
    const value = entry.value;
    if (value !== undefined) slots.push({ node: value, place: (node) => { entry.value = node; } });
  }
}

// The Tagged_Values directly inside a node. Entry wrappers, Map pairs, array holes, promise
// states, yields and iterator ends are not Tagged_Values, so only the values they hold count.
// A tableRef is a leaf: its entry is already in the table.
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

// Moves every Tagged_Value in the calls whose canonical JSON is VALUE_TABLE_THRESHOLD UTF-8 bytes
// or more into the Value_Table, keyed by the sha256 of that text, and leaves a tableRef in its
// place (10.3, 10.4). Children are interned before their parent is measured, so a large value
// nested in different objects is still stored once. A tableRef is about 90 bytes, so it is never
// interned itself. Table entries are not walked: each new one is already at least the threshold,
// and walking it would replace it with a tableRef to itself. So a second run changes nothing.
// The walk uses an explicit stack, so a value at the Depth_Limit cannot overflow (11.4).
// `checksum` is left as it was: the caller sets it with `soulChecksum` afterwards (17.3).
export function internLargeValues(soul: SoulDocument): SoulDocument {
  // The walk edits the copy in place, so the caller's soul is left unchanged.
  const out = structuredClone(soul);
  const table = out.valueTable;
  const stack: InternWork[] = [];
  for (const call of out.calls) {
    call.args.forEach((arg, i) => stack.push({ node: arg, place: (node) => { call.args[i] = node; } }));
    const { result, thrown, stateBefore, stateAfter } = call;
    if (result !== undefined) stack.push({ node: result, place: (node) => { call.result = node; } });
    if (thrown !== undefined) stack.push({ node: thrown, place: (node) => { call.thrown = node; } });
    for (const state of [stateBefore, stateAfter]) {
      if (state === undefined) continue;
      for (const [member, value] of Object.entries(state)) {
        // A data property, so a member named `__proto__` can never reach the prototype setter.
        stack.push({
          node: value,
          place: (node) => {
            Object.defineProperty(state, member, { value: node, writable: true, enumerable: true, configurable: true });
          },
        });
      }
    }
  }
  for (let work = stack.pop(); work !== undefined; work = stack.pop()) {
    if (typeof work === "function") {
      work();
      continue;
    }
    const { node, place } = work;
    // Pushed below the children, so it runs after every child has been interned.
    stack.push(() => {
      const text = canonicalJson(node as unknown as JsonValue);
      // UTF-8 bytes, counted without Buffer so this module runs in a browser (D7).
      if (new TextEncoder().encode(text).length < VALUE_TABLE_THRESHOLD) return;
      const key = sha256Hex(text);
      if (!Object.hasOwn(table, key)) table[key] = node;
      place({ t: "tableRef", key });
    });
    for (const slot of childSlots(node)) stack.push(slot);
  }
  return out;
}
