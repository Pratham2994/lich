// Proof_Report types. Each one is the `Static` type of its definition in `schema-defs.ts`,
// so the type and the JSON Schema cannot drift apart.
import type { Static } from "typebox";
import type {
  AdvisoryResultDef,
  DeadReasonEntryDef,
  DeadReasonKindDef,
  FailureEntryDef,
  FixCandidateDef,
  FixKindDef,
  GrowthClassDef,
  MutationResultDef,
  NodeCompatResultDef,
  ProofReportDef,
  ReportDiffDef,
  ReportTotalsDef,
  SafetyCheckDef,
  SafetyNameDef,
  SafetyStatusDef,
  SeedDef,
  SoulUsageDef,
  TimedInputDef,
  VerdictDef,
} from "./schema-defs.js";

export type SafetyName = Static<typeof SafetyNameDef>;
export type SafetyStatus = Static<typeof SafetyStatusDef>;
export type SafetyCheck = Static<typeof SafetyCheckDef>;
export type GrowthClass = Static<typeof GrowthClassDef>;
export type TimedInput = Static<typeof TimedInputDef>;
export type SlowCase = TimedInput;
export type DeadReasonKind = Static<typeof DeadReasonKindDef>;
export type DeadReasonEntry = Static<typeof DeadReasonEntryDef>;
export type AdvisoryResult = Static<typeof AdvisoryResultDef>;
export type NodeCompatResult = Static<typeof NodeCompatResultDef>;
export type SoulUsage = Static<typeof SoulUsageDef>;
export type ReportTotals = Static<typeof ReportTotalsDef>;
export type Seed = Static<typeof SeedDef>;
export type FailureEntry = Static<typeof FailureEntryDef>;
export type MutationResult = Static<typeof MutationResultDef>;
export type FixKind = Static<typeof FixKindDef>;
export type FixCandidate = Static<typeof FixCandidateDef>;
export type ReportDiff = Static<typeof ReportDiffDef>;
export type Verdict = Static<typeof VerdictDef>;
export type ProofReport = Static<typeof ProofReportDef>;
