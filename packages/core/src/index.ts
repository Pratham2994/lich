// The Public_API of @lich/core. `schema-defs.ts` stays internal: callers use the JSON Schema files.
// `sha256Hex` and `VALUE_TABLE_THRESHOLD` also stay internal (design D9).
export {
  DEPTH_LIMIT,
  DecodeError,
  PendingError,
  behaviourIdsOf,
  completePending,
  decode,
  encode,
  equalTagged,
} from "./tagged.js";
export type {
  EncodeOptions,
  EncodeResult,
  EqualOptions,
  PendingEvent,
  PendingHandle,
  TArray,
  TArrayItem,
  TBigInt,
  TBinary,
  TBool,
  TClass,
  TDate,
  TError,
  TFunction,
  TIterator,
  TIteratorEnd,
  TMap,
  TNull,
  TNumber,
  TObject,
  TObjectEntry,
  TPromise,
  TRedacted,
  TRef,
  TRegExp,
  TSet,
  TString,
  TSymbol,
  TTableRef,
  TUndefined,
  TUnsupported,
  TaggedValue,
  ValueTable,
} from "./tagged.js";

export { internLargeValues } from "./soul.js";
export type {
  CiProvenance,
  InstanceState,
  NotProvableEntry,
  NotProvableReason,
  RecorderInfo,
  SoulCall,
  SoulCallKind,
  SoulDocument,
  SoulEnvironment,
  SoulSource,
} from "./soul.js";

export type {
  AdvisoryResult,
  DeadReasonEntry,
  DeadReasonKind,
  FailureEntry,
  FixCandidate,
  FixKind,
  GrowthClass,
  MutationResult,
  NodeCompatResult,
  ProofReport,
  ReportDiff,
  ReportTotals,
  SafetyCheck,
  SafetyName,
  SafetyStatus,
  Seed,
  SlowCase,
  SoulUsage,
  TimedInput,
  Verdict,
} from "./report.js";
export { REASON_KINDS_BY_SOURCE } from "./scan.js";

export type {
  Advisory,
  DataSource,
  DataSourceStatus,
  DeadEntry,
  DeadReason,
  DeprecatedVersion,
  Forecast,
  Heartbeat,
  NotCheckedEntry,
  PulsePoint,
  ScanResult,
  ScanStep,
  ScanTier,
} from "./scan.js";

export type {
  CatalogueEntry,
  CatalogueIndex,
  CatalogueSummary,
  RevivalVersion,
} from "./catalogue.js";

export {
  InvalidNameError,
  NameTooLongError,
  PROJECT_ID_PATTERN,
  catalogueEntryPath,
  catalogueIndexPath,
  isValidPackageName,
  npmCachePath,
  originalFromRevivalName,
  originalFromSegment,
  revivalDir,
  revivalHistoryPath,
  revivalName,
  revivalProofReportPath,
  revivalSourceDir,
  revivalSpecPath,
  soulPath,
} from "./afterlife.js";

export { canonicalJson, soulChecksum, verifyChecksum } from "./checksum.js";
export type { JsonValue } from "./checksum.js";

export {
  validateCatalogueEntry,
  validateCatalogueIndex,
  validateProofReport,
  validateScanResult,
  validateSoul,
} from "./validate.js";
export type { FormatError, ValidationResult } from "./validate.js";

export {
  CATALOGUE_ENTRY_FORMAT_VERSION,
  CATALOGUE_INDEX_FORMAT_VERSION,
  PROOF_REPORT_FORMAT_VERSION,
  SCAN_RESULT_FORMAT_VERSION,
  SOUL_FORMAT_VERSION,
} from "./versions.js";
