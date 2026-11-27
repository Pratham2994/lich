// Soul_Document types. Each one is the `Static` type of its definition in `schema-defs.ts`,
// so the type and the JSON Schema cannot drift apart.
import type { Static } from "typebox";
import type {
  CiProvenanceDef,
  InstanceStateDef,
  NotProvableEntryDef,
  NotProvableReasonDef,
  RecorderInfoDef,
  SoulCallDef,
  SoulCallKindDef,
  SoulDocumentDef,
  SoulEnvironmentDef,
  SoulSourceDef,
} from "./schema-defs.js";

export type SoulEnvironment = Static<typeof SoulEnvironmentDef>;
export type CiProvenance = Static<typeof CiProvenanceDef>;
export type SoulSource = Static<typeof SoulSourceDef>;
export type RecorderInfo = Static<typeof RecorderInfoDef>;
export type NotProvableReason = Static<typeof NotProvableReasonDef>;
export type NotProvableEntry = Static<typeof NotProvableEntryDef>;
export type SoulCallKind = Static<typeof SoulCallKindDef>;
export type InstanceState = Static<typeof InstanceStateDef>;
export type SoulCall = Static<typeof SoulCallDef>;
export type SoulDocument = Static<typeof SoulDocumentDef>;
