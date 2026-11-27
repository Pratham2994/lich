# Implementation Plan: core-contracts

## Overview

This plan fills `packages/core` (`@lich/core`) in small steps. Each step builds on the one before it. The first steps set up the package and write the tagged codec kind group by kind group. Later steps add shared references, the Value_Table, the Depth_Limit and safe decoding, then the comparator, then the canonical form and the checksum. Every property from the design that these steps touch gets its own fast-check test next to the code it checks.

All code is TypeScript. Tests live in `packages/core/test/`, end in `.test.ts` and run under the root `npm test`. Until the Public_API re-exports are added, tests import the modules in `src/` directly, so `src/index.ts` and its placeholder test stay as they are.

## Tasks

- [ ] 1. Set up `@lich/core` for the codec work
  - Start from the latest `origin/main` (the repo skeleton). Create the branch for the task as `AGENTS.md` sets out, named `p1/core-contracts-<task>` or `p2/core-contracts-<task>`.
  - Add `typebox` at exactly `1.4.7` to `dependencies` in `packages/core/package.json`. This is the only runtime dependency from npm. `node:crypto` is a built-in and needs no entry.
  - Add `fast-check` at exactly `4.11.0` to `devDependencies` in `packages/core/package.json`, so it never becomes a runtime dependency of `@lich/core`. Install both with npm workspaces so the root `package-lock.json` updates.
  - Make no tsconfig change in this part. `packages/core/tsconfig.json` already includes `src` and `test`, and `tsconfig.build.json` already builds `src` only. The design's `scripts/` folder and the schema `exports` entries are added with the schema generator.
  - Do not use `typebox/compile`, `eval`, `new Function` or dynamic import anywhere in `src/`.
  - _Requirements: 1.1, 1.4, 1.5, 12.1, 27.1, 27.3_

- [ ] 2. Write the Tagged_Value types, their schema definitions and the shared test generators
  - [ ] 2.1 Write the Tagged_Value types in `src/tagged.ts`
    - Write the hand-written `TaggedValue` union and every member interface exactly as the design's "Tagged values" section gives them, including `WithIds`, `TArrayItem`, `TObjectEntry`, `TIteratorEnd`, `TRef`, `TTableRef`, `TUnsupported` and `TRedacted`.
    - Add `ValueTable`, `EncodeResult`, `EncodeOptions`, `EqualOptions`, `PendingHandle` and `DEPTH_LIMIT = 1000`, plus a `DecodeError` class that carries a JSON Pointer.
    - Add the function signatures of `encode`, `decode`, `equalTagged` and `behaviourIdsOf` from the design, with bodies that throw "not implemented" until later tasks fill them.
    - No `any` in any exported signature.
    - _Requirements: 1.8, 2.1, 2.2, 2.6, 10.1, 10.2, 11.7, 14.1, 14.12_

  - [ ] 2.2 Write the TypeBox definition of each Tagged_Value kind in `src/schema-defs.ts`
    - One TypeBox builder per kind, with each child position pointing at the shared definition through `Type.Unsafe<TaggedValue>(Type.Ref("TaggedValue"))`.
    - Add a compile-time check in `test/tagged-types.test.ts` that the `Static` type of each kind's definition equals the matching member of the hand-written union, so `npm run typecheck` fails if they drift.
    - `schema-defs.ts` stays pure data and imports nothing with side effects.
    - _Requirements: 1.3, 2.6, 25.1, 25.3_

  - [ ] 2.3 Write the shared value generator in `test/arbitraries.ts`
    - Write `arbitraryValue`, which builds random nested values that mix every Kind.
    - Include the edge cases the design lists: sparse-array holes, null-prototype objects, non-enumerable properties, the keys `__proto__`, `constructor` and `prototype`, lone surrogate halves, null characters, NaN, Infinity, -0, subnormal numbers, large bigints, shared references and cycles.
    - Also export a narrower generator for values built only from Exact_Kinds, for Properties 1 and 15.
    - _Requirements: 27.3, 27.9_

- [ ] 3. Implement the tagged codec, kind group by kind group
  - [ ] 3.1 Implement the codec walk, primitives and numbers
    - Write `encode` and `decode` as loops over an explicit work stack, with no language recursion, so later kinds plug into the same walk.
    - Encode `undefined`, `null`, booleans, strings, bigints as exact decimal text, and numbers, with NaN, Infinity, -Infinity and -0 stored as the tagged strings the design gives.
    - Payloads must not depend on locale, time zone or platform.
    - Add named examples to `test/tagged-kinds.test.ts`: the largest and smallest finite numbers, a subnormal number, a bigint above 2^64 and a negative bigint, the empty string, a lone surrogate half and a null character.
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 11.4, 27.2_

  - [ ] 3.2 Implement arrays with holes and extra properties
    - Record a hole in a sparse array as `{ "hole": true }`, distinct from an `undefined` item.
    - Store own properties other than the index items and `length` in `props`, so the `index`, `input` and `groups` of a RegExp `exec` or `match` result are kept.
    - Add named examples to `test/tagged-kinds.test.ts`, including a real `exec` result with named groups.
    - _Requirements: 4.1, 4.2, 27.2_

  - [ ] 3.3 Implement plain objects, dates, regexps and errors
    - Plain objects: own enumerable data properties with string or symbol keys, `proto` as `object` or `null`, the keys `__proto__`, `constructor` and `prototype` as ordinary data properties, and own non-enumerable data properties as entries flagged `enumerable: false` that `decode` recreates as non-enumerable.
    - Dates by time value, with an invalid Date stored as `"invalid"`.
    - RegExps with `source`, `flags` and `lastIndex`, read without changing `lastIndex`.
    - Errors with `name`, `message`, `code`, `cause`, the `errors` list of an AggregateError, other own data fields and an optional `stack`. `decode` returns the Stand_In the design describes: the recorded class when it is a known global, else a plain `Error`, with no live stack.
    - A thrown value that is not an Error encodes by its own Kind, so `throw "text"` and `throw undefined` are kept.
    - Add named examples to `test/tagged-kinds.test.ts`, including a groups object with a `null` prototype and an AggregateError with a `cause`.
    - Add an example test with a RegExp that has the `g` flag: encode it, call `exec`, encode it again, and check that `lastIndex` is 0 in the first Tagged_Value and the new position in the second, and that neither `encode` call changed the RegExp's `lastIndex`. The Soul_Call fields that hold this Instance_State come with the soul format.
    - _Requirements: 4.3, 4.4, 4.5, 4.7, 5.1, 5.2, 5.3, 5.4, 5.8, 13.4, 27.2, 27.11_

  - [ ] 3.4 Implement maps, sets and binary data
    - Maps as ordered lists of key and value pairs, and Sets as ordered lists, each item a Tagged_Value.
    - Each Binary with its exact type name (`Buffer`, `ArrayBuffer`, `DataView` or the typed array name) and its exact bytes in base64. Store only the bytes the view covers, so a pooled Buffer does not leak the rest of its pool.
    - Add named examples to `test/tagged-kinds.test.ts`, including a `Float64Array` holding NaN and -0 and a `DataView` with a byte offset.
    - _Requirements: 5.5, 5.6, 5.7, 27.2_

  - [ ] 3.5 Implement symbols, functions, promises and iterators
    - Symbols with `kind` (`registered`, `well-known` or `unique`) and `description`. A registered or well-known symbol decodes to the same symbol, and a unique symbol decodes to a new symbol with the same description.
    - Functions as `TFunction` with a Callback_Id, `name` and `length`, never the source. `decode` returns a Stand_In function with the recorded `name` and `length` that throws an error naming the Callback_Id when called. The design does not say how `encode` picks the Callback_Id of a function it did not decode itself, because `EncodeOptions` holds only `depthLimit`. Agree this with the other team member through the spec process before this sub-task starts.
    - Promises and iterators encode in the pending or not-finished state, with the promise left unawaited and the iterator left undrained. `encode` returns one `PendingHandle` per pending part. Add the function the recorder calls to complete a handle with a settled state, a yielded value or an end, each with its Settlement_Position. The design names neither signature, so list them in the pull request for review.
    - `decode` returns a promise in the recorded state (a rejected one is pre-handled so it raises no `unhandledRejection`, and a pending one stays pending) and an iterator of the same kind, sync or async, that yields the recorded values and ends the recorded way.
    - Every Stand_In from this group re-encodes to a Tagged_Value equal to the first one. One way is a module-level `WeakMap` from each Stand_In to its Tagged_Value, which changes no global state.
    - Add named examples to `test/tagged-kinds.test.ts`.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 13.2, 27.2_

  - [ ] 3.6 Write the property test for symbols in `test/tagged-props.test.ts`
    - **Property 10: Symbols decode by registration kind**
    - **Validates: Requirements 6.1, 6.2, 6.3**

  - [ ] 3.7 Write the property test for promise and iterator Stand_Ins in `test/tagged-props.test.ts`
    - **Property 11: Promise and iterator stand-ins match what was seen**
    - Listen for `unhandledRejection` during the run and fail if it fires.
    - **Validates: Requirements 7.4, 7.5, 7.8, 7.9**

  - [ ] 3.8 Implement class instances and getters
    - Encode an instance of a class other than the built-ins as `TClass` with its constructor name and its own data fields.
    - Read own properties through their descriptors, so no getter on the instance or its prototype chain is called.
    - `decode` returns a Stand_In that holds `className` and the decoded own fields, and that re-encodes to an equal Tagged_Value.
    - Add named examples to `test/tagged-kinds.test.ts`, including a parser-style result whose prototype has getters that count their calls.
    - _Requirements: 9.1, 9.2, 9.4, 13.2, 27.2_

  - [ ] 3.9 Implement plain-object accessors as Stand_Ins
    - Encode an own accessor property as an entry with `accessor: true` and no value, with the getter left uncalled.
    - `decode` recreates the key as an accessor whose getter throws, so re-encoding sees an accessor again (design, Open point 4).
    - Add a named example to `test/tagged-kinds.test.ts` that encodes, decodes and re-encodes an object with an accessor and checks the two Tagged_Values have the same JSON text.
    - _Requirements: 4.6, 13.2, 27.2_

  - [ ] 3.10 Write the property test for getters in `test/tagged-props.test.ts`
    - **Property 8: Getters are never called during encoding**
    - Cover own accessors on plain objects and getters on class instances and their prototype chains.
    - **Validates: Requirements 4.6, 9.2**

  - [ ] 3.11 Implement Unsupported_Markers and Redacted_Markers
    - A value with no Kind, such as a `WeakMap`, a `WeakRef` or a boxed primitive, becomes `{ "t": "unsupported", "v": "<type name>" }`.
    - When reading a part of a value throws, that part becomes an Unsupported_Marker and the rest of the value is still encoded.
    - A Proxy becomes an Unsupported_Marker with the payload `Proxy`, and no trap runs. Check for a Proxy before any other read. Detecting a Proxy without running a trap needs `types.isProxy` from `node:util`. The design's dependency list names only `node:crypto`, so confirm this built-in with the other team member and note it in the pull request.
    - A Redacted_Marker decodes to a Stand_In that `encode` turns back into the same Redacted_Marker, byte for byte. The package holds no redaction logic.
    - Add named examples to `test/tagged-kinds.test.ts`, including a Redacted_Marker, a `WeakMap`, a boxed number and an error subclass whose `message` getter throws.
    - _Requirements: 11.1, 11.2, 11.5, 11.7, 11.8, 11.9, 13.5, 27.2_

  - [ ] 3.12 Write the property test for Redacted_Markers in `test/tagged-props.test.ts`
    - **Property 6: Redacted marker round trip**
    - **Validates: Requirements 11.7, 11.9, 13.5**

  - [ ] 3.13 Write the property test for Proxies and unknown types in `test/tagged-props.test.ts`
    - **Property 13: Proxies and unknown types become unsupported markers without running**
    - Build each Proxy with traps that record every call, and fail if any trap ran.
    - **Validates: Requirements 11.1, 11.2, 11.5**

- [ ] 4. Implement shared references and object identity, then the codec-wide properties
  - [ ] 4.1 Implement Reference_Ids, Instance_Ids and Callback_Ids
    - Number objects by Reference_Id (`id`) in the order they are first reached. Store a later appearance as `{ "t": "ref", "ref": <id> }`. A circular value encodes without error.
    - `decode` rebuilds the value so the same objects are shared in the same places.
    - Every object Kind can carry an optional `instanceId`, and `TFunction` carries its `callbackId`. Both are non-empty strings. The codec keeps any per-process or per-test-file prefix the recorder puts on them, such as `p1#re0`.
    - Add named examples to `test/tagged-kinds.test.ts`: `[a, a]`, a self-referencing object, and a Map whose key and value are the same object.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 27.2_

  - [ ] 4.2 Write the property test for shared and circular structure in `test/tagged-props.test.ts`
    - **Property 9: Shared and circular structure is preserved**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4**

  - [ ] 4.3 Write the property test for the exact round trip in `test/tagged-props.test.ts`
    - **Property 1: Exact round trip**
    - Use the Exact_Kinds generator and `util.isDeepStrictEqual` as Deep_Equal.
    - **Validates: Requirements 3.2, 3.3, 3.4, 4.1, 4.4, 4.7, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 13.1**

  - [ ] 4.4 Write the property test for JSON survival in `test/tagged-props.test.ts`
    - **Property 2: Tagged value survives JSON**
    - **Validates: Requirements 2.3**

  - [ ] 4.5 Write the property test for determinism in `test/tagged-props.test.ts`
    - **Property 3: Encoding is deterministic**
    - Compare the two encodings as JSON text. Use `JSON.stringify` here so this test does not depend on the canonical form, which comes in task 7.
    - **Validates: Requirements 2.4**

  - [ ] 4.6 Write the property test for codec idempotence in `test/tagged-props.test.ts`
    - **Property 4: Codec idempotence over tagged values**
    - **Validates: Requirements 13.3**

  - [ ] 4.7 Write the property test for input mutation in `test/tagged-props.test.ts`
    - **Property 7: Encode does not mutate its input**
    - Snapshot each value before `encode`, including every RegExp `lastIndex`, and compare after.
    - **Validates: Requirements 13.4**

- [ ] 5. Implement the Value_Table, the Depth_Limit and safe decoding
  - [ ] 5.1 Implement Value_Table references in the codec
    - `decode(tagged, table)` resolves each `tableRef` through the Value_Table. A key the table lacks throws a `DecodeError` that names the key.
    - Add the threshold of 1,024 bytes of canonical JSON as a module constant in `src/tagged.ts`.
    - The design names no function that moves large values into the Value_Table, so the "stored once" rule (Requirements 10.3 and 10.4) has no owner in `@lich/core` yet. Raise this through the spec process. This sub-task covers only resolution and the missing-key error.
    - _Requirements: 10.1, 10.2, 10.5, 10.6_

  - [ ] 5.2 Write the property test for Value_Table references in `test/tagged-props.test.ts`
    - **Property 21: Large values are stored once**
    - Check that a `tableRef` decodes to the stored value and that a `tableRef` to a missing key throws a `DecodeError` naming the key. Extend the test to the "stored once" half when the spec names the function that builds the Value_Table.
    - **Validates: Requirements 10.3, 10.4, 10.5, 10.6**

  - [ ] 5.3 Implement the Depth_Limit
    - `encode` puts an Unsupported_Marker in place of any part nested deeper than `DEPTH_LIMIT`, or `options.depthLimit` when given.
    - Check that `encode` and `decode` finish without a stack overflow on a value nested to the limit and on one nested 100,000 levels deep.
    - _Requirements: 11.3, 11.4_

  - [ ] 5.4 Write the property test for the Depth_Limit in `test/tagged-safety.test.ts`
    - **Property 12: Values at or beyond the depth limit are safe**
    - **Validates: Requirements 11.3, 11.4**

  - [ ] 5.5 Harden `decode` against untrusted input
    - `decode` checks the shape of every part as it walks. An invalid part throws a `DecodeError` that names its JSON Pointer and what was expected. An unknown Kind throws one that names the Kind and its JSON Pointer. A `ref` to an undefined Reference_Id throws one that names the id.
    - Create own keys with `Object.defineProperty`, so `__proto__`, `constructor` and `prototype` become own data properties and no prototype changes.
    - No `eval`, `new Function` or dynamic import.
    - Add crafted examples to `test/tagged-safety.test.ts`: a `__proto__` key that would pollute `Object.prototype`, a `constructor` key, an unknown Kind deep in a tree, an undefined Reference_Id, and a `t` field that is not a string.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 27.9_

  - [ ] 5.6 Write the property test for safe decoding in `test/tagged-safety.test.ts`
    - **Property 14: Decoding is safe against untrusted input**
    - After each run, check that `Object.prototype`, `Array.prototype` and `Function.prototype` are unchanged.
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5**

- [ ] 6. Implement the comparator and the later-calls helper
  - [ ] 6.1 Implement `equalTagged`
    - Treat NaN as equal to NaN, -0 as different from 0, and a hole as different from `undefined`.
    - Compare errors on name, `message`, `code`, `cause`, the `errors` list and other own data fields, and never on `stack`.
    - Compare functions by Callback_Id and symbols by registration kind and description.
    - Ignore the order of plain object keys. Count the order of Map and Set entries. Count the non-enumerable flag as part of an entry.
    - Count shared structure, so `[a, a]` and `[a, copy of a]` differ. Pair Reference_Ids as the walk meets them, rather than comparing the raw numbers, so a different key order does not change the result.
    - Return false when either side is or contains an Unsupported_Marker or a Redacted_Marker.
    - Resolve `tableRef` through `options.table`, and throw a `DecodeError` naming a missing key.
    - Walk with an explicit work stack.
    - _Requirements: 10.5, 10.6, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 14.11, 14.14, 14.18_

  - [ ] 6.2 Write the property test for Stand_In re-encoding in `test/tagged-props.test.ts`
    - **Property 5: Stand-in re-encode equality**
    - It sits here because it needs `equalTagged`.
    - **Validates: Requirements 6.5, 7.5, 9.4, 13.2**

  - [ ] 6.3 Write the property test for comparison against Deep_Equal in `test/compare-props.test.ts`
    - **Property 15: Comparison agrees with Deep_Equal**
    - Include pairs that differ only in Map or Set order, only in shared structure and only in a non-enumerable property, and check each compares as different.
    - **Validates: Requirements 14.2, 14.3, 14.4, 14.7, 14.10, 14.11, 14.18**

  - [ ] 6.4 Write the property test for symmetry and reflexivity in `test/compare-props.test.ts`
    - **Property 16: Comparison is symmetric and reflexive**
    - **Validates: Requirements 14.9**

  - [ ] 6.5 Write the property test for markers in `test/compare-props.test.ts`
    - **Property 17: Markers never compare equal**
    - **Validates: Requirements 14.8**

  - [ ] 6.6 Write the property test for error comparison in `test/compare-props.test.ts`
    - **Property 18: Errors compare without the stack**
    - **Validates: Requirements 14.5**

  - [ ] 6.7 Implement Behaviour_Ids in `equalTagged`
    - When a part of either side carries an Instance_Id in `options.behaviourIds`, treat it as equal to the part at the same place on the other side when both have the same Kind and both carry an Instance_Id, and skip the content of both.
    - Markers inside a skipped part do not make the result false.
    - Document the Behaviour_Match rule on the `behaviourIds` option: a result compared with Behaviour_Ids counts as matching only when every later Soul_Call that targets one of those Instance_Ids also matches. State in the same comment that the checker replays those calls and decides when to pass Behaviour_Ids.
    - _Requirements: 14.8, 14.12, 14.13, 14.14, 14.16, 14.17_

  - [ ] 6.8 Write the property test for Behaviour_Ids in `test/compare-props.test.ts`
    - **Property 19: Behaviour ids skip content**
    - **Validates: Requirements 14.6, 14.13**

  - [ ] 6.9 Write the Soul_Document types the helper and the checksum need
    - Write the TypeBox definitions of `SoulEnvironment`, `SoulSource`, `RecorderInfo`, `NotProvableEntry`, `InstanceState`, `SoulCall` and `SoulDocument` in `src/schema-defs.ts`, matching the design's "Soul document and soul calls" section, with Tagged_Value positions pointing at the shared definition.
    - Export the `Static` types from `src/soul.ts`, so the soul type and its schema come from one definition.
    - The Format_Validator rules for souls and the committed `soul.schema.json` come with the soul format, not here.
    - Add `arbitrarySoul` to `test/arbitraries.ts`. It builds souls with `call`, `construct`, `method`, `get`, `set` and `callback` Soul_Calls, Instance_Ids that later calls target, and a Value_Table.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.10, 16.1, 16.2, 16.3, 16.4, 16.5, 16.9, 16.11, 25.3_

  - [ ] 6.10 Implement `behaviourIdsOf`
    - Given a Soul_Document and a Call_Position, return the Instance_Ids that the result of that Soul_Call carries and that a Soul_Call with a later Call_Position targets.
    - Resolve `tableRef` parts of the result through the soul's Value_Table.
    - _Requirements: 14.15_

  - [ ] 6.11 Write the property test for `behaviourIdsOf` in `test/compare-props.test.ts`
    - **Property 20: Behaviour ids helper is exact**
    - **Validates: Requirements 14.15**

  - [ ] 6.12 Write the comparator example tests in `test/compare.test.ts`
    - A regex factory result where the fixed RegExp has a different `source` from the old one, both carrying the same Instance_Id. `equalTagged` returns false without Behaviour_Ids and true with that Instance_Id in the Behaviour_Ids. A soul whose later `method` call targets that Instance_Id makes `behaviourIdsOf` return it.
    - A soul that joins records from two processes, with Instance_Ids and Callback_Ids prefixed `p1#` and `p2#`. Check that `behaviourIdsOf` returns only the ids of the call asked about, that two functions with `p1#cb0` and `p2#cb0` compare as different, and that every id in the soul is distinct. The Format_Validator half of this test comes with the soul format.
    - A pair of Tagged_Values that each hold the same Redacted_Marker, for which `equalTagged` returns false.
    - _Requirements: 8.6, 8.7, 14.6, 14.8, 14.13, 14.15, 16.13, 27.12, 27.13, 27.15_

- [ ] 7. Implement the canonical form and the soul checksum
  - [ ] 7.1 Implement `canonicalJson` in `src/checksum.ts`
    - Write the RFC 8785 canonical JSON of any JSON value: object keys sorted by UTF-16 code units, no whitespace, and numbers and strings written as JavaScript's `JSON.stringify` writes them.
    - Build the text with an explicit work stack, so a value nested 3,000 JSON levels deep, which is a Tagged_Value at the Depth_Limit, finishes without a stack overflow.
    - Add example tests in `test/checksum.test.ts`: key order, nested arrays, `1e21`, `5e-324`, a lone surrogate half, and the deep value.
    - _Requirements: 1.9, 11.4, 17.1_

  - [ ] 7.2 Implement `soulChecksum` and `verifyChecksum`
    - `soulChecksum` removes the `checksum` field, keeps the Value_Table, takes the canonical JSON and returns the lower-case hex sha256, 64 characters long.
    - Use only `createHash` from `node:crypto`.
    - `verifyChecksum` returns true when the stored `checksum` equals `soulChecksum`, and false otherwise.
    - _Requirements: 1.5, 17.1, 17.2, 17.3, 17.7_

  - [ ] 7.3 Write the property test for checksum stability in `test/checksum.test.ts`
    - **Property 22: Checksum is stable under re-serialisation**
    - Write each soul as JSON with shuffled key order, random whitespace between tokens and `\r\n` or `\n` line endings, parse it again and compare checksums.
    - **Validates: Requirements 17.1, 17.2, 17.3, 17.4**

  - [ ] 7.4 Write the property test for checksum sensitivity in `test/checksum.test.ts`
    - **Property 23: Checksum is sensitive to any change**
    - Make one change at a time to a Soul_Call, the environment, the package, the version, the integrity hash or the Recorder_Info, and check the checksum changes. Check `verifyChecksum` is true exactly when the stored checksum matches.
    - **Validates: Requirements 17.5, 17.7**

  - [ ] 7.5 Write the pinned checksum test in `test/checksum.test.ts`
    - Commit one fixed soul at `packages/core/test/fixtures/pinned-soul.json`. It holds a Value_Table entry, a tagged NaN, a lone surrogate half and keys whose order differs from sorted order.
    - Pin its checksum as a hex literal in the test. Compute the value once when the test is first written. After that, never change the fixture or the value to make the test pass.
    - Add a test that the same soul written with `\r\n` line endings gives the same checksum.
    - CI runs this on Ubuntu with Node 22 and Node 24. Run it by hand on Windows and macOS until those join CI.
    - _Requirements: 1.9, 17.4, 17.6, 27.7_

- [ ] 8. Checkpoint: run the root checks
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root, and fix what fails.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 27.1_

## Notes

- No sub-task is optional, because the design marks no test as optional.
- Every property test runs at least 1,000 generated values (`{ numRuns: 1000 }`) and carries the comment `// Feature: core-contracts, Property N: <property text>`.
- Never edit a fixture, a pinned value or a test to make a check pass.
- Sub-tasks 3.5, 3.11 and 5.1 each name a point the design leaves open. Settle each one through the spec process before that sub-task starts.
