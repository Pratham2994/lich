# Implementation Plan: core-contracts

## Overview

This plan fills `packages/core` (`@lich/core`) in small steps. Each step builds on the one before it. The first steps set up the package and write the tagged codec kind group by kind group. Later steps add shared references, the Value_Table, the Depth_Limit and safe decoding, then the comparator, then the canonical form, the checksum and the function that moves large values into the Value_Table. Every property from the design that these steps touch gets its own fast-check test next to the code it checks.

All code is TypeScript. Tests live in `packages/core/test/`, end in `.test.ts` and run under the root `npm test`. Until the Public_API re-exports are added in task 13.1, tests import the modules in `src/` directly, so `src/index.ts` and its placeholder test stay as they are.

## Tasks

- [x] 1. Set up `@lich/core` for the codec work
  - Run every task in this plan on the existing branch `p2/core-contracts`, and create no other branches. This spec uses one branch and one pull request, an exception to the one-task-per-branch rule in `AGENTS.md`, because each task builds on the one before.
  - First merge the latest `origin/main`, which now holds the merged repo skeleton, into `p2/core-contracts`. Then run `npm ci`.
  - Add `typebox` at exactly `1.4.7` to `dependencies` in `packages/core/package.json`. This is the only runtime dependency from npm. `node:crypto` is a built-in and needs no entry.
  - Add `fast-check` at exactly `4.11.0` to `devDependencies` in `packages/core/package.json`, so it never becomes a runtime dependency of `@lich/core`. Install both with npm workspaces so the root `package-lock.json` updates.
  - Make no tsconfig change in this part. `packages/core/tsconfig.json` already includes `src` and `test`, and `tsconfig.build.json` already builds `src` only. The design's `scripts/` folder and the schema `exports` entries are added with the schema generator in task 11.2.
  - Do not use `typebox/compile`, `eval`, `new Function` or dynamic import anywhere in `src/`.
  - _Requirements: 1.1, 1.4, 1.5, 12.1, 27.1, 27.3_

- [x] 2. Write the Tagged_Value types, their schema definitions and the shared test generators
  - [x] 2.1 Write the Tagged_Value types in `src/tagged.ts`
    - Write the hand-written `TaggedValue` union and every member interface exactly as the design's "Tagged values" section gives them, including `WithIds`, `TArrayItem`, `TObjectEntry`, `TIteratorEnd`, `TRef`, `TTableRef`, `TUnsupported` and `TRedacted`.
    - Add `ValueTable`, `EncodeResult`, `EncodeOptions`, `EqualOptions`, `PendingHandle` and `DEPTH_LIMIT = 1000`, plus a `DecodeError` class that carries a JSON Pointer.
    - Add the function signatures of `encode`, `decode`, `equalTagged` and `behaviourIdsOf` from the design, with bodies that throw "not implemented" until later tasks fill them.
    - No `any` in any exported signature.
    - _Requirements: 1.8, 2.1, 2.2, 2.6, 10.1, 10.2, 11.7, 14.1, 14.12_

  - [x] 2.2 Write the TypeBox definition of each Tagged_Value kind in `src/schema-defs.ts`
    - One TypeBox builder per kind, with each child position pointing at the shared definition through `Type.Unsafe<TaggedValue>(Type.Ref("TaggedValue"))`.
    - Add a compile-time check in `test/tagged-types.test.ts` that the `Static` type of each kind's definition equals the matching member of the hand-written union, so `npm run typecheck` fails if they drift.
    - `schema-defs.ts` stays pure data and imports nothing with side effects.
    - _Requirements: 1.3, 2.6, 25.1, 25.3_

  - [x] 2.3 Write the shared value generator in `test/arbitraries.ts`
    - Write `arbitraryValue`, which builds random nested values that mix every Kind.
    - Include the edge cases the design lists: sparse-array holes, null-prototype objects, non-enumerable properties, the keys `__proto__`, `constructor` and `prototype`, lone surrogate halves, null characters, NaN, Infinity, -0, subnormal numbers, large bigints, shared references and cycles.
    - Also export a narrower generator for values built only from Exact_Kinds, for Properties 1 and 15.
    - _Requirements: 27.3, 27.9_

- [x] 3. Implement the tagged codec, kind group by kind group
  - [x] 3.1 Implement the codec walk, primitives and numbers
    - Write `encode` and `decode` as loops over an explicit work stack, with no language recursion, so later kinds plug into the same walk.
    - Encode `undefined`, `null`, booleans, strings, bigints as exact decimal text, and numbers, with NaN, Infinity, -Infinity and -0 stored as the tagged strings the design gives.
    - Payloads must not depend on locale, time zone or platform.
    - Add named examples to `test/tagged-kinds.test.ts`: the largest and smallest finite numbers, a subnormal number, a bigint above 2^64 and a negative bigint, the empty string, a lone surrogate half and a null character.
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 11.4, 27.2_

  - [x] 3.2 Implement arrays with holes and extra properties
    - Record a hole in a sparse array as `{ "hole": true }`, distinct from an `undefined` item.
    - Store own properties other than the index items and `length` in `props`, so the `index`, `input` and `groups` of a RegExp `exec` or `match` result are kept.
    - Add named examples to `test/tagged-kinds.test.ts`, including a real `exec` result with named groups.
    - _Requirements: 4.1, 4.2, 27.2_

  - [x] 3.3 Implement plain objects, dates, regexps and errors
    - Plain objects: own enumerable data properties with string or symbol keys, `proto` as `object` or `null`, the keys `__proto__`, `constructor` and `prototype` as ordinary data properties, and own non-enumerable data properties as entries flagged `enumerable: false` that `decode` recreates as non-enumerable.
    - Dates by time value, with an invalid Date stored as `"invalid"`.
    - RegExps with `source`, `flags` and `lastIndex`, read without changing `lastIndex`.
    - Errors with `name`, `message`, `code`, `cause`, the `errors` list of an AggregateError, other own data fields and an optional `stack`. `decode` returns the Stand_In the design describes: the recorded class when it is a known global, else a plain `Error`, with no live stack.
    - A thrown value that is not an Error encodes by its own Kind, so `throw "text"` and `throw undefined` are kept.
    - Add named examples to `test/tagged-kinds.test.ts`, including a groups object with a `null` prototype and an AggregateError with a `cause`.
    - Add an example test with a RegExp that has the `g` flag: encode it, call `exec`, encode it again, and check that `lastIndex` is 0 in the first Tagged_Value and the new position in the second, and that neither `encode` call changed the RegExp's `lastIndex`. The Soul_Call fields that hold this Instance_State come with the soul format, and task 12.4 checks them in a soul.
    - _Requirements: 4.3, 4.4, 4.5, 4.7, 5.1, 5.2, 5.3, 5.4, 5.8, 13.4, 27.2, 27.11_

  - [x] 3.4 Implement maps, sets and binary data
    - Maps as ordered lists of key and value pairs, and Sets as ordered lists, each item a Tagged_Value.
    - Each Binary with its exact type name (`Buffer`, `ArrayBuffer`, `DataView` or the typed array name) and its exact bytes in base64. Store only the bytes the view covers, so a pooled Buffer does not leak the rest of its pool.
    - Add named examples to `test/tagged-kinds.test.ts`, including a `Float64Array` holding NaN and -0 and a `DataView` with a byte offset.
    - _Requirements: 5.5, 5.6, 5.7, 27.2_

  - [x] 3.5 Implement symbols, functions, promises and iterators
    - Symbols with `kind` (`registered`, `well-known` or `unique`) and `description`. A registered or well-known symbol decodes to the same symbol, and a unique symbol decodes to a new symbol with the same description.
    - Functions as `TFunction` with a Callback_Id, `name` and `length`, never the source. `decode` returns a Stand_In function with the recorded `name` and `length` that throws an error naming the Callback_Id when called.
    - Add `idPrefix`, `callbackIdFor` and `instanceIdFor` to `EncodeOptions`, as the design's "Tagged codec and comparator" section gives them. Type `callbackIdFor` as `(fn: (...args: never[]) => unknown) => string` instead of using `Function`, so the `no-unsafe-function-type` lint rule passes. Without `callbackIdFor`, functions get the Callback_Ids `<idPrefix>cb0`, `<idPrefix>cb1` and so on in first-reach order, and the counter starts again on each `encode` call. With `callbackIdFor`, each function gets the id it returns. An object gets an `instanceId` only when `instanceIdFor` returns a string for it.
    - Promises and iterators encode in the pending or not-finished state, with the promise left unawaited and the iterator left undrained. `encode` returns one `PendingHandle` per pending part.
    - Add `PendingEvent` and `completePending(handle: PendingHandle, event: PendingEvent): void` as the design gives them. `completePending` updates the handle's node in place inside `EncodeResult.value`. A `fulfilled` or `rejected` event sets the promise's `state` and its Settlement_Position `at`. A `yield` event appends one entry to the iterator's `yields`. An `end` event sets the iterator's `end` to `return`, `throw` or `early`, with an optional value and its own `at`. `completePending` throws a named error when the event does not fit the handle's kind, or when the node has already settled or ended.
    - `decode` returns a promise in the recorded state (a rejected one is pre-handled so it raises no `unhandledRejection`, and a pending one stays pending) and an iterator of the same kind, sync or async, that yields the recorded values and ends the recorded way.
    - Every Stand_In from this group re-encodes to a Tagged_Value equal to the first one. One way is a module-level `WeakMap` from each Stand_In to its Tagged_Value, which changes no global state.
    - Add named examples to `test/tagged-kinds.test.ts` for symbols, functions, promises and iterators. Include these id cases:
      - default Callback_Ids with no `idPrefix` and with one, such as `p1#`, and the counter starting again at `cb0` on a second `encode` call
      - Callback_Ids taken from `callbackIdFor`
      - `instanceIdFor` returning an id, which the object carries, and returning `undefined`, which leaves the object with no `instanceId`
    - Include these `completePending` cases:
      - each `PendingEvent` kind: `fulfilled`, `rejected`, `yield`, and `end` with `return`, `throw` and `early`, each checked for its `at`
      - the error for an event that does not fit the handle's kind, such as a `yield` on a promise handle
      - the error for an event on a node that has already settled or ended
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 8.5, 8.6, 8.7, 13.2, 27.2_

  - [x] 3.6 Write the property test for symbols in `test/tagged-props.test.ts`
    - **Property 10: Symbols decode by registration kind**
    - **Validates: Requirements 6.1, 6.2, 6.3**

  - [x] 3.7 Write the property test for promise and iterator Stand_Ins in `test/tagged-props.test.ts`
    - **Property 11: Promise and iterator stand-ins match what was seen**
    - Listen for `unhandledRejection` during the run and fail if it fires.
    - **Validates: Requirements 7.4, 7.5, 7.8, 7.9**

  - [x] 3.8 Implement class instances and getters
    - Encode an instance of a class other than the built-ins as `TClass` with its constructor name and its own data fields.
    - Read own properties through their descriptors, so no getter on the instance or its prototype chain is called.
    - `decode` returns a Stand_In that holds `className` and the decoded own fields, and that re-encodes to an equal Tagged_Value.
    - Add named examples to `test/tagged-kinds.test.ts`, including a parser-style result whose prototype has getters that count their calls.
    - _Requirements: 9.1, 9.2, 9.4, 13.2, 27.2_

  - [x] 3.9 Implement plain-object accessors as Stand_Ins
    - Encode an own accessor property as an entry with `accessor: true` and no value, with the getter left uncalled.
    - `decode` recreates the key as an accessor whose getter throws, so re-encoding sees an accessor again (design, Open point 4).
    - Add a named example to `test/tagged-kinds.test.ts` that encodes, decodes and re-encodes an object with an accessor and checks the two Tagged_Values have the same JSON text.
    - _Requirements: 4.6, 13.2, 27.2_

  - [x] 3.10 Write the property test for getters in `test/tagged-props.test.ts`
    - **Property 8: Getters are never called during encoding**
    - Cover own accessors on plain objects and getters on class instances and their prototype chains.
    - **Validates: Requirements 4.6, 9.2**

  - [x] 3.11 Implement Unsupported_Markers and Redacted_Markers
    - A value with no Kind, such as a `WeakMap`, a `WeakRef` or a boxed primitive, becomes `{ "t": "unsupported", "v": "<type name>" }`.
    - When reading a part of a value throws, that part becomes an Unsupported_Marker and the rest of the value is still encoded.
    - A Proxy becomes an Unsupported_Marker with the payload `Proxy`, and no trap runs. Check for a Proxy before any other read, with `types.isProxy` from `node:util`. The design's dependency list approves this built-in for that check only.
    - A Redacted_Marker decodes to a Stand_In that `encode` turns back into the same Redacted_Marker, byte for byte. The package holds no redaction logic.
    - Add named examples to `test/tagged-kinds.test.ts`, including a Redacted_Marker, a `WeakMap`, a boxed number and an error subclass whose `message` getter throws.
    - _Requirements: 11.1, 11.2, 11.5, 11.7, 11.8, 11.9, 13.5, 27.2_

  - [x] 3.12 Write the property test for Redacted_Markers in `test/tagged-props.test.ts`
    - **Property 6: Redacted marker round trip**
    - **Validates: Requirements 11.7, 11.9, 13.5**

  - [x] 3.13 Write the property test for Proxies and unknown types in `test/tagged-props.test.ts`
    - **Property 13: Proxies and unknown types become unsupported markers without running**
    - Build each Proxy with traps that record every call, and fail if any trap ran.
    - **Validates: Requirements 11.1, 11.2, 11.5**

- [x] 4. Implement shared references and object identity, then the codec-wide properties
  - [x] 4.1 Implement Reference_Ids, Instance_Ids and Callback_Ids
    - Number objects by Reference_Id (`id`) in the order they are first reached. Store a later appearance as `{ "t": "ref", "ref": <id> }`. A circular value encodes without error.
    - `decode` rebuilds the value so the same objects are shared in the same places.
    - Every object Kind can carry an optional `instanceId`, and `TFunction` carries its `callbackId`. Both are non-empty strings. The codec keeps any per-process or per-test-file prefix the recorder puts on them, such as `p1#re0`.
    - Add named examples to `test/tagged-kinds.test.ts`: `[a, a]`, a self-referencing object, and a Map whose key and value are the same object.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 27.2_

  - [x] 4.2 Write the property test for shared and circular structure in `test/tagged-props.test.ts`
    - **Property 9: Shared and circular structure is preserved**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4**

  - [x] 4.3 Write the property test for the exact round trip in `test/tagged-props.test.ts`
    - **Property 1: Exact round trip**
    - Use the Exact_Kinds generator and `util.isDeepStrictEqual` as Deep_Equal.
    - **Validates: Requirements 3.2, 3.3, 3.4, 4.1, 4.4, 4.7, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 13.1**

  - [x] 4.4 Write the property test for JSON survival in `test/tagged-props.test.ts`
    - **Property 2: Tagged value survives JSON**
    - **Validates: Requirements 2.3**

  - [x] 4.5 Write the property test for determinism in `test/tagged-props.test.ts`
    - **Property 3: Encoding is deterministic**
    - Compare the two encodings as JSON text. Use `JSON.stringify` here so this test does not depend on the canonical form, which comes in task 7.
    - **Validates: Requirements 2.4**

  - [x] 4.6 Write the property test for codec idempotence in `test/tagged-props.test.ts`
    - **Property 4: Codec idempotence over tagged values**
    - **Validates: Requirements 13.3**

  - [x] 4.7 Write the property test for input mutation in `test/tagged-props.test.ts`
    - **Property 7: Encode does not mutate its input**
    - Snapshot each value before `encode`, including every RegExp `lastIndex`, and compare after.
    - **Validates: Requirements 13.4**

- [x] 5. Implement the Value_Table, the Depth_Limit and safe decoding
  - [x] 5.1 Implement Value_Table references in the codec
    - `decode(tagged, table)` resolves each `tableRef` through the Value_Table. A key the table lacks throws a `DecodeError` that names the key.
    - Add the threshold of 1,024 bytes of canonical JSON as a module constant in `src/tagged.ts`.
    - This sub-task covers only resolution and the missing-key error. Sub-task 7.3 owns the "stored once" rule (Requirements 10.3 and 10.4): it adds `internLargeValues`, which needs the canonical form from 7.1.
    - _Requirements: 10.1, 10.2, 10.5, 10.6_

  - [x] 5.2 Write the property test for Value_Table references in `test/tagged-props.test.ts`
    - **Property 21: Large values are stored once**
    - This sub-task writes the lookup half. Check that a `tableRef` decodes to the stored value and that a `tableRef` to a missing key throws a `DecodeError` naming the key.
    - Sub-task 7.4 extends this test to the "stored once" half once `internLargeValues` exists.
    - **Validates: Requirements 10.5, 10.6**

  - [x] 5.3 Implement the Depth_Limit
    - `encode` puts an Unsupported_Marker in place of any part nested deeper than `DEPTH_LIMIT`, or `options.depthLimit` when given.
    - Check that `encode` and `decode` finish without a stack overflow on a value nested to the limit and on one nested 100,000 levels deep.
    - _Requirements: 11.3, 11.4_

  - [x] 5.4 Write the property test for the Depth_Limit in `test/tagged-safety.test.ts`
    - **Property 12: Values at or beyond the depth limit are safe**
    - **Validates: Requirements 11.3, 11.4**

  - [x] 5.5 Harden `decode` against untrusted input
    - `decode` checks the shape of every part as it walks. An invalid part throws a `DecodeError` that names its JSON Pointer and what was expected. An unknown Kind throws one that names the Kind and its JSON Pointer. A `ref` to an undefined Reference_Id throws one that names the id.
    - Create own keys with `Object.defineProperty`, so `__proto__`, `constructor` and `prototype` become own data properties and no prototype changes.
    - No `eval`, `new Function` or dynamic import.
    - Add crafted examples to `test/tagged-safety.test.ts`: a `__proto__` key that would pollute `Object.prototype`, a `constructor` key, an unknown Kind deep in a tree, an undefined Reference_Id, and a `t` field that is not a string.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 27.9_

  - [x] 5.6 Write the property test for safe decoding in `test/tagged-safety.test.ts`
    - **Property 14: Decoding is safe against untrusted input**
    - After each run, check that `Object.prototype`, `Array.prototype` and `Function.prototype` are unchanged.
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5**

- [x] 6. Implement the comparator and the later-calls helper
  - [x] 6.1 Implement `equalTagged`
    - Treat NaN as equal to NaN, -0 as different from 0, and a hole as different from `undefined`.
    - Compare errors on name, `message`, `code`, `cause`, the `errors` list and other own data fields, and never on `stack`.
    - Compare functions by Callback_Id and symbols by registration kind and description.
    - Ignore the order of plain object keys. Count the order of Map and Set entries. Count the non-enumerable flag as part of an entry.
    - Count shared structure, so `[a, a]` and `[a, copy of a]` differ. Pair Reference_Ids as the walk meets them, rather than comparing the raw numbers, so a different key order does not change the result.
    - Return false when either side is or contains an Unsupported_Marker or a Redacted_Marker.
    - Resolve `tableRef` through `options.table`, and throw a `DecodeError` naming a missing key.
    - Walk with an explicit work stack.
    - _Requirements: 10.5, 10.6, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 14.11, 14.14, 14.18_

  - [x] 6.2 Write the property test for Stand_In re-encoding in `test/tagged-props.test.ts`
    - **Property 5: Stand-in re-encode equality**
    - It sits here because it needs `equalTagged`.
    - **Validates: Requirements 6.5, 7.5, 9.4, 13.2**

  - [x] 6.3 Write the property test for comparison against Deep_Equal in `test/compare-props.test.ts`
    - **Property 15: Comparison agrees with Deep_Equal**
    - Include pairs that differ only in Map or Set order, only in shared structure and only in a non-enumerable property, and check each compares as different.
    - **Validates: Requirements 14.2, 14.3, 14.4, 14.7, 14.10, 14.11, 14.18**

  - [x] 6.4 Write the property test for symmetry and reflexivity in `test/compare-props.test.ts`
    - **Property 16: Comparison is symmetric and reflexive**
    - **Validates: Requirements 14.9**

  - [x] 6.5 Write the property test for markers in `test/compare-props.test.ts`
    - **Property 17: Markers never compare equal**
    - **Validates: Requirements 14.8**

  - [x] 6.6 Write the property test for error comparison in `test/compare-props.test.ts`
    - **Property 18: Errors compare without the stack**
    - **Validates: Requirements 14.5**

  - [x] 6.7 Implement Behaviour_Ids in `equalTagged`
    - When a part of either side carries an Instance_Id in `options.behaviourIds`, treat it as equal to the part at the same place on the other side when both have the same Kind and both carry an Instance_Id, and skip the content of both.
    - Markers inside a skipped part do not make the result false.
    - Document the Behaviour_Match rule on the `behaviourIds` option: a result compared with Behaviour_Ids counts as matching only when every later Soul_Call that targets one of those Instance_Ids also matches. State in the same comment that the checker replays those calls and decides when to pass Behaviour_Ids.
    - _Requirements: 14.8, 14.12, 14.13, 14.14, 14.16, 14.17_

  - [x] 6.8 Write the property test for Behaviour_Ids in `test/compare-props.test.ts`
    - **Property 19: Behaviour ids skip content**
    - **Validates: Requirements 14.6, 14.13**

  - [x] 6.9 Write the Soul_Document types the helper and the checksum need
    - Write the TypeBox definitions of `SoulEnvironment`, `SoulSource`, `RecorderInfo`, `NotProvableEntry`, `InstanceState`, `SoulCall` and `SoulDocument` in `src/schema-defs.ts`, matching the design's "Soul document and soul calls" section, with Tagged_Value positions pointing at the shared definition.
    - Export the `Static` types from `src/soul.ts`, so the soul type and its schema come from one definition.
    - The Format_Validator rules for souls and the committed `soul.schema.json` come in tasks 11 and 12, not here.
    - Add `arbitrarySoul` to `test/arbitraries.ts`. It builds souls with `call`, `construct`, `method`, `get`, `set` and `callback` Soul_Calls, Instance_Ids that later calls target, and a Value_Table.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.10, 16.1, 16.2, 16.3, 16.4, 16.5, 16.9, 16.11, 25.3_

  - [x] 6.10 Implement `behaviourIdsOf`
    - Given a Soul_Document and a Call_Position, return the Instance_Ids that the result of that Soul_Call carries and that a Soul_Call with a later Call_Position targets.
    - Resolve `tableRef` parts of the result through the soul's Value_Table.
    - _Requirements: 14.15_

  - [x] 6.11 Write the property test for `behaviourIdsOf` in `test/compare-props.test.ts`
    - **Property 20: Behaviour ids helper is exact**
    - **Validates: Requirements 14.15**

  - [x] 6.12 Write the comparator example tests in `test/compare.test.ts`
    - A regex factory result where the fixed RegExp has a different `source` from the old one, both carrying the same Instance_Id. `equalTagged` returns false without Behaviour_Ids and true with that Instance_Id in the Behaviour_Ids. A soul whose later `method` call targets that Instance_Id makes `behaviourIdsOf` return it.
    - A soul that joins records from two processes, with Instance_Ids and Callback_Ids prefixed `p1#` and `p2#`. Check that `behaviourIdsOf` returns only the ids of the call asked about, that two functions with `p1#cb0` and `p2#cb0` compare as different, and that every id in the soul is distinct. The Format_Validator half of this test is in task 12.4.
    - A pair of Tagged_Values that each hold the same Redacted_Marker, for which `equalTagged` returns false.
    - _Requirements: 8.6, 8.7, 14.6, 14.8, 14.13, 14.15, 16.13, 27.12, 27.13, 27.15_

- [x] 7. Implement the canonical form and the soul checksum
  - [x] 7.1 Implement `canonicalJson` in `src/checksum.ts`
    - Write the RFC 8785 canonical JSON of any JSON value: object keys sorted by UTF-16 code units, no whitespace, and numbers and strings written as JavaScript's `JSON.stringify` writes them.
    - Build the text with an explicit work stack, so a value nested 3,000 JSON levels deep, which is a Tagged_Value at the Depth_Limit, finishes without a stack overflow.
    - Add example tests in `test/checksum.test.ts`: key order, nested arrays, `1e21`, `5e-324`, a lone surrogate half, and the deep value.
    - _Requirements: 1.9, 11.4, 17.1_

  - [x] 7.2 Implement `soulChecksum` and `verifyChecksum`
    - `soulChecksum` removes the `checksum` field, keeps the Value_Table, takes the canonical JSON and returns the lower-case hex sha256, 64 characters long.
    - Use only `createHash` from `node:crypto`.
    - `verifyChecksum` returns true when the stored `checksum` equals `soulChecksum`, and false otherwise.
    - _Requirements: 1.5, 17.1, 17.2, 17.3, 17.7_

  - [x] 7.3 Implement `internLargeValues` in `src/soul.ts`
    - Write `internLargeValues(soul: SoulDocument): SoulDocument` as the design's "Reference ids, instance ids and the value table" section gives it. It is pure: it leaves its input unchanged and returns a new soul.
    - Walk every Tagged_Value in the calls: arguments, results, thrown values and Instance_State. Each Tagged_Value whose canonical JSON (`canonicalJson` from 7.1) is 1,024 bytes or more moves into the Value_Table under the lower-case hex sha256 of that canonical JSON, and a `tableRef` to that key takes its place. Use the threshold constant from 5.1. Keep the entries already in the table.
    - Work innermost first. Intern the children of a node before measuring the node, so the node is measured with its large children already replaced by `tableRef`s. If the node is still 1,024 bytes or more, intern it too.
    - Walk with an explicit work stack, so a soul with a value at the Depth_Limit finishes without a stack overflow.
    - `internLargeValues` does not set `checksum`. The checksum is computed after interning, with `soulChecksum` on the interned soul, so it covers the Value_Table (Requirement 17.3).
    - Running it twice gives the same JSON: `internLargeValues` on its own output returns a soul with the same canonical JSON.
    - _Requirements: 10.1, 10.3, 10.4, 17.1, 17.3_

  - [x] 7.4 Extend the Property 21 test to the "stored once" half in `test/tagged-props.test.ts`
    - **Property 21: Large values are stored once**
    - Extend the test from 5.2 rather than writing a second one. Keep its lookup checks, so the missing-key `DecodeError` still holds.
    - For each generated soul from `arbitrarySoul`, check that the input is unchanged after `internLargeValues`.
    - Check that each Tagged_Value at or above the threshold, measured after its own large children are interned, appears once in the serialised result: as one Value_Table entry under its sha256 key, with a `tableRef` to that key at every place it was.
    - Check that resolving every `tableRef` through the Value_Table gives back the original calls.
    - **Validates: Requirements 10.3, 10.4**

  - [x] 7.5 Write the "stored once" example test in `test/soul.test.ts`
    - Build a soul with 1,000 Soul_Calls that each hold the same 10 KB string. After `internLargeValues`, check that the serialised soul contains the string once.
    - Check that `soulChecksum` on the interned soul differs from `soulChecksum` on the soul before interning, since the checksum covers the Value_Table.
    - _Requirements: 10.4, 17.3_

  - [x] 7.6 Write the property test for checksum stability in `test/checksum.test.ts`
    - **Property 22: Checksum is stable under re-serialisation**
    - Write each soul as JSON with shuffled key order, random whitespace between tokens and `\r\n` or `\n` line endings, parse it again and compare checksums.
    - **Validates: Requirements 17.1, 17.2, 17.3, 17.4**

  - [x] 7.7 Write the property test for checksum sensitivity in `test/checksum.test.ts`
    - **Property 23: Checksum is sensitive to any change**
    - Make one change at a time to a Soul_Call, the environment, the package, the version, the integrity hash or the Recorder_Info, and check the checksum changes. Check `verifyChecksum` is true exactly when the stored checksum matches.
    - **Validates: Requirements 17.5, 17.7**

  - [x] 7.8 Write the pinned checksum test in `test/checksum.test.ts`
    - Commit one fixed soul at `packages/core/test/fixtures/pinned-soul.json`. It holds a Value_Table entry, a tagged NaN, a lone surrogate half and keys whose order differs from sorted order.
    - Pin its checksum as a hex literal in the test. Compute the value once when the test is first written. After that, never change the fixture or the value to make the test pass.
    - Add a test that the same soul written with `\r\n` line endings gives the same checksum.
    - CI runs this on Ubuntu with Node 22 and Node 24. Run it by hand on Windows and macOS until those join CI.
    - _Requirements: 1.9, 17.4, 17.6, 27.7_

- [x] 8. Checkpoint: run the root checks
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root, and fix what fails.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 27.1_

- [x] 9. Implement the afterlife names and paths
  - [x] 9.1 Implement the name check and the S and R name mapping in `src/afterlife.ts`
    - Write the npm name check by hand from the rules of `validate-npm-package-name@8.0.0` that the design lists, for an existing name: at most 214 characters, URL-safe, no leading `.`, `-` or `_`, a scoped name in the form `@scope/name`, and legacy capitals allowed. Add no dependency for it.
    - Write the escape `E`, the path segment `S` and the revival token `R` exactly as the design's "Afterlife path and name mapping" section gives them, including the rule that escapes the first character of a device word.
    - Write `revivalName`, `originalFromRevivalName` and `originalFromSegment`. Each decoder throws for a string that no valid name maps to.
    - Export `PROJECT_ID_PATTERN` with the exact text from the design. Task 10.2 reuses it in the Proof_Report definition.
    - Add an `InvalidNameError` class. Its message names the input and the rule it broke, for an invalid package name and for an invalid project id.
    - Pure string code: no `node:path`, no file system.
    - _Requirements: 23.6, 23.7, 23.8, 24.1, 24.2, 24.3, 24.4, 24.5_

  - [x] 9.2 Implement the path functions in `src/afterlife.ts`
    - Write `revivalDir`, `revivalSourceDir`, `revivalSpecPath`, `revivalProofReportPath`, `revivalHistoryPath`, `soulPath`, `catalogueIndexPath`, `catalogueEntryPath` and `npmCachePath` with the signatures in the design.
    - Use the paths the design fixes: `revivals/<segment>/`, `souls/<segment>/<project-id>.json`, `catalogue/index.json` and `cache/npm/<segment>.json`, where `<segment>` is `S(name)`.
    - The design does not fix the other paths. Use `revivals/<segment>/source/`, `revivals/<segment>/spec/`, `revivals/<segment>/proof/<version>.json`, `revivals/<segment>/history.json` and `catalogue/entries/<segment>.json`. The catalogue entries sit in their own folder because a package named `index` would otherwise get the path `catalogue/index.json`.
    - `revivalProofReportPath` throws an `InvalidNameError` for a version that is not a valid semver version or that holds an upper-case letter, so two versions never share a file on a file system that ignores case.
    - `soulPath` checks the project id against `PROJECT_ID_PATTERN` and throws an `InvalidNameError` that names the input.
    - Build every path with `/`, on every OS.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.7, 23.8_

  - [x] 9.3 Write the name generator in `test/arbitraries.ts`
    - Add `arbitraryNpmName`, which draws unscoped names, scoped names, legacy names with capitals, names with `.`, `_` and `~`, device words such as `con`, `nul`, `com1` and `lpt9` with and without an extension, pairs that differ only in case, and names at the 214-character limit.
    - Add `arbitraryInvalidNpmName` and `arbitraryInvalidProjectId` for Property 26: empty strings, a leading `.`, `-` or `_`, spaces, a bare `@scope`, 215 characters, and project ids with `/`, `\`, `..`, upper case, a device word or 129 characters.
    - _Requirements: 27.8_

  - [x] 9.4 Write the property test for injective names in `test/afterlife-props.test.ts`
    - **Property 24: Name mapping is injective and safe**
    - Compare segments after lower-casing both. Check every segment and revival name uses only `a`-`z`, `0`-`9`, `-` and `_`, is not a device word, and that each revival name passes the npm name check from 9.1 in lower case.
    - The generator stays as it is. For each name the test checks one of two cases: either every function throws `NameTooLongError` and the mapped length, computed in the test from the escape rule, is over the limit (214 for the revival name, 250 for the segment), or the full property holds. The pair test skips a pair only when one side throws `NameTooLongError`.
    - **Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.6**

  - [x] 9.5 Write the property test for the name round trip in `test/afterlife-props.test.ts`
    - **Property 25: Name mapping round trips**
    - The generator stays as it is. For each name the test checks one of two cases: either both decoders throw `NameTooLongError` and the mapped length, computed in the test from the escape rule, is over the limit, or the name round trips.
    - **Validates: Requirements 24.5**

  - [x] 9.6 Write the property test for invalid path inputs in `test/afterlife-props.test.ts`
    - **Property 26: Invalid inputs to path functions throw**
    - Check each error is an `InvalidNameError` whose message holds the input.
    - **Validates: Requirements 23.7, 23.8**

  - [x] 9.7 Write the afterlife example tests in `test/afterlife.test.ts`
    - Unscoped: `express` maps to the segment `express` and the revival name `@lich-afterlife/express`.
    - Scoped: `@babel/core` maps to the segment `_0040babel_002fcore` and the revival name `@lich-afterlife/0_0040babel_002fcore`, and both decode back to `@babel/core`.
    - Capitals: `JSONStream` and `jsonstream` get segments that differ after lower-casing.
    - Windows device names: `con`, `nul`, `com1`, `lpt1` and `con.json` each get a segment that is not a device word, with or without the `.json` that `soulPath` and `npmCachePath` add.
    - Every path function returns the exact path from 9.2 and uses `/` as the separator. A package named `index` does not get the path `catalogue/index.json`.
    - Invalid names and project ids throw an `InvalidNameError` that names the input.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 24.1, 24.2, 27.8_

- [x] 10. Write the remaining format types and their definitions
  - [x] 10.1 Write the Format_Version constants in `src/versions.ts`
    - Write the five constants exactly as the design gives them, each set to `1`.
    - Use `SOUL_FORMAT_VERSION` for the `formatVersion` literal of the Soul_Document definition from 6.9, and the other constants in the definitions of 10.2 to 10.4.
    - _Requirements: 26.1, 26.3_

  - [x] 10.2 Write the Proof_Report definitions and types
    - Write the TypeBox definitions in `src/schema-defs.ts` and export the `Static` types from `src/report.ts`, matching the design's "Proof report" section: `SafetyCheck` with its seven names, `TimedInput` with `input`, `oldMs`, `newMs`, `oldGrowth` and `growth`, the `SlowCase` alias, `AdvisoryResult` with `slowInput`, `timingTolerance`, `attackTimings` and `slowCases`, `NodeCompatResult`, `SoulUsage` with the optional `projectId`, `FailureEntry`, `MutationResult`, `FixCandidate`, the seed, the diff, `specRef`, `aiCredits`, the times, `stepMs`, `notProvable` and the verdict.
    - Use the design's `TimedInputDef`, `AdvisoryResultDef` and `SoulUsageDef` as written. `SoulUsageDef` takes `PROJECT_ID_PATTERN` from `src/afterlife.ts`.
    - Every count is a non-negative integer, every duration and `aiCredits` a non-negative number, and the mutation score keeps both integers.
    - The cross-field rules, such as "required on a slow-input advisory" and the finite check, belong to the Format_Validator in 12.5, not the schema.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.16, 18.18, 19.1, 19.2, 19.3, 19.4, 25.3_

  - [x] 10.3 Write the Scan_Result definitions and types
    - Write the TypeBox definitions in `src/schema-defs.ts` and export the `Static` types from `src/scan.ts`, matching the design's "Scan result" section: `DataSourceStatus`, `Advisory` with `fixed` as a version or `"none"`, `DeprecatedVersion` per installed version, each `DeadReason` kind with its evidence (including `stale` with `lastRelease` and an optional `lastCommit`), `Heartbeat`, `Forecast` with a probability from 0 to 1, `DeadEntry`, `NotCheckedEntry` and `ScanResult`.
    - Export a constant `REASON_KINDS_BY_SOURCE` that holds the design's mapping from each Data_Source to the Dead_Reason kinds that depend on it: `advisories` to `advisory`, `npm` to `deprecated` and `stale`, `repo-host` to `archived` and `stale`, and `replacements` to `replaceable`. `node-incompatible` depends on no source.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.9, 21.10, 21.11, 21.12, 21.13, 21.14, 21.15, 21.16, 21.17, 25.3_

  - [x] 10.4 Write the Catalogue_Entry and Catalogue_Index definitions and types
    - Write the TypeBox definitions in `src/schema-defs.ts` and export the `Static` types from a new `src/catalogue.ts`, matching the design's "Catalogue" section: `RevivalVersion`, `CatalogueEntry`, `CatalogueSummary` and `CatalogueIndex`.
    - `CatalogueEntry` reuses the `DeadReason` definition from 10.3. It holds `passingProjects` as a count and no alive threshold.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 25.3_

  - [x] 10.5 Write the format generators in `test/arbitraries.ts`
    - Add `arbitraryProofReport`. It draws reports that keep every Format_Validator rule and reports that break exactly one, so Property 27 tests both directions. It draws tolerances of at least 1, with a fixed share at exactly 1, Slow_Cases with a fixed share where `newMs` equals `oldMs * timingTolerance` as JavaScript computes it, `oldGrowth` independent of `growth` and including `exponential`, soul entries with and without a `projectId`, and each of the three fix kinds.
    - Add `arbitraryScanResult`, with Dead_Entries that hold one or more reasons, some with a lone `replaceable` reason, Data_Sources that did not answer, and Not_Checked_Entries.
    - Add `arbitraryCatalogueEntry` and `arbitraryCatalogueIndex`.
    - _Requirements: 27.3, 27.6_

- [x] 11. Generate the schema files and guard them against drift
  - [x] 11.1 Write the five root schema definitions in `src/schema-defs.ts`
    - Export one root definition each for the Soul_Document, the Proof_Report, the Scan_Result, the Catalogue_Entry and the Catalogue_Index.
    - Give each an `$id` and `$schema` set to `https://json-schema.org/draft/2020-12/schema`, passed as TypeBox options.
    - In the soul and Proof_Report schemas, define `TaggedValue` once under `$defs`, as the union of every kind from 2.2, including `redacted`. Use `Type.Unsafe` with an `if`/`then` on `t` where the union needs it, as the design describes. Check that every `Type.Ref("TaggedValue")` resolves inside its own file.
    - `formatVersion` in each root is the literal from the matching constant in `src/versions.ts`.
    - _Requirements: 11.7, 25.1, 25.2, 25.3, 26.1_

  - [x] 11.2 Write the schema generator and commit the schema files
    - Write `packages/core/scripts/gen-schema.ts`. It turns each root definition into JSON and writes `soul.schema.json`, `proof-report.schema.json`, `scan-result.schema.json`, `catalogue-entry.schema.json` and `catalogue-index.schema.json` to `packages/core/schema/`, with two-space indentation, `\n` line endings and a final newline.
    - Add `scripts` to the `include` of `packages/core/tsconfig.json`, so typecheck and lint cover it. Leave `tsconfig.build.json` unchanged, so the script never ships.
    - Add a `gen-schema` script to `packages/core/package.json` that runs the generator. Pick a way to run it that works with the repo's `nodenext` imports, for example Node type stripping over the built `dist/` output, and add no new dev dependency.
    - Add the five `exports` entries for the schema files exactly as the design gives them.
    - Run the generator and commit the five files.
    - _Requirements: 1.7, 15.8, 25.1, 25.2, 25.6_

  - [x] 11.3 Write the schema drift test in `test/schema-drift.test.ts`
    - For each of the five files, derive the JSON Schema from its root definition the same way the generator does, and check it is deep-equal to the committed file. A failure names the file.
    - Check each file has an `$id` and names draft 2020-12 in `$schema`, and that the soul and Proof_Report files define `TaggedValue` once with every Kind, including `redacted`.
    - Check each `@lich/core/schema/<name>` export resolves to its committed file.
    - _Requirements: 1.7, 25.1, 25.2, 25.6_

- [x] 12. Implement the Format_Validator
  - [x] 12.1 Implement the validator walk in `src/validate.ts`
    - Write `FormatError`, `ValidationResult` and the five functions `validateSoul`, `validateProofReport`, `validateScanResult`, `validateCatalogueEntry` and `validateCatalogueIndex` with the signatures in the design.
    - Check the shape with an iterative walk over an explicit work stack, with no language recursion and no TypeBox `Check`. One way is a small iterative interpreter for the JSON Schema keywords the definitions in `src/schema-defs.ts` use, so the shape check reads the same definitions as the schema files.
    - Check `formatVersion` first. An unsupported version gives one error that names the version found and the versions supported.
    - Return every error found, each with a JSON Pointer and a message that names the rule broken. A valid document gives `{ valid: true, errors: [] }`.
    - Never throw, including on a document nested 100,000 levels deep and on an in-memory object with a cycle, which gives an error rather than a loop.
    - _Requirements: 11.4, 25.4, 25.5, 26.2_

  - [x] 12.2 Add the soul rules to `validateSoul`
    - The `integrity` field is present and in Subresource Integrity form. A missing one gives a message that names the field.
    - A `ci` source holds `repo` as `owner/name`, `commit` as 40 lower-case hex characters, and `runId`.
    - Each Not_Provable_Entry holds exactly one of an export path or a Call_Position, and the Call_Position is inside the `calls` list.
    - A `call` or `construct` holds `exportPath`. A `method` or `set` holds `instanceId`, `member` and `seq`. A `get` holds either `exportPath` or `instanceId`, `member` and `seq`. A `callback` holds `callbackId`. The soul format has no other `this` field.
    - The `seq` values on one Instance_Id run 0, 1, 2 and so on in call order.
    - No call holds both `result` and `thrown`. A call with neither has a Not_Provable_Entry with reason `unfinished-call` at its Call_Position.
    - A call that holds an Unsupported_Marker anywhere in its arguments, result, thrown value or Instance_State, with `tableRef`s resolved, has a Not_Provable_Entry at its Call_Position with reason `unsupported`, `depth-limit`, `read-threw` or `proxy`. A call that holds a Redacted_Marker has one with reason `redacted`.
    - Every `tableRef` key, including those inside Value_Table entries, exists in the Value_Table.
    - `duringCall` names an earlier Call_Position. Every Settlement_Position is at most the length of the `calls` list.
    - A `method` call whose Instance_Id names a RegExp with the `g` or `y` flag in an earlier result holds `stateBefore` and `stateAfter`, each with `lastIndex`.
    - Every Instance_Id and Callback_Id is a non-empty string. One Instance_Id never names objects of two different Kinds, and one Callback_Id never names functions with a different `name` or `length`. This is the uniqueness check a validator can make, because the same object can appear in more than one call.
    - _Requirements: 8.6, 8.7, 10.6, 11.6, 11.10, 15.1, 15.4, 15.7, 15.9, 16.2, 16.3, 16.5, 16.6, 16.7, 16.8, 16.9, 16.11, 16.12, 16.13_

  - [x] 12.3 Write the property test for not-provable calls in `test/validate-props.test.ts`
    - **Property 28: Unsupported or redacted calls are marked not provable**
    - Build on `arbitrarySoul`: add Unsupported_Markers and Redacted_Markers to random calls, with and without a matching Not_Provable_Entry, and check the validator accepts the soul only when every such call has one.
    - **Validates: Requirements 11.6, 11.10**

  - [x] 12.4 Write the soul example tests in `test/validate-soul.test.ts`
    - A valid soul is accepted. A soul with no `integrity` is rejected with a message that names `/integrity`. A soul with `formatVersion` 2 is rejected with a message that names 2 and the supported version 1. An argument with a `t` that is not a string is rejected with the pointer `/calls/0/args/0/t`.
    - A RegExp with the `g` flag: call 0 returns it with an Instance_Id, then `method` calls of `exec` and `test` on it each hold `stateBefore` and `stateAfter` with `lastIndex`. Build the Tagged_Values with `encode` on a real RegExp. The soul is accepted, and the same soul with `stateAfter` removed from the `exec` call is rejected with a message that names the call.
    - Two processes: a soul that joins records with Instance_Ids and Callback_Ids prefixed `p1#` and `p2#` is accepted, and every id in it is distinct. A soul where `p1#re0` names a RegExp in one call and a plain object in another is rejected.
    - A Redacted_Marker in an argument, with a Not_Provable_Entry of reason `redacted`, is accepted by `validateSoul`. The same soul without the entry is rejected.
    - A `callback` call with `duringCall`, an unfinished call with and without its Not_Provable_Entry, a `tableRef` to a missing key, and a `ci` source with no `commit`, each accepted or rejected as 12.2 sets.
    - A soul with an argument nested to `DEPTH_LIMIT` validates without a stack overflow.
    - _Requirements: 8.6, 8.7, 11.4, 11.6, 11.10, 15.4, 15.9, 16.6, 16.9, 16.12, 25.4, 25.5, 26.2, 27.6, 27.11, 27.13, 27.15_

  - [x] 12.5 Add the Proof_Report rules to `validateProofReport`
    - Add every rule in the design's list under "Format validator", with messages that name what the requirement asks for:
      - a matched count larger than its run or replayed count, for each soul entry, the totals, each advisory, `nodeCompat` and the mutation counts, naming both fields (20.1)
      - the verdict `pass` with a failure entry, a safety check with status `fail` or `not run`, an advisory with status `fail`, a set `weakProof` flag, or recorded calls replayed and matched that differ (20.2 to 20.5)
      - the verdict `pass`, or an advisory with status `pass`, with an attack input or Slow_Case whose `growth` is `exponential`, naming the advisory and the input; `oldGrowth` is never read for this rule (20.6)
      - an advisory with status `pass` and a Slow_Case for which `newMs <= oldMs * timingTolerance` is false, naming the advisory and the input (20.7)
      - a seed whose lower-case hex sha256 differs from the commitment, naming both fields (20.8)
      - a safety check with status `not applicable` and an empty detail, naming the check (20.9)
      - a slow-input advisory with no `timingTolerance`, or one that is not a finite number or is below 1, naming the advisory and the field (20.10)
      - a soul entry whose `projectId` does not match `PROJECT_ID_PATTERN` (18.2)
    - An advisory is a slow-input advisory when `slowInput` is true or it holds `attackTimings` or `slowCases`.
    - Evaluate the timing rule exactly as `newMs <= oldMs * timingTolerance` in JavaScript, with no epsilon, no rounding and no division. Check `Number.isFinite(timingTolerance)`, because `JSON.parse` turns `1e400` into `Infinity`.
    - Hash the seed through a sha256 helper exported from `src/checksum.ts`, so `node:crypto` stays in that one file.
    - _Requirements: 18.2, 18.17, 18.18, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.10_

  - [x] 12.6 Write the property test for Proof_Report consistency in `test/validate-props.test.ts`
    - **Property 27: A pass verdict implies a consistent report**
    - Use `arbitraryProofReport`. For each accepted report, check every statement in the property holds. For each report that breaks one rule, check it is rejected. Check that changing only `oldGrowth` never changes the result.
    - **Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.10**

  - [x] 12.7 Write the Proof_Report example tests in `test/validate-report.test.ts`
    - Valid reports with verdict `pass` for each fix kind are accepted: `revive` with a revival name and version, `replace` with a package name and version, and `remove` with no package.
    - Each rule in 12.5 has one report that breaks it and is rejected with the message that rule sets.
    - Growth: a report with verdict `pass` and an attack input whose new-version `growth` is `exponential` is rejected with the Requirement 20.6 message, naming the advisory and the input. A report that differs only in `oldGrowth: "exponential"` and `growth: "none"` is accepted. A report with verdict `fail` and an advisory with status `fail` that holds an exponential case is accepted.
    - Tolerance: slow-input advisories with `timingTolerance` missing, `0.5`, and `Infinity` are each rejected with a message that names the advisory and the `timingTolerance` field. Build the `Infinity` case twice, once in memory and once by parsing JSON text that holds `1e400`.
    - Boundary: a report with verdict `pass` and a Slow_Case with `oldMs: 100`, `timingTolerance: 1.5` and `newMs: 150` is accepted. The same report with `newMs: 150.001` is rejected with the Requirement 20.7 message. A tolerance of exactly 1 with `newMs` equal to `oldMs` is accepted.
    - Project ids: a soul entry with `projectId: "acme-shop"` and one with no `projectId` are both accepted. One with `projectId: "Acme/Shop"` is rejected with a JSON Pointer to that field.
    - _Requirements: 18.2, 18.15, 18.16, 18.17, 18.18, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.10, 25.4, 25.5, 27.6, 27.14_

  - [x] 12.8 Add the Scan_Result rules to `validateScanResult`
    - A Dead_Entry whose only Dead_Reason is `replaceable` is rejected with a message that names the entry (21.18).
    - An indirect Dead_Entry holds a dependency `path` (21.4).
    - `pulse` is a finite number (21.7).
    - The result holds exactly one Data_Source_Status for each Data_Source (21.14).
    - Using `REASON_KINDS_BY_SOURCE`: when a Data_Source did not answer, no Dead_Reason holds evidence from it, so an `advisory` reason needs `advisories`, `deprecated` and `stale` need `npm`, `archived` and a `stale` `lastCommit` need `repo-host`, and `replaceable` needs `replacements` (21.15, 21.17).
    - Each Not_Checked_Entry names only Dead_Reason kinds that depend on its Data_Source (21.16).
    - _Requirements: 21.4, 21.5, 21.7, 21.14, 21.15, 21.16, 21.17, 21.18_

  - [x] 12.9 Write the property test for a lone `replaceable` reason in `test/validate-props.test.ts`
    - **Property 29: A lone replaceable reason is rejected**
    - **Validates: Requirements 21.5, 21.18**

  - [x] 12.10 Write the Scan_Result example tests in `test/validate-scan.test.ts`
    - A valid result is accepted. It holds an advisory with a CVE alias and `fixed: "none"`, a deprecated reason with one entry per deprecated version, a `stale` reason with and without `lastCommit`, all four Data_Source_Statuses, one source that did not answer and a Not_Checked_Entry for it.
    - Broken results are each rejected with a clear message: a lone `replaceable` reason naming `/dead/0`, an indirect entry with no path, a missing Data_Source_Status, an `advisory` reason while `advisories` did not answer, a `pulse` parsed from `1e400`, and a Forecast probability of 1.5.
    - _Requirements: 21.1, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.11, 21.12, 21.13, 21.14, 21.15, 21.16, 21.17, 21.18, 25.4, 25.5, 27.6_

  - [x] 12.11 Write the catalogue example tests in `test/validate-catalogue.test.ts`
    - A valid Catalogue_Entry and a valid Catalogue_Index are accepted.
    - Broken documents are each rejected with a JSON Pointer and a message: an entry with no `revival`, an entry with `passingProjects: -1`, a summary with no `entry` path, and a `formatVersion` of 2 naming 2 and the supported version 1.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.6, 22.7, 25.4, 25.5, 26.2, 27.6_

  - [x] 12.12 Write the property test for schema and validator agreement in `test/schema-agree.test.ts`
    - **Property 30: Schema and validator agree**
    - Compare the Format_Validator with `Check` from `typebox/schema` run on the committed files in `schema/`. Use TypeBox only in this test.
    - Build the corpus from the generators, keeping Tagged_Values shallow (at most 10 levels) so TypeBox's recursive `Check` is safe. Use documents that keep every cross-field rule from 12.2, 12.5 and 12.8, plus single-field shape changes of them: a dropped required field, a wrong type, a broken pattern, a negative count and an unknown Kind. Any difference then comes from the shape check.
    - **Validates: Requirements 25.3, 25.4, 25.5**

- [x] 13. Export the Public_API and check the package boundary
  - [x] 13.1 Re-export the Public_API from `src/index.ts`
    - Replace `export {};` with re-exports of every function, constant, error class and type the design lists from `src/tagged.ts`, `src/soul.ts`, `src/report.ts`, `src/scan.ts`, `src/catalogue.ts`, `src/afterlife.ts`, `src/checksum.ts`, `src/validate.ts` and `src/versions.ts`. Export types with `export type`. Do not export `src/schema-defs.ts`.
    - Replace the placeholder test in `test/index.test.ts`, which checks that there are no exports and would fail now. The new test lists each runtime export the design names and checks it is present with the expected type.
    - Add a file under `test/` that imports every public type from `../src/index.js` with `import type`, so `npm run typecheck` shows that a type-only import reaches each one.
    - No `any` in any exported signature.
    - _Requirements: 1.6, 1.8, 1.10, 2.6, 14.1, 14.15, 17.7, 26.3_

  - [x] 13.2 Write the package boundary tests in `test/boundary.test.ts`
    - Walk every static import from `src/index.ts` through the `src` files and through the installed files of the runtime dependencies they reach. Fail on `node:fs`, `node:net`, `node:http`, `node:https`, `node:child_process` or `node:worker_threads`, with or without the `node:` prefix.
    - Check that `node:crypto` is imported only in `src/checksum.ts` and only for `createHash`, and that `node:util` is imported only in `src/tagged.ts` and only for `types.isProxy`.
    - Check that no `src` file holds `eval`, `new Function`, a dynamic `import(` or `typebox/compile`.
    - Check that `packages/core/package.json` has `typebox` as its only runtime dependency and no `@lich/` dependency.
    - Snapshot the keys of `globalThis`, the own names of `Object.prototype` and `process.env`, then import `../src/index.js` with a dynamic import, and check all three are unchanged.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 12.1, 27.10_

- [x] 14. Capture the Real_Value_Fixtures and round-trip them
  - [x] 14.1 Write and run the capture script in `fixtures/capture/`
    - Create `fixtures/capture/package.json` (private, ESM) with exact versions of `url-regex@5.0.0`, `useragent@2.3.0`, `is_js@0.9.0`, `joi@18.3.2` and `async@3.2.6`, and its own `package-lock.json`. Do not add the folder to the root workspaces, so `@lich/core` and the root lockfile gain no dependency.
    - Write `fixtures/capture/capture.ts`. It imports `@lich/core` from the built output, so run `npm run build` first. A header comment gives the commands that install and run it.
    - Capture values from each package:
      - url-regex: the RegExps it returns and `exec` and `match` results on short inputs only, under 40 characters, because longer inputs can hang
      - useragent: parse results for a few user-agent strings, which are class instances with getters
      - is_js: boolean results of several checks on a few inputs
      - joi: a chained schema builder and the result of a passing and a failing `validate`
      - async: values from a callback API and a promise API, including the functions passed in
    - Encode each value with `encode` and an `idPrefix` such as `fx#`. Settle each pending promise and iterator with `completePending` as it completes.
    - Remove every `stack` field before writing, so no local file path goes into a committed file. The `stack` is optional and never compared.
    - Write one file per package to `packages/core/test/fixtures/real/<package>@<version>.json`, holding the package name, its version, the Node version used and the labelled Tagged_Values, with two-space indentation and `\n` line endings.
    - Add `"fixtures/capture/"` to the `globalIgnores` list in the root `eslint.config.js`. The root `npm run lint` runs `eslint .` with type-checked rules, and CI runs lint before the build and never installs the capture folder's own packages. So in CI the imports of `url-regex`, `useragent`, `is_js`, `joi`, `async` and the built `@lich/core` would not resolve, every value from them would be `any`, and the `no-unsafe-*` rules would fail the job, even though lint passes where the folder is installed. Nothing in CI needs the script, because the tests read the committed JSON files under `packages/core/test/fixtures/real/`.
    - Make sure `npm run typecheck` and `npm run lint` still pass. The root typecheck does not reference `fixtures/`, and lint now ignores the folder, so the script needs no tsconfig for the root checks.
    - _Requirements: 27.4, 27.5_

  - [x] 14.2 Write the round-trip tests over the fixtures in `test/real-values.test.ts`
    - Check there are five fixture files, one per package kind, each naming its package and the exact version from `fixtures/capture/package.json`.
    - For every Tagged_Value `t` in every fixture, check `encode(decode(t)).value` has the same JSON text as `t`.
    - For every `t` with no Unsupported_Marker or Redacted_Marker, check `equalTagged(encode(decode(t)).value, t)` is true.
    - Check the url-regex fixture holds a RegExp with an Instance_Id, the useragent fixture a class instance, and the async fixture a function and a settled promise.
    - _Requirements: 13.2, 13.3, 27.4, 27.5_

- [x] 15. Checkpoint: run the root checks for part 2
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root, and fix what fails.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 27.1_

- [x] 16. Finish the spec
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root, and fix what fails.
  - Read the full diff of `p2/core-contracts` against `origin/main` and remove anything no task needed.
  - Confirm that `packages/core/src` uses no file system, network, process or thread module, and that its only built-in uses are `createHash` from `node:crypto` in `src/checksum.ts` and `types.isProxy` from `node:util` in `src/tagged.ts`. The test from 13.2 must pass.
  - Tick every task in this file.
  - _Requirements: 1.1, 1.2, 1.4, 1.5, 12.1, 27.1_

- [x] 17. Apply the PR #3 review
  - [x] 17.1 Reproduce and fix the five Node 24 property-test failures
    - Run the core tests on Node 24 and reproduce the five failures: in `test/tagged-props.test.ts`, "Property 1: exact round trip" and "a tableRef decodes to the value stored under its key"; in `test/compare-props.test.ts`, the three Property 15 tests. Keep the seed and the shortest counterexample of each.
    - Find the cause in one of: the arbitraries in `test/arbitraries.ts`, a copy helper (`copyValue`, `stored`, `structuredClone`), the oracle `isDeepStrictEqual`, or the codec. State the cause and how it was confirmed.
    - Fix the cause. Do not lower `numRuns`, narrow a generator to skip the failing input, or loosen an assertion.
    - Check the five tests pass on Node 22 and Node 24.
    - _Requirements: 1.15, 13.1, 10.5, 14.2, 27.3_

  - [x] 17.2 Make the Core_Package browser-safe
    - Add `src/sha256.ts` with `sha256Hex(text: string): string`, a plain TypeScript FIPS 180-4 sha256 over `new TextEncoder().encode(text)`. Move `checksum.ts` and `soul.ts` to it and remove `node:crypto` from `src/`.
    - Write the property test for Property 33 against `createHash("sha256")` from `node:crypto`.
    - In `src/tagged.ts`, remove the `node:util` import and the read of the `Buffer` global. Add `isProxy` and `bufferPrototype` to `EncodeOptions`, as the design's "Browser safety (D7)" section gives, and use plain checks (`Object.prototype.toString`, `instanceof`, `ArrayBuffer.isView`) for the rest.
    - Pass `isProxy: types.isProxy` in the Proxy property test (Property 13), and `bufferPrototype: Buffer.prototype` where a test expects `sub: "Buffer"`. Update `fixtures/capture/capture.ts` to pass both.
    - Add the examples for 5.9, 5.10 and 11.11 from the design's Testing Strategy.
    - In `src/soul.ts`, measure canonical JSON with `new TextEncoder().encode(text).length` in place of `Buffer.byteLength`.
    - In `test/boundary.test.ts`, replace the check that allows `node:crypto` in `checksum.ts` and `node:util` in `tagged.ts` with a test that no file under `src` imports a `node:*` module or names the `Buffer` or `process` global, naming the file and line.
    - _Requirements: 1.5, 1.13, 1.14, 5.9, 5.10, 11.5, 11.11, 27.16, 27.17_

  - [x] 17.3 Write Instance_State members with `Object.defineProperty` in `internLargeValues`
    - In `src/soul.ts`, write each state member back with `Object.defineProperty` (writable, enumerable, configurable data property), so a member named `__proto__` stays an own key.
    - Add a test: a soul whose Instance_State has a `__proto__` member over the Value_Table threshold keeps `__proto__` as an own key holding a `tableRef`, and the state object's prototype is unchanged.
    - _Requirements: 10.3, 12.2_

  - [x] 17.4 Accept `sha1-` integrity and keep one, the strongest, hash
    - In `src/validate.ts`, accept exactly one SRI token of `sha1`, `sha256`, `sha384` or `sha512`, and reject a list of tokens with the `/integrity` message from the design.
    - Update the integrity definition in `src/schema-defs.ts` to match, regenerate the files in `schema/` with `scripts/gen-schema.ts`, and check the drift test passes.
    - Draw integrity from all four algorithms in `arbitrarySoul`.
    - Write the property test for Property 32 and the examples for 27.18.
    - _Requirements: 15.11, 15.12, 15.13, 25.6, 27.18_

  - [x] 17.5 Export the review additions and keep two names internal
    - Export `REASON_KINDS_BY_SOURCE`, `isValidPackageName` and the types `ReportTotals`, `Seed`, `ReportDiff`, `Verdict` and `DeadReasonEntry` from `src/index.ts`.
    - Keep `sha256Hex` and `VALUE_TABLE_THRESHOLD` out of `src/index.ts`.
    - Update the Public_API test in `test/index.test.ts` and the type-only import file under `test/` to list the new names and to check that the two internal names are absent.
    - _Requirements: 1.6, 1.10, 1.11, 1.12_

  - [x] 17.6 Add the not checked rule to `validateScanResult`
    - Reject a Dead_Reason whose kind `REASON_KINDS_BY_SOURCE` lists for a source that a Not_Checked_Entry names for the same package, with one error per breach at the Dead_Reason's JSON Pointer, naming the Dead_Entry, the kind and the source.
    - Fix `arbitraryScanResult` and any other test generator so that the valid Scan_Results it draws obey the rule.
    - Write the property test for Property 31 and the examples for 27.19.
    - _Requirements: 21.19, 21.20, 27.19_

  - [x] 17.7 Checkpoint: run the root checks on Node 22 and Node 24
    - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the repo root on Node 22 and again on Node 24, and fix what fails.
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 1.15, 27.1_

## Notes

- No sub-task is optional, because the design marks no test as optional.
- Every property test runs 100 generated values (`{ numRuns: 100 }`) and carries the comment `// Feature: core-contracts, Property N: <property text>`. Property 12 runs 5 cases, because each builds a value nested 1,000 levels deep. The coverage check in `format-arbitrary.test.ts` samples 1,000 proof reports with `fc.sample`.
- Never edit a fixture, a pinned value or a test to make a check pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["3.4"] },
    { "id": 7, "tasks": ["3.5"] },
    { "id": 8, "tasks": ["3.6", "3.8"] },
    { "id": 9, "tasks": ["3.7", "3.9"] },
    { "id": 10, "tasks": ["3.10", "3.11"] },
    { "id": 11, "tasks": ["3.12"] },
    { "id": 12, "tasks": ["3.13", "4.1"] },
    { "id": 13, "tasks": ["4.2"] },
    { "id": 14, "tasks": ["4.3"] },
    { "id": 15, "tasks": ["4.4"] },
    { "id": 16, "tasks": ["4.5"] },
    { "id": 17, "tasks": ["4.6"] },
    { "id": 18, "tasks": ["4.7", "5.1"] },
    { "id": 19, "tasks": ["5.2", "5.3"] },
    { "id": 20, "tasks": ["5.4"] },
    { "id": 21, "tasks": ["5.5"] },
    { "id": 22, "tasks": ["5.6", "6.1"] },
    { "id": 23, "tasks": ["6.2", "6.3", "6.7", "6.9"] },
    { "id": 24, "tasks": ["6.4", "6.10"] },
    { "id": 25, "tasks": ["6.5"] },
    { "id": 26, "tasks": ["6.6"] },
    { "id": 27, "tasks": ["6.8"] },
    { "id": 28, "tasks": ["6.11", "6.12", "7.1"] },
    { "id": 29, "tasks": ["7.2"] },
    { "id": 30, "tasks": ["7.3", "7.6"] },
    { "id": 31, "tasks": ["7.4", "7.5", "7.7"] },
    { "id": 32, "tasks": ["7.8"] },
    { "id": 33, "tasks": ["8"] },
    { "id": 34, "tasks": ["9.1", "10.1"] },
    { "id": 35, "tasks": ["9.2", "9.3", "10.2"] },
    { "id": 36, "tasks": ["9.4", "9.7", "10.3"] },
    { "id": 37, "tasks": ["9.5", "10.4"] },
    { "id": 38, "tasks": ["9.6", "10.5"] },
    { "id": 39, "tasks": ["11.1"] },
    { "id": 40, "tasks": ["11.2"] },
    { "id": 41, "tasks": ["11.3", "12.1"] },
    { "id": 42, "tasks": ["12.2"] },
    { "id": 43, "tasks": ["12.3", "12.4", "12.5"] },
    { "id": 44, "tasks": ["12.6", "12.7", "12.8"] },
    { "id": 45, "tasks": ["12.9", "12.10", "12.11", "12.12"] },
    { "id": 46, "tasks": ["13.1"] },
    { "id": 47, "tasks": ["13.2", "14.1"] },
    { "id": 48, "tasks": ["14.2"] },
    { "id": 49, "tasks": ["15"] },
    { "id": 50, "tasks": ["16"] },
    { "id": 51, "tasks": ["17.1"] },
    { "id": 52, "tasks": ["17.2", "17.4"] },
    { "id": 53, "tasks": ["17.3", "17.5", "17.6"] },
    { "id": 54, "tasks": ["17.7"] }
  ]
}
```
