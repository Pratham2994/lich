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
