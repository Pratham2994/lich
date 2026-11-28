# Design Document

## Overview

This design fills `packages/core` (`@lich/core`) with the shared formats of Lich: the TypeScript types, the pure helpers and the JSON Schemas that every other package reads and writes. The package holds no product logic. It never touches the file system, the network or child processes at runtime.

The core idea is one source of truth per format. Each format is written once as a schema definition. From that single definition the package derives the static TypeScript type and the committed JSON Schema file. The runtime helpers (codec, comparator, checksum, path functions and validator) are plain functions over these types.

Two findings from short trials shaped the design, and the "Research findings" section gives the detail:

- The schema library's own validator recurses on the value. On this Node version it overflows the stack at about 250 levels of nesting, far below the Depth_Limit of 1,000 that Requirement 11 asks for. So the runtime validator is hand-written and iterative. The schema library stays the single source of truth for the types and the JSON Schema files, and a test cross-checks the hand-written validator against it on shallow examples.
- `JSON.stringify` and `util.isDeepStrictEqual` also recurse and overflow at a few thousand levels. So the codec, the comparator and the canonical-form function are iterative too, with an explicit work stack.

This document settles every point the requirements delegate to the design, gives the full type and JSON shapes, names the library and version, and records two points raised during review under "Open points". The review decisions D4 to D6 (the Timing_Tolerance, the old Growth_Class and the project id of each soul) are part of the Proof_Report model below.

## Research findings

### Schema library (D1)

The chosen library is **`typebox`, version 1.4.7** (MIT licence, published 2026-11-12). TypeBox moved from the old package name `@sinclair/typebox` to the shorter `typebox` name; `@sinclair/typebox` is a stale `0.34.x` line, so the design uses `typebox`.

A throwaway project outside this repo (see "Trial projects") confirmed, on Node 22.23.5:

- **No side effects on import.** Importing `typebox`, `typebox/value` and `typebox/schema` added no keys to `globalThis`, did not change `Object.prototype`, and did not change `process.env`. This meets Requirement 1.3 and 1.4. For comparison, `zod@4.6.7` adds `__zod_globalConfig` and `__zod_globalRegistry` to `globalThis` on import, which breaks Requirement 1.3, so it was rejected.
- **Real JSON Schema out.** A TypeBox definition serialises to a plain JSON Schema object. With `$id` and `$schema` passed as options, the output carries both. Draft 2020-12 is the draft used. `Type.Unsafe(rawSchema)` passes a raw JSON Schema fragment through unchanged, which the design uses for the one place that needs `if`/`then` discrimination.
- **Static TypeScript types out.** `Static<typeof Def>` gives the type. No `any` appears in the output for the shapes used here.
- **A validator is included.** `typebox/schema` exports `Check` and `Errors`. `Errors` returns entries with an `instancePath` (a JSON Pointer), a `keyword` and a `message`, which maps onto the messages Requirement 25.5 asks for.

TypeBox has one runtime dependency with no import side effects, and it ships as ESM, which matches the package. The acceleration path inside TypeBox uses `new Function`, but only in the *compiler* API (`typebox/compile`). The design never calls the compiler. The interpreted `Check` and `Errors` do not call `new Function`, so no part of `@lich/core` evaluates code. This matters for Requirement 12.

The one problem found is depth. TypeBox's interpreted `Check` and `Errors` recurse on the value and threw `RangeError: Maximum call stack size exceeded` at about 250 levels of nested arrays on this Node version. The Depth_Limit is 1,000, so TypeBox cannot validate a deep but valid Soul_Document. The design keeps TypeBox as the single source of truth for the schema and the types, but the runtime Format_Validator is a hand-written iterative walk. A test checks that the two agree on a corpus of shallow documents, so the hand-written validator cannot drift from the schema.

### Recursion limits in the standard library

Measured on Node 22.23.5 in the same trial:

- `JSON.stringify` overflows at about 6,855 levels of nesting; `JSON.parse` tolerates about 200,000.
- `util.isDeepStrictEqual` and plain recursion overflow in the low thousands.

An encoded Tagged_Value is two to three times deeper than the value it describes, because each level becomes `{ "t": "...", "v": { ... } }`. A value at the Depth_Limit of 1,000 encodes to roughly 3,000 JSON levels, which `JSON.stringify` handles. The codec, the comparator and the canonical-form function still use an explicit work stack rather than language recursion, so they finish at the Depth_Limit without a stack overflow (Requirement 11.4), and they do not depend on the engine's stack size.

### Path and name rules (O4)

`validate-npm-package-name@8.0.0` fixes the rules the Afterlife_Paths must respect: a valid name is URL-safe and at most 214 characters, the full name cannot start with `.`, `-` or `_`, and a scoped name has the form `@scope/name`. In a scoped name only the part after `@scope/` has a rule of its own: it cannot start with `.`. So `@types/_foo` and `@scope/-foo` are valid, `@scope/.foo` is not, and the scope itself has no rule on its first character. Modern names are lower case, but legacy names such as `JSONStream` keep capitals. Windows reserves the device names `con`, `prn`, `aux`, `nul`, `com1` to `com9` and `lpt1` to `lpt9`, with or without an extension, and forbids the characters `< > : " | ? * \`, control characters and a trailing dot or space. A case-insensitive file system treats `JSONStream` and `jsonstream` as one name. The mapping in "Afterlife paths and names" handles all of this and is injective on accepted names (Requirement 24.6 refuses names whose mapping is too long); the proof is given there.

### Trial projects

One throwaway project was built to settle the choices above, in `/tmp` outside this repo, and was not committed. It installed `typebox@1.4.7`, `zod@4.6.7` and `typescript@~6.0.3`, and ran small scripts to measure import side effects, JSON Schema output, validator depth limits, `JSON.stringify` and `JSON.parse` depth limits, and the static-type cost of recursive definitions. What it settled: the library choice and version, the no-side-effect check, the 250-level validator limit that forced the hand-written validator, and the decision to hand-write the recursive TypeScript type rather than derive it from a recursive TypeBox definition (a recursive `Static` cost over two million type instantiations and about four seconds of type-checking, while a hand-written union with the schema pointed at it through `Type.Unsafe` cost under a tenth of a second).

## Architecture

`@lich/core` is a single ESM package. Its source files map one-to-one onto the formats in the requirements.

```mermaid
graph TD
  index[src/index.ts<br/>Public API] --> tagged[src/tagged.ts<br/>codec + comparator]
  index --> soul[src/soul.ts<br/>Soul types]
  index --> report[src/report.ts<br/>Proof report types]
  index --> scan[src/scan.ts<br/>Scan result types]
  index --> afterlife[src/afterlife.ts<br/>path + name helpers]
  index --> checksum[src/checksum.ts<br/>canonical form + sha256]
  index --> validate[src/validate.ts<br/>Format_Validator]
  index --> versions[src/versions.ts<br/>format version constants]

  defs[src/schema-defs.ts<br/>TypeBox definitions<br/>single source of truth]
  defs -. Static type .-> soul
  defs -. Static type .-> report
  defs -. Static type .-> scan
  defs -. Static type .-> tagged
  validate --> defs

  gen[scripts/gen-schema.ts<br/>dev only, writes files] --> defs
  gen --> schema[schema/*.json<br/>committed]
  checksum --> sha[src/sha256.ts<br/>plain FIPS 180-4 sha256]
```

Two files sit outside the runtime API and never ship in the browser bundle:

- `scripts/gen-schema.ts` reads the definitions in `src/schema-defs.ts` and writes the five files in `schema/`. It runs by hand or in CI, uses `node:fs`, and is excluded from `tsconfig.build.json` (whose `rootDir` is `src`). It is not part of the Public_API.
- The fixture capture script lives in the repo's top-level `fixtures/` folder, outside the package, per O19, so `@lich/core` gets no extra dev dependencies from the real packages it records.

`schema-defs.ts` is pure data: TypeBox builders return plain objects. It imports nothing with side effects. `checksum.ts` gets sha256 from `src/sha256.ts`, which is plain TypeScript. Browser code in `apps/web` can import types from `@lich/core` with `import type`, which `verbatimModuleSyntax` erases, so no runtime file reaches the browser bundle (Requirement 1.10, O8). Since D7, a runtime import is also safe: see "Browser safety (D7)".

### Dependencies (Requirement 1.4)

- **`typebox@1.4.7`**: the schema library. Pure, ESM, no import side effects, one transitive dependency. Used to define each format once and to derive the JSON Schema files and the static types.
No other runtime dependency, and no Node built-in module (D7). `fast-check` is added as a dev dependency for the property tests. The earlier `node:crypto` (sha256) and `node:util` (`types.isProxy`) imports are gone: sha256 is plain code in `src/sha256.ts`, and the Proxy check comes in through `EncodeOptions` (see "Browser safety (D7)").

### Browser safety (D7)

Every module under `packages/core/src` runs in a browser (Requirements 1.13, 1.14). None imports a `node:*` module, and none reads the `Buffer` or `process` global. No module in `src/` is Node-only. The Node-only files are `scripts/gen-schema.ts` (it uses `node:fs`) and the files in `test/`.

**sha256.** sha256 sits behind one small internal interface in its own module:

```ts
// src/sha256.ts. Internal: not exported from src/index.ts (Requirement 1.12).
// Lower-case hex sha256 of the UTF-8 bytes of `text`.
export function sha256Hex(text: string): string;
```

It is a plain TypeScript implementation of sha256 from FIPS 180-4, run over the bytes that `new TextEncoder().encode(text)` gives. It keeps no state between calls and changes no global, so it has no side effects (Requirement 1.5, O8). `checksum.ts` and `soul.ts` import it from `./sha256.js`. A property test checks it against `createHash("sha256")` from `node:crypto` (Property 33).

**`tagged.ts`.** The import of `types` from `node:util` is replaced with plain checks: `Object.prototype.toString`, `instanceof` and `ArrayBuffer.isView`. These are taken once at load, as the built-in getters already are. Two checks need Node, so the caller passes them in `EncodeOptions` (Requirements 5.9, 5.10, 11.5, 11.11):

- `isProxy`: the recorder passes `types.isProxy` from `node:util`. With it, `encode` checks each object with `isProxy` before any other read, as before, so no trap runs. Without it, `encode` cannot tell a Proxy from its target, and `Object.prototype.toString` and `instanceof` run the Proxy's `get` and `getPrototypeOf` traps. Browser code only decodes and compares, so it does not need the check.
- `bufferPrototype`: the recorder passes `Buffer.prototype`. With it, a Uint8Array whose prototype is exactly that object is encoded with `sub: "Buffer"`. Without it, a Node Buffer is encoded with `sub: "Uint8Array"`.

`decode` takes the same two checks as an optional third argument, `decode(tagged, table?, options?)` with `options` of type `Pick<EncodeOptions, "isProxy" | "bufferPrototype">`. With `isProxy`, `decode` rejects a Proxy in its input before reading it. With `bufferPrototype`, a binary with `sub: "Buffer"` decodes to a Uint8Array with that prototype. Without `bufferPrototype`, decoding `sub: "Buffer"` throws a `DecodeError`, since plain code cannot make a Buffer.

**`soul.ts`.** `internLargeValues` measures canonical JSON with `new TextEncoder().encode(text).length`, in place of `Buffer.byteLength(text, "utf8")`. Both count UTF-8 bytes, and both turn a lone surrogate half into the 3-byte replacement character, so the threshold rule gives the same result.

**Test.** One test reads every file under `packages/core/src` and fails, naming the file and line, when a file imports a `node:*` module or names the `Buffer` or `process` global (Requirement 27.16).

## Components and Interfaces

All signatures below are the Public_API, re-exported from `src/index.ts`, except where a block says it is internal. No signature uses `any` (Requirement 1.8).

### Public_API additions and internals (D9)

The PR #3 review added these exports to `src/index.ts` (Requirement 1.11):

```ts
// src/scan.ts. The Dead_Reason kinds whose check depends on each Data_Source (21.14).
export const REASON_KINDS_BY_SOURCE: Readonly<Record<DataSource, readonly DeadReasonKind[]>>;

// src/afterlife.ts. True when `name` is a valid npm package name.
export function isValidPackageName(name: string): boolean;

// src/report.ts. Sub-types of ProofReport, each the Static type of its TypeBox definition.
export type { ReportTotals, Seed, ReportDiff, Verdict, DeadReasonEntry };
```

`sha256Hex` (`src/sha256.ts`) and `VALUE_TABLE_THRESHOLD` (`src/tagged.ts`) stay internal: other modules in `src/` import them, and `src/index.ts` does not export them (Requirement 1.12). The Public_API test lists every export of `src/index.ts` and fails when the list differs from the expected one.

### Tagged codec and comparator (`src/tagged.ts`)

```ts
// A pending handle lets the recorder complete a promise or an iterator later (O9).
export interface EncodeResult {
  readonly value: TaggedValue;
  readonly pending: readonly PendingHandle[];
}

export interface EncodeOptions {
  readonly depthLimit?: number; // defaults to DEPTH_LIMIT
  readonly idPrefix?: string;   // defaults to ""; used by the default Callback_Ids
  readonly callbackIdFor?: (fn: (...args: never[]) => unknown) => string;
  readonly instanceIdFor?: (obj: object) => string | undefined;
  // Node-only checks, passed in by the recorder so src/ needs no node:* import (D7).
  readonly isProxy?: (value: object) => boolean; // types.isProxy from node:util (11.5, 11.11)
  readonly bufferPrototype?: object;             // Buffer.prototype (5.9, 5.10)
}

export function encode(value: unknown, options?: EncodeOptions): EncodeResult;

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

export function completePending(handle: PendingHandle, event: PendingEvent): void;

// The same Node-only checks as encode, passed in by the caller (D7).
export function decode(
  tagged: TaggedValue,
  table?: ValueTable,
  options?: Pick<EncodeOptions, "isProxy" | "bufferPrototype">,
): unknown;

// Callers branch on the class and read `pointer` instead of parsing the message (12.3).
export class DecodeError extends Error {
  override readonly name = "DecodeError";
  readonly pointer: string;
  constructor(message: string, pointer: string) {
    super(`${message} at ${pointer === "" ? "the root" : pointer}`);
    this.pointer = pointer;
  }
}

// Callers branch on the class instead of parsing the message.
export class PendingError extends Error {
  override readonly name = "PendingError";
}

export interface EqualOptions {
  readonly behaviourIds?: ReadonlySet<string>;
  readonly table?: ValueTable;
}

export function equalTagged(a: TaggedValue, b: TaggedValue, options?: EqualOptions): boolean;

// Returns the Instance_Ids carried by the result of the call at `position`
// that a later call targets (Requirement 14.15).
export function behaviourIdsOf(soul: SoulDocument, position: number): ReadonlySet<string>;
```

`encode` returns a plain `TaggedValue` for a value with no pending parts; the `pending` list is empty then. When the value holds a promise or an iterator, `encode` returns the pending or not-finished Tagged_Value and one `PendingHandle` per part, which the recorder settles as the app consumes the value. The core only defines the handle shape and the completion function; it does not await or drain anything (O9). `encode` never mutates the input, including every RegExp `lastIndex` in it (Requirement 13.4).

**Ids.** When `callbackIdFor` is absent, `encode` gives functions the Callback_Ids `<idPrefix>cb0`, `<idPrefix>cb1` and so on, in first-reach order. This counter starts again on each `encode` call. So a caller that encodes several values into one soul must pass `callbackIdFor` or a different `idPrefix` on each call, or two functions can get the same id (Requirement 8.6). An object gets an `instanceId` only when `instanceIdFor` returns a string for it. The recorder supplies both functions, so it controls uniqueness across calls, processes and test files (Requirements 8.5 to 8.7).

**Completing pending parts.** `completePending` updates the handle's node in place inside `EncodeResult.value`, which is plain JSON the caller owns. A `fulfilled` or `rejected` event sets the promise's `state` and its Settlement_Position `at`. A `yield` event appends one entry to the iterator's `yields`. An `end` event sets the iterator's `end`. Each event carries its own Settlement_Position (Requirement 7.7). The event's value is already a Tagged_Value: the recorder encodes it with `encode` and keeps any new handles that call returns. `completePending` throws a `PendingError` when the handle did not come from `encode`, when `at` is not a Settlement_Position, when the event does not fit the handle's kind, or when the node has already settled or ended. The recorder completes every handle before it calls `internLargeValues`.

### Checksum (`src/checksum.ts`)

```ts
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

// RFC 8785 canonical JSON of any JSON value, built iteratively.
export function canonicalJson(value: JsonValue): string;

export function soulChecksum(soul: SoulDocument): string; // 64 lower-case hex chars

export function verifyChecksum(soul: SoulDocument): boolean;
```

`soulChecksum` canonicalises the Soul_Document with its `checksum` field removed (O2), including the Value_Table (O3), then returns the lower-case hex sha256.

### Soul helpers (`src/soul.ts`)

```ts
// Pure. Returns a new soul with every large Tagged_Value moved into the Value_Table.
export function internLargeValues(soul: SoulDocument): SoulDocument;
```

The recorder calls `internLargeValues` before it writes a soul. "Reference ids, instance ids and the value table" gives the rule.

### Afterlife paths and names (`src/afterlife.ts`)

```ts
export class NameTooLongError extends InvalidNameError {}
export function revivalName(pkg: string): string;           // "@lich-afterlife/<token>"
export function originalFromRevivalName(name: string): string;

export function revivalDir(pkg: string): string;            // "revivals/<segment>/"
export function revivalSourceDir(pkg: string): string;
export function revivalSpecPath(pkg: string): string;
export function revivalProofReportPath(pkg: string, version: string): string;
export function revivalHistoryPath(pkg: string): string;

export function soulPath(pkg: string, projectId: string): string;  // "souls/<segment>/<id>.json"
export function catalogueIndexPath(): string;               // "catalogue/index.json"
export function catalogueEntryPath(pkg: string): string;
export function npmCachePath(pkg: string): string;          // "cache/npm/<segment>.json"

export function originalFromSegment(segment: string): string;
```

Every function returns a Repo_Path with `/` as the separator on every OS (Requirement 23.5). Each throws a named error for an invalid package name or project id (Requirements 23.7, 23.8), and a `NameTooLongError` for a valid name that is not accepted (Requirement 24.6).

A valid project id matches `PROJECT_ID_PATTERN`:

```ts
export const PROJECT_ID_PATTERN =
  "^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9_-]{0,127}$";
```

That is 1 to 128 characters of `a`-`z`, `0`-`9`, `-` and `_`, starting with a letter or digit, and not a Windows device word. The pattern allows no `/`, `\` or `.`, so no `..`, and no upper case, so two project ids never collide on a case-insensitive file system and `<id>.json` is a safe file name on every OS. The same pattern checks the `projectId` of a soul entry in the Proof_Report (Requirement 18.2).

### Format versions (`src/versions.ts`)

```ts
export const SOUL_FORMAT_VERSION = 1 as const;
export const PROOF_REPORT_FORMAT_VERSION = 1 as const;
export const SCAN_RESULT_FORMAT_VERSION = 1 as const;
export const CATALOGUE_ENTRY_FORMAT_VERSION = 1 as const;
export const CATALOGUE_INDEX_FORMAT_VERSION = 1 as const;
```

### Format validator (`src/validate.ts`)

The Format_Validator is exported (the requirements did not forbid it, and the scanner, checker and afterlife all need it).

```ts
export interface FormatError {
  readonly pointer: string; // JSON Pointer, e.g. "/calls/3/args/0"
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly FormatError[];
}

export function validateSoul(doc: unknown): ValidationResult;
export function validateProofReport(doc: unknown): ValidationResult;
export function validateScanResult(doc: unknown): ValidationResult;
export function validateCatalogueEntry(doc: unknown): ValidationResult;
export function validateCatalogueIndex(doc: unknown): ValidationResult;
```

Each validator walks the document iteratively, checks the shape against the format, and adds the extra rules from Requirements 15, 20 and 21. It returns every error it finds, each with a JSON Pointer and a message. A valid document gives `{ valid: true, errors: [] }`.

`validateProofReport` rejects a report with any of these, on top of the schema shape:

- a matched count larger than its run or replayed count (20.1);
- the verdict `pass` with a failure entry, a safety check with status `fail` or `not run`, an advisory with status `fail`, a set `weakProof` flag, or a recorded-calls total replayed that differs from the total matched (20.2 to 20.5);
- the verdict `pass`, or an advisory with status `pass`, together with an attack input or Slow_Case whose `growth` is `exponential`; `oldGrowth` is never checked (20.6);
- an advisory with status `pass` and a Slow_Case for which `newMs <= oldMs * timingTolerance` is false, evaluated as in "Slow-input advisories and the timing rule" (20.7);
- a seed whose lower-case hex sha256 differs from the commitment (20.8);
- a safety check with status `not applicable` and an empty detail (20.9);
- a slow-input advisory with no `timingTolerance`, or one that is not a finite number or is below 1 (20.10);
- a soul entry whose `projectId` does not match `PROJECT_ID_PATTERN` (18.2).

Each message names what the requirement asks for: both fields, the safety check, or the advisory and the input.

**Integrity rule (D8).** `validateSoul` accepts an `integrity` field that is exactly one npm-style Subresource Integrity token, with the base64 length that the algorithm's digest gives:

```ts
const SRI = /^(?:sha1-[A-Za-z0-9+/]{27}=|sha256-[A-Za-z0-9+/]{43}=|sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/u;
```

A list of tokens separated by spaces is rejected, with a message at `/integrity` that says to keep only the strongest hash, in the order sha512, sha384, sha256, sha1 (Requirements 15.11 to 15.13). The recorder reads the lockfile and keeps the strongest hash before it writes the soul (15.12). The Core_Package only checks the result.

**Not checked rule (D10).** `validateScanResult` adds this rule. For each Not_Checked_Entry with package `p` and source `s`, the Dead_Entry for `p`, when there is one, holds no Dead_Reason whose kind is in `REASON_KINDS_BY_SOURCE[s]`. Each breach gives one error at the Dead_Reason's JSON Pointer, and the message names the Dead_Entry, the Dead_Reason kind and the Data_Source (Requirements 21.19, 21.20).

### Schema set (`schema/*.json`) and definitions (`src/schema-defs.ts`)

The five files are `soul.schema.json`, `proof-report.schema.json`, `scan-result.schema.json`, `catalogue-entry.schema.json` and `catalogue-index.schema.json`. Each has an `$id` and names draft 2020-12 in `$schema` (Requirement 25.2). Each file that stores Tagged_Values references one shared Tagged_Value definition (Requirement 25.1). `package.json` exports each file through the `exports` field so other workspaces can import it (Requirement 1.7):

```jsonc
"./schema/soul": "./schema/soul.schema.json",
"./schema/proof-report": "./schema/proof-report.schema.json",
"./schema/scan-result": "./schema/scan-result.schema.json",
"./schema/catalogue-entry": "./schema/catalogue-entry.schema.json",
"./schema/catalogue-index": "./schema/catalogue-index.schema.json"
```

## Data Models

### Tagged values

The TypeScript type is a union discriminated by `t` (Requirement 2.6). Every payload is locale-, time-zone- and platform-independent (Requirement 2.5). The static type is hand-written, and each kind's schema is derived from a TypeBox builder that points child positions at the shared Tagged_Value definition through `Type.Ref("#/$defs/TaggedValue")`. A test asserts the `Static` type of each kind equals the matching member of the hand-written union, so the two cannot drift.

```ts
export type TaggedValue =
  | TUndefined | TNull | TBool | TNumber | TBigInt | TString
  | TArray | TObject | TDate | TRegExp | TError | TMap | TSet | TBinary
  | TSymbol | TFunction | TPromise | TIterator | TClass
  | TRef | TTableRef | TUnsupported | TRedacted;

// Optional id fields that any kind that names an object can carry (Requirement 8.5).
interface WithIds { id?: number; instanceId?: string }

export interface TUndefined { t: "undefined" }
export interface TNull { t: "null" }
export interface TBool { t: "boolean"; v: boolean }

// Non-finite and signed-zero numbers cannot survive JSON as numbers,
// so they are stored as tagged strings (Requirement 3.2).
export interface TNumber { t: "number"; v: number | "NaN" | "Infinity" | "-Infinity" | "-0" }
export interface TBigInt { t: "bigint"; v: string }   // decimal text, exact (Requirement 3.3)
export interface TString { t: "string"; v: string }

export interface TArrayItem { hole: true } // a sparse hole, distinct from undefined (4.1)
export interface TArray extends WithIds {
  t: "array";
  v: (TaggedValue | TArrayItem)[];
  // extra own properties such as index/input/groups on a match result (4.2)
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
  sub: "Buffer" | "ArrayBuffer" | "DataView" | string; // exact type name (5.7)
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
```

The JSON form of a Tagged_Value is this object literally. For example:

```jsonc
{ "t": "number", "v": "NaN" }
{ "t": "string", "v": "hello" }
{ "t": "regexp", "source": "a.c", "flags": "g", "lastIndex": 2, "instanceId": "p1#re0" }
{ "t": "array", "v": [ { "t": "null" }, { "hole": true }, { "t": "ref", "ref": 0 } ], "id": 0 }
{ "t": "object", "v": [ { "key": { "t": "string", "v": "a" }, "value": { "t": "boolean", "v": true } } ], "proto": "object" }
{ "t": "tableRef", "key": "e3b0c44298fc1c14..." }
```

#### Reference ids, instance ids and the value table

`id` (a `TRef` target marker) numbers objects in first-reach order (Requirement 8.3), so the same value always gets the same ids. A second appearance becomes `{ "t": "ref", "ref": <id> }` (8.1), and a circular value encodes without error (8.2). `instanceId` is the Instance_Id that links a value to later calls on it (8.5). The codec and comparator resolve a `TTableRef` through the Value_Table (10.5) and throw a named error when the key is missing (10.6).

The Value_Table stores any Tagged_Value whose canonical JSON is **1,024 bytes or more**, keyed by the lower-case hex sha256 of its canonical form. The threshold of 1,024 bytes keeps a 10 KB string stored once across 1,000 calls (Requirement 10.4) while leaving small values inline. The checksum covers the table, so a different table layout gives a different checksum (O3).

```ts
export type ValueTable = Record<string, TaggedValue>; // sha256 hex -> value
```

`internLargeValues(soul)` in `src/soul.ts` fills the Value_Table. It is pure: it leaves its input unchanged and returns a new soul. It walks every Tagged_Value in the calls (arguments, results, thrown values and Instance_State). Each Tagged_Value whose canonical JSON is 1,024 bytes or more moves into the Value_Table under the sha256 of that canonical JSON, and a `tableRef` to that key takes its place. Entries already in the table are kept.

A value nested inside another large value is handled innermost first. The walk interns the children of a node before it measures the node, so the node is measured with its large children already replaced by `tableRef`s. If the node is still 1,024 bytes or more, it is interned too. A table entry can therefore hold `tableRef`s. This keeps one rule for every Tagged_Value, and a 10 KB string nested in different objects is still stored once. `decode` puts the stored value back in place, so the Reference_Ids inside it still resolve.

`internLargeValues` writes each Instance_State member back with `Object.defineProperty` (a data property that is writable, enumerable and configurable), as `tagged.ts` does for decoded keys. So a member named `__proto__` is written as an own key and does not run the `Object.prototype.__proto__` setter, which would change the state object's prototype and drop the member.

`internLargeValues` does not update `checksum`. The recorder sets it with `soulChecksum` on the interned soul, so the checksum covers the interned form.

#### Depth limit

```ts
export const DEPTH_LIMIT = 1000;
```

The Depth_Limit is 1,000 levels, the minimum Requirement 11 allows. Below it, a part is replaced by an Unsupported_Marker (11.3). The codec, comparator, canonical-form function and validator are iterative, so encoding or decoding a value nested to the limit finishes without a stack overflow (11.4), and they do not rely on the engine's stack size.

### Stand-ins (O1)

`decode` returns a Stand_In for any Stand_In_Kind, for an Unsupported_Marker and for a Redacted_Marker. A Stand_In carries the recorded data but is not the original:

- **error**: an object of the recorded error class when it is a known global (`Error`, `TypeError`, and so on), else a plain `Error`, with `name`, `message` and the recorded own fields set, `cause` and `errors` decoded, and no live `stack`.
- **unique symbol**: a fresh `Symbol(description)` (6.3). A registered or well-known symbol decodes to the same symbol (6.2).
- **function**: a function with the recorded `name` and `length` that throws an error naming the Callback_Id when called (6.5).
- **promise**: a promise in the recorded state; a rejected one is pre-handled so it raises no `unhandledRejection` (7.4).
- **iterator**: an iterator of the same kind that yields the recorded values then ends the recorded way (7.5).
- **class instance**: a Stand_In holding `className` and the decoded own fields (9.4). `decodeClass` builds a new stand-in class for each decoded instance, so two instances of one class in a value have different prototypes after decode. Nothing may rely on `instanceof` or prototype identity after decode. The checker compares Tagged_Values, where both instances carry the same `className`.
- **plain-object accessor**: an own accessor key decodes to an accessor whose getter throws. Re-encoding sees an accessor again, so the Tagged_Value round-trips (see Open point 4).

Every Stand_In re-encodes to a Tagged_Value that `equalTagged` treats as equal to the first encoding (Requirement 13.2), and a Redacted_Marker re-encodes byte-for-byte (13.5).

### Soul document and soul calls

```ts
export interface SoulEnvironment {
  node: string;             // e.g. "22.12.0"
  platform: string;         // process.platform value
  locale: string;           // BCP 47
  timeZone: string;         // IANA
}

export interface CiProvenance { /* shape fixed by a later spec */ [k: string]: unknown }
export interface SoulSource {
  kind: "local" | "ci";
  repo?: string;            // "owner/name" when ci (15.4)
  commit?: string;          // 40-char hex when ci
  runId?: string;
  provenance?: CiProvenance;
}

export interface RecorderInfo { name: string; version: string } // (15.10)

export type NotProvableReason =
  | "unsupported" | "redacted" | "unfinished-call"
  | "no-integrity" | "mocked" | "depth-limit" | "read-threw" | "proxy";

export interface NotProvableEntry {
  exportPath?: string[];    // either an export path ...
  call?: number;            // ... or a Call_Position (15.7)
  reason: NotProvableReason;
  detail: string;           // one line
}

export type SoulCallKind = "call" | "construct" | "method" | "get" | "set" | "callback";

export interface InstanceState { [member: string]: TaggedValue } // e.g. { lastIndex: {t:"number",v:2} }

export interface SoulCall {
  kind: SoulCallKind;
  exportPath?: string[];    // for call/construct and a get on a module export (16.2)
  instanceId?: string;      // for method/get/set on a recorded object (16.3)
  member?: string;          // member name for method/get/set
  seq?: number;             // Sequence_Number on that instance (16.3)
  callbackId?: string;      // for kind "callback" (16.9)
  args: TaggedValue[];      // ordered arguments (16.4)
  result?: TaggedValue;     // exactly one of result/thrown when the call finished (16.5)
  thrown?: TaggedValue;
  duringCall?: number;      // Call_Position of the call that passed the callback (16.8, 16.9)
  stateBefore?: InstanceState; // Instance_State just before (16.11, 16.12)
  stateAfter?: InstanceState;  // Instance_State just after
}

export interface SoulDocument {
  formatVersion: 1;
  package: string;
  version: string;          // exact installed version
  integrity: string;        // one SRI token: sha1, sha256, sha384 or sha512 (15.1, 15.11 to 15.13, O13, D8)
  env: SoulEnvironment;
  source: SoulSource;
  mocked: boolean;          // (15.5)
  recorder: RecorderInfo;
  calls: SoulCall[];        // ordered by start time (16.10)
  valueTable: ValueTable;
  notProvable: NotProvableEntry[];
  checksum: string;         // sha256 hex of the canonical form without this field
}
```

**Instance_State per object kind** (Requirement 16.11): a RegExp holds `{ lastIndex }` (16.12); a generic class instance or builder holds a snapshot of its own enumerable data properties as Tagged_Values, with no getter called; a Date holds `{ time }`; an object with no observable mutable state (for example a plain event emitter) holds `{}`. The design keeps Instance_State a map of member name to Tagged_Value so a later spec can add members without a format change.

A `call` that never finished holds neither `result` nor `thrown`, plus a Not_Provable_Entry (16.6). A `method`, `get` or `set` records `this` only as the Instance_Id (16.7, D3).

### Proof report

```ts
export type SafetyName =
  | "redos" | "no-eval" | "no-network" | "no-new-deps" | "licence" | "speed" | "node-versions";
export type SafetyStatus = "pass" | "fail" | "not run" | "not applicable";
export interface SafetyCheck { name: SafetyName; status: SafetyStatus; detail: string } // (18.10)

export type GrowthClass = "exponential" | "polynomial" | "none"; // (18.16)

// One timed input of a slow-input advisory: an attack input or a Slow_Case (18.16, D5).
export interface TimedInput {
  input: TaggedValue;
  oldMs: number;
  newMs: number;
  oldGrowth: GrowthClass;   // old version on this input; shown only, decides no rule
  growth: GrowthClass;      // new version on this input; decides the exponential rule (20.6)
}
export type SlowCase = TimedInput;

export type DeadReasonKind =
  | "advisory" | "deprecated" | "archived" | "stale" | "node-incompatible" | "replaceable";

export interface AdvisoryResult {
  advisoryId: string;
  attackInputsRun: number;
  attackInputsSafe: number;
  status: "pass" | "fail" | "not run";
  slowInput?: boolean;          // advisory about slow input, e.g. ReDoS
  timingTolerance?: number;     // finite, >= 1; required on a slow-input advisory (18.18, 20.10, D4)
  attackTimings?: TimedInput[]; // one per attack input (18.16)
  slowCases?: SlowCase[];       // (18.16)
}

export interface NodeCompatResult {
  currentNode: string;
  nextNode: string;
  currentReplayed: number; currentMatched: number;
  nextReplayed: number; nextMatched: number;
}

export interface SoulUsage {
  checksum: string;
  projectId?: string;       // the project id in soulPath(); absent for a local soul (18.2, D6)
  env: SoulEnvironment;
  replayed: number; matched: number;
  allMatched: boolean;
}

export interface FailureEntry {
  from: { soulChecksum: string } | { variant: string };
  input: TaggedValue;       // shortest failing input
  oldOutcome: TaggedValue;
  newOutcome: TaggedValue;
}

export interface MutationResult {
  status: "not run" | "run";
  mutantsRun?: number; mutantsCaught?: number;
  weakProof: boolean;
}

export type FixKind = "revive" | "replace" | "remove";
export interface FixCandidate {
  kind: FixKind;
  name?: string;            // revival or replacement package
  version?: string;         // absent for remove (18.15, O16)
}

export interface ProofReport {
  formatVersion: 1;
  package: string;
  oldVersion: string;
  fix: FixCandidate;
  deadReasons: { kind: DeadReasonKind; rule: string }[]; // allowed-difference rule per reason (18.5)
  advisories: AdvisoryResult[];
  nodeCompat?: NodeCompatResult;
  souls: SoulUsage[];
  totals: {
    recordedReplayed: number; recordedMatched: number;
    variantsRun: number; variantsMatched: number;
  };
  seed: { policy: string; commitment: string; value: string }; // sha256 commit before, value after (18.4, O14)
  failures: FailureEntry[];
  mutation: MutationResult;
  safety: SafetyCheck[];
  diff?: { inline?: string; ref?: string; sha256?: string }; // for a revive (18.11)
  specRef?: string;         // for a revive (18.12)
  aiCredits: number;        // 0 when no AI ran (18.12, 19.3)
  startedAt: string; endedAt: string; // ISO 8601 UTC
  stepMs: Record<string, number>;     // duration of each step (18.12)
  notProvable: NotProvableEntry[];    // (18.13, A5)
  verdict: "pass" | "fail" | "weak";  // (18.14)
}
```

Every count is a non-negative integer, the mutation score keeps both integers rather than only a percentage, and AI credits and durations are non-negative numbers (Requirement 19). A Timing_Tolerance is a finite number of at least 1 (Requirement 18.18).

**Slow-input advisories and the timing rule** (D4, D5). An advisory counts as a slow-input advisory when `slowInput` is true or it holds `attackTimings` or `slowCases`. A slow-input advisory must hold `timingTolerance`. The checker spec sets its value. The core only stores it and checks it.

A Slow_Case meets the timing rule when `newMs <= oldMs * timingTolerance`. The checker and the Format_Validator both evaluate this expression exactly as written, in IEEE 754 double arithmetic with JavaScript's `*` and `<=`. There is no epsilon, no rounding and no rewritten form such as `newMs / oldMs <= timingTolerance`, which can round differently. So a Slow_Case whose `newMs` equals the product passes. The timing rule covers Slow_Cases only (18.17, 20.7). The exponential rule looks at `growth`, the Growth_Class of the new version, on every attack input and every Slow_Case (20.6). `oldGrowth` is stored so a reader can see the old version was slow, and it decides no rule.

The TypeBox definitions of the new parts, from `src/schema-defs.ts`:

```ts
const Count = Type.Integer({ minimum: 0 });
const Ms = Type.Number({ minimum: 0 });
const Sha256Hex = Type.String({ pattern: "^[0-9a-f]{64}$" });
const TaggedValueRef = Type.Unsafe<TaggedValue>(Type.Ref("TaggedValue"));
const Growth = Type.Union([
  Type.Literal("exponential"), Type.Literal("polynomial"), Type.Literal("none"),
]);

export const TimedInputDef = Type.Object({
  input: TaggedValueRef,
  oldMs: Ms,
  newMs: Ms,
  oldGrowth: Growth,
  growth: Growth,
});

export const AdvisoryResultDef = Type.Object({
  advisoryId: Type.String({ minLength: 1 }),
  attackInputsRun: Count,
  attackInputsSafe: Count,
  status: Type.Union([Type.Literal("pass"), Type.Literal("fail"), Type.Literal("not run")]),
  slowInput: Type.Optional(Type.Boolean()),
  timingTolerance: Type.Optional(Type.Number({ minimum: 1 })),
  attackTimings: Type.Optional(Type.Array(TimedInputDef)),
  slowCases: Type.Optional(Type.Array(TimedInputDef)),
});

export const SoulUsageDef = Type.Object({
  checksum: Sha256Hex,
  projectId: Type.Optional(Type.String({ pattern: PROJECT_ID_PATTERN })),
  env: SoulEnvironmentDef,
  replayed: Count,
  matched: Count,
  allMatched: Type.Boolean(),
});
```

The matching part of `proof-report.schema.json`, shown in short form. The exact text, such as the `$ref` strings and how a union of literals is written, is whatever `scripts/gen-schema.ts` writes, and the drift test pins it:

```jsonc
"TimedInput": {
  "type": "object",
  "required": ["input", "oldMs", "newMs", "oldGrowth", "growth"],
  "properties": {
    "input": { "$ref": "#/$defs/TaggedValue" },
    "oldMs": { "type": "number", "minimum": 0 },
    "newMs": { "type": "number", "minimum": 0 },
    "oldGrowth": { "anyOf": [{ "const": "exponential" }, { "const": "polynomial" }, { "const": "none" }] },
    "growth": { "anyOf": [{ "const": "exponential" }, { "const": "polynomial" }, { "const": "none" }] }
  }
},
"AdvisoryResult": {
  "type": "object",
  "required": ["advisoryId", "attackInputsRun", "attackInputsSafe", "status"],
  "properties": {
    // ...advisoryId, counts, status, slowInput as before
    "timingTolerance": { "type": "number", "minimum": 1 },
    "attackTimings": { "type": "array", "items": { "$ref": "#/$defs/TimedInput" } },
    "slowCases": { "type": "array", "items": { "$ref": "#/$defs/TimedInput" } }
  }
},
"SoulUsage": {
  "type": "object",
  "required": ["checksum", "env", "replayed", "matched", "allMatched"],
  "properties": {
    "checksum": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
    "projectId": { "type": "string", "pattern": "^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9_-]{0,127}$" },
    // ...env, replayed, matched, allMatched as before
  }
}
```

Two rules cannot live in the schema, so the Format_Validator adds them. First, "required on a slow-input advisory" depends on other fields. Second, JSON Schema has no "finite" test, and `JSON.parse` turns `1e400` into `Infinity`, which passes `minimum: 1`. So the validator also checks `Number.isFinite(timingTolerance)`.

An example of the `souls` and `advisories` parts of a Proof_Report, with checksums shortened. The first soul comes from the pile and names its project. The second is local and has no `projectId`. The Slow_Case sits exactly on the tolerance boundary (`100 * 1.5 === 150`), so it passes:

```jsonc
"souls": [
  { "checksum": "3f9a…", "projectId": "acme-shop",
    "env": { "node": "22.12.0", "platform": "linux", "locale": "en-GB", "timeZone": "Europe/London" },
    "replayed": 12408, "matched": 12408, "allMatched": true },
  { "checksum": "b71c…",
    "env": { "node": "22.12.0", "platform": "darwin", "locale": "en-GB", "timeZone": "Europe/London" },
    "replayed": 310, "matched": 310, "allMatched": true }
],
"advisories": [
  { "advisoryId": "GHSA-xxxx-xxxx-xxxx",
    "attackInputsRun": 1, "attackInputsSafe": 1,
    "status": "pass",
    "slowInput": true,
    "timingTolerance": 1.5,
    "attackTimings": [
      { "input": { "t": "string", "v": "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!" },
        "oldMs": 4210, "newMs": 0.4, "oldGrowth": "exponential", "growth": "none" }
    ],
    "slowCases": [
      { "input": { "t": "string", "v": "http://a.a.a.a.a.a.a.a.a" },
        "oldMs": 100, "newMs": 150, "oldGrowth": "polynomial", "growth": "polynomial" }
    ] }
]
```

### Scan result

```ts
export type DataSource = "advisories" | "npm" | "repo-host" | "replacements";
export interface DataSourceStatus { source: DataSource; fetchedAt: string; answered: boolean } // (21.14)

export interface Advisory {
  id: string; aliases: string[]; severity: string;
  range: string; fixed: string | "none"; // (21.11)
}
export interface DeprecatedVersion { version: string; message: string } // (21.12)

export type DeadReason =
  | { kind: "advisory"; advisories: Advisory[] }
  | { kind: "deprecated"; versions: DeprecatedVersion[] }
  | { kind: "archived"; repoUrl: string; archivedAt: string }
  | { kind: "stale"; lastRelease: string; lastCommit?: string }
  | { kind: "node-incompatible"; node: string; detail: string }
  | { kind: "replaceable"; replacements: string[]; source: DataSource };

export interface Heartbeat { points: { date: string; count: number }[] }
export interface Forecast { probability: number; modelVersion: string } // 0..1 (21.8, O18)

export interface DeadEntry {
  name: string;
  versions: string[];
  direct: boolean;
  path?: string[];          // dependency path when indirect (21.4)
  reasons: DeadReason[];    // one or more; "replaceable" only with another (21.5, O17)
  pulse: number;            // finite; formula out of scope (21.7)
  heartbeat?: Heartbeat;
  forecast?: Forecast;
  recommended: { fix: FixKind; reason: string }; // (21.9)
  revival?: { exists: boolean; name?: string };  // (21.10)
}

export interface NotCheckedEntry { package: string; source: DataSource; reasonKinds: DeadReasonKind[] } // (21.16)

export interface ScanResult {
  formatVersion: 1;
  scannedAt: string;        // ISO 8601 UTC
  lockfile: { type: string; version: string };
  totalPackages: number;
  dead: DeadEntry[];
  sources: DataSourceStatus[];
  notChecked: NotCheckedEntry[];
}
```

The design maps Dead_Reason kinds to Data_Sources (Requirement 21.14): `advisory` depends on `advisories`; `deprecated` and `stale`'s last release on `npm`; `archived` and `stale`'s last commit on `repo-host`; `replaceable` on `replacements`; `node-incompatible` on no external source (computed locally). When a source did not answer, every dependent check counts as `not checked`, distinct from a check that ran and found nothing (21.15, 21.17). `REASON_KINDS_BY_SOURCE` in `src/scan.ts` holds this map, and the Public_API exports it (1.11). A Dead_Entry holds no Dead_Reason whose kind the map lists for a source that a Not_Checked_Entry names for the same package (21.19, 21.20). Because `stale` is listed under both `npm` and `repo-host`, a Not_Checked_Entry for either source rules out a `stale` reason for that package.

### Catalogue

```ts
export interface RevivalVersion { version: string; fixes: string; proofReport: string } // Repo_Path (22.2)
export interface CatalogueEntry {
  formatVersion: 1;
  original: string;
  revival: string;
  versions: RevivalVersion[];
  deadReasons: DeadReason[];
  alive: boolean;
  passingProjects: number;  // count; threshold N lives in the soul-pile spec (22.5)
  lastCheckedAt: string;    // ISO 8601 UTC
}

export interface CatalogueSummary {
  original: string; revival: string; latestVersion: string;
  alive: boolean; entry: string; // Repo_Path of the Catalogue_Entry (22.7)
}
export interface CatalogueIndex { formatVersion: 1; items: CatalogueSummary[] }
```

### Afterlife path and name mapping (O4)

Let `simple(name)` be true when `name` matches `^[a-z0-9][a-z0-9-]*$` and is not a reserved Windows device word (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).

Define the escape `E(name)` character by character:

- a character in `a`-`z`, `0`-`9` or `-` is kept, **except** that if keeping every character would make the whole token equal a reserved device word, the first character is escaped instead (below);
- any other character, and the escape introducer `_`, becomes `_` followed by the four lower-case hex digits of its UTF-16 code unit (`_` is `_005f`, `.` is `_002e`, `@` is `_0040`, `/` is `_002f`, `A` is `_0041`, and so on).

Then:

- **path segment** `S(name) = simple(name) ? name : E(name)`;
- **revival name token** `R(name) = simple(name) ? name : "0" + E(name)`, and `revivalName(name) = "@lich-afterlife/" + R(name)`.

`revivalDir`, `soulPath` and `npmCachePath` use `S(name)`; `revivalName` uses `R(name)`. Decoding reverses the escapes (strip an optional leading `0` for a revival token, then replace each `_hhhh` with its character).

**Length limits** (Requirement 24.6). Every output is ASCII, so its length in bytes equals its length in characters. A name is accepted when it is a valid npm name, `revivalName(name)` is at most 214 characters (the npm limit for a name), and `S(name)` is at most 250 characters (so `<segment>.json` fits in the 255-byte file name limit of common file systems). Every other valid name is refused with a `NameTooLongError` whose message names the input and the limit it broke. One shared check applies this rule in `revivalName`, in every path function and in both decoders: a decoder throws `NameTooLongError` when the name it decodes is not accepted. So the accepted names are one set for every Afterlife_Paths function. The revival name is always 16 or 17 characters longer than the segment, so an accepted name has a segment of at most 198 characters; the 250 limit still guards the file name if the mapping changes.

No reversible mapping can avoid refusing some names. The token after `@lich-afterlife/` has at most 198 characters (214 minus the 16 of `@lich-afterlife/`), each one of 38 safe characters (`a`-`z`, `0`-`9`, `-` and `_`), so there are fewer than 38^199 tokens. Valid unscoped names of exactly 214 characters number at least 62 × 71^213 (a letter or digit, then letters, digits and `- _ . ! ~ * ' ( )`), which is far more than 38^199. So no injective mapping into tokens can hold every valid 214-character name.

The refusal restricts the domain. Injectivity (24.3, 24.4) and the round trip (24.5) are claimed, and proved below, only over accepted names.

**Why this is injective** (Requirements 24.3, 24.4, 24.5). `E` is a prefix-free escape: a reader sees `_` and always consumes exactly four hex digits, so `E` is reversible and injective. A `simple` name has no `_` and is already lower case, so `S` of a simple name has no `_`. A non-simple valid npm name always contains at least one escaped character. If it is a device word, `E` escapes its first character. Otherwise it fails `^[a-z0-9][a-z0-9-]*$`, so either it holds a character outside `a`-`z`, `0`-`9` and `-` (an upper-case letter, one of `. _ ~ ! * ' ( )`, or the `@` and `/` that every scoped name holds), or it starts with `-`. A valid npm name cannot start with `-`, `.` or `_` as a whole, so the second case cannot happen. A scoped name whose name part starts with `-` or `_`, such as `@scope/-foo`, is valid, but it holds `@` and `/`, so it is in the first case. Each of these puts a `_` in `E(name)`. So `S` outputs split into two disjoint sets: simple names (no `_`) and escaped names (at least one `_`). Within each set `S` is injective (identity on simple names, `E` on the rest). Therefore `S` is injective. Because every `S` output is already lower case, two different names cannot collide even on a case-insensitive file system (24.3). The same argument gives injectivity for `R`, where the extra leading `0` does not break the `_`-based split. Version 8.0.0 lets the part after a scope start with `_`, so the revival name would be valid without the `0`; the `0` keeps the token a valid unscoped name on its own as well. Every output uses only `a`-`z`, `0`-`9`, `-` and `_`, so it has none of the forbidden Windows characters, no trailing dot or space, and no bare device word (24.2). `originalFromSegment` and `originalFromRevivalName` recover the original of every accepted name (24.5).

## Correctness Properties

A property is a characteristic or behaviour that should hold true across all valid executions of a system, a formal statement about what the system should do. Properties are the bridge between the human-readable requirements and machine-checkable guarantees.

The prework analysis (recorded through the prework tool) folded the many per-kind round-trip criteria into one exact round-trip property over a mixed-kind generator, with focused generators for the edge cases. The properties below are what the fast-check tests check, each over at least 100 generated values, except Property 12, which runs 5 cases because each builds a value nested 1,000 levels deep.

### Property 1: Exact round trip

For all values `x` built only from Exact_Kinds, including nested values, `decode(encode(x).value)` is Deep_Equal to `x`.

**Validates: Requirements 3.2, 3.3, 3.4, 4.1, 4.4, 4.7, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 13.1**

### Property 2: Tagged value survives JSON

For all values `x`, `encode(x).value` equals the result of `JSON.parse(JSON.stringify(encode(x).value))` under Deep_Equal.

**Validates: Requirements 2.3**

### Property 3: Encoding is deterministic

For all values `x`, two calls of `encode(x)` produce the same canonical JSON text.

**Validates: Requirements 2.4**

### Property 4: Codec idempotence over tagged values

For all Tagged_Values `t` that `encode` returns, `encode(decode(t)).value` has the same canonical JSON text as `t`.

**Validates: Requirements 13.3**

### Property 5: Stand-in re-encode equality

For all values `x` that contain a Stand_In_Kind, `equalTagged(encode(decode(encode(x).value)).value, encode(x).value)` returns true.

**Validates: Requirements 6.5, 7.5, 9.4, 13.2**

### Property 6: Redacted marker round trip

For all Redacted_Markers `r`, `encode(decode(r)).value` has the same JSON text as `r`.

**Validates: Requirements 11.7, 11.9, 13.5**

### Property 7: Encode does not mutate its input

For all values `x`, `x` is unchanged after `encode(x)`, including the `lastIndex` of every RegExp in `x`.

**Validates: Requirements 13.4**

### Property 8: Getters are never called during encoding

For all objects and class instances that carry an own or inherited accessor with an observable side effect, `encode` completes without triggering that side effect.

**Validates: Requirements 4.6, 9.2**

### Property 9: Shared and circular structure is preserved

For all values that contain shared or circular references, `decode(encode(x).value)` shares the same objects in the same places, and `encode` finishes without error on a circular value.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4**

### Property 10: Symbols decode by registration kind

For all symbols, a registered or well-known symbol decodes to the same symbol, and a unique symbol decodes to a fresh symbol with the same description.

**Validates: Requirements 6.1, 6.2, 6.3**

### Property 11: Promise and iterator stand-ins match what was seen

For all values `v`, a fulfilled-promise Tagged_Value decodes to a promise that fulfils with a value equal to `v`, a rejected-promise Tagged_Value decodes to a promise that rejects with `v` and raises no `unhandledRejection`, and a pending one stays pending; a recorded iterator decodes to an iterator of the same kind that yields the recorded values then ends the recorded way.

**Validates: Requirements 7.4, 7.5, 7.8, 7.9**

### Property 12: Values at or beyond the depth limit are safe

For all values nested to or beyond the Depth_Limit, `encode` and `decode` finish without a stack overflow, and the part below the limit is an Unsupported_Marker.

**Validates: Requirements 11.3, 11.4**

### Property 13: Proxies and unknown types become unsupported markers without running

For all Proxies, `encode` with the `isProxy` option set to `types.isProxy` returns an Unsupported_Marker with payload `Proxy` and runs no trap; for all values with no Kind in Requirements 3 to 10, `encode` returns an Unsupported_Marker naming the type.

**Validates: Requirements 11.1, 11.2, 11.5**

### Property 14: Decoding is safe against untrusted input

For all crafted inputs, `decode` runs no code and leaves every prototype unchanged, and it throws a named error for an invalid Tagged_Value (naming the JSON path), an undefined Reference_Id (naming the id) or an unknown Kind (naming the Kind and its path).

**Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5**

### Property 15: Comparison agrees with Deep_Equal

For all values `x` and `y` built only from Exact_Kinds, `equalTagged(encode(x).value, encode(y).value)` is true exactly when `x` and `y` are Deep_Equal, except that values differing only in the order of Map or Set entries, only in shared structure, or only in own non-enumerable properties compare as different.

**Validates: Requirements 14.2, 14.3, 14.4, 14.7, 14.10, 14.11, 14.18**

### Property 16: Comparison is symmetric and reflexive

For all Tagged_Values `a` and `b` with no Unsupported_Marker and no Redacted_Marker, and for any Behaviour_Ids, `equalTagged(a, b)` equals `equalTagged(b, a)`, and `equalTagged(a, a)` is true.

**Validates: Requirements 14.9**

### Property 17: Markers never compare equal

For all pairs of Tagged_Values where either is or contains an Unsupported_Marker or a Redacted_Marker, outside a part skipped by Behaviour_Ids, `equalTagged` returns false.

**Validates: Requirements 14.8**

### Property 18: Errors compare without the stack

For all errors that differ only in their `stack`, their encodings compare as equal; errors that differ in constructor name, `message`, `code`, `cause`, the `errors` list or any other own data field compare as different.

**Validates: Requirements 14.5**

### Property 19: Behaviour ids skip content

For all pairs of Tagged_Values that are equal outside a subtree carrying an Instance_Id, `equalTagged` with that Instance_Id in the Behaviour_Ids returns true, and without it returns false when the subtree differs, provided both parts have the same Kind and both carry an Instance_Id.

**Validates: Requirements 14.6, 14.13**

### Property 20: Behaviour ids helper is exact

For all Soul_Documents and Call_Positions, `behaviourIdsOf` returns exactly the Instance_Ids that the result of that call carries and that a later call targets.

**Validates: Requirements 14.15**

### Property 21: Large values are stored once

For all Soul_Documents `s`, let `i = internLargeValues(s)`. Then `s` is unchanged, and every Tagged_Value in the calls of `i` whose canonical form, measured after its own large children are interned, is at least the Value_Table threshold appears once in the serialised `i`: as one Value_Table entry under its sha256 key, with a `tableRef` to that key at every place it was. When every `tableRef` is resolved, including those inside table entries, the calls of `i` have the same canonical JSON as the calls of `s`. Calling `internLargeValues` on `i` gives the same JSON text as `i`. A `tableRef` to a missing key throws a named error.

**Validates: Requirements 10.3, 10.4, 10.5, 10.6**

### Property 22: Checksum is stable under re-serialisation

For all Soul_Documents, the checksum is the same after the document is written as JSON with any key order, any whitespace and any line endings, then parsed again.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4**

### Property 23: Checksum is sensitive to any change

For all Soul_Documents and any single change to a Soul_Call, the environment, the package, the version, the integrity hash or the Recorder_Info, the checksum changes, and `verifyChecksum` returns true exactly when the stored checksum matches.

**Validates: Requirements 17.5, 17.7**

### Property 24: Name mapping is injective and safe

For all pairs of different accepted names, their path segments differ even when compared without regard to case, and their revival names differ and are each a valid lower-case npm name; every segment and revival name uses only safe characters and no Windows device word. For every valid npm name that is not accepted, every Afterlife_Paths function throws a `NameTooLongError`, and the mapped revival name or segment really is over its limit (214 or 250 characters).

**Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.6**

### Property 25: Name mapping round trips

For all accepted names, the original name is recovered from its path segment and from its revival package name.

**Validates: Requirements 24.5**

### Property 26: Invalid inputs to path functions throw

For all invalid package names, and for all project ids that are empty or hold `/`, `\` or `..` or a disallowed character, the path functions throw an error that names the input.

**Validates: Requirements 23.7, 23.8**

### Property 27: A pass verdict implies a consistent report

For all Proof_Reports the validator accepts:

- every matched count is at most its run or replayed count, and the seed's sha256 equals its commitment;
- every slow-input advisory holds a `timingTolerance` that is a finite number of at least 1;
- every advisory with status `pass` holds no attack input or Slow_Case whose new-version `growth` is `exponential`, and no Slow_Case for which `newMs <= oldMs * timingTolerance` is false;
- when the verdict is `pass`, the report also holds no failure entry, no safety check with status `fail` or `not run`, no advisory with status `fail`, equal totals of recorded calls replayed and matched, no set `weakProof` flag, and no attack input or Slow_Case whose `growth` is `exponential`.

`oldGrowth` never changes whether a report is accepted. The generator for this property draws tolerances of at least 1, including exactly 1, and Slow_Cases with `newMs` exactly equal to `oldMs * timingTolerance` as JavaScript computes it. The boundary case and the tolerance of exactly 1 each get a fixed share of the draws, so every run covers them. It draws `oldGrowth` independently of `growth`, including `exponential`.

**Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.10**

### Property 28: Unsupported or redacted calls are marked not provable

For all Soul_Documents the validator accepts, every Soul_Call holding an Unsupported_Marker or a Redacted_Marker has a matching Not_Provable_Entry.

**Validates: Requirements 11.6, 11.10**

### Property 29: A lone replaceable reason is rejected

For all Scan_Results, a Dead_Entry whose only Dead_Reason is `replaceable` makes the validator reject the result with a message naming the entry.

**Validates: Requirements 21.5, 21.18**

### Property 30: Schema and validator agree

For all shallow documents in a generated corpus, the hand-written Format_Validator accepts a document exactly when the schema library accepts it against the committed JSON Schema.

**Validates: Requirements 25.3, 25.4, 25.5**

### Property 31: Not checked sources give no reasons

For all Scan_Results, `validateScanResult` reports a breach exactly when some Not_Checked_Entry names a package `p` and a source `s` and the Dead_Entry for `p` holds a Dead_Reason whose kind is in `REASON_KINDS_BY_SOURCE[s]`. Each breach gives one error whose pointer is that Dead_Reason and whose message names the Dead_Entry, the kind and the source.

**Validates: Requirements 21.19, 21.20**

### Property 32: Integrity is one allowed token

For all strings `i`, `validateSoul` accepts a soul whose `integrity` is `i` exactly when `i` is one Subresource Integrity token made with `sha1`, `sha256`, `sha384` or `sha512`, with the base64 length and padding of that algorithm's digest. Otherwise, including when `i` holds two or more tokens, it gives an error at `/integrity`.

**Validates: Requirements 15.11, 15.12, 15.13**

### Property 33: Plain sha256 matches node:crypto

For all strings `s`, including lone surrogate halves, astral characters and UTF-8 lengths on each side of the 55, 56 and 64 byte block boundaries, `sha256Hex(s)` equals `createHash("sha256").update(s, "utf8").digest("hex")`.

**Validates: Requirements 1.5, 27.17**

## Error Handling

The package throws only for programming errors and malformed input, never for a value it is asked to record. Anything it cannot record faithfully becomes an Unsupported_Marker or a Redacted_Marker, and the soul carries a Not_Provable_Entry (Requirements 11.1, 11.6, 11.10).

- **`encode`** never throws on a hostile value. A part that throws when read, a part below the Depth_Limit, a Proxy and an unknown type each become an Unsupported_Marker (Requirements 11.1 to 11.5). A Proxy is found only when the caller passes `isProxy` (11.5, 11.11). The caller finds the markers and adds Not_Provable_Entries.
- **`decode`** throws a typed error with a JSON Pointer for an invalid Tagged_Value (12.3), for an undefined Reference_Id naming the id (12.4), for an unknown Kind naming the Kind and its path (12.5) and for a missing Value_Table key naming the key (10.6). It never runs code from the input and never changes a prototype (12.1, 12.2).
- **Afterlife path functions** throw a named error for an invalid npm package name (23.7) and for an empty or unsafe project id (23.8).
- **The Format_Validator** does not throw on a bad document. It returns `{ valid: false, errors }`, each error carrying a JSON Pointer and a message, so a caller can report every problem at once (25.5). It rejects a missing integrity hash (15.9), an integrity that is not one allowed token (15.13), a Dead_Reason from a source that a Not_Checked_Entry names for the same package (21.20), an unsupported Format_Version naming the version found and the versions supported (26.2), a lone `replaceable` reason (21.18) and every Proof_Report rule listed under "Format validator", including a slow-input advisory whose `timingTolerance` is missing, not finite or below 1 (20.10).

Error types are a small set exported from the package (for example `DecodeError`, `InvalidNameError`) so callers can branch on them without matching message text.

## Testing Strategy

Tests live in `packages/core/test/`, end in `.test.ts`, and run under the root `npm test` (Vitest), per Requirement 27.1 and the repo's `tech.md`. The strategy pairs property tests for universal behaviour with example tests for specific shapes and edge cases, and prefers a few real-package fixtures over many tiny unit tests.

### Property-based tests (fast-check)

Property-based testing applies here because the codec, comparator, checksum and name mapping are pure functions with strong "for all inputs" properties over a large input space. The library is **`fast-check@4.11.0`**, added as a dev dependency. The design does not implement property testing by hand.

- Each of Properties 1 to 33 is one property test, configured with 100 runs (`{ numRuns: 100 }`), meeting Requirement 27.3. Property 12 runs 5 cases (`{ numRuns: 5 }`), because each case builds a value nested 1,000 levels deep.
- The coverage check of `arbitraryProofReport` in `format-arbitrary.test.ts` is separate from its property test. It draws a fixed sample of 1,000 values with `fc.sample`, so every rule the generator can break shows up at least once.
- Each test carries a comment tag: `// Feature: core-contracts, Property N: <property text>`.
- A shared `arbitraryValue` generator produces random nested values mixing every Kind, including the edge cases the prework pulled out: sparse-array holes, null-prototype objects, non-enumerable properties, the keys `__proto__`/`constructor`/`prototype`, lone surrogate halves, null characters, NaN, Infinity, -0, subnormal numbers, large bigints, shared references and cycles (Requirements 27.3, 27.9).
- A `arbitrarySoul`, `arbitraryProofReport` and `arbitraryScanResult` generator drive Properties 20 to 23, 27 to 29, 31 and 32. A valid `arbitraryScanResult` obeys the not checked rule: it draws no Dead_Reason whose kind `REASON_KINDS_BY_SOURCE` lists for a source that one of its Not_Checked_Entries names for the same package. `arbitrarySoul` draws its integrity from all four algorithms. `arbitraryProofReport` draws tolerances of at least 1 (including exactly 1), Slow_Cases on the exact `newMs === oldMs * timingTolerance` boundary, `oldGrowth` independent of `growth`, and soul entries with and without a `projectId`.
- A `arbitraryNpmName` generator (unscoped, scoped, mixed-case, device words) drives Properties 24 to 26 (Requirement 27.8).

### Example and edge-case tests

- The round trip of each Kind and each edge case in Requirements 3 to 11 with named example values, including a Redacted_Marker (27.2, 27.15).
- Real_Value_Fixtures round-tripped through `encode` and `decode` for five package shapes: a regex factory (`url-regex@5.0.0`, short inputs), a parser returning class instances with getters (`useragent@2.3.0`), boolean checks (`is_js@0.9.0`), a chained builder (`joi@18.3.2`) and an async or callback API (`async@3.2.6`). The fixtures are captured by a script in the repo's top-level `fixtures/` folder, outside the package, so `@lich/core` gains no dev dependency on these packages; each fixture names its package and version (27.4, 27.5, O19).
- Valid and broken examples of each of the five formats, checking the broken ones fail with a JSON-Pointer message (27.6).
- A soul with `exec` and `test` `method` calls on a `g`-flag RegExp, whose Instance_State holds `lastIndex` before and after, accepted by the validator (27.11).
- A regex-factory result whose fixed RegExp has a different `source`: `equalTagged` false without Behaviour_Ids, true with the result's Instance_Id in the Behaviour_Ids, and `behaviourIdsOf` returns that Instance_Id (27.12).
- A soul joining records from two processes with per-process id prefixes, accepted by the validator with every id distinct (27.13).
- A Proof_Report with verdict `pass` and an attack input whose new-version `growth` is `exponential`, rejected with the Requirement 20.6 message naming the advisory and the input (27.14). A second report that differs only in having `oldGrowth: "exponential"` and `growth: "none"` is accepted, which shows `oldGrowth` decides no rule.
- Slow-input advisories with `timingTolerance` missing, `0.5`, and `Infinity` (built in memory and also from the JSON text `1e400`), each rejected with a message naming the advisory and the `timingTolerance` field (20.10).
- A Proof_Report with verdict `pass` and a Slow_Case exactly on the boundary (`oldMs: 100`, `timingTolerance: 1.5`, `newMs: 150`), accepted, and the same report with `newMs: 150.001`, rejected with the Requirement 20.7 message. A tolerance of exactly 1 with `newMs` equal to `oldMs` is also accepted (20.7, 18.18).
- A soul entry with `projectId: "acme-shop"` and one with no `projectId`, both accepted, and one with `projectId: "Acme/Shop"`, rejected with a JSON Pointer to the field (18.2).
- A test that no `src` module imports `node:fs`, `node:net`, `node:http`, `node:https`, `node:child_process` or `node:worker_threads` (27.10, Requirement 1.2). It reads the built dependency graph, so it also catches a transitive import.
- A test that no file under `src` imports any `node:*` module or names the `Buffer` or `process` global (27.16, Requirements 1.13, 1.14).
- The Public_API test: the export list of `src/index.ts` includes `REASON_KINDS_BY_SOURCE`, `isValidPackageName`, `ReportTotals`, `Seed`, `ReportDiff`, `Verdict` and `DeadReasonEntry`, and leaves out `sha256Hex` and `VALUE_TABLE_THRESHOLD` (1.11, 1.12).
- `Buffer.from("ab")` encoded with `bufferPrototype: Buffer.prototype` gives `sub: "Buffer"`, and with no options gives `sub: "Uint8Array"` (5.9, 5.10). A Proxy over a plain object encoded with no `isProxy` gives an object Tagged_Value (11.11).
- A soul with one `sha1-` integrity token, accepted, and one whose integrity holds a `sha512-` and a `sha1-` token, rejected at `/integrity` (27.18).
- A Scan_Result with a `stale` Dead_Reason and a Not_Checked_Entry for `repo-host` on the same package, rejected, and the same result with the Not_Checked_Entry on another package, accepted (27.19).
- `internLargeValues` on a soul whose Instance_State has a member named `__proto__` holding a value over the threshold: the result keeps `__proto__` as an own key holding a `tableRef`, and the state object's prototype is unchanged.

### Checksum and cross-platform tests

- Property 22 and 23 cover stability and sensitivity (27.7).
- One test pins the checksum of a fixed soul fixture to a known hex value. CI runs it on Ubuntu with Node 22 and Node 24; it is run by hand on Windows and macOS until those join CI (27.7, O20).
- The full Core_Package test suite passes on Node 22 and on Node 24, the Supported_Node versions (Requirement 1.15). The CI matrix runs both.

### Schema drift and agreement

- A drift test derives each JSON Schema from its definition in `src/schema-defs.ts` and asserts it is deep-equal to the committed file in `schema/`, failing with the file name when they differ (25.6).
- Property 30 checks the hand-written validator agrees with the schema library on a generated corpus of shallow documents, so the validator cannot drift from the schema even though it is written separately for depth safety.

### Type-level tests

- A compile-time check asserts the `Static` type of each kind's schema equals the matching member of the hand-written `TaggedValue` union, so the two definitions of each format cannot drift. This runs as part of `npm run typecheck`.

## Decisions settled by this design

- **D1 library**: `typebox@1.4.7`, used to define each format once and derive the TS types (`Static`) and the JSON Schema files. Validation at runtime is a hand-written iterative walk, cross-checked against the library in a test, because the library's validator overflows the stack well below the Depth_Limit.
- **Schema files**: produced by `scripts/gen-schema.ts` (dev only) and guarded by a drift test. The Format_Validator is exported.
- **Canonical_Form**: RFC 8785 (JCS), implemented iteratively in `src/checksum.ts` with no dependency.
- **sha256 source**: plain FIPS 180-4 code in `src/sha256.ts`, checked against `node:crypto` in a property test (O8, D7).
- **Browser safety (D7)**: no `node:*` import and no `Buffer` or `process` global in `src/`. The Proxy check and the Buffer prototype come in through `EncodeOptions` and the same two fields of `decode`'s options.
- **Integrity (D8)**: one SRI token of sha1, sha256, sha384 or sha512. The recorder keeps the strongest.
- **Public_API (D9)**: adds `REASON_KINDS_BY_SOURCE`, `isValidPackageName` and five report sub-types; `sha256Hex` and `VALUE_TABLE_THRESHOLD` stay internal.
- **Not checked rule (D10)**: checked by `validateScanResult` with `REASON_KINDS_BY_SOURCE`.
- **Depth_Limit**: 1,000 levels.
- **Value_Table threshold**: a Tagged_Value whose canonical form is 1,024 bytes or more.
- **Instance_State per kind**: RegExp `{ lastIndex }`, Date `{ time }`, generic class instance or builder a snapshot of own enumerable data fields, otherwise `{}`.
- **O4 name mapping**: the injective, reversible `S`/`R` encoding above, safe on every OS and on case-insensitive file systems, with the proof and Properties 24 and 25.
- **Tagged_Value payload shapes**: fixed for every Kind in the Data Models section.
- **Timing rule (D4)**: `timingTolerance` on each slow-input advisory, a finite number of at least 1 set by the checker spec. A Slow_Case passes when `newMs <= oldMs * timingTolerance`, as plain IEEE 754 double arithmetic with no epsilon.
- **Old Growth_Class (D5)**: `oldGrowth` next to `growth` on every attack input and Slow_Case, through the shared `TimedInput` type. Only `growth` decides the exponential rule.
- **Project id (D6)**: optional `projectId` on each soul entry, checked with the same `PROJECT_ID_PATTERN` as `soulPath`.
- **Format_Version**: stays 1 for every format, because no format has shipped.

## Open points

These points were raised during review. The design handles each within the approved requirements, and neither needs a requirements change. Open points 2 (timing tolerance) and 3 (old Growth_Class) are settled by D4 and D5 and are part of the Proof_Report model, so they are no longer listed. The remaining points keep their numbers.

**Open point 1. Pairing ids across runs.** The old soul and a new run use different Instance_Id and Callback_Id strings, and Requirement 14.6 compares function references by Callback_Id. This is consistent within one soul. Across the old soul and the new run, the checker replays the *recorded* calls and drives the new version with the recorded ids (it passes Stand_In callbacks that carry the recorded Callback_Id), so the ids match by construction and no pairing step is needed. The core provides id-equality comparison and `behaviourIdsOf`; the choice of when to pass Behaviour_Ids and how to drive the replay is left to the checker (Requirement 14.17). No requirement change. If a future checker needs to compare two independently recorded souls, it should pair ids by first-appearance order; that belongs in the checker spec.

**Open point 4. Plain-object accessors cannot round-trip exactly.** Requirement 4.6 records an own accessor with no value and leaves the getter uncalled, so `decode` cannot restore a live getter. The design treats an accessor as a Stand_In: `decode` recreates the key as an accessor whose getter throws, so re-encoding sees an accessor again and the Tagged_Value round-trips under Requirement 13.2. An object that holds an accessor is therefore not "built only from Exact_Kinds", so it is outside the exact round-trip property (Property 1, Requirement 13.1) and inside the re-encode property (Property 5, Requirement 13.2). This is consistent with the requirements and needs no change.

## Known limits

- `internLargeValues` re-serialises each subtree at every ancestor, so its cost is about nodes times depth. This is fine for today's souls; revisit it for souls of 12,000 calls.
- `decodeRegExp` builds any pattern a soul carries, including a slow one, so the checker spec (R3) needs a per-call timeout on replay.
