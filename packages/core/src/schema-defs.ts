// The TypeBox definitions that each JSON Schema file is generated from.
// This module is pure data: the builders return plain objects and change no global state.
import { Type } from "typebox";
import type { TaggedValue } from "./tagged.js";

// Child positions point at the one shared Tagged_Value definition (Requirement 25.1).
// The static type comes from the hand-written union, because a recursive `Static`
// type costs seconds of type-checking.
const TaggedValueRef = Type.Unsafe<TaggedValue>(Type.Ref("TaggedValue"));

const Count = Type.Integer({ minimum: 0 });
const NonEmpty = Type.String({ minLength: 1 });
// Value_Table keys are the lower-case hex sha256 of a Canonical_Form (10.1).
const Sha256Hex = Type.String({ pattern: "^[0-9a-f]{64}$" });

// Spread into every kind that names an object (Requirement 8.5).
const WithIdsProps = {
  id: Type.Optional(Count),
  instanceId: Type.Optional(NonEmpty),
};

export const TUndefinedDef = Type.Object({ t: Type.Literal("undefined") });
export const TNullDef = Type.Object({ t: Type.Literal("null") });
export const TBoolDef = Type.Object({ t: Type.Literal("boolean"), v: Type.Boolean() });

export const TNumberDef = Type.Object({
  t: Type.Literal("number"),
  v: Type.Union([
    Type.Number(),
    Type.Literal("NaN"),
    Type.Literal("Infinity"),
    Type.Literal("-Infinity"),
    Type.Literal("-0"),
  ]),
});

export const TBigIntDef = Type.Object({
  t: Type.Literal("bigint"),
  v: Type.String({ pattern: "^-?(0|[1-9][0-9]*)$" }),
});

export const TStringDef = Type.Object({ t: Type.Literal("string"), v: Type.String() });

export const TArrayItemDef = Type.Object({ hole: Type.Literal(true) });

export const TObjectEntryDef = Type.Object({
  key: TaggedValueRef,
  value: Type.Optional(TaggedValueRef),
  accessor: Type.Optional(Type.Literal(true)),
  enumerable: Type.Optional(Type.Literal(false)),
});

export const TArrayDef = Type.Object({
  t: Type.Literal("array"),
  v: Type.Array(Type.Union([TaggedValueRef, TArrayItemDef])),
  props: Type.Optional(Type.Array(TObjectEntryDef)),
  ...WithIdsProps,
});

export const TObjectDef = Type.Object({
  t: Type.Literal("object"),
  v: Type.Array(TObjectEntryDef),
  proto: Type.Union([Type.Literal("object"), Type.Literal("null")]),
  ...WithIdsProps,
});

export const TDateDef = Type.Object({
  t: Type.Literal("date"),
  v: Type.Union([Type.Number(), Type.Literal("invalid")]),
});

export const TRegExpDef = Type.Object({
  t: Type.Literal("regexp"),
  source: Type.String(),
  flags: Type.String(),
  lastIndex: Count,
  ...WithIdsProps,
});

export const TErrorDef = Type.Object({
  t: Type.Literal("error"),
  name: Type.String(),
  message: Type.String(),
  code: Type.Optional(TaggedValueRef),
  cause: Type.Optional(TaggedValueRef),
  errors: Type.Optional(Type.Array(TaggedValueRef)),
  own: Type.Optional(Type.Array(TObjectEntryDef)),
  stack: Type.Optional(Type.String()),
  ...WithIdsProps,
});

export const TMapDef = Type.Object({
  t: Type.Literal("map"),
  v: Type.Array(Type.Tuple([TaggedValueRef, TaggedValueRef])),
  ...WithIdsProps,
});

export const TSetDef = Type.Object({
  t: Type.Literal("set"),
  v: Type.Array(TaggedValueRef),
  ...WithIdsProps,
});

export const TBinaryDef = Type.Object({
  t: Type.Literal("binary"),
  sub: NonEmpty,
  v: Type.String({ pattern: "^[A-Za-z0-9+/]*={0,2}$" }),
  ...WithIdsProps,
});

export const TSymbolDef = Type.Object({
  t: Type.Literal("symbol"),
  kind: Type.Union([
    Type.Literal("registered"),
    Type.Literal("well-known"),
    Type.Literal("unique"),
  ]),
  description: Type.Optional(Type.String()),
});

export const TFunctionDef = Type.Object({
  t: Type.Literal("function"),
  callbackId: NonEmpty,
  name: Type.String(),
  length: Count,
  ...WithIdsProps,
});

export const TPromiseDef = Type.Object({
  t: Type.Literal("promise"),
  state: Type.Union([
    Type.Object({ status: Type.Literal("pending") }),
    Type.Object({ status: Type.Literal("fulfilled"), value: TaggedValueRef, at: Count }),
    Type.Object({ status: Type.Literal("rejected"), reason: TaggedValueRef, at: Count }),
  ]),
  ...WithIdsProps,
});

export const TIteratorEndDef = Type.Object({
  kind: Type.Union([
    Type.Literal("return"),
    Type.Literal("throw"),
    Type.Literal("early"),
    Type.Literal("unfinished"),
  ]),
  value: Type.Optional(TaggedValueRef),
  at: Count,
});

export const TIteratorDef = Type.Object({
  t: Type.Literal("iterator"),
  async: Type.Boolean(),
  yields: Type.Array(Type.Object({ value: TaggedValueRef, at: Count })),
  end: TIteratorEndDef,
  ...WithIdsProps,
});

export const TClassDef = Type.Object({
  t: Type.Literal("class"),
  className: Type.String(), // empty for an anonymous class
  own: Type.Array(TObjectEntryDef),
  ...WithIdsProps,
});

export const TRefDef = Type.Object({ t: Type.Literal("ref"), ref: Count });
export const TTableRefDef = Type.Object({ t: Type.Literal("tableRef"), key: Sha256Hex });
export const TUnsupportedDef = Type.Object({ t: Type.Literal("unsupported"), v: Type.String() });

export const TRedactedDef = Type.Object({
  t: Type.Literal("redacted"),
  typeName: Type.String(),
  reason: Type.String(),
});

// Soul_Document and Soul_Calls. `src/soul.ts` derives the static types from these,
// so the soul type and its schema come from one definition.

export const SoulEnvironmentDef = Type.Object({
  node: Type.String(), // e.g. "22.12.0"
  platform: Type.String(), // a `process.platform` value
  locale: Type.String(), // BCP 47
  timeZone: Type.String(), // IANA
});

// A later spec fixes the content of the CI provenance (15.4).
export const CiProvenanceDef = Type.Record(Type.String(), Type.Unknown());

// The ci-only fields are optional here; the Format_Validator requires them when `kind` is "ci".
export const SoulSourceDef = Type.Object({
  kind: Type.Union([Type.Literal("local"), Type.Literal("ci")]),
  repo: Type.Optional(Type.String()), // "owner/name"
  commit: Type.Optional(Type.String()), // 40-character hex SHA
  runId: Type.Optional(Type.String()),
  provenance: Type.Optional(CiProvenanceDef),
});

export const RecorderInfoDef = Type.Object({ name: Type.String(), version: Type.String() });

export const NotProvableReasonDef = Type.Union([
  Type.Literal("unsupported"),
  Type.Literal("redacted"),
  Type.Literal("unfinished-call"),
  Type.Literal("no-integrity"),
  Type.Literal("mocked"),
  Type.Literal("depth-limit"),
  Type.Literal("read-threw"),
  Type.Literal("proxy"),
]);

// Either `exportPath` or `call` (a Call_Position) names what is not provable (15.7).
export const NotProvableEntryDef = Type.Object({
  exportPath: Type.Optional(Type.Array(Type.String())),
  call: Type.Optional(Count),
  reason: NotProvableReasonDef,
  detail: Type.String(), // one line
});

export const SoulCallKindDef = Type.Union([
  Type.Literal("call"),
  Type.Literal("construct"),
  Type.Literal("method"),
  Type.Literal("get"),
  Type.Literal("set"),
  Type.Literal("callback"),
]);

// A map of member name to Tagged_Value, so a later spec can add members without a format change.
export const InstanceStateDef = Type.Record(Type.String(), TaggedValueRef);

// Which optional fields a kind needs, and "exactly one of result or thrown", are
// Format_Validator rules, because a schema union per kind would not name the missing field.
export const SoulCallDef = Type.Object({
  kind: SoulCallKindDef,
  exportPath: Type.Optional(Type.Array(Type.String())), // call, construct and a get on a module export (16.2)
  instanceId: Type.Optional(NonEmpty), // method, get and set on a recorded object (16.3)
  member: Type.Optional(Type.String()),
  seq: Type.Optional(Count), // Sequence_Number on that instance
  callbackId: Type.Optional(NonEmpty), // kind "callback" (16.9)
  args: Type.Array(TaggedValueRef),
  result: Type.Optional(TaggedValueRef),
  thrown: Type.Optional(TaggedValueRef),
  duringCall: Type.Optional(Count), // Call_Position of the enclosing call (16.8, 16.9)
  stateBefore: Type.Optional(InstanceStateDef), // (16.11, 16.12)
  stateAfter: Type.Optional(InstanceStateDef),
});

export const ValueTableDef = Type.Record(Sha256Hex, TaggedValueRef);

export const SoulDocumentDef = Type.Object({
  formatVersion: Type.Literal(1),
  package: Type.String(),
  version: Type.String(), // exact installed version
  integrity: Type.String(), // Subresource Integrity, required (15.1, O13)
  env: SoulEnvironmentDef,
  source: SoulSourceDef,
  mocked: Type.Boolean(),
  recorder: RecorderInfoDef,
  calls: Type.Array(SoulCallDef), // ordered by start time (16.10)
  valueTable: ValueTableDef,
  notProvable: Type.Array(NotProvableEntryDef),
  checksum: Sha256Hex, // of the canonical form without this field
});
