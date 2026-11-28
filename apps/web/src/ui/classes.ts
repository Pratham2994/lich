// Joins a part's own class with the one a screen passes in, leaving out
// empty names so the markup never carries stray spaces.
export function classes(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}
