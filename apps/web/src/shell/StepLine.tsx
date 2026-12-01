import { classes } from "../ui/classes";

// The five steps of the main flow, drawn as X draws them at its final commit:
// a numbered disc and a short word per step, done steps linking back, the
// current one filled, the rest in grey. The short words are what the eye
// reads; screen readers get each step's full name and the next step by name.

export type Step = 1 | 2 | 3 | 4 | 5;

const STEPS: readonly Step[] = [1, 2, 3, 4, 5];

// X's words on the line.
const SHORT: Record<Step, string> = {
  1: "Scan",
  2: "Package",
  3: "Fix",
  4: "Check",
  5: "Proof",
};

// The step names of the main flow, as the requirements give them.
const NAME: Record<Step, string> = {
  1: "Scan a repo",
  2: "Pick a package",
  3: "Pick a fix",
  4: "Watch the check",
  5: "See the soul and the proof",
};

type Props = {
  step: Step;
  /** Where each done step links back to. A done step with no link is plain text. */
  links?: Partial<Record<Step, string>>;
  /** On the dark wall (repos, scanning, install) rather than on paper. */
  dark?: boolean;
  className?: string;
};

export function StepLine({ step, links = {}, dark = false, className }: Props) {
  const next = step < 5 ? NAME[(step + 1) as Step] : null;
  return (
    <div className={classes("flow-steps", dark && "on-dark", className)} data-rd="RD3" data-guide-avoid>
      <ol aria-label="Steps">
        {STEPS.map((s) => {
          const state = s < step ? "done" : s === step ? "now" : "next";
          const href = state === "done" ? links[s] : undefined;
          const inner = (
            <>
              <span className="fs-n" aria-hidden="true">
                {s}
              </span>
              <span className="fs-l" aria-hidden="true">
                {SHORT[s]}
              </span>
              <span className="sr-only">{`Step ${s}: ${NAME[s]}`}</span>
            </>
          );
          return (
            <li key={s} className={`fs-${state}`} aria-current={s === step ? "step" : undefined}>
              {href === undefined ? <span>{inner}</span> : <a href={href}>{inner}</a>}
            </li>
          );
        })}
      </ol>
      {/* The eye finds the next step as the first grey word. A screen reader
          hears the steps one by one, so it is told which comes next. */}
      {next !== null && <p className="sr-only">{`Next: ${next}`}</p>}
    </div>
  );
}
