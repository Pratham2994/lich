import type { ScanResult } from "@lich/core";

export interface ScanCache {
  // Resolves to undefined on a miss; `unknown` already includes it, so lint rejects `unknown | undefined`.
  getCached(key: string): Promise<unknown>;
  putCached(key: string, value: unknown): Promise<void>;
}

export interface RevivalInfo {
  exists: boolean;
  name?: string; // for example "@lich-afterlife/url-regex"
}

export type RevivalLookup = (name: string) => RevivalInfo | Promise<RevivalInfo>;

export interface ScanOptions {
  fetch?: typeof globalThis.fetch; // default: global fetch
  githubToken?: string; // no token: repo-host is not answered
  now?: Date; // default: new Date()
  nodeVersion?: string; // for replacement engines, e.g. "22.12.0"
  revivalLookup?: RevivalLookup; // none: revival { exists: false }
  npmConcurrency?: number; // default 8
  timeoutMs?: number; // default 10_000
  cache?: ScanCache; // typed only; never called in this spec
  validate?: boolean; // default false
}

export function scan(lockfileText: string, options?: ScanOptions): Promise<ScanResult> {
  void lockfileText;
  void options;
  return Promise.reject(new Error("not implemented"));
}
