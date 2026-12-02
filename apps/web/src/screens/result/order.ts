import type { DeadView, StepView, TierView } from "../../lib/view";

// How the report orders, groups and filters its findings, and the one line at
// the top that says where to start. Everything here reads fields the scan
// already returns, so a real scan and the sample sort the same way.

/** The groups in the order they show, each with what it asks of the reader. */
export const TIERS: readonly { tier: TierView; title: string; note: string }[] = [
  { tier: "dead", title: "Dead", note: "No fix exists and nobody maintains it. Revive it or replace it." },
  { tier: "fix-now", title: "Fix now", note: "Malware, or a serious advisory in code that ships." },
  { tier: "plan", title: "Plan", note: "Schedule a review or fix." },
  { tier: "fine", title: "Fine", note: "Quiet but working. Nothing to do." },
];

const TIER_RANK: Readonly<Record<TierView, number>> = { dead: 0, "fix-now": 1, plan: 2, fine: 3 };

/** The four kinds of fix a reader can filter by, and "none" for a package that needs nothing. */
export type FixGroup = "update" | "replace" | "remove" | "revive" | "none";

const FIX_OF: Readonly<Record<StepView, FixGroup>> = {
  update: "update",
  upgrade: "update",
  "update-parent": "update",
  override: "update",
  replace: "replace",
  remove: "remove",
  revive: "revive",
  "use-revival": "revive",
  watch: "none",
  fine: "none",
};

export const FIX_GROUPS: readonly { fix: FixGroup; title: string }[] = [
  { fix: "revive", title: "Revive" },
  { fix: "replace", title: "Replace" },
  { fix: "remove", title: "Remove" },
  { fix: "update", title: "Update" },
  { fix: "none", title: "Nothing to do" },
];

export function fixOf(d: DeadView): FixGroup {
  return FIX_OF[d.step];
}

export type SortKey = "tier" | "pulse" | "fix";
export type Scope = "all" | "direct" | "indirect";
export type Filter = { scope: Scope; fix: FixGroup | "all" };
export const NO_FILTER: Filter = { scope: "all", fix: "all" };

export const SORTS: readonly { key: SortKey; label: string }[] = [
  { key: "tier", label: "Dead first" },
  { key: "pulse", label: "Lowest pulse" },
  { key: "fix", label: "By fix" },
];

const byPulse = (a: DeadView, b: DeadView) => a.pulse - b.pulse || a.letter.localeCompare(b.letter);

/** The default order: dead first, then the lowest pulse in each tier. */
export function reportOrder(list: readonly DeadView[]): DeadView[] {
  return [...list].sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || byPulse(a, b));
}

export function matches(d: DeadView, f: Filter): boolean {
  if (f.scope === "direct" && !d.direct) return false;
  if (f.scope === "indirect" && d.direct) return false;
  return f.fix === "all" || fixOf(d) === f.fix;
}

export type Group = { key: string; title: string; note: string | null; rows: DeadView[]; folded: boolean };

/** The findings that pass the filter, in groups for the chosen order. Empty groups are left out. */
export function groupsOf(list: readonly DeadView[], sort: SortKey, filter: Filter): Group[] {
  const shown = reportOrder(list).filter((d) => matches(d, filter));
  if (sort === "pulse") {
    return shown.length > 0 ? [{ key: "all", title: "", note: null, rows: [...shown].sort(byPulse), folded: false }] : [];
  }
  if (sort === "fix") {
    return FIX_GROUPS.map(({ fix, title }) => ({
      key: fix,
      title,
      note: null,
      rows: shown.filter((d) => fixOf(d) === fix),
      folded: false,
    })).filter((g) => g.rows.length > 0);
  }
  return TIERS.map(({ tier, title, note }) => ({
    key: tier,
    title,
    note,
    rows: shown.filter((d) => d.tier === tier),
    // Fine packages need nothing, so they stay folded unless a filter picked them out.
    folded: tier === "fine" && filter.fix === "all" && filter.scope === "all",
  })).filter((g) => g.rows.length > 0);
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** Why this finding comes first, as the start of a sentence. */
function whyFirst(d: DeadView): string {
  if (d.tier === "dead") return d.revival ? "no fix exists, but a revival does" : "no fix exists";
  if (d.tier === "fix-now") return d.reasons.includes("advisory") ? "it ships a serious security hole" : "it needs a fix now";
  return `its pulse of ${d.pulse} is the lowest`;
}

/** What to do about it, as the end of that sentence. */
function actionFor(d: DeadView): string {
  switch (d.step) {
    case "revive":
      return d.revival ? "switch to it" : "revive it";
    case "use-revival":
      return "switch to it";
    case "replace":
      return d.target ? `replace it with ${d.target}` : "replace it";
    case "remove":
      return "remove it";
    case "update":
    case "upgrade":
      return `${lowerFirst(d.stepLabel)} it`;
    case "update-parent":
      return lowerFirst(d.stepLabel);
    case "override":
      return d.command === null ? "review which versions can change" : "override its version";
    case "watch":
      return "watch it";
    case "fine":
      return "leave it";
  }
}

/** The end of "Start with A: no fix exists, so revive it." after the letter. */
export function startReason(d: DeadView): string {
  return `${whyFirst(d)}, so ${actionFor(d)}.`;
}
