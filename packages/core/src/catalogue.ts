// Catalogue types. Each one is the `Static` type of its definition in `schema-defs.ts`,
// so the type and the JSON Schema cannot drift apart.
import type { Static } from "typebox";
import type {
  CatalogueEntryDef,
  CatalogueIndexDef,
  CatalogueSummaryDef,
  RevivalVersionDef,
} from "./schema-defs.js";
export type RevivalVersion = Static<typeof RevivalVersionDef>;
export type CatalogueEntry = Static<typeof CatalogueEntryDef>;
export type CatalogueSummary = Static<typeof CatalogueSummaryDef>;
export type CatalogueIndex = Static<typeof CatalogueIndexDef>;
