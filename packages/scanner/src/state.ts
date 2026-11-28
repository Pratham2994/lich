import type { DeadReason, NotCheckedEntry } from "@lich/core";

export interface PackageState {
  name: string;
  versions: string[];
  direct: boolean;
  path?: string[];
  reasons: DeadReason[];
  lastRelease?: string; // ISO 8601, from the full npm document
  repo?: { owner: string; name: string; url: string; directory?: string };
  lastCommit?: string; // ISO 8601, from GitHub
  repoHostFailed?: boolean; // per-repo error, blocks stale and archived
  npmFailed?: boolean; // per-package npm error, blocks deprecated and stale
}

// Every Data_Source module gets the same context, so tests can swap Fetch and Now in one place.
export interface ScanContext {
  fetch: typeof globalThis.fetch;
  timeoutMs: number;
  now: Date;
  npmConcurrency: number;
  githubToken?: string;
}

export interface SourceResult {
  answered: boolean;
  notChecked: NotCheckedEntry[];
}
