# Design Document: Soul-spec

## Overview

`@lich/soul-spec` exports one function, `soulToSpec(input)`. It reads one or more souls and the Dead_Reasons, and returns the folder name and the text of four files for a Kiro bugfix spec: `.config.kiro`, `bugfix.md`, `design.md` and `tasks.md`. The function is synchronous and has no side effects. It reads no file, writes no file, makes no network call, calls no AI model and runs no package code. The caller (later, the CLI and the Power) writes the files to disk.

The Unchanged Behavior clauses come from the recorded calls, grouped so that a large soul still gives a short spec. The Current and Expected Behavior clauses come from the Dead_Reasons, one rule per reason kind, following the allowed difference in `proof-rules.md`.

This document has no Correctness Properties section and the package has no property-based tests, as `testing.md` requires. The generated revival `design.md` is product output and does hold a Correctness Properties section (see Decision 17).

## Architecture

### Module layout

```
packages/soul-spec/
├─ package.json             @lich/soul-spec, private, type module, depends on @lich/core only
├─ tsconfig.json            like packages/scanner, references ../core
├─ tsconfig.build.json      like packages/scanner
├─ src/
│  ├─ index.ts              soulToSpec(), its input and output types
│  ├─ group.ts              instanceId index and Call_Groups
│  ├─ render.ts             Tagged_Value to short text
│  ├─ ears.ts               the three clause forms and oneLine()
│  ├─ reason.ts             Current and Expected clauses per Dead_Reason
│  └─ write.ts              folder name and the four file texts
├─ scripts/
│  ├─ make-url-regex-soul.ts  writes test/fixtures/url-regex.soul.json, run by hand
│  └─ write-expected.ts       writes test/fixtures/expected/*, run by hand
└─ test/
   ├─ soul-spec.e2e.test.ts
   └─ fixtures/
      ├─ url-regex.soul.json
      └─ expected/
         ├─ .config.kiro
         ├─ bugfix.md
         ├─ design.md
         └─ tasks.md
```

The `package.json` copies `packages/scanner/package.json`: an `exports` entry with the `@lich/source` condition, and `typecheck` and `build` scripts that call `tsc -b`. The root `tsconfig.json` gets one new reference, `./packages/soul-spec`, and `package-lock.json` gets the new workspace from `npm install`. No other entry changes.

`eslint.config.js` gets a new block for `packages/soul-spec/src/**` with the same `no-restricted-imports` rule as the scanner block and the message "The soul-spec source must not depend on Node built-ins." The scanner block stays as it is.

### Data flow

`soulToSpec` runs these steps in order:

1. **Check input.** Throw when the rules in Error Handling fail.
2. **Folder name.** `write.ts` computes the Package_Part and the Folder_Name.
3. **Group.** `group.ts` builds the instanceId index in one pass, then the Call_Groups in a second pass.
4. **Unchanged clauses.** For each of the first 30 Call_Groups, `render.ts` renders the first call's call text and result or thrown error, and `ears.ts` builds one clause. When there are more groups, one Pointer_Clause follows.
5. **Reason clauses.** `reason.ts` walks the Dead_Reasons in list order and returns the Current and Expected clauses.
6. **Write.** `write.ts` builds the four file texts from the clauses and the input.

## Components and Interfaces

### index.ts

```ts
import type { DeadReason, SoulDocument } from "@lich/core";

export interface SoulInput {
  readonly fileName: string; // shown in the Pointer_Clause, e.g. "souls/my-app.json"
  readonly soul: SoulDocument;
}

export interface AdvisoryDetail {
  readonly summary?: string;
  readonly cwes?: readonly string[]; // e.g. ["CWE-400", "CWE-1333"]
}

export interface SoulToSpecInput {
  readonly packageName: string;
  readonly revivalDir: string; // the revival folder, e.g. "revivals/url-regex/", written as given
  readonly souls: readonly SoulInput[]; // one or more
  readonly deadReasons: readonly DeadReason[];
  readonly badInputs?: Readonly<Record<string, readonly string[]>>; // Advisory id to attack inputs
  readonly advisoryDetails?: Readonly<Record<string, AdvisoryDetail>>; // Advisory id to details
  readonly specId?: string;
}

export interface SpecFiles {
  readonly ".config.kiro": string;
  readonly "bugfix.md": string;
  readonly "design.md": string;
  readonly "tasks.md": string;
}

export interface SpecOutput {
  readonly folderName: string; // "revive-<Package_Part>"
  readonly files: SpecFiles;
}

export function soulToSpec(input: SoulToSpecInput): SpecOutput;
```

### group.ts

```ts
export interface CallGroup {
  readonly key: string;         // the Group_Key text, e.g. "call default"
  readonly first: SoulCall;     // first call with this key, in reading order
  readonly firstSoul: SoulDocument; // the soul that holds `first`, for its Value_Table
  readonly creator?: SoulCall;  // the call that created the instance `first` acts on, when recorded
  readonly count: number;       // calls in the group, across all souls
}

export function groupCalls(souls: readonly SoulInput[]): CallGroup[];
```

**Pass 1, the instanceId index.** For every call in every soul, in order, resolve `result` through the Value_Table when it is a `tableRef`. When the resolved result has an `instanceId` and the index has no entry for it yet, map that `instanceId` to the call itself. The first creating call wins. The index is one `Map<string, SoulCall>` across all souls, keyed by `<soul position>:<instanceId>`, so ids from two souls never mix. The Group_Key uses the creating call's `exportPath`, and the clause text uses the whole creating call (see render.ts).

**Pass 2, the groups.** For every call in the same order, compute its Group_Key text:

| Call kind | Group_Key text |
|---|---|
| `call`, `construct`, `get` with `exportPath` | `<kind> <exportPath joined with ".">` |
| `method`, `get`, `set` with an indexed `instanceId` | `<kind> <creator exportPath joined with ".">#<member>` |
| `method`, `get`, `set` with an unknown `instanceId` | `<kind> #<member>` |
| `callback` | `callback` |

An empty `exportPath` (the module itself) is written as `default`. A `Map<string, CallGroup>` keeps insertion order, so the groups come out in order of first appearance (Requirement 3.2). Each call adds 1 to exactly one group's count.

### render.ts

```ts
export function renderValue(value: TaggedValue, soul: SoulDocument): string;
export function renderOutcome(call: SoulCall, soul: SoulDocument): string; // "returns X" or "throws X"
export function renderArgs(call: SoulCall, soul: SoulDocument): string;    // "(a, b)"
export function exportName(packageName: string): string;                 // "url-regex" gives "urlRegex"
export function callText(group: CallGroup, packageName: string): string;  // "urlRegex()"
```

**Export name.** `exportName` drops a leading `@scope/`, splits the rest on every character outside `[A-Za-z0-9]`, drops empty words, lower-cases the first word, upper-cases the first letter of each later word and joins them. `url-regex` gives `urlRegex` and `@scope/my.pkg` gives `myPkg`. When no word is left, the name is `default`. The name comes from the input, so the source never names a package. An empty `exportPath` renders as the name, and a non-empty one as `<name>.<exportPath joined with ".">`, written `<export>` below.

**Call text.** `callText` renders the group's first call. The Group_Key does not change, only the text shown in the clause.

| Call | Call text |
|---|---|
| `call` | `<export><renderArgs>`, e.g. `urlRegex()` |
| `construct` | `new <export><renderArgs>` |
| `get` with `exportPath` | `<export>` |
| `method` with a recorded creator | `.<member><renderArgs> on the object returned by <creator text>` |
| `get` with a recorded creator | `.<member> on the object returned by <creator text>` |
| `set` with a recorded creator | `.<member> = <value> on the object returned by <creator text>`, where `<value>` is the first argument rendered |
| `method`, `get`, `set` with an unknown `instanceId` | the same member text, then `on an object from an unrecorded call` |
| `callback` | `a callback` |

The creator text is the creating call rendered by the same table with its own arguments, for example `urlRegex()`. When the creator is itself an instance call, its text is its member text alone (`.<member><renderArgs>`, `.<member>` or `.<member> = <value>`), so the text never chains more than one level.

`renderValue` reads the Tagged_Value fields and never calls `decode`. It looks only at the top level of a value plus a count of its parts, so the output is short and the same value always gives the same text. Every count uses the singular noun when it is 1, as in `(1 item)`, `object(1 key)`, `Map(1 entry)`, `Set(1 value)` and `(1 char)`.

| Kind | Text |
|---|---|
| `undefined`, `null` | `undefined`, `null` |
| `boolean` | `true` or `false` |
| `number` | `v` as text, so `NaN`, `Infinity`, `-Infinity` and `-0` appear as stored |
| `bigint` | `<v>n` |
| `string` | `JSON.stringify(v)`; longer than 80 characters: `JSON.stringify(first 80) + "... (<length> chars)"` |
| `regexp` | `regular expression with flags <flags>`, or `regular expression with no flags`. The source is never shown, because a revival may change it and the checker compares a returned RegExp by flags and `lastIndex`, then checks its behaviour through the later calls on it |
| `array` | `[<item>, <item>]`, each item in its own text and a hole as `<empty>`; text longer than 80 characters: `<first 80>... (<n> items)` |
| `object` | `object(<n> keys)` |
| `date` | `Date(<v>)` |
| `error` | `<name>(<JSON.stringify(message)>)`, with the same 80-character cut |
| `map`, `set` | `Map(<n> entries)`, `Set(<n> values)` |
| `binary` | `<sub>(<base64 length> base64 chars)` |
| `symbol` | `Symbol(<description>)` or `Symbol()` |
| `function` | `function <name>` or `function (anonymous)` |
| `promise` | `Promise(<status>)` |
| `iterator` | `iterator` or `async iterator` |
| `class` | `<className> instance` |
| `ref` | `ref(<ref>)` |
| `tableRef` | the rendered Value_Table entry; a missing key gives `tableRef(<first 12 chars of key>)` |
| `unsupported` | `unsupported(<v>)` |
| `redacted` | `redacted(<typeName>)` |

### ears.ts

```ts
export interface Clause { readonly condition: string; readonly behaviour: string }

export function current(c: Clause): string;   // "WHEN <condition> THEN the system <behaviour>"
export function expected(c: Clause): string;  // "WHEN <condition> THEN the system SHALL <behaviour>"
export function unchanged(c: Clause): string; // "WHEN <condition> THEN the system SHALL CONTINUE TO <behaviour>"
export function oneLine(text: string): string; // every run of whitespace, newlines included, becomes one space; trimmed
```

Every text that comes from input (advisory summaries, Bad_Inputs, details, deprecation messages) goes through `oneLine`, so no clause spans two lines.

**Unchanged clause per Call_Group:**

- condition: `the project calls <callText(group)> (<count> recorded call(s) like this)`, with `call` when the count is 1 and `calls` otherwise
- behaviour: `<renderOutcome(first)>` with "returns" and "throws" written as "return" and "throw" after CONTINUE TO

The Fixture_Soul gives three groups, in this order:

- `call default`, 3 calls, first call `urlRegex()`: `3.1 WHEN the project calls urlRegex() (3 recorded calls like this) THEN the system SHALL CONTINUE TO return regular expression with flags gi`
- `method default#test`, 2 calls, first call `.test("https://example.com")`: `3.2 WHEN the project calls .test("https://example.com") on the object returned by urlRegex() (2 recorded calls like this) THEN the system SHALL CONTINUE TO return true`
- `method default#match`, 1 call, `.match("see https://example.com now")`: `3.3 WHEN the project calls .match("see https://example.com now") on the object returned by urlRegex() (1 recorded call like this) THEN the system SHALL CONTINUE TO return ["https://example.com"]`

The committed expected `bugfix.md` holds the `.match` result as recorded.

**Pointer_Clause** (only when groups exceed 30):

- condition: `the project makes any other recorded call in <file names joined with ", ">`
- behaviour: `give the recorded result for each of the <n> calls in the <m> groups past the first 30`

### reason.ts

```ts
export function reasonClauses(input: SoulToSpecInput): { current: Clause[]; expected: Clause[] };
export function isSlowInput(advisoryId: string, input: SoulToSpecInput): boolean;
```

`isSlowInput` is true when the advisory's `cwes` include `CWE-1333`, or include `CWE-400` while some call in any soul has a top-level argument or result that is a `regexp` after `tableRef` lookup.

The label is `<id>` plus `, also <aliases joined with ", ">` when there are aliases. The advisory condition is the first of these forms whose data exists:

| Data | Advisory condition |
|---|---|
| Bad_Inputs entry for the id | `the package receives the attack input for <label>: <Bad_Inputs joined with "; ">` |
| Advisory_Details summary | `the package receives the attack input for <label> (<summary>)` |
| neither | `the package receives an input of the kind described in <label>` |

With the Fixture_Advisory and its summary, the Current clause is `1.1 WHEN the package receives the attack input for GHSA-v4rh-8p82-6h5w, also CVE-2020-7661 (Regular Expression Denial of Service in url-regex) THEN the system takes time that grows faster than linear in the input length`.

| Reason | Current clause (condition / defect) | Expected clause (condition / behaviour) |
|---|---|---|
| `advisory`, one pair per Advisory | the advisory condition / handles it unsafely | the advisory condition / handle it safely, and nothing else may change |
| `advisory`, Slow_Input_Advisory | same condition / takes time that grows faster than linear in the input length | same condition / return within the check's time limit, and nothing else may change |
| `node-incompatible` | the package runs on Node <node> / fails: <detail> | the recorded calls run / give zero differences on the current Node and also pass on Node <node> |
| `deprecated` | the project depends on the package / is unmaintained because npm marks it deprecated (<version>: <message>; ...) | the recorded calls run / give zero differences from the recorded results |
| `archived` | the project depends on the package / is unmaintained because its source repo <repoUrl> was archived on <archivedAt> | the recorded calls run / give zero differences from the recorded results |
| `stale` | the project depends on the package / is unmaintained because its last release was on <lastRelease> | the recorded calls run / give zero differences from the recorded results |
| `replaceable` | none | none |

The function walks `deadReasons` once in list order and appends each rule's clauses, so several reasons give every matching clause in that order (Requirement 6.7).

### write.ts

```ts
export function packagePart(name: string): string; // lower case, [^a-z0-9-] to "-", collapse "-", trim "-"
export function writeConfig(specId: string): string;
export function writeBugfix(input: SoulToSpecInput, current: Clause[], expected: Clause[], unchanged: string[]): string;
export interface ClauseCounts { readonly current: number; readonly expected: number; readonly unchanged: number }
export function writeDesign(input: SoulToSpecInput, current: Clause[], expected: Clause[], counts: ClauseCounts): string;
export function writeTasks(input: SoulToSpecInput, counts: ClauseCounts): string;
```

`unchanged` in `ClauseCounts` includes the Pointer_Clause. The writers use the counts to list clause numbers, as in `2.1, 2.2` for two Expected clauses. A list with no clauses is written as `none`. The revival folder is the `revivalDir` input string, written as given, for example `revivals/url-regex/`. Soul-spec does not call core's `revivalDir`.

Each writer builds an array of lines and returns `lines.join("\n") + "\n"`. No line holds `\r`. The config text is exactly `{"specId": "<id>", "workflowType": "requirements-first", "specType": "bugfix"}` plus `\n`. The spec id defaults to `globalThis.crypto.randomUUID()`, which exists in Node 22, Node 24 and browsers.

## Generated file outlines

### bugfix.md

```
# Bugfix Requirements Document

## Introduction

<package>@<versions> is dead for <this reason | these reasons>: <kinds joined with ", ">. This spec
asks for the smallest change that removes the defect below and keeps every recorded call the same.
The souls are <file names>, with <total> recorded calls.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN ... THEN the system ...

### Expected Behavior (Correct)

2.1 WHEN ... THEN the system SHALL ...

### Unchanged Behavior (Regression Prevention)

3.1 WHEN ... THEN the system SHALL CONTINUE TO ...
```

`<versions>` is the distinct soul versions joined with `", "`, in first-seen order. `<kinds>` is the distinct Dead_Reason kinds in list order, introduced by `this reason` when there is one kind and `these reasons` when there are more, so the Fixture input gives `is dead for this reason: advisory`. A section with no clauses keeps its heading and holds no clause lines.

### design.md

```
# <package> Bugfix Design

## Overview
<one paragraph: what is dead, that the fix is the smallest change, that lich-cli check proves it>

## Glossary
- Soul: the recorded calls listed in <file names>.
- Bug Condition: the inputs named in Current Behavior (1.x).
- Revival folder: <revivalDir>, the only place the fix may change.
- lich-cli check: the plain-code check that replays the souls against the old and new versions.

## Bug Details
<per advisory: "- <id>, also <aliases>, severity <severity>, range <range>, fixed <fixed>",
 then "CWE: <cwes>" and "Summary: <summary>" lines when Advisory_Details has them>
<per node-incompatible: "- Breaks on Node <node>: <detail>">
<per deprecated, archived, stale: the same evidence as its Current Behavior clause>
<then one line per Current Behavior clause, as "- 1.n <condition>">

## Expected Behavior
<one line per Expected Behavior clause, as "- 2.n <behaviour>">

## Hypothesized Root Cause
<one fixed sentence per reason kind:
 slow input: a regular expression whose matching time grows faster than linear in the input length;
 other advisory: the code path named in the advisory does not check the attack input;
 node-incompatible: the package uses behaviour that changed in Node <node>;
 deprecated, archived, stale: no behaviour defect, the package is only unmaintained>

## Fix Implementation
<one rule per reason kind, from proof-rules.md:
 advisory: handle the attack input safely, and change nothing else;
 node-incompatible: zero differences on the current Node, and the same calls pass on Node <node>;
 deprecated, archived, stale: zero differences>
Make the smallest change, and only inside <revivalDir>.

## Correctness Properties

### Property 1: Bug Condition
For every input in Current Behavior, the fixed package gives the Expected Behavior.
Checked by `lich-cli check`.
**Validates: Requirements 2.1, 2.2, ..., 2.<expected count>**

### Property 2: Preservation
For every recorded call in the souls, the fixed package gives the recorded result.
Checked by `lich-cli check`.
**Validates: Requirements 3.1, 3.2, ..., 3.<unchanged count>**

## Testing Strategy
Run `lich-cli check`. It replays the souls and generated variants against the old and new
versions and allows only the difference this spec states.
```

The `##` sections appear in exactly this order. The rules for several reasons follow the Dead_Reasons list order, and a kind with no reason in the list writes no line.

### tasks.md

```
# Implementation Plan

## Overview
<one sentence: fix <package> inside <revivalDir>, proved by lich-cli check>

## Tasks

- [ ] 1. Show the bug on the unfixed code
  - Run `lich-cli check` on the unfixed package and confirm the Current Behavior inputs fail.
  - _Requirements: 1.1, ..., 1.<current count>_

- [ ] 2. Confirm the souls pass on the unfixed code
  - Run `lich-cli check` on the unfixed package and confirm every recorded call matches.
  - _Requirements: 3.1, ..., 3.<unchanged count>_

- [ ] 3. Fix the package
  - [ ] 3.1 Make the smallest change inside <revivalDir> that gives the Expected Behavior
    - _Requirements: 2.1, ..., 2.<expected count>_
  - [ ] 3.2 Re-run step 1 with `lich-cli check` and confirm the bug is gone
  - [ ] 3.3 Re-run step 2 with `lich-cli check` and confirm every recorded call still matches

- [ ] 4. Checkpoint: `lich-cli check` passes with zero failures

## Notes
- Do not edit the souls, the recorded fixtures or the check.
- The change stays inside <revivalDir>.
```

The file holds no `## Task Dependency Graph` section.

## Data Models

The input and output types are in `index.ts` above. All soul, call, value and reason types come from `@lich/core`. The package defines no new stored format.

## Error Handling

`soulToSpec` throws a `TypeError` with a one-line message in these cases, all of which are caller bugs:

- `souls` is empty: "soulToSpec needs at least one soul".
- The Package_Part is empty, for example for the name `@@`: "package name gives an empty folder name: <name>".

The `revivalDir` input is written as given. The caller gets it from core's `revivalDir`, which checks the package name.

Missing optional data is not an error. A missing Bad_Inputs or Advisory_Details entry falls back as described in reason.ts. A missing Value_Table entry renders as `tableRef(<key>)`. An unknown `instanceId` falls back to the member name.

## Fixture script

`scripts/make-url-regex-soul.ts` is run by hand from the repo root after `npm run build`, with `node --experimental-strip-types packages/soul-spec/scripts/make-url-regex-soul.ts`. It may import `node:` modules, since the eslint rule covers only `src/`.

1. Create `require` with `createRequire` on `fixtures/capture/package.json` and load `url-regex`.
2. Run a fixed list of calls: `urlRegex()`, `urlRegex({ exact: true })`, `urlRegex({ strict: false })`, then on the RegExp returned by the first call `.test("https://example.com")`, `.test("not a url")` and `.match("see https://example.com now")`. This gives three groups: `call default` (3 calls), `method default#test` (2 calls) and `method default#match` (1 call), the last two through the first call's `instanceId`.
3. Encode every argument and result with `encode` from `packages/core/dist`, with an `instanceIdFor` that gives each RegExp a stable id.
4. Build the SoulDocument: package `url-regex`, version `5.0.0`, integrity read from `node_modules/url-regex` in `fixtures/capture/package-lock.json`, `env` from the running Node, `source` `{ kind: "local" }`, `mocked` false, `notProvable` empty.
5. Move large values to the Value_Table with `internLargeValues`, set `checksum` with `soulChecksum`, and stop with an error if `validateSoul` reports any error.
6. Write `packages/soul-spec/test/fixtures/url-regex.soul.json` with two-space indent and a final newline.

`scripts/write-expected.ts` calls `soulToSpec` with the same input as the test and writes the four files under `test/fixtures/expected/`. It is run once by hand, and the output is reviewed in the pull request. The test never runs either script.

## Testing Strategy

There is one end-to-end test, `packages/soul-spec/test/soul-spec.e2e.test.ts`, which the root `vitest run` picks up through `{packages,apps,actions}/*/test/**/*.test.ts`. No unit tests and no property-based tests.

The test reads the committed Fixture_Soul, replaces `globalThis.fetch` with a function that throws, and calls `soulToSpec` with:

- `packageName` `url-regex`, `revivalDir` `revivals/url-regex/` and the Fixture_Soul as `souls/url-regex.soul.json`
- one `advisory` Dead_Reason holding the Fixture_Advisory
- `advisoryDetails` `{ "GHSA-v4rh-8p82-6h5w": { summary: "Regular Expression Denial of Service in url-regex", cwes: ["CWE-400", "CWE-1333"] } }`, where the summary is the OSV summary
- the spec id `00000000-0000-4000-8000-000000000000`

It then checks, with plain fixed values:

1. `folderName` is `revive-url-regex`.
2. Each of the four files equals the committed text under `test/fixtures/expected/` by `===`.
3. `bugfix.md` has the three Bug Analysis headings in order, every clause line matches its section's form by a regular expression, and the Unchanged Behavior section has exactly 3 clauses, for `urlRegex()`, `.test(...)` and `.match(...)` in that order, as listed under ears.ts.
4. `design.md` contains `### Property 1: Bug Condition` and `### Property 2: Preservation`.
5. `.config.kiro` parses as JSON with `specId`, `workflowType` `requirements-first` and `specType` `bugfix`.
6. A second call with the same input returns the same text for every file.

The test uses only file reads, string comparison and `JSON.parse`, so it passes on Node 22 and Node 24 alike. Between milestones, tasks end with `npm run typecheck`, `npm run lint` and `npm run build`.

## Decisions

1. **Several souls in, one spec out.** A pile holds many souls, and the spec must cover all of them.
2. **Return text, caller writes.** No file access keeps the function usable in the CLI, the Power and tests alike.
3. **No `node:` imports, enforced by lint.** The Power and any browser use need code that runs outside Node.
4. **Group by kind and export path.** One clause per way the project uses the package keeps a 10,000-call soul short.
5. **Methods group under their creator.** `test` on a RegExp from `urlRegex()` means more to a reviewer than an opaque instance id.
6. **Clause_Cap of 30 plus a Pointer_Clause.** Kiro reads a short spec well, and the check still replays every call.
7. **Render from fields, never decode.** Decoding would run object code paths and could differ between Node versions.
8. **Long strings and arrays are cut at 80 characters, and a RegExp shows only its flags.** A fix may change the source, so a clause that pins it asks for the impossible; the full value is in the soul.
9. **Slow input from CWE tags.** CWE-1333 always means slow regular expressions, and CWE-400 means that only when the calls involve a RegExp.
10. **Attack text falls back from Bad_Inputs to summary to id.** The clause always names an attack, even with no extra data.
11. **Every reason applies, in list order.** `proof-rules.md` says every matching rule applies, and list order keeps output stable.
12. **No package-specific code.** The source must not mention `url-regex`, so the fixture cannot leak into the logic.
13. **Real recorded fixture and one string-equality test.** A real soul shows real shapes, and committed expected files make every output change visible in review.
14. **`badInputs` is `Record<advisoryId, string[]>`.** An advisory can have several attack inputs, and the id is the key the scanner already gives.
15. **An orphan `instanceId` falls back to kind plus member.** A soul can hold a method call on an object whose creating call was not recorded, and the clause should still be written.
16. **The revival `design.md` keeps `## Correctness Properties`.** Kiro's bugfix design format expects that heading, and `lich-cli check` checks Property 1 and Property 2.
17. **`testing.md` covers our own spec documents only.** Its ban on Correctness Properties applies to this spec, not to the files the product generates.
18. **Folder name rule.** The Package_Part is the name in lower case, with each character outside `[a-z0-9-]` replaced by `-`, runs of `-` collapsed and leading and trailing `-` trimmed, so `@scope/pkg` gives `revive-scope-pkg`. The result is always a safe folder name on Windows, macOS and Linux.
19. **`advisoryDetails` is `Record<advisoryId, { summary?, cwes? }>`.** The CWE ids and summary live beside the Advisory, so core's Advisory format stays unchanged.
20. **`stale` uses the general unmaintained pair, and `replaceable` adds no clause.** A stale package has no behaviour defect, and a replacement is the Replace fix, not a revival rule.
21. **The generated `.config.kiro` has the exact text above, and no `tasks.meta.json` is written.** Kiro opens the folder as a bugfix spec with only these four files.
22. **The fixture script uses the real package.** It loads `url-regex` from `fixtures/capture/node_modules` with `createRequire`, takes the integrity from `fixtures/capture/package-lock.json`, sets the checksum with `soulChecksum`, and stops unless `validateSoul` accepts the soul, so the fixture is a valid soul of the real package.
23. **Root edits are additive.** One reference in `tsconfig.json`, one new `node:` ban block for `packages/soul-spec/src/**` in `eslint.config.js` and one workspace entry in `package-lock.json`; no existing entry changes.
24. **The cut length is 80 characters.** It keeps each clause on one readable line and still shows enough of a value to recognise it.
25. **The generated design and tasks follow Kiro's bugfix layout, with Validates lines.** Each property and task names its clause numbers, so a reviewer can trace every 2.x and 3.x clause to the check.
26. **The default export is named by the camel-cased package name.** `urlRegex()` reads like the project's own code, and deriving it from the input keeps package names out of the source.
27. **Clauses show call text, and the Group_Key only groups.** `.test("https://example.com") on the object returned by urlRegex()` tells a reviewer what the project does, while grouping stays as before.
28. **Counts of 1 use the singular noun.** `(1 item)` reads correctly where `(1 items)` does not.
29. **The advisory condition has one form per kind of data.** With no Bad_Inputs and no summary, repeating the id as the attack text said nothing, so the clause points to the advisory instead.
30. **The Introduction says "this reason" for one kind.** "These reasons: advisory" is wrong English.
31. **The revival folder is a caller input, written as given.** The brief makes it an input, so soul-spec no longer calls core's `revivalDir` and cannot disagree with the caller about the folder.
32. **The test input carries the OSV summary.** The expected files then show the summary form of the advisory condition, which is the form real scans give.
33. **A property read is not a call.** An instance `get` renders as `.<member>` with no parentheses, and a `set` as `.<member> = <value>`, so the text matches what the project wrote.
