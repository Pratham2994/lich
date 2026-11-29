// Scan_Result types. Each one is the `Static` type of its definition in `schema-defs.ts`,
// so the type and the JSON Schema cannot drift apart.
import type { Static } from "typebox";
import type { DeadReasonKind } from "./report.js";
import type {
  AdvisoryDef,
  DataSourceDef,
  DataSourceStatusDef,
  DeadEntryDef,
  DeadReasonDef,
  DeprecatedVersionDef,
  ForecastDef,
  HeartbeatDef,
  NotCheckedEntryDef,
  PulsePointDef,
  ScanResultDef,
  ScanStepDef,
  ScanTierDef,
} from "./schema-defs.js";

export type DataSource = Static<typeof DataSourceDef>;
export type DataSourceStatus = Static<typeof DataSourceStatusDef>;
export type Advisory = Static<typeof AdvisoryDef>;
export type DeprecatedVersion = Static<typeof DeprecatedVersionDef>;
export type DeadReason = Static<typeof DeadReasonDef>;
export type Heartbeat = Static<typeof HeartbeatDef>;
export type Forecast = Static<typeof ForecastDef>;
export type DeadEntry = Static<typeof DeadEntryDef>;
export type NotCheckedEntry = Static<typeof NotCheckedEntryDef>;
export type ScanResult = Static<typeof ScanResultDef>;
export type ScanStep = Static<typeof ScanStepDef>;
export type ScanTier = Static<typeof ScanTierDef>;
export type PulsePoint = Static<typeof PulsePointDef>;

// The Dead_Reason kinds whose check depends on each Data_Source (21.14). `stale` uses the
// last release from npm and the last commit from the repo host. `node-incompatible` is
// computed locally, so no source lists it.
export const REASON_KINDS_BY_SOURCE: Readonly<Record<DataSource, readonly DeadReasonKind[]>> =
  Object.freeze({
    advisories: Object.freeze(["advisory"] as const),
    npm: Object.freeze(["deprecated", "stale"] as const),
    "repo-host": Object.freeze(["archived", "stale"] as const),
    replacements: Object.freeze(["replaceable"] as const),
  });
