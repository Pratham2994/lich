// The public API of @lich/checker. The types are exported so that later specs can write
// Extensions and read results against the same shapes (19.7).
export { check } from "./check.js";
export { attackEntries, attackInputs, extensionsFor } from "./safety/index.js";
export type { AdvisoryAttack, AttackEntry, AttackMap, ExtrasOptions, JsonValue } from "./safety/index.js";
export { CheckError } from "./errors.js";
export type { CheckErrorCode } from "./errors.js";
export type {
  CallOutcome,
  CheckInput,
  CheckResult,
  DependencyPin,
  EnvironmentMismatchResult,
  Extension,
  ExtensionContext,
  ExtensionReplayOptions,
  ExtensionResult,
  FinishMessage,
  FinishedMessage,
  FirstDifference,
  InstalledSides,
  Invocation,
  Limits,
  LiveEnv,
  LoadFailedMessage,
  LoadMessage,
  NetworkAttempt,
  NotRunReason,
  OldPackage,
  OutcomeParts,
  ParentMessage,
  RanMessage,
  ReadyMessage,
  RegExpSource,
  RebuildMessage,
  RebuiltMessage,
  ReplayedCall,
  ReportPatch,
  ReportResult,
  Restriction,
  ResumeMessage,
  RunMessage,
  RunningMessage,
  SideFolder,
  SoulReplay,
  ValueUpdate,
  WorkerMessage,
} from "./protocol.js";
