export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

// A call to the package's main export whose returned value the advisory attacks, for a
// vulnerable value that only an option the soul never passes would build.
export interface AttackEntry {
  readonly args: readonly JsonValue[];
}

// The list form predates entries and stays valid, so old attack files keep working.
export type AdvisoryAttack =
  | readonly string[]
  | { readonly inputs: readonly string[]; readonly entries: readonly AttackEntry[] };

// Advisory id to the attack a user supplies for it.
export type AttackMap = Readonly<Record<string, AdvisoryAttack>>;

// The checker reads both forms through these helpers, because callers may pass a parsed
// attack file straight in without going through the CLI's reader.
export function attackInputs(attack: AdvisoryAttack): readonly string[] {
  return isList(attack) ? attack : attack.inputs;
}

export function attackEntries(attack: AdvisoryAttack): readonly AttackEntry[] {
  return isList(attack) ? [] : attack.entries;
}

// Array.isArray does not narrow a readonly array out of a union, hence the guard.
function isList(attack: AdvisoryAttack): attack is readonly string[] {
  return Array.isArray(attack);
}
