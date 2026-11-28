import type { DeadReason, SoulDocument } from "@lich/core";

export interface SoulInput {
  readonly fileName: string; // shown in the Pointer_Clause, e.g. "souls/my-app.json"
  readonly soul: SoulDocument;
}

export interface AdvisoryDetail {
  readonly summary?: string;
  readonly cwes?: readonly string[]; // e.g. ["CWE-400", "CWE-1333"]
}

export interface SoulToSpecInput {
  readonly packageName: string;
  readonly souls: readonly SoulInput[]; // one or more
  readonly deadReasons: readonly DeadReason[];
  readonly badInputs?: Readonly<Record<string, readonly string[]>>; // Advisory id to attack inputs
  readonly advisoryDetails?: Readonly<Record<string, AdvisoryDetail>>; // Advisory id to details
  readonly specId?: string;
}

export interface SpecFiles {
  readonly ".config.kiro": string;
  readonly "bugfix.md": string;
  readonly "design.md": string;
  readonly "tasks.md": string;
}

export interface SpecOutput {
  readonly folderName: string; // "revive-<Package_Part>"
  readonly files: SpecFiles;
}

export function soulToSpec(input: SoulToSpecInput): SpecOutput {
  void input;
  throw new Error("not implemented");
}
