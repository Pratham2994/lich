// The TypeBox definitions that each JSON Schema file is generated from.
// This module is pure data: the builders return plain objects and change no global state.
import { Type } from "typebox";
import { PROJECT_ID_PATTERN } from "./afterlife.js";
import type { TaggedValue } from "./tagged.js";
import {
  CATALOGUE_ENTRY_FORMAT_VERSION,
  CATALOGUE_INDEX_FORMAT_VERSION,
  PROOF_REPORT_FORMAT_VERSION,
  SCAN_RESULT_FORMAT_VERSION,
  SOUL_FORMAT_VERSION,
} from "./versions.js";

// Child positions point at the one shared Tagged_Value definition (Requirement 25.1).
// The static type comes from the hand-written union, because a recursive `Static`
// type costs seconds of type-checking. A bare "TaggedValue" would resolve against the
// root `$id` to a sibling URL, so the pointer names the `$defs` entry in the same file.
const TaggedValueRef = Type.Unsafe<TaggedValue>(Type.Ref("#/$defs/TaggedValue"));

const Count = Type.Integer({ minimum: 0 });
// Durations and AI credits (Requirement 19).
const Ms = Type.Number({ minimum: 0 });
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
  subpath: Type.Optional(NonEmpty), // the module the Export_Path starts from, as on a Soul_Call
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
  // The package sub-path the app loaded, such as "v4" for `require("uuid/v4")`. The Export_Path
  // starts from that module's exports. Absent for the package itself.
  subpath: Type.Optional(NonEmpty),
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
  formatVersion: Type.Literal(SOUL_FORMAT_VERSION),
  package: Type.String(),
  version: Type.String(), // exact installed version
  // One SRI token of sha1, sha256, sha384 or sha512, required (15.1, 15.11, O13, D8). The schema
  // holds no pattern: `validateSoul` checks the token so that a list gets its own message (15.13).
  integrity: Type.String(),
  env: SoulEnvironmentDef,
  source: SoulSourceDef,
  mocked: Type.Boolean(),
  recorder: RecorderInfoDef,
  calls: Type.Array(SoulCallDef), // ordered by start time (16.10)
  valueTable: ValueTableDef,
  notProvable: Type.Array(NotProvableEntryDef),
  checksum: Sha256Hex, // of the canonical form without this field
});

// Proof_Report. `src/report.ts` derives the static types from these. Cross-field rules, such as
// "timingTolerance is required on a slow-input advisory" and the finite check, are
// Format_Validator rules, because JSON Schema cannot state them with a clear message.

export const SafetyNameDef = Type.Union([
  Type.Literal("redos"),
  Type.Literal("no-eval"),
  Type.Literal("no-network"),
  Type.Literal("no-new-deps"),
  Type.Literal("licence"),
  Type.Literal("speed"),
  Type.Literal("node-versions"),
]);

export const SafetyStatusDef = Type.Union([
  Type.Literal("pass"),
  Type.Literal("fail"),
  Type.Literal("not run"),
  Type.Literal("not applicable"),
]);

export const SafetyCheckDef = Type.Object({
  name: SafetyNameDef,
  status: SafetyStatusDef,
  detail: Type.String(), // one line; gives the reason for "not applicable" (18.10)
});

export const GrowthClassDef = Type.Union([
  Type.Literal("exponential"),
  Type.Literal("polynomial"),
  Type.Literal("none"),
]);

// One timed input of a slow-input advisory: an attack input or a Slow_Case (18.16, D5).
// Only `growth` decides the exponential rule; `oldGrowth` is shown to the reader.
export const TimedInputDef = Type.Object({
  input: TaggedValueRef,
  oldMs: Ms,
  newMs: Ms,
  oldGrowth: GrowthClassDef,
  growth: GrowthClassDef,
});

export const DeadReasonKindDef = Type.Union([
  Type.Literal("advisory"),
  Type.Literal("deprecated"),
  Type.Literal("archived"),
  Type.Literal("stale"),
  Type.Literal("node-incompatible"),
  Type.Literal("replaceable"),
]);

// The allowed-difference rule applied for each Dead_Reason (18.5).
export const DeadReasonEntryDef = Type.Object({
  kind: DeadReasonKindDef,
  rule: Type.String(),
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

export const NodeCompatResultDef = Type.Object({
  currentNode: Type.String(),
  nextNode: Type.String(),
  currentReplayed: Count,
  currentMatched: Count,
  nextReplayed: Count,
  nextMatched: Count,
});

export const SoulUsageDef = Type.Object({
  checksum: Sha256Hex,
  projectId: Type.Optional(Type.String({ pattern: PROJECT_ID_PATTERN })),
  env: SoulEnvironmentDef,
  replayed: Count,
  matched: Count,
  allMatched: Type.Boolean(),
});

export const ReportTotalsDef = Type.Object({
  recordedReplayed: Count,
  recordedMatched: Count,
  variantsRun: Count,
  variantsMatched: Count,
});

// The commitment is published before the run and the value after it ends (18.4, O14).
export const SeedDef = Type.Object({
  policy: Type.String(),
  commitment: Sha256Hex,
  value: Type.String(),
});

export const FailureEntryDef = Type.Object({
  from: Type.Union([
    Type.Object({ soulChecksum: Sha256Hex }),
    Type.Object({ variant: Type.String() }),
  ]),
  input: TaggedValueRef, // shortest failing input
  oldOutcome: TaggedValueRef,
  newOutcome: TaggedValueRef,
});

// The score keeps both counts, not only a percentage (19.2).
export const MutationResultDef = Type.Object({
  status: Type.Union([Type.Literal("not run"), Type.Literal("run")]),
  mutantsRun: Type.Optional(Count),
  mutantsCaught: Type.Optional(Count),
  weakProof: Type.Boolean(),
});

export const FixKindDef = Type.Union([
  Type.Literal("revive"),
  Type.Literal("replace"),
  Type.Literal("remove"),
]);

// `name` and `version` are absent for a remove (18.15, O16). `sha256` is the hash of the
// revival folder as installed in the project, so `lich-cli verify` can tie the committed files
// to this proof.
export const FixCandidateDef = Type.Object({
  kind: FixKindDef,
  name: Type.Optional(Type.String()),
  version: Type.Optional(Type.String()),
  sha256: Type.Optional(Sha256Hex),
});

// The diff itself, or a reference to it with its sha256 (18.11).
export const ReportDiffDef = Type.Object({
  inline: Type.Optional(Type.String()),
  ref: Type.Optional(Type.String()),
  sha256: Type.Optional(Sha256Hex),
});

export const VerdictDef = Type.Union([
  Type.Literal("pass"),
  Type.Literal("fail"),
  Type.Literal("weak"),
]);

export const ProofReportDef = Type.Object({
  formatVersion: Type.Literal(PROOF_REPORT_FORMAT_VERSION),
  package: Type.String(),
  oldVersion: Type.String(),
  fix: FixCandidateDef,
  deadReasons: Type.Array(DeadReasonEntryDef),
  advisories: Type.Array(AdvisoryResultDef),
  nodeCompat: Type.Optional(NodeCompatResultDef),
  souls: Type.Array(SoulUsageDef),
  totals: ReportTotalsDef,
  seed: SeedDef,
  failures: Type.Array(FailureEntryDef),
  mutation: MutationResultDef,
  safety: Type.Array(SafetyCheckDef),
  diff: Type.Optional(ReportDiffDef), // for a revive
  specRef: Type.Optional(Type.String()), // for a revive (18.12)
  aiCredits: Ms, // 0 when no AI ran (19.3)
  startedAt: Type.String(), // ISO 8601 UTC
  endedAt: Type.String(),
  stepMs: Type.Record(Type.String(), Ms), // duration of each step (18.12)
  notProvable: Type.Array(NotProvableEntryDef), // (18.13)
  verdict: VerdictDef,
});

export const DataSourceDef = Type.Union([
  Type.Literal("advisories"),
  Type.Literal("npm"),
  Type.Literal("repo-host"),
  Type.Literal("replacements"),
]);

// One per Data_Source, so a source that did not answer is visible (21.14, 21.15).
export const DataSourceStatusDef = Type.Object({
  source: DataSourceDef,
  fetchedAt: Type.String(), // ISO 8601 UTC
  answered: Type.Boolean(),
});

// `fixed` is a version, or the explicit value "none" when no fixed version exists (21.11).
export const AdvisoryDef = Type.Object({
  id: NonEmpty,
  aliases: Type.Array(Type.String()),
  severity: Type.String(),
  range: Type.String(),
  fixed: Type.Union([Type.Literal("none"), NonEmpty]),
});

// One per installed version that npm marks as deprecated (21.12).
export const DeprecatedVersionDef = Type.Object({
  version: NonEmpty,
  message: Type.String(),
});

// Each kind carries its own evidence (21.6, 21.11 to 21.13).
export const DeadReasonDef = Type.Union([
  Type.Object({ kind: Type.Literal("advisory"), advisories: Type.Array(AdvisoryDef) }),
  Type.Object({ kind: Type.Literal("deprecated"), versions: Type.Array(DeprecatedVersionDef) }),
  Type.Object({ kind: Type.Literal("archived"), repoUrl: Type.String(), archivedAt: Type.String() }),
  Type.Object({
    kind: Type.Literal("stale"),
    lastRelease: Type.String(),
    lastCommit: Type.Optional(Type.String()),
  }),
  Type.Object({ kind: Type.Literal("node-incompatible"), node: Type.String(), detail: Type.String() }),
  Type.Object({
    kind: Type.Literal("replaceable"),
    replacements: Type.Array(Type.String()),
    source: DataSourceDef,
  }),
]);

export const HeartbeatDef = Type.Object({
  points: Type.Array(Type.Object({ date: Type.String(), count: Count })),
});

export const ForecastDef = Type.Object({
  probability: Type.Number({ minimum: 0, maximum: 1 }),
  modelVersion: Type.String(),
});

// What the user should do about one scanned package. Wider than FixKind, which names the three
// ways a proof report can fix a package: a scan also advises plain updates and no action.
export const ScanStepDef = Type.Union([
  Type.Literal("update"), // a fixed version in the same major line: `npm update` or a small bump
  Type.Literal("upgrade"), // the fix or the supported line is in a newer major
  Type.Literal("update-parent"), // the package that pulls it in has a version that brings the fix
  Type.Literal("override"), // no parent version helps: an npm override pins the fixed version
  Type.Literal("replace"),
  Type.Literal("remove"),
  Type.Literal("revive"),
  Type.Literal("use-revival"), // a revival already exists in the afterlife
  Type.Literal("watch"), // works today, shows risk, nothing to do yet
  Type.Literal("fine"), // works today, nothing to do
]);

// The group a finding sits in, from the verdict rules (never from Pulse alone).
export const ScanTierDef = Type.Union([
  Type.Literal("dead"), // no fix exists and nobody maintains it
  Type.Literal("fix-now"), // malware, or a high or critical advisory in production code
  Type.Literal("plan"), // a fix exists, or a replacement; schedule it
  Type.Literal("fine"), // quiet but working
]);

// One line of the Pulse breakdown: the points it takes off the health score and its evidence.
export const PulsePointDef = Type.Object({
  points: Type.Number(),
  label: Type.String(),
  source: Type.Optional(Type.String()), // a URL the user can open
});

// The Format_Validator rejects an entry whose only reason is `replaceable` (21.5, O17);
// a JSON Schema cannot say that, so the schema only asks for at least one reason.
export const DeadEntryDef = Type.Object({
  name: NonEmpty,
  versions: Type.Array(Type.String()),
  direct: Type.Boolean(),
  path: Type.Optional(Type.Array(Type.String())), // when indirect (21.4)
  // When more than one copy is installed: each copy with a shortest dependency path to it and every
  // package that requires it, so a person reviewing the fix can see which parents hold which copy back.
  copies: Type.Optional(
    Type.Array(
      Type.Object({ version: NonEmpty, path: Type.Array(Type.String()), parents: Type.Optional(Type.Array(Type.String())) }),
    ),
  ),
  dev: Type.Optional(Type.Boolean()), // installed only for development
  reasons: Type.Array(DeadReasonDef, { minItems: 1 }),
  tier: ScanTierDef,
  pulse: Type.Number(), // health from 0 to 100, 100 healthy; JSON numbers are always finite (21.7)
  pulseBreakdown: Type.Optional(Type.Array(PulsePointDef)),
  heartbeat: Type.Optional(HeartbeatDef),
  forecast: Type.Optional(ForecastDef),
  recommended: Type.Object({
    fix: ScanStepDef,
    reason: Type.String(),
    command: Type.Optional(Type.String()), // what to run or change, when one line says it
    target: Type.Optional(Type.Object({ name: NonEmpty, version: Type.Optional(Type.String()) })),
  }),
  revival: Type.Optional(Type.Object({ exists: Type.Boolean(), name: Type.Optional(Type.String()) })),
});

export const NotCheckedEntryDef = Type.Object({
  package: NonEmpty,
  source: DataSourceDef,
  reasonKinds: Type.Array(DeadReasonKindDef),
});

export const ScanResultDef = Type.Object({
  formatVersion: Type.Literal(SCAN_RESULT_FORMAT_VERSION),
  scannedAt: Type.String(), // ISO 8601 UTC
  lockfile: Type.Object({ type: Type.String(), version: Type.String() }),
  totalPackages: Count,
  dead: Type.Array(DeadEntryDef),
  // Healthy direct dependencies that Forecast expects to go quiet within a year.
  watch: Type.Optional(
    Type.Array(
      Type.Object({
        name: NonEmpty,
        version: Type.String(),
        probability: Type.Number({ minimum: 0, maximum: 1 }),
      }),
    ),
  ),
  // The model behind every probability in this result, with its backtest.
  forecastModel: Type.Optional(
    Type.Object({
      version: Type.String(),
      testCutoff: Type.String(),
      precision: Type.Number({ minimum: 0, maximum: 1 }),
      recall: Type.Number({ minimum: 0, maximum: 1 }),
    }),
  ),
  sources: Type.Array(DataSourceStatusDef),
  notChecked: Type.Array(NotCheckedEntryDef),
});

// Catalogue_Entry and Catalogue_Index (Requirement 22).

// `fixes` is the original version this revival fixes; `proofReport` is a Repo_Path (22.2).
export const RevivalVersionDef = Type.Object({
  version: NonEmpty,
  fixes: NonEmpty,
  proofReport: NonEmpty,
});

// Only the count of passing projects is stored: the soul pile spec sets the alive threshold N (22.5).
export const CatalogueEntryDef = Type.Object({
  formatVersion: Type.Literal(CATALOGUE_ENTRY_FORMAT_VERSION),
  original: NonEmpty,
  revival: NonEmpty,
  versions: Type.Array(RevivalVersionDef),
  deadReasons: Type.Array(DeadReasonDef),
  alive: Type.Boolean(),
  passingProjects: Count,
  lastCheckedAt: Type.String(), // ISO 8601 UTC
});

// `entry` is the Repo_Path of the package's Catalogue_Entry (22.7, O18).
export const CatalogueSummaryDef = Type.Object({
  original: NonEmpty,
  revival: NonEmpty,
  latestVersion: NonEmpty,
  alive: Type.Boolean(),
  entry: NonEmpty,
});

export const CatalogueIndexDef = Type.Object({
  formatVersion: Type.Literal(CATALOGUE_INDEX_FORMAT_VERSION),
  items: Type.Array(CatalogueSummaryDef),
});

// The root of each schema file (Requirement 25). `scripts/gen-schema.ts` writes these out.
const DRAFT = "https://json-schema.org/draft/2020-12/schema";
const SCHEMA_BASE = "https://raw.githubusercontent.com/Pratham2994/lich/main/packages/core/schema/";
// Every member of the TaggedValue union, keyed by its `t` (Requirement 2.2, 11.7).
const TAGGED_KINDS = {
  undefined: TUndefinedDef,
  null: TNullDef,
  boolean: TBoolDef,
  number: TNumberDef,
  bigint: TBigIntDef,
  string: TStringDef,
  array: TArrayDef,
  object: TObjectDef,
  date: TDateDef,
  regexp: TRegExpDef,
  error: TErrorDef,
  map: TMapDef,
  set: TSetDef,
  binary: TBinaryDef,
  symbol: TSymbolDef,
  function: TFunctionDef,
  promise: TPromiseDef,
  iterator: TIteratorDef,
  class: TClassDef,
  ref: TRefDef,
  tableRef: TTableRefDef,
  unsupported: TUnsupportedDef,
  redacted: TRedactedDef,
} as const;
// A plain anyOf would report a failure against all 23 kinds at once; branching on `t`
// checks a value against its own kind only, so a failure names one rule.
export const TaggedValueDef = Type.Unsafe<TaggedValue>({
  type: "object",
  required: ["t"],
  properties: { t: { enum: Object.keys(TAGGED_KINDS) } },
  allOf: Object.entries(TAGGED_KINDS).map(([t, def]) => ({
    if: { properties: { t: { const: t } } },
    then: def,
  })),
});
const taggedDefs = { TaggedValue: TaggedValueDef };
export const SoulSchema = Type.Object(SoulDocumentDef.properties, {
  $id: `${SCHEMA_BASE}soul.schema.json`,
  $schema: DRAFT,
  $defs: taggedDefs,
});
export const ProofReportSchema = Type.Object(ProofReportDef.properties, {
  $id: `${SCHEMA_BASE}proof-report.schema.json`,
  $schema: DRAFT,
  $defs: taggedDefs,
});
export const ScanResultSchema = Type.Object(ScanResultDef.properties, {
  $id: `${SCHEMA_BASE}scan-result.schema.json`,
  $schema: DRAFT,
});
export const CatalogueEntrySchema = Type.Object(CatalogueEntryDef.properties, {
  $id: `${SCHEMA_BASE}catalogue-entry.schema.json`,
  $schema: DRAFT,
});
export const CatalogueIndexSchema = Type.Object(CatalogueIndexDef.properties, {
  $id: `${SCHEMA_BASE}catalogue-index.schema.json`,
  $schema: DRAFT,
});

// The file name of each root. The generator and the drift test both read this list, so
// they cannot disagree on which file holds which schema.
export const SCHEMA_FILES = {
  "soul.schema.json": SoulSchema,
  "proof-report.schema.json": ProofReportSchema,
  "scan-result.schema.json": ScanResultSchema,
  "catalogue-entry.schema.json": CatalogueEntrySchema,
  "catalogue-index.schema.json": CatalogueIndexSchema,
} as const;

// One serialisation shared by the generator and the drift test. `JSON.stringify` drops
// TypeBox's symbol-keyed metadata, so only the JSON Schema itself is written.
export function schemaJson(root: object): string {
  return `${JSON.stringify(root, null, 2)}\n`;
}
