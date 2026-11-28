import type { ScanStep } from "../../lib/view";
import { PencilTick } from "../../ui/Pencil";

// The scanner's log: one line per step, ticked in pencil when done, with a
// spinner on the step being read and the rest waiting.

type StepState = "done" | "run" | "wait";

// The words X gives each state, for screen readers.
const DETAIL: Record<Exclude<StepState, "done">, string> = {
  run: "Reading",
  wait: "Waiting",
};

type Props = {
  steps: readonly ScanStep[];
  /** How many steps are finished. */
  done: number;
  /** False once the exposure has stopped, so no step shows as being read. */
  running: boolean;
};

export function StepLog({ steps, done, running }: Props) {
  return (
    <ol className="scan-log" aria-label="Scan steps">
      {steps.map((s, i) => {
        const state: StepState = i < done ? "done" : running && i === done ? "run" : "wait";
        return (
          <li key={s.id} className={`sl sl-${state}`}>
            <span className="sl-mark" aria-hidden="true">
              {state === "done" && <PencilTick size="small" />}
              {state === "run" && <i />}
            </span>
            <span className="sl-label">{s.label}</span>
            <span className="sl-detail">{state === "done" ? s.detail : DETAIL[state]}</span>
            <span className="sr-only">{state}</span>
          </li>
        );
      })}
    </ol>
  );
}
