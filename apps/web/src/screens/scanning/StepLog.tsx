import type { ScanStep } from "../../lib/view";
import { PencilTick } from "../../ui/Pencil";

// The scanner's log: one line per step, ticked in pencil when done, with a
// spinner on the step being read and the rest waiting. A stopped scan
// crosses out the step it stopped on and says why. While the scan request is
// out, every step is asked at once: the server answers them all together, so
// no step is shown ahead of another.

type StepState = "done" | "run" | "wait" | "skip" | "failed" | "ask";

// The words X gives each state, for screen readers.
const DETAIL: Record<"run" | "wait" | "skip" | "ask", string> = {
  run: "Reading",
  wait: "Waiting",
  skip: "Skipped",
  ask: "Asked, no answer yet",
};

type Props = {
  steps: readonly ScanStep[];
  /** How many steps are finished. */
  done: number;
  /** False once the exposure has stopped, so no step shows as being read. */
  running: boolean;
  /** Why the scan stopped on the step after the finished ones, when it did. */
  failed?: string;
  /** The scan request is out and nothing has answered yet. */
  asking?: boolean;
};

function stateOf(i: number, done: number, running: boolean, failed: string | undefined, asking: boolean): StepState {
  if (asking) return "ask";
  if (i < done) return "done";
  // After a stop the later steps never run, so they read as skipped, not as waiting for ever.
  if (i > done) return failed !== undefined ? "skip" : "wait";
  if (failed !== undefined) return "failed";
  return running ? "run" : "wait";
}

export function StepLog({ steps, done, running, failed, asking = false }: Props) {
  return (
    <ol className="scan-log" aria-label="Scan steps">
      {steps.map((s, i) => {
        const state = stateOf(i, done, running, failed, asking);
        const detail = state === "done" ? s.detail : state === "failed" ? failed : DETAIL[state];
        return (
          <li key={s.id} className={`sl sl-${state}`}>
            <span className="sl-mark" aria-hidden="true">
              {state === "done" && <PencilTick size="small" />}
              {state === "failed" && (
                <svg viewBox="0 0 20 20">
                  <path d="M4 4 l12 12 M16 4 l-12 12" className="stroke" />
                </svg>
              )}
              {(state === "run" || state === "ask") && <i />}
            </span>
            <span className="sl-label">{s.label}</span>
            <span className="sl-detail">{detail}</span>
            <span className="sr-only">{state}</span>
          </li>
        );
      })}
    </ol>
  );
}
