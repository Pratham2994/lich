# Requirements Document

## Introduction

This spec fills `packages/core` (`@lich/core`) with the shared data formats of Lich: TypeScript types, a few small helpers and JSON Schemas. Every other package reads and writes these formats, so both team members review this spec before any task runs.

The Core_Package holds no product logic. It does not touch the file system, the network or child processes, and it depends on nothing internal. It defines:

- tagged values, which turn any JavaScript value into JSON and back (`src/tagged.ts`)
- the soul and its calls (`src/soul.ts`)
- the proof report (`src/report.ts`)
- the scan result (`src/scan.ts`)
- path and name helpers for the afterlife repo (`src/afterlife.ts`)
- a stable checksum of a soul (`src/checksum.ts`)
- JSON Schemas for the soul, the proof report, the scan result and the catalogue entry (`schema/*.json`)
- the public API, re-exported from `src/index.ts`

The formats must describe the values of any npm package, not one demo package. A value the format cannot describe is marked, never dropped, and the call that holds it is marked "not provable yet". The extra kinds in Requirements 6 to 10 come from recording real packages (url-regex, useragent, is_js), and they apply to every package.

The spec fits the layout on the `p1/repo-skeleton` branch: npm workspaces, the root scripts `typecheck` (`tsc -b`), `lint` (ESLint), `test` (`vitest run`) and `build`, Node 22.12 or newer, TypeScript 6 in strict mode with `module: nodenext`, `noUncheckedIndexedAccess` and `verbatimModuleSyntax`, Vitest 5 with tests at `packages/*/test/**/*.test.ts`, and an ESM `@lich/core` package whose `@lich/source` export condition points at `src/index.ts`. CI on that branch runs on Ubuntu with Node 22 and Node 24 only.

### Out of scope

- The Pulse formula. The Scan_Result only holds a Pulse field.
- The proof of CI provenance for a soul. The Soul_Document only holds a field for it.
- The recorder, the checker and the scanner. This spec defines what they write and read, not how they work.
- Reading or writing files. Callers do that with the types and helpers from the Core_Package.

### Done when

- Both team members have reviewed and agreed this spec, including the open decisions below, before tasks run.
- All tasks are done, the tests pass in CI, and the pull request is squash-merged.
- The recorder, checker and scanner specs can be written against these types without changing them, for every package shape in Requirement 27.

### Open decisions for review

The brief leaves D1 to D3 for the reviewers. Each one states the suggestion from the brief. None is settled by this document.

- **D1. Source of truth for types and schemas (open).** Suggestion: write each format once with a schema library that also gives TypeScript types, for example TypeBox, which outputs real JSON Schema. The other option is hand-written types and schemas with a test that proves they match. Requirement 25 holds for both.
- **D2. Soul file format (open).** Suggestion: one JSON file per soul for the pile. The recorder may stream to JSON Lines while recording and convert at the end. Requirement 15 describes the final JSON form only.
- **D3. How much of `this` to record (open).** Suggestion: record `this` only for methods on stateful objects, as an Instance_Id. Requirement 16 leaves the field optional until D3 is settled.

The points below came up while writing the requirements. Each needs a decision during review. Where a requirement depends on one, it names the point.

- **O1. Decoded functions, symbols and other Stand_Ins.** Decode cannot recreate the original function, a unique symbol, a class with its prototype, a live promise or a live iterator. Suggestion: values built only from Exact_Kinds must be Deep_Equal after a round trip, and values that contain a Stand_In_Kind must give the same Tagged_Value when encoded again (Requirement 13). The design must fix what each Stand_In looks like, for example a function Stand_In that throws a clear error when called.
- **O2. Checksum field.** Suggestion: the Checksum_Function ignores the `checksum` field of the Soul_Document, so a soul can store its own checksum.
- **O3. Value_Table and checksum.** The same soul can store a large value inline or in the Value_Table. Suggestion: the checksum covers the stored form, including the Value_Table, so a different layout gives a different checksum. The other option is to expand every reference first, which costs more time and memory. The design also sets the size above which a value goes into the Value_Table.
- **O4. Package names as paths and revival names.** A scoped name (`@scope/name`) has a slash. Legacy npm names can have capitals (`JSONStream`), and a file system that ignores case treats `JSONStream` and `jsonstream` as one name. Windows reserves device names such as `con`, `nul` and `com1`, even with an extension (`con.json`). The revival name `@lich-afterlife/<name>` cannot hold a second scope and must be lower case. The design must pick mappings that meet Requirement 24.
- **O5. Error comparison.** The brief says errors match on constructor name and message. Apps often branch on `err.code`. Suggestion: also compare `code` and the other own data fields, but never the stack.
- **O6. Order of keys and entries.** Suggestion: the order of plain object keys does not count in equality, which matches a Canonical_Form that sorts keys. The order of Map and Set entries does count, because insertion order is the only order they have and apps iterate them.
- **O7. Shared structure in equality.** `[a, a]` (one object twice) and `[a, copy of a]` give different Tagged_Values. Suggestion: the Tagged_Comparator treats them as different, because an app can see the difference when it changes one of them.
- **O8. `node:crypto` and the browser.** sha256 from `node:crypto` (`createHash`) only computes a hash and has no side effects. It is not available in the browser. If `apps/web` imports runtime helpers from the Core_Package in the browser, the checksum needs a pure TypeScript sha256 or an export that leaves it out. Suggestion: the browser imports types only. The design must confirm this.
- **O9. Encoding promises and iterators.** `encode` is synchronous, and a promise settles later. Draining an iterator up front changes behaviour. Suggestion: the format holds the settled state and the yielded values, and the recorder fills them in as the app consumes them. The design must say whether `encode` returns a placeholder for the recorder to complete, and whether a settlement records its position in the call order.
- **O10. Proxies.** Reading a Proxy runs its traps, which can have side effects. The recorder may also wrap results in its own proxies. Suggestion: the Tagged_Codec detects proxies (for example with `util.types.isProxy`) and gives an Unsupported_Marker, and the recorder encodes its own targets and not its proxies.
- **O11. Non-enumerable properties on plain objects.** Requirement 4 records own enumerable properties with string or symbol keys. Suggestion: non-enumerable own properties on plain objects also become entries, with a flag, so nothing is dropped. The design must decide.
- **O12. Secrets in souls.** Test inputs can hold tokens or keys, and a soul in the pile is public. Suggestion: the recorder spec adds redaction and a `redacted` kind, with a new Format_Version. This spec adds no redaction.
- **O13. Missing integrity hash.** Git, file and linked dependencies have no integrity hash in the lockfile, and the checker must check the hash of the old version. Suggestion: the Soul_Document requires the hash, and the recorder marks such a package "not provable yet".
- **O14. The seed in the proof report.** The seed stays hidden until the run ends. Suggestion: the Proof_Report records a sha256 commitment of the seed made before the run, and the seed itself after the run, so anyone can replay the variants.
- **O15. Safety checks that did not run.** Suggestion: a `pass` verdict needs every safety check to have run, or to be listed with a reason why it does not apply.
- **O16. Remove and Replace reports.** `product.md` says Remove and Replace are checked against the same soul as Revive. Suggestion: the Proof_Report also covers them, with a field for the kind of fix and the candidate (a revival, a replacement package, or no package).
- **O17. "replaceable" as a reason.** `product.md` does not list "a modern replacement exists" as a reason a package is dead. Suggestion: `replaceable` can only appear next to at least one other reason in a Dead_Entry.
- **O18. Heartbeat, Forecast and the catalogue index.** This spec gives Heartbeat and Forecast a small shape. The Forecast spec may change Forecast with a new Format_Version. The brief asks for no schema for `catalogue/index.json`. Suggestion: the index is a list of short Catalogue_Entry summaries, with its own schema.
- **O19. Capturing Real_Value_Fixtures.** The fixtures need the real packages to run once. Suggestion: a capture script outside the Core_Package runs the packages and writes the fixtures, so the Core_Package gets no extra dev dependencies. The other option is dev dependencies of the Core_Package that the tests run. url-regex has a ReDoS advisory, so captures use short inputs.
- **O20. Cross-platform checksum test.** CI runs on Ubuntu only. Suggestion: a test pins the checksum of one fixed soul to a known hex value. CI runs it on Ubuntu, and it is run by hand on Windows and macOS until those join CI.

### Additions to the brief

These requirements go beyond the brief because the brief's goal ("any package") needs them. The reviewers should confirm or remove each one.

- **A1.** Two more call kinds: `construct` (`new Parser()`) and `set` (a property write on a recorded object, for example `re.lastIndex = 0`). Requirement 16.
- **A2.** Callback invocations: the calls the package makes into a callback the app passed, with arguments and result. A checker needs them to replay a callback API. Requirement 16.
- **A3.** Safe decoding of untrusted input, because pile souls come from other projects. Requirement 12.
- **A4.** Consistency rules for the Proof_Report. Requirement 20.
- **A5.** The "not provable yet" list and the AI credits in the Proof_Report, which `product.md` requires. Requirement 19.
- **A6.** A depth limit, so a deeply nested value cannot crash the recorder. Requirement 11.

## Glossary

- **Core_Package**: the `packages/core` workspace, named `@lich/core`.
- **Public_API**: everything that `packages/core/src/index.ts` exports, plus the files in the Schema_Set.
- **soul**: the recording of every call a project makes into one dead package while its own tests run, with inputs, output or thrown error, and environment (as in `product.md`).
- **revival**: a fixed package, published as `@lich-afterlife/<name>` (as in `product.md`).
- **afterlife**: the public `lich-afterlife` repo plus the `@lich-afterlife` npm scope (as in `product.md`).
- **pile**: all public souls for one package (as in `product.md`).
- **proof report**: the result of the Check step, with exact numbers (as in `product.md`).
- **Pulse**: how dead a package is for this app (as in `product.md`).
- **Heartbeat**: a package's activity over time, visual only (as in `product.md`).
- **Forecast**: a model that predicts which packages will die (as in `product.md`).
- **Tagged_Value**: a JSON object of the form `{ "t": "<kind>", "v": <payload> }` that describes one JavaScript value, plus the optional id fields that Requirement 8 adds.
- **Kind**: the name in the `t` field of a Tagged_Value.
- **Exact_Kind**: a Kind whose decoded value can equal the original: undefined, null, boolean, number, bigint, string, array, plain object, date, regexp, map, set, binary, registered symbol (`Symbol.for`), well-known symbol (`Symbol.iterator`) and shared reference.
- **Stand_In_Kind**: a Kind whose original cannot be recreated by decoding: error, unique symbol, function, promise, iterator and class instance.
- **Stand_In**: the value that `decode` returns for a Stand_In_Kind. A Stand_In carries the recorded data but is not the original value (see O1).
- **Binary**: a Buffer, an ArrayBuffer, a DataView or a typed array such as Uint8Array or Float64Array.
- **Tagged_Codec**: the `encode(value)` and `decode(tagged)` functions in `src/tagged.ts`.
- **Tagged_Comparator**: the `equalTagged(a, b)` function in `src/tagged.ts`.
- **Unsupported_Marker**: the Tagged_Value `{ "t": "unsupported", "v": "<type name>" }`.
- **Reference_Id**: an id that links two places in one Tagged_Value tree to the same object, used for shared and circular references.
- **Instance_Id**: an id, unique within one Soul_Document, that names an object that later receives calls or property reads.
- **Callback_Id**: an id, unique within one Soul_Document, that names a function the app passed to the package.
- **Sequence_Number**: the position of a call among the calls on one Instance_Id, starting at 0.
- **Value_Table**: a table in a Soul_Document that stores each large value once, keyed by its sha256 hash.
- **Depth_Limit**: the deepest nesting the Tagged_Codec encodes. The design sets the number, at least 1,000 levels.
- **Soul_Document**: the TypeScript type and JSON form of one soul.
- **Soul_Call**: one entry in the `calls` list of a Soul_Document.
- **Not_Provable_Entry**: one entry in the `notProvable` list of a Soul_Document: an export path or a Soul_Call position, with a reason.
- **Canonical_Form**: one fixed JSON text for a JSON value: object keys sorted, no whitespace, one fixed number format, for example RFC 8785.
- **Checksum_Function**: the function in `src/checksum.ts` that returns the lower-case hex sha256 of the Canonical_Form of a Soul_Document.
- **Proof_Report**: the TypeScript type and JSON form of one proof report.
- **Scan_Result**: the TypeScript type and JSON form of the output of one scan of one lockfile.
- **Dead_Entry**: one entry in a Scan_Result for one dead package.
- **Dead_Reason**: one reason a package is dead, with a kind (`advisory`, `deprecated`, `archived`, `stale`, `node-incompatible` or `replaceable`) and its evidence.
- **Catalogue_Entry**: the TypeScript type and JSON form of the catalogue record for one revived package in the afterlife.
- **Afterlife_Paths**: the pure functions in `src/afterlife.ts` that return paths in the `lich-afterlife` repo and revival package names.
- **Repo_Path**: a relative path inside the `lich-afterlife` repo, with `/` as the separator on every platform.
- **Schema_Set**: the JSON Schema files in `packages/core/schema/`: soul, proof report, scan result and catalogue entry.
- **Format_Validator**: the code that checks a JSON document against one schema in the Schema_Set and the rules in Requirement 20. The design decides whether the Public_API exports it.
- **Format_Version**: the `formatVersion` field of a Soul_Document, Proof_Report, Scan_Result or Catalogue_Entry: a positive integer, 1 for the first version.
- **Deep_Equal**: two values for which Node's `util.isDeepStrictEqual` returns true. This treats NaN as equal to NaN, -0 as different from 0, and a hole in an array as different from `undefined`, and it compares prototypes, own properties, RegExp `lastIndex` and Date time values.
- **Real_Value_Fixture**: a JSON file of values captured by running a real version of a real npm package, stored with the package name and version.
- **Supported_OS**: Windows, macOS and Linux.

## Requirements

### Requirement 1: Package boundaries

**User Story:** As a Lich developer, I want the Core_Package to hold only formats and pure helpers, so that every other package can depend on it safely.

#### Acceptance Criteria

1. THE Core_Package SHALL depend on no other workspace in the repo.
2. THE Core_Package SHALL use no module that reads or writes files, opens network connections, starts processes or starts threads, including `node:fs`, `node:net`, `node:http`, `node:https`, `node:child_process` and `node:worker_threads`.
3. WHEN a module of the Core_Package is imported, THE Core_Package SHALL leave global state, environment variables and the file system unchanged.
4. THE Core_Package SHALL use only runtime dependencies that have no side effects on import, and the design SHALL list each one with its reason.
5. WHERE the Core_Package uses `node:crypto`, THE Core_Package SHALL use only hash computation from `node:crypto`, and the design SHALL confirm that this has no side effects (see O8).
6. THE Core_Package SHALL export the Public_API from `src/index.ts`.
7. THE Core_Package SHALL make each file in the Schema_Set importable by other workspaces through the `exports` field of `packages/core/package.json`.
8. THE Public_API SHALL contain no `any` type.
9. THE Core_Package SHALL give the same results on every Supported_OS.

### Requirement 2: Tagged value shape

**User Story:** As a recorder author, I want every recorded value stored as a small JSON object with a kind, so that any tool can read a soul without running the package.

#### Acceptance Criteria

1. WHEN `encode` is called with a value, THE Tagged_Codec SHALL return a Tagged_Value.
2. THE Tagged_Codec SHALL give each Kind in Requirements 3 to 10 its own Kind name, and SHALL keep the names `boolean`, `object`, `regexp` and `unsupported` from the brief.
3. FOR ALL values `x`, THE Tagged_Codec SHALL return from `encode(x)` a value that survives `JSON.stringify` then `JSON.parse` with no change, so that the result is Deep_Equal to the original Tagged_Value.
4. FOR ALL values `x`, THE Tagged_Codec SHALL return the same JSON text from two calls of `encode(x)` on the same value.
5. THE Tagged_Codec SHALL write payloads that do not depend on the locale, time zone or platform of the machine that encodes them.
6. THE Core_Package SHALL export a TypeScript type for Tagged_Value that is a union discriminated by the `t` field.

### Requirement 3: Primitive kinds

**User Story:** As a checker author, I want every primitive value stored exactly, so that a difference in a single number or character is detected.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL encode `undefined`, `null` and boolean values as Tagged_Values of their own Kinds.
2. THE Tagged_Codec SHALL encode every number exactly, including NaN, Infinity, -Infinity, -0, the largest and smallest finite numbers and subnormal numbers.
3. THE Tagged_Codec SHALL encode every bigint exactly, including negative values and values larger than 2^64.
4. THE Tagged_Codec SHALL encode every string exactly, including the empty string, strings with lone surrogate halves and strings with null characters.

### Requirement 4: Arrays and plain objects

**User Story:** As a checker author, I want arrays and objects stored with every own property, so that match positions and object fields can be compared.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL encode an array with its length and items, and SHALL record a hole in a sparse array as a hole, distinct from an item whose value is `undefined`.
2. WHEN an array has own properties other than its index items and `length`, THE Tagged_Codec SHALL store those properties next to the items, so that the `index`, `input` and `groups` of a RegExp `exec` or `match` result are kept.
3. THE Tagged_Codec SHALL encode a plain object with each own enumerable data property whose key is a string or a symbol.
4. THE Tagged_Codec SHALL record whether a plain object has `Object.prototype` or a `null` prototype, so that the `groups` object of a RegExp match keeps its `null` prototype.
5. THE Tagged_Codec SHALL encode an own property named `__proto__`, `constructor` or `prototype` as an ordinary data property.
6. WHEN a plain object has an own accessor property, THE Tagged_Codec SHALL record the property as an accessor with no value and SHALL leave the getter uncalled.
7. WHERE a plain object has own non-enumerable properties, THE Tagged_Codec SHALL follow the decision on O11.

### Requirement 5: Built-in object kinds

**User Story:** As a checker author, I want dates, regular expressions, errors, maps, sets and binary data stored with the fields an app can see, so that a change in any of them is detected.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL encode a Date by its time value, and SHALL encode an invalid Date as an invalid Date.
2. THE Tagged_Codec SHALL encode a RegExp with its `source`, `flags` and `lastIndex`.
3. THE Tagged_Codec SHALL encode an error with its constructor name, `name`, `message`, `code` when present, `cause` when present, the `errors` list of an AggregateError, and its other own data fields.
4. THE Tagged_Codec SHALL store the `stack` of an error as an optional field.
5. THE Tagged_Codec SHALL encode a Map as an ordered list of entries, with each key and value as a Tagged_Value.
6. THE Tagged_Codec SHALL encode a Set as an ordered list of Tagged_Values.
7. THE Tagged_Codec SHALL encode each Binary with its exact type name (Buffer, ArrayBuffer, DataView or the typed array name) and its exact bytes.
8. WHEN a thrown value is not an Error, THE Tagged_Codec SHALL encode the thrown value by its own Kind, so that `throw "text"` and `throw undefined` are kept.

### Requirement 6: Symbols and functions

**User Story:** As a recorder author, I want symbols and callbacks stored by reference, so that calls with callbacks can be recorded and replayed.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL encode a symbol with its description and with whether the symbol is registered (`Symbol.for`), well-known (such as `Symbol.iterator`) or unique.
2. WHEN a registered or well-known symbol is decoded, THE Tagged_Codec SHALL return the same symbol as the original.
3. WHEN a unique symbol is decoded, THE Tagged_Codec SHALL return a new symbol with the same description.
4. THE Tagged_Codec SHALL encode a function as a reference that holds a Callback_Id and the function's `name` and `length`, and SHALL leave out the function's source code.
5. WHEN a function reference is decoded, THE Tagged_Codec SHALL return a Stand_In as fixed by the decision on O1.

### Requirement 7: Promises, iterators and generators

**User Story:** As a recorder author, I want async results and iterators stored as what the app saw, so that async and streaming APIs can be checked.

#### Acceptance Criteria

1. THE Tagged_Value for a promise SHALL hold one state: fulfilled with a Tagged_Value, rejected with a Tagged_Value, or still pending when the recording ended.
2. THE Tagged_Value for a sync or async iterator or generator SHALL hold the ordered list of yielded Tagged_Values and how the iteration ended: done with a return value, thrown with a Tagged_Value, stopped early by the app, or not finished when the recording ended.
3. WHEN encoding a promise, an iterator or a generator, THE Tagged_Codec SHALL leave the promise unawaited and the iterator undrained, so that the package behaves as the app's own use makes it behave (see O9).
4. WHEN a rejected promise is decoded, THE Tagged_Codec SHALL return a promise that rejects with the decoded value and that causes no `unhandledRejection` event.
5. WHEN an iterator Tagged_Value is decoded, THE Tagged_Codec SHALL return an iterator of the same kind (sync or async) that yields the recorded values and then ends the recorded way.

### Requirement 8: Shared references and object identity

**User Story:** As a checker author, I want shared and circular references and object identity kept, so that a method call can be linked to the object it was called on.

#### Acceptance Criteria

1. WHEN one object appears more than once in a value, THE Tagged_Codec SHALL store the object once with a Reference_Id and SHALL store each later appearance as a reference to that Reference_Id.
2. WHEN a value contains a circular reference, THE Tagged_Codec SHALL encode the value with a Reference_Id and SHALL finish without error.
3. THE Tagged_Codec SHALL give Reference_Ids in the order the objects are first reached, so that the same value always gets the same ids.
4. WHEN a decoded value holds shared or circular references, THE Tagged_Codec SHALL return a value in which the same objects are shared in the same places.
5. THE Tagged_Value of an object that later receives calls or property reads SHALL be able to carry an Instance_Id, for every object Kind, including a returned RegExp, a class instance, a builder and an event emitter.

### Requirement 9: Class instances

**User Story:** As a checker author, I want class instances stored with their data and the getters the app read, so that parsers that return objects with getters can be checked without changing their behaviour.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL encode an instance of a class other than the built-ins in Requirement 5 with its constructor name and its own data fields.
2. WHEN encoding a class instance, THE Tagged_Codec SHALL leave every getter on the instance and on its prototype chain uncalled.
3. THE Soul_Document SHALL record each getter the app read on a class instance as a Soul_Call of kind `get` on the instance's Instance_Id, with the value the getter returned at that moment.
4. WHEN a class instance is decoded, THE Tagged_Codec SHALL return a Stand_In that holds the constructor name and the decoded own data fields (see O1).

### Requirement 10: Value table

**User Story:** As a recorder author, I want large values that repeat across calls stored once, so that a soul stays small.

#### Acceptance Criteria

1. THE Soul_Document SHALL hold a Value_Table that maps the lower-case hex sha256 of the Canonical_Form of a Tagged_Value to that Tagged_Value.
2. THE Tagged_Value format SHALL include a table reference Kind that names one Value_Table key.
3. WHEN a Tagged_Value is larger than the size the design sets, THE Soul_Document SHALL hold that Tagged_Value once in the Value_Table, and each Soul_Call SHALL refer to the Value_Table key (see O3).
4. WHEN a soul has 1,000 Soul_Calls that each hold the same 10 KB string, THE serialised Soul_Document SHALL contain that string once.
5. WHEN a table reference is decoded or compared, THE Tagged_Codec and the Tagged_Comparator SHALL use the Tagged_Value stored in the Value_Table under that key.
6. IF a table reference names a key that the Value_Table lacks, THEN THE Tagged_Codec SHALL throw an error that names the missing key.

### Requirement 11: Unsupported values and limits

**User Story:** As a proof reader, I want every value the format cannot describe marked, so that nothing is dropped and the gap shows in the proof report.

#### Acceptance Criteria

1. WHEN a value has no Kind in Requirements 3 to 10, THE Tagged_Codec SHALL return an Unsupported_Marker whose payload is the value's type name, for example `WeakMap`, `WeakRef` or a boxed primitive.
2. IF reading a part of a value throws, THEN THE Tagged_Codec SHALL put an Unsupported_Marker in place of that part and SHALL encode the rest of the value.
3. IF a value is nested deeper than the Depth_Limit, THEN THE Tagged_Codec SHALL put an Unsupported_Marker in place of the part below the Depth_Limit.
4. WHEN a value nested to the Depth_Limit is encoded or decoded, THE Tagged_Codec SHALL finish without a stack overflow.
5. WHEN a value is a Proxy, THE Tagged_Codec SHALL follow the decision on O10.
6. WHEN a Soul_Call holds an Unsupported_Marker, THE Soul_Document SHALL hold a Not_Provable_Entry for that Soul_Call.

### Requirement 12: Decoding untrusted input

**User Story:** As a maintainer of the afterlife, I want decoding a soul from another project to be safe, so that a pile soul cannot run code or change global objects.

#### Acceptance Criteria

1. THE Tagged_Codec SHALL decode without running code from the input, and without `eval`, `new Function` or dynamic import.
2. WHEN decoding a plain object with an own key `__proto__`, `constructor` or `prototype`, THE Tagged_Codec SHALL create an own data property with that key and SHALL leave every prototype unchanged.
3. IF the input to `decode` is not a valid Tagged_Value, THEN THE Tagged_Codec SHALL throw an error that names the JSON path of the first invalid part and what was expected.
4. IF the input to `decode` holds a Reference_Id that was never defined, THEN THE Tagged_Codec SHALL throw an error that names the Reference_Id.
5. IF the input to `decode` holds an unknown Kind, THEN THE Tagged_Codec SHALL throw an error that names the Kind and its JSON path.

### Requirement 13: Round trip

**User Story:** As a Lich developer, I want `decode(encode(x))` to give back `x`, so that the recorder, the checker and the tests see the same values.

#### Acceptance Criteria

1. FOR ALL values `x` built only from Exact_Kinds, including nested values, THE Tagged_Codec SHALL return from `decode(encode(x))` a value that is Deep_Equal to `x`.
2. FOR ALL values `x` that contain a Stand_In_Kind, THE Tagged_Codec SHALL return from `encode(decode(encode(x)))` a Tagged_Value for which `equalTagged` with `encode(x)` returns true (see O1).
3. FOR ALL Tagged_Values `t` that `encode` returns, THE Tagged_Codec SHALL return from `encode(decode(t))` a Tagged_Value with the same JSON text as `t`.
4. WHEN `encode` is called with a value, THE Tagged_Codec SHALL leave that value unchanged, including the `lastIndex` of every RegExp in it.

### Requirement 14: Comparison

**User Story:** As a checker author, I want one comparison function shared by the recorder, the checker and the tests, so that every part of Lich decides "same" the same way.

#### Acceptance Criteria

1. THE Core_Package SHALL export `equalTagged(a, b)`, which returns true when two Tagged_Values describe the same value and false otherwise.
2. THE Tagged_Comparator SHALL treat a NaN number as equal to a NaN number.
3. THE Tagged_Comparator SHALL treat -0 as different from 0.
4. THE Tagged_Comparator SHALL treat a hole in an array as different from `undefined`.
5. THE Tagged_Comparator SHALL compare errors on constructor name and message, plus the fields the decision on O5 adds, and SHALL ignore the `stack` field.
6. THE Tagged_Comparator SHALL compare function references by Callback_Id, and symbols by registration type and description.
7. THE Tagged_Comparator SHALL compare object keys and Map and Set entries as the decision on O6 sets, and shared structure as the decision on O7 sets.
8. IF either Tagged_Value is or contains an Unsupported_Marker, THEN THE Tagged_Comparator SHALL return false, so that a value Lich cannot describe never counts as a match.
9. FOR ALL Tagged_Values `a` and `b` with no Unsupported_Marker, THE Tagged_Comparator SHALL return the same result for `equalTagged(a, b)` as for `equalTagged(b, a)`, and SHALL return true for `equalTagged(a, a)`.
10. FOR ALL values `x` and `y` built only from Exact_Kinds, THE Tagged_Comparator SHALL return true for `equalTagged(encode(x), encode(y))` exactly when `x` and `y` are Deep_Equal, apart from the differences that the decisions on O6 and O7 allow.

### Requirement 15: Soul document

**User Story:** As a recorder author, I want one soul format that holds the package, the environment and the calls, so that any checker can replay it later.

#### Acceptance Criteria

1. THE Soul_Document SHALL hold a Format_Version, the package name, the exact installed version, and the package's integrity hash from the lockfile in Subresource Integrity form (see O13).
2. THE Soul_Document SHALL hold the environment of the recording: the Node version, the platform, the locale and the IANA time zone.
3. THE Soul_Document SHALL hold the source of the recording as `local` or `ci`.
4. WHERE the source is `ci`, THE Soul_Document SHALL hold the repo as `owner/name`, the commit as a 40-character hex SHA, the CI run id, and an optional provenance field whose content a later spec defines.
5. THE Soul_Document SHALL hold a `mocked` flag that is true when the tests replaced the package with a mock.
6. THE Soul_Document SHALL hold the ordered `calls` list of Soul_Calls, the Value_Table, the `notProvable` list of Not_Provable_Entries and the `checksum`.
7. THE Not_Provable_Entry SHALL hold either an export path or a Soul_Call position, a reason code from a fixed list in the design, and a one-line reason text.
8. THE Soul_Document SHALL store its JSON form as decided in D2.

### Requirement 16: Soul calls

**User Story:** As a checker author, I want each call stored with enough detail to replay it in the same order on the same objects, so that stateful and callback APIs can be checked.

#### Acceptance Criteria

1. THE Soul_Call SHALL hold a call kind: `call` (a function call), `construct` (a call with `new`), `method` (a method call on a recorded object), `get` (a property read on a recorded object, which is a call with no arguments), `set` (a property write on a recorded object) or `callback` (a call by the package into a function the app passed).
2. THE Soul_Call SHALL hold the export path as a list of strings, for example `["default"]` or `["parse"]`, for the kinds `call`, `construct` and a `get` on a module export.
3. WHEN a Soul_Call is a `method`, `get` or `set` call on a recorded object, THE Soul_Call SHALL hold the Instance_Id of that object, the member name and a Sequence_Number.
4. THE Soul_Call SHALL hold the arguments as an ordered list of Tagged_Values.
5. WHEN a call finished, THE Soul_Call SHALL hold exactly one of a result Tagged_Value or a thrown Tagged_Value.
6. IF a call did not finish before the recording ended, THEN THE Soul_Document SHALL hold the Soul_Call with neither a result nor a thrown value, plus a Not_Provable_Entry for that Soul_Call.
7. WHERE the decision on D3 records `this` for a call, THE Soul_Call SHALL hold `this` as an Instance_Id.
8. WHEN the app makes a call into the package from inside a callback, THE Soul_Call SHALL hold the position of the Soul_Call that passed that callback.
9. WHEN a Soul_Call has the kind `callback`, THE Soul_Call SHALL hold the Callback_Id, the arguments the package passed, the result or thrown value the app's function gave, and the position of the Soul_Call during which the package made the callback, when there is one.
10. THE Soul_Document SHALL order the `calls` list by the moment each call started.

### Requirement 17: Soul checksum

**User Story:** As a maintainer of the afterlife, I want a stable checksum of every soul, so that a changed soul is detected on every platform.

#### Acceptance Criteria

1. THE Checksum_Function SHALL return the lower-case hex sha256 of the Canonical_Form of a Soul_Document, a string of 64 characters.
2. THE Checksum_Function SHALL leave the `checksum` field out of the input it hashes, as decided on O2.
3. THE Checksum_Function SHALL include the Value_Table in the input it hashes, as decided on O3.
4. FOR ALL Soul_Documents, THE Checksum_Function SHALL return the same checksum after the document is written as JSON with any key order, any whitespace and any line endings, then parsed again.
5. FOR ALL Soul_Documents, THE Checksum_Function SHALL return a different checksum after any change to a Soul_Call, the environment, the package, the version or the integrity hash.
6. WHEN the Checksum_Function runs on the fixed soul fixture in the tests, THE Checksum_Function SHALL return the hex value pinned in the test on every Supported_OS (see O20).
7. THE Core_Package SHALL export a function that returns true when the stored `checksum` of a Soul_Document equals the value from the Checksum_Function, and false otherwise.

### Requirement 18: Proof report contents

**User Story:** As a user reviewing a Lich pull request, I want the proof report to hold every number of the check, so that I can see exactly what was proven.

#### Acceptance Criteria

1. THE Proof_Report SHALL hold a Format_Version, the package name, the old version and the revival version.
2. THE Proof_Report SHALL hold one entry per soul used, with the soul's checksum, its environment, its counts of calls replayed and matched, and whether all of its calls matched.
3. THE Proof_Report SHALL hold the total counts of recorded calls replayed, recorded calls matched, generated variants run and generated variants matched, as integers.
4. THE Proof_Report SHALL hold the seed policy for generated variants, and SHALL hold the seed and its commitment as decided on O14.
5. THE Proof_Report SHALL hold each Dead_Reason of the package and the allowed-difference rule from `proof-rules.md` applied for each: attack input handled safely for an advisory, zero differences plus a pass on the next Node for `node-incompatible`, and zero differences for `deprecated`, `archived` and `stale`.
6. WHERE a Dead_Reason is an advisory, THE Proof_Report SHALL hold the advisory id, the count of attack inputs run, the count handled safely, and a status of `pass`, `fail` or `not run`.
7. WHERE a Dead_Reason is `node-incompatible`, THE Proof_Report SHALL hold the current and next Node versions and the counts of calls replayed and matched on each.
8. THE Proof_Report SHALL hold one failure entry per failing example, with the soul checksum or the variant it came from, the shortest failing input, the old outcome and the new outcome, each as Tagged_Values.
9. THE Proof_Report SHALL hold the mutation testing result as either `not run` or the counts of mutants run and mutants caught, plus a `weak proof` flag.
10. THE Proof_Report SHALL hold one safety check entry for each of ReDoS, no eval, no network, no new dependencies, licence, speed and Node versions, each with a status of `pass`, `fail` or `not run` and a one-line detail.
11. THE Proof_Report SHALL hold the diff between the old package and the revival, or a reference to the diff with its sha256.
12. THE Proof_Report SHALL hold the spec reference, the AI credits used as a number that is 0 when no AI ran, the start and end times in ISO 8601 UTC, and the duration of each step in milliseconds.
13. THE Proof_Report SHALL hold the list of exports and calls that are "not provable yet", with their reasons.
14. THE Proof_Report SHALL hold a verdict of `pass`, `fail` or `weak`.
15. WHERE the decision on O16 includes Remove and Replace, THE Proof_Report SHALL hold the kind of fix and the candidate that was checked.

### Requirement 19: Proof report numbers

**User Story:** As a user reviewing a Lich pull request, I want the report to say exact numbers, so that "12,408 of 12,408 recorded calls match" is something I can read off the report.

#### Acceptance Criteria

1. THE Proof_Report SHALL store every count as a non-negative integer.
2. THE Proof_Report SHALL store a mutation score as the two integers mutants caught and mutants run, with no rounded percentage as the only value.
3. THE Proof_Report SHALL store the AI credits used as a non-negative number.

### Requirement 20: Proof report consistency

**User Story:** As a maintainer of the afterlife, I want a proof report that contradicts itself rejected, so that no report claims a proof that was not run.

#### Acceptance Criteria

1. IF a Proof_Report has a matched count larger than the matching run or replayed count, THEN THE Format_Validator SHALL reject the Proof_Report with a message that names both fields.
2. IF a Proof_Report has the verdict `pass` and holds a failure entry, a safety check with the status `fail`, or an advisory with the status `fail`, THEN THE Format_Validator SHALL reject the Proof_Report with a message that names the conflicting entry.
3. IF a Proof_Report has the `weak proof` flag set and the verdict `pass`, THEN THE Format_Validator SHALL reject the Proof_Report.
4. IF a Proof_Report has the verdict `pass` and a total of recorded calls replayed that differs from the total matched, THEN THE Format_Validator SHALL reject the Proof_Report.
5. IF a Proof_Report has the verdict `pass` and a safety check with the status `not run`, THEN THE Format_Validator SHALL apply the rule decided on O15.

### Requirement 21: Scan result

**User Story:** As a scanner author, I want one scan result format, so that the CLI, the web app and the Power show the same dead packages.

#### Acceptance Criteria

1. THE Scan_Result SHALL hold a Format_Version, the time the scan ran in ISO 8601 UTC, the lockfile type and version, and the total package count as an integer.
2. THE Scan_Result SHALL hold one Dead_Entry per dead package.
3. THE Dead_Entry SHALL hold the package name, the list of installed versions, and whether the package is a direct or an indirect dependency.
4. WHERE a Dead_Entry is an indirect dependency, THE Dead_Entry SHALL hold one dependency path as an ordered list of package names from a direct dependency to the dead package.
5. THE Dead_Entry SHALL hold one or more Dead_Reasons (see O17).
6. THE Dead_Reason SHALL hold evidence for its kind: the advisory ids and severity for `advisory`, the deprecation message for `deprecated`, the repo URL and archive date for `archived`, the date of the last release for `stale`, the Node version and a one-line detail for `node-incompatible`, and the replacement names and data source for `replaceable`.
7. THE Dead_Entry SHALL hold the Pulse score as a finite number, and the Pulse formula SHALL stay out of this spec.
8. THE Dead_Entry SHALL hold optional Heartbeat data as a list of dated activity counts, and an optional Forecast with a probability from 0 to 1 and the model version (see O18).
9. THE Dead_Entry SHALL hold the recommended fix as `remove`, `replace` or `revive`, with a one-line reason.
10. THE Dead_Entry SHALL hold whether a revival exists in the afterlife and, when one exists, the revival package name.

### Requirement 22: Catalogue entry

**User Story:** As a web app author, I want one catalogue record per revived package, so that the site and the CLI can list revivals without reading every proof report.

#### Acceptance Criteria

1. THE Catalogue_Entry SHALL hold a Format_Version, the original package name and the revival package name.
2. THE Catalogue_Entry SHALL hold each published revival version with the original version it fixes and the Repo_Path of its proof report.
3. THE Catalogue_Entry SHALL hold the Dead_Reasons of the original package.
4. THE Catalogue_Entry SHALL hold whether the revival is alive, the count of independent projects whose souls pass, and the time of the last check in ISO 8601 UTC.
5. THE Core_Package SHALL keep the alive threshold N out of the Catalogue_Entry type, because the soul pile spec sets N.

### Requirement 23: Afterlife paths

**User Story:** As a Lich developer, I want one set of path functions for the afterlife repo, so that the CLI, the web API and the afterlife workflows agree on where each file lives.

#### Acceptance Criteria

1. THE Afterlife_Paths SHALL return the Repo_Path of the revival folder `revivals/<package>/` and of the source, spec, proof report and history inside the revival folder.
2. THE Afterlife_Paths SHALL return the Repo_Path `souls/<package>/<project-id>.json` for a package and a project id.
3. THE Afterlife_Paths SHALL return the Repo_Path `catalogue/index.json` and the Repo_Path of one Catalogue_Entry file per revived package.
4. THE Afterlife_Paths SHALL return the Repo_Path `cache/npm/<package>.json` for a package.
5. THE Afterlife_Paths SHALL return every path with `/` as the separator on every Supported_OS.
6. THE Afterlife_Paths SHALL return the revival package name `@lich-afterlife/<name>` for an original package name.
7. IF a package name is not a valid npm package name, THEN THE Afterlife_Paths SHALL throw an error that names the input.
8. IF a project id is empty, holds `/`, `\` or `..`, or holds a character outside the set the design allows, THEN THE Afterlife_Paths SHALL throw an error that names the input.

### Requirement 24: Package names in paths

**User Story:** As a maintainer of the afterlife, I want every package name to map to a path and a revival name that are safe and unique, so that two packages never share files on any platform.

#### Acceptance Criteria

1. THE Afterlife_Paths SHALL map a scoped name (`@scope/name`) and an unscoped name to path segments that are valid on every Supported_OS.
2. THE Afterlife_Paths SHALL map package names to path segments with no characters from `< > : " | ? * \`, no control characters, no trailing dot or space, and no Windows device name such as `con`, `nul`, `com1` or `lpt1`, with or without an extension.
3. FOR ALL pairs of different valid npm package names, THE Afterlife_Paths SHALL return paths that differ even when compared without regard to letter case.
4. FOR ALL pairs of different valid npm package names, THE Afterlife_Paths SHALL return different revival package names, each a valid npm name in lower case.
5. FOR ALL valid npm package names, THE Afterlife_Paths SHALL give back the original package name from its path segment and from its revival package name (round-trip property).

### Requirement 25: JSON Schemas and types stay in step

**User Story:** As a Lich developer, I want the JSON Schemas and the TypeScript types to describe the same formats, so that a file that passes the schema also fits the type.

#### Acceptance Criteria

1. THE Schema_Set SHALL hold one JSON Schema each for the Soul_Document, the Proof_Report, the Scan_Result and the Catalogue_Entry, and SHALL define the Tagged_Value once for the schemas that use it.
2. THE Schema_Set SHALL use one JSON Schema draft, named in each schema, and each schema SHALL have an `$id`.
3. THE Core_Package SHALL keep each TypeScript type in step with its JSON Schema, by generating one from the other or by a test that fails when the two differ, as decided in D1.
4. WHEN a valid example of a format is validated, THE Format_Validator SHALL accept it.
5. IF a document breaks its schema, THEN THE Format_Validator SHALL reject the document with a message that names the JSON Pointer of the failing field and the rule it broke.

### Requirement 26: Format versions

**User Story:** As a Lich developer, I want every format to carry its version, so that a later change to a format is detected and not misread.

#### Acceptance Criteria

1. THE Soul_Document, the Proof_Report, the Scan_Result and the Catalogue_Entry SHALL each hold a Format_Version, set to 1 by this spec.
2. IF a document has a Format_Version that the Core_Package does not support, THEN THE Format_Validator SHALL reject the document with a message that names the version found and the versions supported.
3. THE Core_Package SHALL export the current Format_Version of each format as a constant.

### Requirement 27: Tests

**User Story:** As a reviewer, I want tests that prove each format holds for real packages, so that the recorder, checker and scanner specs can build on these formats without changing them.

#### Acceptance Criteria

1. THE Core_Package SHALL keep its tests in `packages/core/test/`, with file names ending in `.test.ts`, run by the root `npm test` script.
2. THE Core_Package tests SHALL check the round trip of each Kind and each edge case in Requirements 3 to 10 with named example values.
3. THE Core_Package tests SHALL check Requirements 13 and 14 with fast-check property tests over random nested values that mix every Kind, with at least 1,000 generated values per property.
4. THE Core_Package tests SHALL round-trip Real_Value_Fixtures from five kinds of package through `encode` and `decode`: a regex factory (such as url-regex), a parser that returns class instances with getters (such as useragent), boolean checks (such as is_js), a chained builder (such as joi), and an async or callback API.
5. THE Real_Value_Fixtures SHALL be captured from the real packages as decided on O19, and each fixture SHALL name the package and version it came from.
6. THE Core_Package tests SHALL validate one valid example and at least one broken example of each format in the Schema_Set, and SHALL check that each broken example fails with the message from Requirement 25.
7. THE Core_Package tests SHALL check the checksum rules in Requirement 17, including a property test that any change to a Soul_Call changes the checksum.
8. THE Core_Package tests SHALL check the Afterlife_Paths with unscoped names, scoped names, names with capitals, Windows device names and invalid names, and with a property test for Requirement 24.
9. THE Core_Package tests SHALL check Requirement 12 with crafted Tagged_Values that hold `__proto__` keys, unknown Kinds and undefined Reference_Ids.
10. THE Core_Package tests SHALL check that no module of the Core_Package imports a module listed in Requirement 1.
