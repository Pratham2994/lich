// The mocked status of a Recording_Run, from the events of every Process_File (Requirement 15).
import type { NotProvableEntry } from "@lich/core";
import type { RecorderEvent } from "./writer.js";

export function mockedStatus(events: readonly RecorderEvent[]): {
  readonly mocked: boolean;
  readonly entry?: NotProvableEntry;
} {
  let loaded = false;
  let replaced = false;
  let calls = 0;
  for (const event of events) {
    if (event.type === "load") {
      loaded = true;
      // A load whose code did not get the wrapper is the same sign as a `mock` event (15.3).
      if (!event.wrapped) replaced = true;
    } else if (event.type === "mock") {
      replaced = true;
    } else if (event.type === "call-start") {
      calls += 1;
    }
  }

  // A replacement is checked first because it explains the other two signs: a mocked Target
  // may never load, or load and get no calls. Naming the cause tells "replaced" from "unused" (R-D4).
  if (replaced) return mocked("A mock replaced the Target, so the code under test did not get the Recorder's wrapper.");
  if (!loaded) return mocked("The Target never loaded in any Test_Process.");
  if (calls === 0) return mocked("The Target loaded but got no calls.");
  return { mocked: false };
}

function mocked(detail: string): { readonly mocked: true; readonly entry: NotProvableEntry } {
  return { mocked: true, entry: { reason: "mocked", detail } };
}
