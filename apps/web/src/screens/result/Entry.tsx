import { useState, type KeyboardEvent, type MouseEvent } from "react";
import type { DeadView, FixKindView, ReasonWord } from "../../lib/view";
import { classes } from "../../ui/classes";
import { Heartbeat } from "./Heartbeat";
import { TIERS } from "./order";
import { StepWedge } from "./StepWedge";
import { ThumbFilm } from "./ThumbFilm";

// One finding on the report as one compact row: its letter, name, why, pulse
// and the advised fix. The close-up, the heartbeat, the forecast and the other
// two doors open inside the row, so a long list still reads at a glance.

const KINDS: readonly FixKindView[] = ["remove", "replace", "revive"];

// The tags in plain words, for a reader who has never met "advisory" or "stale".
const REASON_TEXT: Readonly<Record<ReasonWord, string>> = {
  advisory: "security hole",
  deprecated: "deprecated",
  archived: "repo archived",
  stale: "no new releases",
};

const TIER_TITLE: ReadonlyMap<string, string> = new Map(TIERS.map((t) => [t.tier, t.title]));

// A security hole line as the scanner words it: "2 × high-risk security hole, fixed in 7.12.0".
const HOLE_LINE = /^(?:\d+ × )?(.+ security hole), (fixed in .+|no fix)$/i;

/** Group matching advisories so the reason stays readable for packages with many findings. */
function pulseWorking(d: DeadView): string {
  const groups = new Map<string, { count: number; words: string }>();
  for (const l of d.breakdown) {
    if (l.points <= 0) continue;
    const m = HOLE_LINE.exec(l.label);
    const hole = m?.[1]?.toLowerCase();
    const key = hole === undefined ? l.label : `${hole}|${m?.[2]?.toLowerCase() === "no fix" ? "no" : "yes"}`;
    const g = groups.get(key);
    if (g) {
      g.count += l.count;
      continue;
    }
    groups.set(key, { count: l.count, words: hole ?? `${l.label.charAt(0).toLowerCase()}${l.label.slice(1)}` });
  }
  const parts = [...groups.entries()].map(([key, g]) => {
    if (!key.includes("|")) return g.words;
    const fix = key.endsWith("|yes") ? "with a fix" : "with no fix";
    return `${g.count === 1 ? `a ${g.words}` : `${g.count} ${g.words}s`} ${fix}`;
  });
  const reasons = new Intl.ListFormat("en-GB").format(parts);
  const exposure = d.dev ? " Development-only findings weigh less in this score." : "";
  return `This score reflects ${reasons}.${exposure}`;
}

/** The row's short why: the reasons in plain words, then where it sits. */
function whyOf(d: DeadView): string {
  const where = d.direct || d.parent === null ? "direct" : `via ${d.parent}`;
  const advisory = d.advisories.some((a) => a.severity === "critical")
    ? "critical advisory"
    : d.advisories.some((a) => a.severity === "high")
      ? "high-severity advisory"
      : REASON_TEXT.advisory;
  // "development only" sits beside the severity, before the path, so a narrow row that runs out
  // of room never cuts the word that explains why a critical advisory is in Plan.
  return [...d.reasons.map((r) => (r === "advisory" ? advisory : REASON_TEXT[r])), ...(d.dev ? ["development only"] : []), where].join(" · ");
}

/** The advised door's words, as the recommendation says them ("Replace with ofetch"). */
function ownLabel(d: DeadView, k: FixKindView): string | undefined {
  return k === d.advised && d.stepLabel !== d.fixes[k].label ? d.stepLabel : undefined;
}

type Props = {
  dead: DeadView;
  /** The package route, /repo/<owner>/<name>/<package> */
  href: string;
  /** Every dead package of this repo, so the close-up breaks only those. */
  repoDead: readonly string[];
  active: boolean;
  /** The pointer or the focus came onto this row. */
  onEnter: (id: string) => void;
  onLeave: () => void;
  open: boolean;
  onToggle: (id: string) => void;
  /** Shown when the rows are not grouped by tier, so the tier still reads. */
  showTier: boolean;
  /** Just picked on the film: the row flashes once. */
  found: boolean;
  reduced: boolean;
};

export function Entry({ dead: d, href, repoDead, active, onEnter, onLeave, open, onToggle, showTier, found, reduced }: Props) {
  // The close-up is a WebGL film, so it is made the first time the row opens and kept after.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const moreId = `more-${d.id}`;
  const quiet = d.advised === null;
  const advised = d.advised;

  // A click on the row's plain parts opens it, as the toggle does. Links and buttons keep their own click.
  const onRowClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("a, button")) return;
    onToggle(d.id);
  };
  const onToggleKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape" && open) onToggle(d.id);
  };

  return (
    <li
      className={classes("row", `row-${d.tier}`, active && "is-active", open && "is-open", found && "is-found")}
      data-id={d.id}
      onPointerEnter={() => onEnter(d.id)}
      onPointerLeave={onLeave}
      onFocus={() => onEnter(d.id)}
      onBlur={onLeave}
    >
      <div className="row-line" onClick={onRowClick}>
        <span className="row-letter hand-note" aria-hidden="true">
          {d.letter}
        </span>
        <h3 className="row-name">
          <a href={href} data-row-link>
            {d.id}
          </a>{" "}
          <span className="row-ver">{d.versions.length > 1 ? `${d.versions.length} versions` : d.version}</span>
        </h3>
        <p className="row-why">
          {showTier && <span className={classes("row-tier", `row-tier-${d.tier}`)}>{TIER_TITLE.get(d.tier)}</span>}
          {whyOf(d)}
        </p>
        <span className="row-pulse" aria-label={`Pulse ${d.pulse} of 100`}>
          <b>{d.pulse}</b>
          <StepWedge value={d.pulse} />
        </span>
        <div className="row-fix" role="group" aria-label={`Fixes for ${d.id}`}>
          {advised === null ? (
            <span className="row-quiet">{d.stepLabel}</span>
          ) : (
            <a
              className="btn btn-small btn-ghost"
              href={`${href}?pick=${advised}`}
              // X names the package for screen readers ("Remove left-pad"). Where a button has its
              // own words, the name starts with them, so speech control can use what the eye reads.
              aria-label={
                ownLabel(d, advised) === undefined
                  ? `${d.fixes[advised].label} ${d.id}`
                  : `${ownLabel(d, advised) ?? ""} for ${d.id}`
              }
            >
              {ownLabel(d, advised) ?? d.fixes[advised].label}
            </a>
          )}
        </div>
        <button
          type="button"
          className="row-toggle"
          aria-expanded={open}
          aria-controls={moreId}
          aria-label={`More about ${d.id}`}
          onClick={() => onToggle(d.id)}
          onKeyDown={onToggleKey}
        >
          <i aria-hidden="true" />
        </button>
      </div>

      <div className="row-more" id={moreId} inert={!open}>
        <div className="row-more-inner">
          {seen && (
            <div className="row-detail">
              <ThumbFilm id={d.id} letter={d.letter} dead={repoDead} reduced={reduced} />
              <div className="row-body">
                <p className="row-reason">
                  {d.reasonText}
                  {/* An indirect finding names its parent; say the parent itself is fine when the scan did not flag it. */}
                  {!d.direct && d.parent !== null && !repoDead.includes(d.parent) && (
                    <> {d.parent} itself is fine; it pulls in this copy of {d.id}.</>
                  )}
                </p>
                <ul className="row-tags" aria-label="Facts">
                  <li>{d.direct || d.parent === null ? "direct" : d.path.length > 1 ? d.path.join(" › ") : `via ${d.parent}`}</li>
                  {d.dev && <li>development only</li>}
                  {/* A real scan reads only the lockfile, so it has no call count to show. */}
                  {d.callSites !== null && <li>{`${d.callSites} ${d.callSites === 1 ? "call site" : "call sites"}`}</li>}
                  <li className={d.revival ? "is-yes" : undefined}>{d.revival ? "Revival exists" : "No revival yet"}</li>
                </ul>
                <dl className="row-facts">
                  {d.breakdown.some((l) => l.points > 0) && (
                    <div>
                      <dt>Pulse {d.pulse}</dt>
                      <dd>{pulseWorking(d)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Heartbeat</dt>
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
                      {d.lastRelease !== null && <span className="row-last">Last release {d.lastRelease}</span>}
                    </dd>
                  </div>
                  {d.forecast !== null && (
                    <div>
                      <dt>Forecast</dt>
                      <dd>{d.forecast}</dd>
                    </div>
                  )}
                </dl>
                <p className="row-advice">
                  <span className="hand-note">{quiet ? `${d.stepLabel}.` : `Recommended: ${d.stepLabel}.`}</span> {d.advice}
                  {d.revival && (
                    <>
                      {" "}
                      <code>{d.revival.name}</code> {d.revival.version} protects {d.revival.projects} projects.
                    </>
                  )}
                </p>
                {d.command !== null && <code className="row-cmd">{d.command}</code>}
                {!quiet && (
                  <div className="row-doors" role="group" aria-label={`Every fix for ${d.id}`}>
                    {/* The recommended fix leads, in ink, so the row ends on the step it advises. */}
                    {(advised === null ? KINDS : [advised, ...KINDS.filter((k) => k !== advised)]).map((k) => (
                      <a
                        key={k}
                        className={classes("btn btn-small", k === advised ? "btn-primary" : "btn-ghost")}
                        href={`${href}?pick=${k}`}
                        aria-label={
                          ownLabel(d, k) === undefined ? `${d.fixes[k].label} ${d.id}` : `${ownLabel(d, k) ?? ""} for ${d.id}`
                        }
                      >
                        {ownLabel(d, k) ?? d.fixes[k].label}
                      </a>
                    ))}
                    <a className="row-open" href={href}>
                      Open {d.id}
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
