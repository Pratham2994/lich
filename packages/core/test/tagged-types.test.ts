// Pins each kind's TypeBox definition to the matching member of the hand-written
// TaggedValue union. The checks are types, so `npm run typecheck` fails on drift.
import type { Static, TSchema } from "typebox";
import { expect, test } from "vitest";
import * as defs from "../src/schema-defs.js";
import type * as tagged from "../src/tagged.js";

// Mutual assignability would let `readonly` and some optional-field changes through;
// comparing two generic functions makes the compiler check the types are identical.
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

type Same<Def extends TSchema, Member> = Equals<Static<Def>, Member>;

// Each entry must be `true`. A drifted kind becomes `false` and fails to compile.
const checks = {
  undefined: true,
  null: true,
  boolean: true,
  number: true,
  bigint: true,
  string: true,
  arrayItem: true,
  objectEntry: true,
  array: true,
  object: true,
  date: true,
  regexp: true,
  error: true,
  map: true,
  set: true,
  binary: true,
  symbol: true,
  function: true,
  promise: true,
  iteratorEnd: true,
  iterator: true,
  class: true,
  ref: true,
  tableRef: true,
  unsupported: true,
  redacted: true,
} as const satisfies {
  undefined: Same<typeof defs.TUndefinedDef, tagged.TUndefined>;
  null: Same<typeof defs.TNullDef, tagged.TNull>;
  boolean: Same<typeof defs.TBoolDef, tagged.TBool>;
  number: Same<typeof defs.TNumberDef, tagged.TNumber>;
  bigint: Same<typeof defs.TBigIntDef, tagged.TBigInt>;
  string: Same<typeof defs.TStringDef, tagged.TString>;
  arrayItem: Same<typeof defs.TArrayItemDef, tagged.TArrayItem>;
  objectEntry: Same<typeof defs.TObjectEntryDef, tagged.TObjectEntry>;
  array: Same<typeof defs.TArrayDef, tagged.TArray>;
  object: Same<typeof defs.TObjectDef, tagged.TObject>;
  date: Same<typeof defs.TDateDef, tagged.TDate>;
  regexp: Same<typeof defs.TRegExpDef, tagged.TRegExp>;
  error: Same<typeof defs.TErrorDef, tagged.TError>;
  map: Same<typeof defs.TMapDef, tagged.TMap>;
  set: Same<typeof defs.TSetDef, tagged.TSet>;
  binary: Same<typeof defs.TBinaryDef, tagged.TBinary>;
  symbol: Same<typeof defs.TSymbolDef, tagged.TSymbol>;
  function: Same<typeof defs.TFunctionDef, tagged.TFunction>;
  promise: Same<typeof defs.TPromiseDef, tagged.TPromise>;
  iteratorEnd: Same<typeof defs.TIteratorEndDef, tagged.TIteratorEnd>;
  iterator: Same<typeof defs.TIteratorDef, tagged.TIterator>;
  class: Same<typeof defs.TClassDef, tagged.TClass>;
  ref: Same<typeof defs.TRefDef, tagged.TRef>;
  tableRef: Same<typeof defs.TTableRefDef, tagged.TTableRef>;
  unsupported: Same<typeof defs.TUnsupportedDef, tagged.TUnsupported>;
  redacted: Same<typeof defs.TRedactedDef, tagged.TRedacted>;
};

// The union has 23 kinds; the other three entries are the helper shapes.
test("every Tagged_Value kind definition matches its hand-written type", () => {
  expect(Object.values(checks).every((ok) => ok)).toBe(true);
  expect(Object.keys(checks)).toHaveLength(26);
});
