import type { DeadView, FixKindView, ReasonWord } from "../../lib/view";
import { Heartbeat } from "./Heartbeat";
import { StepWedge } from "./StepWedge";
import { ThumbFilm } from "./ThumbFilm";

// One finding on the report: its close-up, what is wrong with it, how healthy
// it is, and the advised step. The three doors stay as the other ways in,
// except for a package that needs nothing.

const KINDS: readonly FixKindView[] = ["remove", "replace", "revive"];

// The tags in plain words, for a reader who has never met "advisory" or "stale".
const REASON_TEXT: Readonly<Record<ReasonWord, string>> = {
  advisory: "security hole",
  deprecated: "deprecated",
  archived: "repo archived",
  stale: "no new releases",
};


/** How the Pulse was worked out, in one line: "100 minus 30 (high-risk security hole, no fix), 15 (...)." */
function pulseWorking(d: DeadView): string {
  const lines = d.breakdown.filter((l) => l.points > 0);
  const parts = lines.map((l) => `${l.points} (${l.label.charAt(0).toLowerCase()}${l.label.slice(1)})`);
  const half = d.breakdown.some((l) => l.points === 0) ? " Used only in development, so each counts half." : "";
  return `100 minus ${parts.join(", ")}.${half}`;
}

type Props = {
  dead: DeadView;
  /** The package route, /repo/<owner>/<name>/<package> */
  href: string;
  /** Every dead package of this repo, so the close-up breaks only those. */
  repoDead: readonly string[];
  active: boolean;
  setActive: (id: string | null) => void;
  reduced: boolean;
};

export function Entry({ dead: d, href, repoDead, active, setActive, reduced }: Props) {
  const quiet = d.advised === null;
  return (
    <li
      className={active ? "entry is-active" : "entry"}
      onPointerEnter={() => setActive(d.id)}
      onPointerLeave={() => setActive(null)}
      onFocus={() => setActive(d.id)}
      onBlur={() => setActive(null)}
    >
      <ThumbFilm id={d.id} letter={d.letter} dead={repoDead} reduced={reduced} />
      <div className="entry-main">
        <div className="entry-top">
          <h2 className="entry-name">
            <a href={href}>{d.id}</a> <span className="entry-ver">{d.version}</span>
          </h2>
          <span className={d.revival ? "badge-after yes" : "badge-after no"}>
            {d.revival ? "Revival exists" : "No revival yet"}
          </span>
        </div>
        <ul className="entry-tags" aria-label="Reasons">
          {d.reasons.map((r) => (
            <li key={r}>{REASON_TEXT[r]}</li>
          ))}
          <li className="tag-plain">{d.direct || d.parent === null ? "direct" : `via ${d.parent}`}</li>
          {d.dev && <li className="tag-plain">development only</li>}
          <li className="tag-plain">
            {d.callSites === null
              ? "calls in your code not counted"
              : `${d.callSites} ${d.callSites === 1 ? "call site" : "call sites"}`}
          </li>
        </ul>
        <p className="entry-reason">{d.reasonText}</p>
        <dl className="entry-facts">
          <div className="ef-pulse">
            <dt>
              Pulse <span className="ef-hint">health, 100 is healthy</span>
            </dt>
            <dd>
              <b>{d.pulse}</b>
              <span className="ef-of">of 100</span>
              <StepWedge value={d.pulse} />
              {d.breakdown.some((l) => l.points > 0) && <span className="ef-how">{pulseWorking(d)}</span>}
            </dd>
          </div>
          <div className="ef-beat">
            <dt>
              Heartbeat <span className="ef-hint">releases since 2014</span>
            </dt>
            <dd>
              <Heartbeat
                beat={d.beat}
                onPaper
                label={
                  d.lastRelease === null
                    ? `Release and commit activity for ${d.id} from 2014 to 2026.`
                    : `Release and commit activity for ${d.id} from 2014 to 2026. Last release ${d.lastRelease}, then a flatline.`
                }
              />
              {d.lastRelease !== null && <span className="ef-last">Last release {d.lastRelease}</span>}
            </dd>
          </div>
          {d.forecast !== null && (
            <div className="ef-fore">
              <dt>Forecast</dt>
              <dd>{d.forecast}</dd>
            </div>
          )}
        </dl>
        {!quiet && (
        <div className="entry-fixes" role="group" aria-label={`Fixes for ${d.id}`}>
          {KINDS.map((k) => {
            // The advised button says exactly what the recommendation says ("Replace with ofetch").
            const own = k === d.advised && d.stepLabel !== d.fixes[k].label ? d.stepLabel : undefined;
            // X names the package for screen readers ("Remove left-pad").
            // Where a button has its own words, the name starts with them,
            // so speech control can use what the eye reads.
            return (
              <a
                key={k}
                className={k === d.advised ? "btn btn-small btn-primary" : "btn btn-small btn-ghost"}
                href={`${href}?pick=${k}`}
                aria-label={own === undefined ? `${d.fixes[k].label} ${d.id}` : `${own} for ${d.id}`}
              >
                {own ?? d.fixes[k].label}
              </a>
            );
          })}
        </div>
        )}
        <p className="entry-advice">
          <span className="hand-note">{quiet ? `${d.stepLabel}.` : `Recommended: ${d.stepLabel}.`}</span> {d.advice}
          {d.revival && (
            <>
              {" "}
              <code>{d.revival.name}</code> {d.revival.version} protects {d.revival.projects} projects.
            </>
          )}
        </p>
        {d.command !== null && <code className="entry-cmd">{d.command}</code>}
      </div>
    </li>
  );
}
