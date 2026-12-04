import type { RevivePull } from "../../lib/api";

// The revival order's wording, shared by the revive screen and the Revive popup on the package
// screen, so the two say the same thing and offer the same buttons where they overlap.

export type Way = "laptop" | "ci";

/** The two places Kiro can write a fix when nobody has revived the package yet. */
export const WAYS: readonly { id: Way; title: string; plan: string; line: string }[] = [
  {
    id: "laptop",
    title: "Kiro on your laptop",
    plan: "Free Kiro plan",
    line: "Install Kiro and the Lich Power, then paste one prompt in your project.",
  },
  {
    id: "ci",
    title: "Kiro in your CI",
    plan: "Paid Kiro plan",
    line: "Add one repo secret. Lich opens a pull request that adds lich-revive.yml, and your CI does the rest.",
  },
];

export function noRevivalLine(pkg: string): string {
  return `Nobody has revived ${pkg} yet, so there is no fixed copy in the afterlife. Kiro writes one: it records the calls your tests make, writes the smallest fix and proves it. Pick where Kiro runs.`;
}

/** What opening the revival's pull request does, before the visitor asks for it. */
export const REVIVAL_PULL_LINE = "Lich can open the pull request for you: it adds the override, the lich.yml check and the proof, on a lich/ branch.";

export function openedLine(pull: RevivePull, repo: string): string {
  return pull.created ? `Pull request #${pull.number} is open in ${repo}.` : `Pull request #${pull.number} was already open in ${repo}.`;
}

export const REVIVAL_CHECK_LINE = "Its lich.yml check replays your tests’ calls against the revival before you merge.";

export const CREDIT_LINE = "Kiro writes the fix on your own Kiro plan. On your laptop the free plan is enough: reviving url-regex took about 22 of its 50 credits.";

/** The live check of one pull request, on Lich. `base` is the package's address. */
export function liveHref(base: string, pr: number): string {
  return `${base}/live?pr=${pr}`;
}

/**
 * The pull request number in a pasted link, when the link is a pull request of this repo:
 * https://github.com/<owner>/<repo>/pull/<n>, with or without /files, a query or a hash.
 * GitHub names are not case sensitive. Anything else gives null.
 */
export function pullNumberFrom(text: string, owner: string, repo: string): number | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || (url.hostname !== "github.com" && url.hostname !== "www.github.com")) return null;
  const [o, r, kind, n] = url.pathname.split("/").filter(Boolean);
  if (o?.toLowerCase() !== owner.toLowerCase() || r?.toLowerCase() !== repo.toLowerCase() || kind !== "pull") return null;
  return n !== undefined && /^[1-9][0-9]{0,8}$/.test(n) ? Number(n) : null;
}
