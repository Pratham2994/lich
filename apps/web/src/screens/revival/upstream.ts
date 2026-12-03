import { useCallback, useEffect, useState } from "react";
import type { RevivalDetail } from "../../lib/view";

// Offering a revival back to the original package. npm's registry names the
// repo, GitHub says whether it still takes issues, and the issue is written
// here and opened on GitHub, where the visitor reads it and decides to send it.
// Both registries answer browser requests, so nothing goes through Lich.

const SITE = "https://lich-teal.vercel.app";
const AFTERLIFE_REPO = "https://github.com/VarnikaBajpai4/lich-afterlife";

export type GithubRepo = { owner: string; repo: string };

export type Upstream =
  | { state: "loading" }
  | { state: "open"; repo: GithubRepo; url: string }
  | { state: "closed"; repo: GithubRepo; url: string; why: "archived" | "no-issues" }
  | { state: "none" }
  | { state: "error" };

/** The GitHub repo in a package.json `repository` field, in any of the forms npm accepts. */
export function githubRepoOf(repository: unknown): GithubRepo | null {
  const raw = typeof repository === "string" ? repository : typeof repository === "object" && repository !== null ? (repository as { url?: unknown }).url : undefined;
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  const short = /^(?:github:)?([\w.-]+)\/([\w.-]+)$/.exec(text);
  const long = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/.exec(text);
  const m = long ?? short;
  if (!m || !m[1] || !m[2]) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/, "") };
}

/** The registry address of a package's latest manifest; a scoped name keeps its @ and encodes its slash. */
function manifestUrl(pkg: string): string {
  return `https://registry.npmjs.org/${encodeURIComponent(pkg).replace(/^%40/, "@")}/latest`;
}

/**
 * Looks up where the original lives and whether it takes issues. `run` asks again after an error.
 * With `enabled` false it asks nothing: a sample revival never opens a real issue.
 */
export function useUpstream(pkg: string, enabled = true): { upstream: Upstream; run: () => void } {
  const [upstream, setUpstream] = useState<Upstream>({ state: "loading" });
  const [round, setRound] = useState(0);
  const run = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setUpstream({ state: "loading" });
    (async (): Promise<Upstream> => {
      const manifest = await fetch(manifestUrl(pkg));
      if (!manifest.ok) return { state: "error" };
      const repo = githubRepoOf(((await manifest.json()) as { repository?: unknown }).repository);
      if (repo === null) return { state: "none" };
      const url = `https://github.com/${repo.owner}/${repo.repo}`;
      const info = await fetch(`https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`, {
        headers: { Accept: "application/vnd.github+json" },
      });
      // A repo that is gone has nowhere to take an issue.
      if (info.status === 404) return { state: "none" };
      if (!info.ok) return { state: "error" };
      const body = (await info.json()) as { archived?: unknown; has_issues?: unknown; html_url?: unknown };
      const home = typeof body.html_url === "string" ? body.html_url : url;
      if (body.archived === true) return { state: "closed", repo, url: home, why: "archived" };
      if (body.has_issues === false) return { state: "closed", repo, url: home, why: "no-issues" };
      return { state: "open", repo, url: home };
    })().then(
      (u) => live && setUpstream(u),
      () => live && setUpstream({ state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [pkg, round, enabled]);

  return { upstream, run };
}

/** A ready-made issue for the original repo: what is wrong, the fixed copy, how it was checked, and an easy way to say no. */
export function issueUrl(repoUrl: string, d: RevivalDetail): string {
  const calls = d.calls === null ? "the recorded calls" : `${d.calls.toLocaleString("en-US")} recorded calls`;
  const projects = `${d.projects} ${d.projects === 1 ? "project" : "projects"}`;
  const title = `A fixed copy of ${d.pkg} ${d.original} is available`;
  const body = [
    `Hi! \`${d.pkg}\` ${d.original}: ${d.cause}`,
    "",
    `A fixed copy is published as \`${d.name}@${d.version}\`. Before it was published, ${calls} from the tests of ${projects} were replayed against the old and the fixed version. Every answer matched, except the bug.`,
    "",
    `- The revival, its proof and the diff: ${SITE}/afterlife/${encodeURIComponent(d.pkg)}`,
    `- The spec it was written from: \`${d.spec}\` in ${AFTERLIFE_REPO}`,
    "",
    `The change is small. If you would like it in \`${d.pkg}\` itself, it is yours to take as it is. If not, please feel free to close this issue.`,
    "",
    `Thank you for ${d.pkg}.`,
  ].join("\n");
  return `${repoUrl}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
