// The `replacements` Data_Source: a lookup in the vendored copy of module-replacements
// (Decision 9). It reads only the bundled JSON, so it never makes a network request (6.1).
import data from "./replacements.json" with { type: "json" };

export type ReplacementType = "native" | "simple" | "removal" | "documented";

export interface Replacement {
  id: string;
  type: ReplacementType;
  nodeMin?: string; // the `nodejs` engine version, native only
  replacementModule?: string; // documented only, and only when it differs from `id`
}

export interface ReplacementLookup {
  replacements: Replacement[];
  names: string[]; // the names for the `replaceable` reason, in manifest order
}

export const REPLACEMENTS_SOURCE = { source: data.source, version: data.version } as const;

const modules = data.modules as Record<string, Replacement[]>;

// The module is the name a user installs for a documented replacement; for the other types the
// id is the feature or snippet name.
const replacementName = (r: Replacement): string =>
  r.type === "documented" ? (r.replacementModule ?? r.id) : r.id;

// Own-property check, so names such as "constructor" or "__proto__" never hit Object.prototype.
export const lookupReplacements = (name: string): ReplacementLookup | undefined => {
  if (!Object.hasOwn(modules, name)) return undefined;
  const replacements = modules[name];
  if (!replacements || replacements.length === 0) return undefined;
  return { replacements, names: [...new Set(replacements.map(replacementName))] };
};
