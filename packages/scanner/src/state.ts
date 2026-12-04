import type { Advisory, DeadReason, NotCheckedEntry } from "@lich/core";

export interface DependencyParent {
  name: string;
  version: string;
  range: string;
  dependency: string; // The requested name can be an npm alias.
  installedVersion: string;
  local?: boolean;
}

export interface AdvisoryEvidence {
  fixedVersions: string[];
  affects: (version: string) => boolean;
  allowsAffectedVersion: (range: string, minimum: string) => boolean;
}

export interface PackageState {
  name: string;
  versions: string[];
  direct: boolean;
  path?: string[];
  pathsByVersion: Map<string, string[]>;
  // Every installed copy (one lockfile entry each) with a shortest path to it, so a review can count
  // the copies of a version and name every package that brings one in.
  copies?: { version: string; path: string[]; parents: string[] }[];
  dev: boolean; // npm marks every installed copy as development only
  requiredBy: DependencyParent[];
  rootRange?: string; // the range the project's own package.json asks for, for a direct name
  rootAliases?: string[];
  reasons: DeadReason[];
  advisoriesByVersion?: Map<string, Advisory[]>;
  advisoryEvidence?: AdvisoryEvidence[];
  lastRelease?: string; // ISO 8601, from the full npm document
  latest?: string; // npm's `latest` tag
  releases?: { version: string; at: string }[]; // every published version and when, from the full document
  created?: string; // when the package was first published
  maintainers?: number; // how many npm maintainers it lists
  latestDeprecated?: boolean; // the `latest` version is deprecated too, so no upgrade escapes it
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
