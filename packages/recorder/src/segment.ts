import { catalogueEntryPath, originalFromSegment } from "@lich/core";

// catalogueEntryPath(pkg) is "catalogue/entries/<segment>.json".
export function pathSegment(pkg: string): string {
  const path = catalogueEntryPath(pkg);
  const segment = path.slice("catalogue/entries/".length, -".json".length);
  // originalFromSegment throws if the segment is not one core would write, which cannot
  // happen here, but the check keeps this honest if core's path shape ever changes.
  originalFromSegment(segment);
  return segment;
}
