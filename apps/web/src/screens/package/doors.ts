import { packageSheet, skeletonTree } from "../../lib/api";
import type { ScanView } from "../../lib/view";
import type { Route } from "../../router";
import type { DoorInfo } from "./scene";

// The packages of the sample skeleton are alive: they have a drawer, but
// nobody is in it.
const tree = skeletonTree();
export const ALIVE: ReadonlySet<string> = new Set([
  ...tree.cervical,
  ...tree.thoracic.flatMap((p) => [p.name, ...p.children]),
  ...tree.lumbar,
]);

/** This path with some query values changed. A null value removes the key. */
export function queryWith(route: Pick<Route, "path" | "query">, changes: Record<string, string | null>): string {
  const q = new URLSearchParams(route.query);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return route.path + (s ? `?${s}` : "");
}

/** The drawers that carry a name card: one for each dead package of the repo. */
export function doorsFor(scan: ScanView): DoorInfo[] {
  return scan.dead.flatMap((d) => {
    const sheet = packageSheet(d.id);
    return sheet ? [{ no: sheet.drawer, name: d.id, version: d.version, pkg: d.id }] : [];
  });
}
