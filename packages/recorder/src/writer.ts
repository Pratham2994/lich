// The per-process event writer. It runs inside each Test_Process, and the Jest setup file bundles
// it as CommonJS, so it must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { threadId } from "node:worker_threads";
import type {
  InstanceState,
  NotProvableEntry,
  PendingEvent,
  SoulCall,
  SoulEnvironment,
  TaggedValue,
} from "@lich/core";
import { pathSegment } from "./segment.js";

// A call's number within one Process_File. The merge turns it into a global Call_Position.
export type LocalCallId = number;

// The Soul_Call fields known before the Target runs. `duringCall` is left out because it holds a
// local call id here, carried as `during` on the event, until the merge rewrites it.
export type CallSkeleton = Omit<SoulCall, "result" | "thrown" | "stateAfter" | "duringCall">;

// Each PendingEvent without `at`: the Settlement_Position is global, so only the merge can set it.
type WithoutAt<E> = E extends unknown ? Omit<E, "at"> : never;
export type SettledEvent = WithoutAt<PendingEvent>;

// A Not_Provable_Entry whose `call` is a local call id in place of a Call_Position.
export type LocalNotProvableEntry = Omit<NotProvableEntry, "call"> & { readonly call?: LocalCallId };

export type RecorderEvent =
  | {
      readonly type: "load";
      readonly env: SoulEnvironment;
      readonly version: string; // from the Target_Copy's package.json
      readonly path: string; // the Target_Copy path
      readonly wrapped: boolean; // the loading code received the Recorder's wrapper
    }
  | { readonly type: "other-copy"; readonly path: string }
  | { readonly type: "mock"; readonly detail: string }
  | {
      readonly type: "call-start";
      readonly id: LocalCallId;
      readonly start: number;
      readonly call: CallSkeleton;
      readonly during?: LocalCallId;
    }
  | {
      readonly type: "call-end";
      readonly id: LocalCallId;
      readonly result?: TaggedValue;
      readonly thrown?: TaggedValue;
      readonly stateAfter?: InstanceState;
    }
  | {
      readonly type: "settle";
      readonly id: LocalCallId;
      readonly pointer: string; // JSON Pointer to the pending part inside the call's result
      readonly settled: SettledEvent;
      readonly time: number;
    }
  | { readonly type: "not-provable"; readonly entry: LocalNotProvableEntry };

// Made once when the module loads. Windows reuses process ids and worker threads share one, so
// all three parts are needed for a name that is unique within the run (12.2, 12.4). Jest loads a
// fresh copy of this module per test file, which gives each test file its own random part (12.3).
const random = randomBytes(4).toString("hex");

export const processIdentity: {
  readonly pid: number;
  readonly threadId: number;
  readonly random: string;
} = Object.freeze({ pid: process.pid, threadId, random });

// Put in front of every Instance_Id and Callback_Id of this process, for example "1234-0-a1b2c3d4-".
export const idPrefix = `${process.pid}-${threadId}-${random}-`;

// `<segment>.<pid>.<threadId>.<random>.jsonl`, the name the merge and `record` match by segment.
export function processFileName(target: string): string {
  return `${pathSegment(target)}.${process.pid}.${threadId}.${random}.jsonl`;
}

let processFile: string | undefined;

// Called once by the Recording_Hook or the Jest setup file. It creates no file, so a Test_Process
// that never loads the Target leaves nothing in the Soul_Dir.
export function configureWriter(soulDir: string, target: string): void {
  processFile = join(soulDir, processFileName(target));
}

// A high-resolution wall-clock reading, comparable across processes, for start and settle times.
export function now(): number {
  return performance.timeOrigin + performance.now();
}

// Appends one JSON line synchronously, so the event is on disk before the recorded call returns
// and survives a worker that is stopped without an `exit` event (4.5, 12.1). The file is opened
// per event instead of kept open, because Jest loads this module once per test file and an open
// descriptor per test file could run a large suite out of descriptors. Errors are thrown to the
// caller, which records the fault; nothing is written to standard output or standard error (12.6).
export function appendEvent(event: RecorderEvent): void {
  if (processFile === undefined) throw new Error("The Recorder's writer was used before configureWriter.");
  appendFileSync(processFile, `${JSON.stringify(event)}\n`, "utf8");
}
