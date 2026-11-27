// The Tagged_Value format: the JSON form of any value a soul records.
// The union is hand-written because a recursive TypeBox `Static` type costs
// seconds of type-checking; `schema-defs.ts` points its schema at these types.

export type TaggedValue =
  | TUndefined | TNull | TBool | TNumber | TBigInt | TString
  | TArray | TObject | TDate | TRegExp | TError | TMap | TSet | TBinary
  | TSymbol | TFunction | TPromise | TIterator | TClass
  | TRef | TTableRef | TUnsupported | TRedacted;

// Optional id fields that any kind that names an object can carry (Requirement 8.5).
export interface WithIds { id?: number; instanceId?: string }

export interface TUndefined { t: "undefined" }
export interface TNull { t: "null" }
export interface TBool { t: "boolean"; v: boolean }

// Non-finite and signed-zero numbers cannot survive JSON as numbers,
// so they are stored as tagged strings (Requirement 3.2).
export interface TNumber { t: "number"; v: number | "NaN" | "Infinity" | "-Infinity" | "-0" }
// Decimal text keeps a bigint exact at any size (Requirement 3.3).
export interface TBigInt { t: "bigint"; v: string }
export interface TString { t: "string"; v: string }

// A sparse hole must stay distinct from an explicit undefined (4.1).
export interface TArrayItem { hole: true }
export interface TArray extends WithIds {
  t: "array";
  v: (TaggedValue | TArrayItem)[];
  // Extra own properties, such as index, input and groups on a match result (4.2).
  props?: TObjectEntry[];
}

export interface TObjectEntry {
  key: TaggedValue;         // a string or symbol key, as a Tagged_Value
  value?: TaggedValue;      // absent for an accessor entry
  accessor?: true;          // own accessor, getter left uncalled (4.6)
  enumerable?: false;       // own non-enumerable data property (4.7, O11)
}
export interface TObject extends WithIds {
  t: "object";
  v: TObjectEntry[];
  proto: "object" | "null";  // Object.prototype or null prototype (4.4)
}

export interface TDate { t: "date"; v: number | "invalid" } // time value (5.1)
export interface TRegExp extends WithIds { t: "regexp"; source: string; flags: string; lastIndex: number } // (5.2)

export interface TError extends WithIds {
  t: "error";
  name: string;             // constructor name / error name (5.3)
  message: string;
  code?: TaggedValue;
  cause?: TaggedValue;
  errors?: TaggedValue[];   // AggregateError (5.3)
  own?: TObjectEntry[];     // other own data fields
  stack?: string;           // optional, never compared (5.4, O5)
}

export interface TMap extends WithIds { t: "map"; v: [TaggedValue, TaggedValue][] } // ordered (5.5)
export interface TSet extends WithIds { t: "set"; v: TaggedValue[] }                 // ordered (5.6)

export interface TBinary extends WithIds {
  t: "binary";
  // The exact type name, such as "Buffer", "ArrayBuffer", "DataView" or a typed array name (5.7).
  sub: string;
  v: string; // base64 of the exact bytes
}

export interface TSymbol {
  t: "symbol";
  kind: "registered" | "well-known" | "unique";
  description?: string;     // the key for registered/well-known (6.1)
}

export interface TFunction extends WithIds {
  t: "function";
  callbackId: string;       // (6.4)
  name: string;
  length: number;
}

export interface TPromise extends WithIds {
  t: "promise";
  state:
    | { status: "pending" }
    | { status: "fulfilled"; value: TaggedValue; at: number }  // at = Settlement_Position (7.7)
    | { status: "rejected"; reason: TaggedValue; at: number };
}

export interface TIteratorEnd {
  kind: "return" | "throw" | "early" | "unfinished";
  value?: TaggedValue;      // return value or thrown value
  at: number;               // Settlement_Position of the end (7.7)
}
export interface TIterator extends WithIds {
  t: "iterator";
  async: boolean;           // sync or async (7.5)
  yields: { value: TaggedValue; at: number }[]; // each with its Settlement_Position (7.7)
  end: TIteratorEnd;
}

export interface TClass extends WithIds {
  t: "class";
  className: string;        // constructor name (9.1)
  own: TObjectEntry[];      // own data fields; getters left uncalled (9.1, 9.2)
}

export interface TRef { t: "ref"; ref: number }          // shared/circular reference (8.1)
export interface TTableRef { t: "tableRef"; key: string } // Value_Table key (10.2)
export interface TUnsupported { t: "unsupported"; v: string } // type name (11.1)
export interface TRedacted { t: "redacted"; typeName: string; reason: string } // (11.7, O12)

// Keyed by the lower-case hex sha256 of the stored value's canonical JSON (10.2).
export type ValueTable = Record<string, TaggedValue>;

// 1,000 is the minimum Requirement 11 allows; deeper parts become Unsupported_Markers.
export const DEPTH_LIMIT = 1000;

// A pending handle lets the recorder complete a promise or an iterator later (O9).
export interface EncodeResult {
  readonly value: TaggedValue;
  readonly pending: readonly PendingHandle[];
}

export interface EncodeOptions {
  readonly depthLimit?: number; // defaults to DEPTH_LIMIT
  readonly idPrefix?: string;   // defaults to ""; used by the default Callback_Ids
  // `never[]` parameters accept every function type without the unsafe `Function` type.
  readonly callbackIdFor?: (fn: (...args: never[]) => unknown) => string;
  readonly instanceIdFor?: (obj: object) => string | undefined;
}

// The caller sees only these fields. The link to the node is internal.
export interface PendingHandle {
  readonly kind: "promise" | "iterator";
  readonly pointer: string; // JSON Pointer to the node inside EncodeResult.value
}

export type PendingEvent =
  | { readonly kind: "fulfilled"; readonly value: TaggedValue; readonly at: number }
  | { readonly kind: "rejected"; readonly reason: TaggedValue; readonly at: number }
  | { readonly kind: "yield"; readonly value: TaggedValue; readonly at: number }
  | {
      readonly kind: "end";
      readonly end: "return" | "throw" | "early";
      readonly value?: TaggedValue;
      readonly at: number;
    };

export interface EqualOptions {
  readonly behaviourIds?: ReadonlySet<string>;
  readonly table?: ValueTable;
}

// Callers branch on the class and read `pointer` instead of parsing the message (12.3).
export class DecodeError extends Error {
  override readonly name = "DecodeError";
  readonly pointer: string;

  constructor(message: string, pointer: string) {
    super(`${message} at ${pointer === "" ? "the root" : pointer}`);
    this.pointer = pointer;
  }
}

// Taking the arguments keeps the stubs free of unused-parameter lint errors
// until the tasks that implement them replace the bodies.
function notImplemented(fn: string, ...args: unknown[]): never {
  void args;
  throw new Error(`${fn}: not implemented`);
}

export function encode(value: unknown, options?: EncodeOptions): EncodeResult {
  return notImplemented("encode", value, options);
}

export function completePending(handle: PendingHandle, event: PendingEvent): void {
  notImplemented("completePending", handle, event);
}

export function decode(tagged: TaggedValue, table?: ValueTable): unknown {
  return notImplemented("decode", tagged, table);
}

export function equalTagged(a: TaggedValue, b: TaggedValue, options?: EqualOptions): boolean {
  return notImplemented("equalTagged", a, b, options);
}

// Returns the Instance_Ids carried by the result of the call at `position`
// that a later call targets (Requirement 14.15).
// The parameter lists only the Soul_Document fields this function reads, because
// `SoulDocument` arrives in task 6.9; a full SoulDocument is assignable to it.
export function behaviourIdsOf(
  soul: {
    readonly calls: readonly { readonly instanceId?: string; readonly result?: TaggedValue }[];
    readonly valueTable: ValueTable;
  },
  position: number,
): ReadonlySet<string> {
  return notImplemented("behaviourIdsOf", soul, position);
}
