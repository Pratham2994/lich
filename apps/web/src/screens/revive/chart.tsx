import { useEffect, useRef, type ReactNode } from "react";
import type { Morgue } from "../package/scene";
import type { StepState } from "./timeline";

// The observation chart's parts, for the sample's recorded run and a real pull request's check:
// the five steps, the pulse trace along the clipboard, and the chest that rises as steps end.

const STEP_WORD: Record<StepState, string> = {
  wait: "waiting",
  run: "running",
  done: "done",
  fail: "failed",
  skip: "skipped",
};

export type ChartRow = {
  id: string;
  label: string;
  state: StepState;
  /** Left out where the row has nothing to say yet */
  detail: ReactNode | null;
  time: ReactNode;
};

export function ChartSteps({ rows }: { rows: readonly ChartRow[] }) {
  return (
    <ol className="lv-steps" aria-label="Steps of the check">
      {rows.map((row) => {
        const s = row.state;
        return (
          <li key={row.id} className={`lv-step s-${s}`}>
            <span className="lv-mark" aria-hidden="true">
              {s === "done" && (
                <svg viewBox="0 0 24 24">
                  <path d="M4 13 L10 18 L20 5" pathLength={1} />
                </svg>
              )}
              {s === "fail" && (
                <svg viewBox="0 0 24 24">
                  <path d="M5 5 L19 19 M19 5 L5 19" pathLength={1} />
                </svg>
              )}
              {s === "run" && <i />}
              {s === "skip" && (
                <svg viewBox="0 0 24 24">
                  <path d="M5 12 H19" pathLength={1} />
                </svg>
              )}
            </span>
            <div className="lv-text">
              <p className="lv-label">
                {row.label}
                <span className="sr-only">{`: ${STEP_WORD[s]}`}</span>
              </p>
              {row.detail !== null && <p className="lv-detail">{row.detail}</p>}
            </div>
            <span className="lv-time">{row.time}</span>
          </li>
        );
      })}
    </ol>
  );
}

// One segment of the trace per step, in viewBox units. A beat is the trace of one heartbeat.
const SEG = 100;
const MID = 20;
const beat = (x: number) => `M${x} ${MID} h30 l6 -4 l5 4 h6 l4 -16 l5 30 l4 -14 h10 l7 -5 l7 5 h16`;

/**
 * The pulse along the chart: a beat for each finished step, a dash running along the step in
 * progress, and a flat line once the check fails. Screen readers get the steps instead.
 */
export function PulseLine({ states, dead }: { states: readonly StepState[]; dead: boolean }) {
  const width = SEG * states.length;
  return (
    <svg className={`lv-pulse${dead ? " dead" : ""}`} viewBox={`0 0 ${width} ${MID * 2}`} aria-hidden="true">
      <path className="lv-pulse-base" d={`M0 ${MID} H${width}`} />
      {!dead &&
        states.map((s, i) =>
          s === "done" ? (
            <path key={`beat-${i}`} className="lv-pulse-beat" d={beat(i * SEG)} pathLength={1} />
          ) : s === "run" ? (
            <path key={`run-${i}`} className="lv-pulse-run" d={`M${i * SEG} ${MID} h${SEG}`} pathLength={1} />
          ) : null,
        )}
    </svg>
  );
}

/** The chest on the slab rises once each time more steps have finished. */
export function useBreaths(morgue: Morgue | null, states: readonly StepState[]): void {
  const done = states.filter((s) => s === "done").length;
  const seen = useRef(done);
  useEffect(() => {
    if (done > seen.current) morgue?.breath();
    seen.current = done;
  }, [morgue, done]);
}
