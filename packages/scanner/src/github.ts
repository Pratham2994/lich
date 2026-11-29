// The `repo-host` Data_Source: GitHub GraphQL, up to 100 repos per query, one alias each.
import type { NotCheckedEntry } from "@lich/core";
import { getJson } from "./http.js";
import type { PackageState, ScanContext, SourceResult } from "./state.js";

const GRAPHQL_URL = "https://api.github.com/graphql";
// Smaller queries answer sooner and run side by side: one query for 100 repos took about 4 s.
const REPOS_PER_QUERY = 25;

const REPO_FIELDS =
  "isArchived archivedAt pushedAt defaultBranchRef { target { ... on Commit { committedDate } } }";

interface RepoTarget {
  owner: string;
  name: string;
  url: string;
  states: PackageState[];
}

interface RepoNode {
  isArchived?: boolean;
  archivedAt?: string | null;
  pushedAt?: string | null;
  defaultBranchRef?: { target?: { committedDate?: string } | null } | null;
}

interface GraphQLError {
  type?: string;
  path?: (string | number)[];
}

type RepoOutcome =
  | { kind: "found"; node: RepoNode }
  | { kind: "not-found" }
  | { kind: "failed" };

export async function checkGitHub(
  states: PackageState[],
  ctx: ScanContext,
): Promise<SourceResult> {
  // Decision 6: without a token the source is not answered, and asking would only hit the
  // anonymous rate limit.
  if (!ctx.githubToken) return { answered: false, notChecked: [] };

  const targets = collectTargets(states);
  if (targets.length === 0) return { answered: true, notChecked: [] };

  const chunks: RepoTarget[][] = [];
  for (let i = 0; i < targets.length; i += REPOS_PER_QUERY) {
    chunks.push(targets.slice(i, i + REPOS_PER_QUERY));
  }

  const results = await Promise.all(chunks.map((chunk) => runQuery(chunk, ctx)));
  if (results.every((r) => r === undefined)) return { answered: false, notChecked: [] };

  const failed = new Set<PackageState>();
  results.forEach((outcomes, i) => {
    const chunk = chunks[i] ?? [];
    chunk.forEach((target, j) => {
      const outcome: RepoOutcome = outcomes?.[j] ?? { kind: "failed" };
      applyOutcome(target, outcome, failed);
    });
  });

  const notChecked: NotCheckedEntry[] = [...failed].map((state) => ({
    package: state.name,
    source: "repo-host",
    reasonKinds: ["archived", "stale"],
  }));
  return { answered: true, notChecked };
}

// Several packages often share one monorepo, so each repo is asked about once. GitHub owner
// and repo names are case-insensitive, hence the lower-case key.
function collectTargets(states: PackageState[]): RepoTarget[] {
  const byKey = new Map<string, RepoTarget>();
  for (const state of states) {
    const repo = state.repo;
    // Decision 8: a repo on another host, or none, gets no check and no Not_Checked_Entry.
    if (!repo || !isGitHubUrl(repo.url)) continue;
    const key = `${repo.owner}/${repo.name}`.toLowerCase();
    const existing = byKey.get(key);
    if (existing) existing.states.push(state);
    else byKey.set(key, { owner: repo.owner, name: repo.name, url: repo.url, states: [state] });
  }
  return [...byKey.values()];
}

function isGitHubUrl(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === "github.com";
  } catch {
    return false;
  }
}

// Returns one outcome per repo in the chunk, or undefined when the whole query failed.
async function runQuery(
  chunk: RepoTarget[],
  ctx: ScanContext,
): Promise<RepoOutcome[] | undefined> {
  const params: string[] = [];
  const fields: string[] = [];
  const variables: Record<string, string> = {};
  chunk.forEach((target, i) => {
    params.push(`$o${i}: String!`, `$n${i}: String!`);
    fields.push(`r${i}: repository(owner: $o${i}, name: $n${i}) { ${REPO_FIELDS} }`);
    variables[`o${i}`] = target.owner;
    variables[`n${i}`] = target.name;
  });
  const query = `query(${params.join(", ")}) { ${fields.join(" ")} }`;

  const res = await getJson(
    ctx.fetch,
    GRAPHQL_URL,
    {
      method: "POST",
      headers: {
        Authorization: `bearer ${ctx.githubToken ?? ""}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
    },
    ctx.timeoutMs,
  );
  if (!res.ok || !isObject(res.data)) return undefined;

  const data = isObject(res.data.data) ? res.data.data : undefined;
  const errors = Array.isArray(res.data.errors) ? (res.data.errors as unknown[]) : [];
  // GitHub answers HTTP 200 even for a bad token or a rate limit, with `errors` and no
  // `data`, so that case is a failed query.
  if (!data) return undefined;

  const errorTypes = new Map<string, string[]>();
  for (const raw of errors) {
    if (!isObject(raw)) continue;
    const err = raw as GraphQLError;
    const alias = Array.isArray(err.path) ? err.path[0] : undefined;
    if (typeof alias !== "string") continue;
    const list = errorTypes.get(alias) ?? [];
    list.push(typeof err.type === "string" ? err.type : "UNKNOWN");
    errorTypes.set(alias, list);
  }

  return chunk.map((_, i): RepoOutcome => {
    const alias = `r${i}`;
    const types = errorTypes.get(alias);
    if (types) {
      // Decision 7: a missing repo is a fact, not a failure to check.
      return types.every((t) => t === "NOT_FOUND") ? { kind: "not-found" } : { kind: "failed" };
    }
    const node = data[alias];
    if (isObject(node)) return { kind: "found", node };
    // A null alias with no error of its own, explained or not by an error with no path,
    // leaves the answer unknown, so the repo was not checked.
    return { kind: "failed" };
  });
}

function applyOutcome(target: RepoTarget, outcome: RepoOutcome, failed: Set<PackageState>): void {
  if (outcome.kind === "not-found") return;
  if (outcome.kind === "failed") {
    for (const state of target.states) {
      state.repoHostFailed = true;
      failed.add(state);
    }
    return;
  }

  const { node } = outcome;
  // Decision 16: the default branch's commit date, because `pushedAt` moves on a push to
  // any branch.
  const committedDate = node.defaultBranchRef?.target?.committedDate;
  for (const state of target.states) {
    if (typeof committedDate === "string") state.lastCommit = committedDate;
    if (node.isArchived === true) {
      // Repos archived before GitHub recorded the date have a null `archivedAt`. An archived
      // repo takes no pushes, so `pushedAt` is the closest known date (Decision 18). The schema
      // needs a string, and an empty one says the date is unknown without inventing one.
      const archivedAt =
        typeof node.archivedAt === "string"
          ? node.archivedAt
          : typeof node.pushedAt === "string"
            ? node.pushedAt
            : "";
      state.reasons.push({ kind: "archived", repoUrl: target.url, archivedAt });
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
