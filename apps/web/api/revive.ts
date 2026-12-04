import {
  catalogueEntryPath,
  InvalidNameError,
  revivalDir,
  revivalProofReportPath,
  revivalSpecPath,
  validateCatalogueEntry,
  type CatalogueEntry,
  type DeadReason,
} from "@lich/core";
import {
  afterlifeRepo,
  attackPath,
  CatalogueError,
  readAfterlifeText,
  readCatalogueFile,
} from "./_lib/afterlife.js";
import { readEnv, type Deps, type Env } from "./_lib/env.js";
import {
  GitHubError,
  githubGet,
  githubGetRaw,
  githubSend,
} from "./_lib/github.js";
import { appJwt, installationToken } from "./_lib/github-app.js";
import { clearCookie, errorResponse, methodNotAllowed } from "./_lib/http.js";
import {
  fixBranch,
  fixPullBody,
  fixTitle,
  lichFixYml,
  lichUpdatesYml,
  parseFix,
  parseUpdates,
  updatesPullBody,
  updatesTitle,
  UPDATES_BRANCH,
  type FixPlan,
  type UpdatePlan,
} from "./_lib/lich-fix-yml.js";
import { ACTION_MANIFEST_URL, lichYml } from "./_lib/lich-yml.js";
import { answer, branchSha, commitAndOpenPull, findOpenPull, isRecord } from "./_lib/pull.js";
import { KIRO_SECRET, lichReviveYml } from "./_lib/lich-revive-yml.js";
import { REVIVE_BRANCH } from "./_lib/soul-share.js";
import {
  GITHUB_FAILED,
  SERVER_ERROR,
  validRepoName,
} from "./_lib/scan-run.js";
import { loadSession, SESSION_COOKIE } from "./_lib/session.js";

const SIGNED_OUT = {
  error: "You are not signed in.",
  nextStep: "Sign in with GitHub at /api/auth/login.",
};

const SIGN_IN_AGAIN = {
  error: "Your GitHub sign-in has ended.",
  nextStep: "Sign in again at /api/auth/login.",
};

const BAD_BODY = {
  error:
    "The request body must be JSON with a GitHub owner, repo and package name.",
  nextStep: 'Send { "owner": "...", "repo": "...", "package": "..." }.',
};

const NO_REVIVAL = {
  error: "No revival yet: revive it with the Lich Power in Kiro",
  nextStep: "Open the project in Kiro and revive the package with the Lich Power.",
};

const ACTION_RELEASE_PENDING = {
  code: "action-release-unavailable",
  error: "The Lich Action release is pending.",
  nextStep: "Try again after the release is published.",
};

const NO_PACKAGE_JSON = {
  error: "package.json was not found in this repo.",
  nextStep: "Add a package.json to the default branch, then try again.",
};

const BAD_PACKAGE_JSON = {
  error: "package.json in this repo cannot take an override.",
  nextStep:
    "Make package.json a JSON object whose overrides field, if present, is an object, then try again.",
};

const REQUIRED_PERMISSIONS = ["contents", "workflows", "pull_requests"] as const;

/** What the app's token for one request may do, by GitHub App permission name. */
type Need = Readonly<Record<string, "read" | "write">>;

const PULL_WRITE: Need = Object.fromEntries(REQUIRED_PERMISSIONS.map((name) => [name, "write"]));

// Watching a check changes nothing: the pull request, its workflow runs and their check runs.
/** GitHub's permission keys as its settings page names them. */
const PERMISSION_NAMES: Readonly<Record<string, string>> = {
  actions: "Actions",
  checks: "Checks",
  contents: "Contents",
  pull_requests: "Pull requests",
  workflows: "Workflows",
};

const CHECK_READ: Need = { contents: "read", pull_requests: "read", actions: "read", checks: "read" };

const BAD_QUERY = {
  error: "The address must name a GitHub owner, repo, package and pull request number.",
  nextStep: "Ask for /api/revive?owner=...&repo=...&package=...&pr=12.",
};

const NO_PUSH = {
  error: "You cannot push to this repo, so Lich will not open a pull request on it.",
  nextStep: "Ask someone with write access to the repo to open it, or scan a repo you can push to.",
};

function cannotSee(env: Env): { error: string; nextStep: string } {
  return {
    error: "Lich cannot see this repo.",
    nextStep: `Install the Lich GitHub App on it: https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
  };
}

/** Afterlife data that does not have the shape the catalogue promises. Answered as 502. */
class AfterlifeDataError extends Error {
  constructor() {
    super("The afterlife data is not in the expected shape");
    this.name = "AfterlifeDataError";
  }
}

interface ReviveNames {
  owner: string;
  repo: string;
  pkg: string;
  /** "ci": no revival yet, so the pull request adds lich-revive.yml and Kiro writes the fix in CI.
   *  "close-ci": closes that pull request, for a visitor who opened it by mistake or has no key. */
  mode?: "ci" | "close-ci" | "fix" | "updates";
  /** With mode "fix": the Update, Replace or Remove the pull request makes, through lich-fix.yml. */
  fix?: FixPlan;
  /** With mode "updates": every update one pull request makes at once, through lich-fix.yml. */
  updates?: UpdatePlan[];
}

async function readNames(request: Request): Promise<ReviveNames | undefined> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return undefined;
  }
  const { owner, repo, package: pkg, mode, fix, updates } = body as Record<string, unknown>;
  if (mode !== undefined && mode !== "ci" && mode !== "close-ci" && mode !== "fix" && mode !== "updates") {
    return undefined;
  }
  if (mode === "updates") {
    // Several packages in one pull request, so there is no single package name to check.
    if (typeof owner !== "string" || typeof repo !== "string" || !validRepoName(owner, repo)) {
      return undefined;
    }
    const plans = parseUpdates(updates);
    return plans === undefined ? undefined : { owner, repo, pkg: "", mode, updates: plans };
  }
  if (
    typeof owner !== "string" ||
    typeof repo !== "string" ||
    typeof pkg !== "string" ||
    !validRepoName(owner, repo)
  ) {
    return undefined;
  }
  try {
    catalogueEntryPath(pkg);
  } catch (error) {
    if (error instanceof InvalidNameError) {
      return undefined;
    }
    throw error;
  }
  if (mode === "fix") {
    const plan = parseFix(pkg, fix);
    return plan === undefined ? undefined : { owner, repo, pkg, mode, fix: plan };
  }
  return mode === "ci" || mode === "close-ci" ? { owner, repo, pkg, mode } : { owner, repo, pkg };
}

/** The GET asks for the check of one pull request: ?owner=&repo=&package=&pr=. */
function readCheckQuery(request: Request): (ReviveNames & { pr: number }) | undefined {
  const query = new URL(request.url).searchParams;
  const owner = query.get("owner");
  const repo = query.get("repo");
  const pkg = query.get("package");
  const pr = query.get("pr");
  if (owner === null || repo === null || pkg === null || pr === null || !validRepoName(owner, repo) || !/^[1-9][0-9]{0,8}$/.test(pr)) {
    return undefined;
  }
  try {
    catalogueEntryPath(pkg);
  } catch (error) {
    if (error instanceof InvalidNameError) {
      return undefined;
    }
    throw error;
  }
  return { owner, repo, pkg, pr: Number(pr) };
}

function segmentOf(pkg: string): string {
  return revivalDir(pkg).slice("revivals/".length, -1);
}

/** Gives the edited text, or undefined when the file is not a JSON object that can take an override. */
function editPackageJson(
  text: string,
  name: string,
  value: string,
): string | undefined {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(doc)) {
    return undefined;
  }
  if (doc.overrides === undefined) {
    doc.overrides = {};
  }
  const overrides = doc.overrides;
  if (!isRecord(overrides)) {
    return undefined;
  }
  overrides[name] = value;
  // npm refuses an override that conflicts with a direct dependency spec.
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
  ]) {
    const section = doc[field];
    if (isRecord(section) && Object.hasOwn(section, name)) {
      section[name] = value;
    }
  }
  const indentLine = /^([ \t]+)\S/m.exec(text)?.[1];
  const indent =
    indentLine === undefined
      ? 2
      : indentLine.startsWith("\t")
        ? "\t"
        : indentLine.length - indentLine.replace(/^ +/, "").length;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let out = JSON.stringify(doc, null, indent);
  if (eol === "\r\n") {
    out = out.replace(/\n/g, "\r\n");
  }
  if (text.endsWith("\n")) {
    out += eol;
  }
  return out;
}

function reasonPhrase(reason: DeadReason): string {
  switch (reason.kind) {
    case "advisory":
      return reason.advisories.map((advisory) => advisory.id).join(", ");
    case "deprecated":
      return "deprecated on npm";
    case "archived":
      return "source repo archived";
    case "stale":
      return "no release in years";
    case "node-incompatible":
      return "breaks on the next Node.js version";
    case "replaceable":
      return "a maintained replacement exists";
  }
}

interface ProofFacts {
  matched: number;
  replayed: number;
  diffRef: string | undefined;
}

function readProofFacts(text: string): ProofFacts {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new AfterlifeDataError();
  }
  const totals = isRecord(doc) ? doc.totals : undefined;
  if (
    !isRecord(doc) ||
    !isRecord(totals) ||
    typeof totals.recordedMatched !== "number" ||
    typeof totals.recordedReplayed !== "number"
  ) {
    throw new AfterlifeDataError();
  }
  const diff = doc.diff;
  const ref = isRecord(diff) ? diff.ref : undefined;
  return {
    matched: totals.recordedMatched,
    replayed: totals.recordedReplayed,
    diffRef: typeof ref === "string" && ref !== "" ? ref : undefined,
  };
}

function pullBody(
  env: Env,
  name: string,
  revivalAt: string,
  entry: CatalogueEntry,
  facts: ProofFacts,
  segment: string,
): string {
  const { owner, repo } = afterlifeRepo(env);
  const afterlife = `${owner}/${repo}`;
  const reasons = entry.deadReasons.map(reasonPhrase).join("; ");
  const diffLine =
    facts.diffRef === undefined
      ? "- Diff: not in the proof report"
      : `- Diff: ${
          facts.diffRef.startsWith("https://")
            ? facts.diffRef
            : `https://github.com/${afterlife}/blob/main/${facts.diffRef}`
        }`;
  return [
    `Lich revives \`${name}\` with \`${revivalAt}\`.`,
    `Why it is dead: ${reasons}`,
    "",
    `${facts.matched} of ${facts.replayed} recorded calls match.`,
    "",
    `The override in package.json points ${name} at ${revivalAt} everywhere in your dependency tree.`,
    "",
    `- Spec: https://github.com/${afterlife}/tree/main/${revivalSpecPath(name)}`,
    diffLine,
    `- Proof report: \`.lich/proof/${segment}.json\``,
    "",
    "The `lich` check in this pull request records your soul on the base branch and replays it against the revival. Review the diff, then merge when the check passes. Lich never merges.",
    "",
  ].join("\n");
}

/** Steps 4 to 11 of the revive flow. GitHub failures are thrown for the caller's 502. */
async function revive(
  deps: Deps,
  env: Env,
  names: ReviveNames,
  defaultBranch: string,
): Promise<Response> {
  const { owner, repo, pkg } = names;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  if (names.mode === "ci") {
    return reviveInCi(deps, env, names, repoPath, defaultBranch);
  }
  if (names.mode === "close-ci") {
    return closeCiPull(deps, env, names, repoPath);
  }
  if (names.fix !== undefined) {
    const plan = names.fix;
    return workflowPull(deps, env, owner, repoPath, defaultBranch, {
      branch: fixBranch(plan, segmentOf(plan.pkg)),
      yml: (branch) => lichFixYml(plan, branch),
      title: fixTitle(plan),
      body: fixPullBody(plan),
    });
  }
  if (names.updates !== undefined) {
    const plans = names.updates;
    return workflowPull(deps, env, owner, repoPath, defaultBranch, {
      branch: UPDATES_BRANCH,
      yml: () => lichUpdatesYml(plans),
      title: updatesTitle(plans),
      body: updatesPullBody(plans),
    });
  }

  const entryDoc = await readCatalogueFile(deps, env, catalogueEntryPath(pkg));
  if (
    entryDoc === undefined ||
    (isRecord(entryDoc) &&
      Array.isArray(entryDoc.versions) &&
      entryDoc.versions.length === 0)
  ) {
    return errorResponse(404, NO_REVIVAL);
  }
  if (!validateCatalogueEntry(entryDoc).valid) {
    throw new AfterlifeDataError();
  }
  const entry = entryDoc as CatalogueEntry;
  const latest = entry.versions[entry.versions.length - 1];
  if (latest === undefined) {
    return errorResponse(404, NO_REVIVAL);
  }
  const { version, proofReport } = latest;
  try {
    // The version becomes part of an afterlife path, so it must pass core's version rule.
    revivalProofReportPath(pkg, version);
  } catch {
    throw new AfterlifeDataError();
  }

  const app = await appToken(deps, env, repoPath);
  if (app instanceof Response) {
    return app;
  }
  const token = app;

  const segment = segmentOf(pkg);
  const branch = `lich/revive-${segment}`;
  const existing = await findOpenPull(deps, repoPath, owner, branch, token);
  if (existing !== undefined) {
    return answer(existing, false);
  }

  const action = await deps.fetch(ACTION_MANIFEST_URL, {
    method: "HEAD",
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
  if (action?.status === 404) return errorResponse(503, ACTION_RELEASE_PENDING);
  if (!action?.ok) return errorResponse(502, GITHUB_FAILED);

  const proofText = await readAfterlifeText(deps, env, proofReport);
  if (proofText === undefined) {
    throw new AfterlifeDataError();
  }
  const facts = readProofFacts(proofText);
  const attackText = await readAfterlifeText(
    deps,
    env,
    attackPath(pkg, version),
  );

  const baseSha = await branchSha(deps, repoPath, defaultBranch, token);
  const packageJsonText = await githubGetRaw(
    deps,
    `${repoPath}/contents/package.json?ref=${encodeURIComponent(baseSha)}`,
    token,
  );
  if (packageJsonText === undefined) {
    return errorResponse(422, NO_PACKAGE_JSON);
  }

  const revivalAt = `${entry.revival}@${version}`;
  const edited = editPackageJson(packageJsonText, pkg, `npm:${revivalAt}`);
  if (edited === undefined) {
    return errorResponse(422, BAD_PACKAGE_JSON);
  }

  const files: Array<{ path: string; content: string }> = [
    { path: "package.json", content: edited },
    { path: ".github/workflows/lich.yml", content: lichYml(pkg) },
    { path: `.lich/proof/${segment}.json`, content: proofText },
  ];
  if (attackText !== undefined) {
    files.push({ path: `.lich/attacks/${segment}.json`, content: attackText });
  }
  return commitAndOpenPull(deps, { repoPath, owner, branch, defaultBranch, baseSha, token }, files, `Revive ${pkg} with ${revivalAt}`,
    pullBody(env, pkg, revivalAt, entry, facts, segment));
}

/**
 * "Kiro in your CI" for a package with no revival: the pull request adds
 * lich-revive.yml, which runs Kiro headless on the user's own plan and pushes
 * the checked fix to the same pull request.
 */
async function reviveInCi(
  deps: Deps,
  env: Env,
  names: ReviveNames,
  repoPath: string,
  defaultBranch: string,
): Promise<Response> {
  const { owner, pkg } = names;
  const app = await appToken(deps, env, repoPath);
  if (app instanceof Response) {
    return app;
  }
  const token = app;
  const branch = `lich/revive-${segmentOf(pkg)}`;
  const existing = await findOpenPull(deps, repoPath, owner, branch, token);
  if (existing !== undefined) {
    return answer(existing, false);
  }
  const baseSha = await branchSha(deps, repoPath, defaultBranch, token);
  const files = [{ path: ".github/workflows/lich-revive.yml", content: lichReviveYml(pkg, branch) }];
  return commitAndOpenPull(
    deps,
    { repoPath, owner, branch, defaultBranch, baseSha, token },
    files,
    `Revive ${pkg} with Kiro in CI`,
    ciPullBody(pkg),
  );
}

/**
 * Closes the open "Kiro in your CI" pull request for the package, so a visitor who opened it
 * by mistake, or has no paid Kiro plan, can take it back from Lich. The branch stays, so the
 * pull request can be reopened on GitHub. With none open there is nothing to close.
 */
async function closeCiPull(deps: Deps, env: Env, names: ReviveNames, repoPath: string): Promise<Response> {
  const app = await appToken(deps, env, repoPath);
  if (app instanceof Response) {
    return app;
  }
  const existing = await findOpenPull(deps, repoPath, names.owner, `lich/revive-${segmentOf(names.pkg)}`, app);
  if (existing !== undefined) {
    await githubSend<unknown>(deps, "PATCH", `${repoPath}/pulls/${existing.number}`, app, { state: "closed" });
  }
  return Response.json(
    { closed: existing?.number ?? null },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * An Update, Replace or Remove, or every update at once: the pull request adds lich-fix.yml,
 * which makes the change in CI. An open pull request on the same branch is returned as it is.
 */
async function workflowPull(
  deps: Deps,
  env: Env,
  owner: string,
  repoPath: string,
  defaultBranch: string,
  pr: { branch: string; yml: (branch: string) => string; title: string; body: string },
): Promise<Response> {
  const app = await appToken(deps, env, repoPath);
  if (app instanceof Response) {
    return app;
  }
  const token = app;
  const { branch } = pr;
  const existing = await findOpenPull(deps, repoPath, owner, branch, token);
  if (existing !== undefined) {
    return answer(existing, false);
  }
  const baseSha = await branchSha(deps, repoPath, defaultBranch, token);
  return commitAndOpenPull(
    deps,
    { repoPath, owner, branch, defaultBranch, baseSha, token },
    [{ path: ".github/workflows/lich-fix.yml", content: pr.yml(branch) }],
    pr.title,
    pr.body,
  );
}

function ciPullBody(pkg: string): string {
  return [
    `Nobody has revived \`${pkg}\` yet, so this pull request lets Kiro write the fix in your own GitHub Actions, on your own Kiro plan.`,
    "",
    `1. Add a repository secret named \`${KIRO_SECRET}\` (Settings, Secrets and variables, Actions). Kiro makes the key under Settings, API keys; it needs a paid plan.`,
    "2. Re-run the **lich-revive** check on this pull request.",
    "",
    `The workflow records every call your tests make into \`${pkg}\`, lets Kiro write the smallest fix, and checks it against those calls with plain code, no AI. If every call matches, it commits the fixed copy to \`.lich/revivals/\`, its proof report to \`.lich/proof/\` and an override in \`package.json\` to this pull request. Review it and merge it like any change.`,
    "",
    "Lich never spends its own credits on your fix. Close this pull request to stop; nothing else changes.",
  ].join("\n");
}

/**
 * The app's installation token for the repo, or the answer to send when the app is not
 * installed there or lacks a permission the request needs.
 */
async function appToken(deps: Deps, env: Env, repoPath: string, need: Need = PULL_WRITE): Promise<string | Response> {
  let installation: unknown;
  try {
    installation = await githubGet<unknown>(
      deps,
      `${repoPath}/installation`,
      appJwt(env, deps.now()),
    );
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return errorResponse(404, cannotSee(env));
    }
    throw error;
  }
  const installationId = isRecord(installation) ? installation.id : undefined;
  const permissions = isRecord(installation)
    ? installation.permissions
    : undefined;
  if (typeof installationId !== "number") {
    throw new GitHubError(200);
  }
  // A write permission covers a read of the same thing.
  const missing = Object.entries(need)
    .filter(([name, level]) => {
      const held = isRecord(permissions) ? permissions[name] : undefined;
      return held !== "write" && !(level === "read" && held === "read");
    })
    .map(([name]) => name);
  if (missing.length > 0) {
    // An install made before the app asked for a permission keeps the old set until its owner
    // accepts the new one on GitHub; signing in again does not change it.
    const writes = Object.values(need).includes("write");
    const names = missing.map((name) => PERMISSION_NAMES[name] ?? name).join(" and ");
    return errorResponse(403, {
      error: `The Lich app needs ${writes ? "write" : "read"} access to ${names} on this repo.`,
      nextStep: `Open GitHub, accept the new permissions for the Lich app, then try again: https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
    });
  }
  // This one repo only, with just the permissions the request needs.
  const repo = decodeURIComponent(repoPath.slice(repoPath.lastIndexOf("/") + 1));
  return installationToken(deps, env, installationId, {
    repositories: [repo],
    permissions: { metadata: "read", ...need },
  });
}

/** The two Lich workflows a revive pull request can carry: Kiro in CI, or the check of a revival. */
const LICH_WORKFLOWS: Readonly<Record<string, "lich-revive" | "lich">> = {
  ".github/workflows/lich-revive.yml": "lich-revive",
  ".github/workflows/lich.yml": "lich",
};

type StepState = "wait" | "run" | "done" | "fail" | "skip";

/** One step of the Lich job as the live chart needs it. Times are GitHub's ISO times. */
interface CheckStep {
  name: string;
  state: StepState;
  startedAt: string | null;
  endedAt: string | null;
}

type CheckRun = {
  workflow: "lich-revive" | "lich";
  state: "queued" | "running" | "done";
  conclusion: string | null;
  url: string;
  startedAt: string | null;
  endedAt: string | null;
  steps: CheckStep[];
  failure: string | null;
};

/** The answer of the GET: the pull request, the Lich run on it (if any) and the proof it carries. */
interface CheckSummary {
  pull: { number: number; url: string; branch: string; state: "open" | "closed" | "merged"; openedAt: string | null };
  run: CheckRun | null;
  /** With no run yet: the Lich workflow on the head that GitHub should start, or null when there is none. */
  waitsFor: CheckRun["workflow"] | null;
  proof: { verdict: string; matched: number; replayed: number } | null;
  /**
   * Once a Lich revive pull request is merged: whether its soul goes to the afterlife. The
   * webhook shares it from a public repo when the merge carries the soul ("shared"); "private" and
   * "missing" say why not. Null before the merge, and for a pull request that is not a revive.
   */
  afterlife: "shared" | "private" | "missing" | null;
}

const timeOf = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

function stepState(status: unknown, conclusion: unknown): StepState {
  if (status === "in_progress") return "run";
  if (status !== "completed") return "wait";
  if (conclusion === "skipped") return "skip";
  if (conclusion === "success" || conclusion === "neutral") return "done";
  return "fail";
}

// GitHub adds this line to every failed step. It says nothing about why.
const EXIT_LINE = /^Process completed with exit code [0-9]+\.?$/;
const LINE_MAX = 300;

/** The first line of text that says something, without Markdown marks, or null. */
function firstLine(text: unknown): string | null {
  if (typeof text !== "string") return null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[\s#>*-]+/, "").trim();
    if (line !== "" && !EXIT_LINE.test(line)) return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
  }
  return null;
}

/** Why the job failed, in GitHub's own words: the check run's summary, else its first error. */
async function failureLine(deps: Deps, repoPath: string, checkRunId: number, token: string): Promise<string | null> {
  const check = await githubGet<unknown>(deps, `${repoPath}/check-runs/${checkRunId}`, token);
  const output = isRecord(check) ? check.output : undefined;
  const summary = isRecord(output) ? firstLine(output.summary) : null;
  if (summary !== null) return summary;
  // A step's ::error:: line becomes a failure annotation, such as the missing KIRO_API_KEY.
  const notes = await githubGet<unknown>(deps, `${repoPath}/check-runs/${checkRunId}/annotations`, token);
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!isRecord(note) || note.annotation_level !== "failure") continue;
    const line = firstLine(note.message);
    if (line !== null) return line;
  }
  return null;
}

async function runSummary(
  deps: Deps,
  repoPath: string,
  run: Record<string, unknown>,
  workflow: CheckRun["workflow"],
  token: string,
): Promise<CheckRun> {
  if (typeof run.id !== "number" || !Number.isSafeInteger(run.id)) {
    throw new GitHubError(200);
  }
  const answer = await githubGet<unknown>(deps, `${repoPath}/actions/runs/${run.id}/jobs`, token);
  const jobs = isRecord(answer) && Array.isArray(answer.jobs) ? answer.jobs.filter(isRecord) : [];
  // Each Lich workflow has one job. Until GitHub creates it, the run itself says it is queued.
  const job = jobs[0];
  const from = job ?? run;
  const state = from.status === "completed" ? "done" : from.status === "in_progress" ? "running" : "queued";
  const conclusion = state === "done" && typeof from.conclusion === "string" ? from.conclusion : null;
  const steps = (job && Array.isArray(job.steps) ? job.steps : []).filter(isRecord).map((step) => ({
    name: typeof step.name === "string" ? step.name : "",
    state: stepState(step.status, step.conclusion),
    startedAt: timeOf(step.started_at),
    endedAt: timeOf(step.completed_at),
  }));
  // An Actions job is also a check run with the same id.
  const checkRunId = job && typeof job.id === "number" && Number.isSafeInteger(job.id) ? job.id : undefined;
  return {
    workflow,
    state,
    conclusion,
    url: typeof from.html_url === "string" ? from.html_url : "",
    startedAt: timeOf(job ? job.started_at : run.run_started_at),
    endedAt: state === "done" ? timeOf(job ? job.completed_at : run.updated_at) : null,
    steps,
    failure: conclusion === "failure" && checkRunId !== undefined ? await failureLine(deps, repoPath, checkRunId, token) : null,
  };
}

/** The Lich workflow file on the head commit, or null when the pull request carries neither. */
async function workflowOnHead(deps: Deps, repoPath: string, sha: string, token: string): Promise<CheckRun["workflow"] | null> {
  let listing: unknown;
  try {
    listing = await githubGet<unknown>(deps, `${repoPath}/contents/.github/workflows?ref=${encodeURIComponent(sha)}`, token);
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return null;
    }
    throw error;
  }
  const paths = Array.isArray(listing) ? listing.filter(isRecord).map((entry) => entry.path) : [];
  const path = Object.keys(LICH_WORKFLOWS).find((name) => paths.includes(name));
  return path === undefined ? null : (LICH_WORKFLOWS[path] ?? null);
}

/** The proof report the pull request carries, or null when it has none or it cannot be read. */
async function proofOf(deps: Deps, repoPath: string, pkg: string, sha: string, token: string): Promise<CheckSummary["proof"]> {
  const text = await githubGetRaw(
    deps,
    `${repoPath}/contents/.lich/proof/${segmentOf(pkg)}.json?ref=${encodeURIComponent(sha)}`,
    token,
  );
  if (text === undefined) {
    return null;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const totals = isRecord(doc) ? doc.totals : undefined;
  if (!isRecord(doc) || typeof doc.verdict !== "string" || !isRecord(totals)) {
    return null;
  }
  const { recordedMatched: matched, recordedReplayed: replayed } = totals;
  if (typeof matched !== "number" || typeof replayed !== "number") {
    return null;
  }
  return { verdict: doc.verdict, matched, replayed };
}

/**
 * The live check of one pull request: its state, the newest run of a Lich workflow on its
 * branch with each step, and the proof report on its head. It only reads. GitHub failures
 * are thrown for the caller's 502.
 */
/** The same rules the webhook uses to share a merged revive's soul. */
async function afterlifeOf(deps: Deps, repoPath: string, pull: Record<string, unknown>, ref: string, isPublic: boolean, token: string): Promise<CheckSummary["afterlife"]> {
  const head = isRecord(pull.head) ? pull.head : undefined;
  const base = isRecord(pull.base) ? pull.base : undefined;
  const headRepo = head !== undefined && isRecord(head.repo) ? head.repo.full_name : undefined;
  const baseRepo = base !== undefined && isRecord(base.repo) ? base.repo.full_name : undefined;
  // A fork's branch is not Lich's branch, whatever it is called.
  if (!ref.startsWith(REVIVE_BRANCH) || headRepo === undefined || headRepo !== baseRepo) return null;
  if (!isPublic) return "private";
  const mergeSha = typeof pull.merge_commit_sha === "string" ? pull.merge_commit_sha : undefined;
  if (mergeSha === undefined) return "missing";
  const soul = await githubGetRaw(
    deps,
    `${repoPath}/contents/.lich/souls/${encodeURIComponent(ref.slice(REVIVE_BRANCH.length))}.soul.json?ref=${encodeURIComponent(mergeSha)}`,
    token,
  );
  return soul === undefined ? "missing" : "shared";
}

async function readCheck(deps: Deps, env: Env, names: ReviveNames, pr: number, repoPath: string, isPublic: boolean): Promise<Response> {
  const app = await appToken(deps, env, repoPath, CHECK_READ);
  if (app instanceof Response) {
    return app;
  }
  let pull: unknown;
  try {
    pull = await githubGet<unknown>(deps, `${repoPath}/pulls/${pr}`, app);
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return errorResponse(404, {
        error: `Pull request #${pr} is not in ${names.owner}/${names.repo}.`,
        nextStep: `Check the link, then paste the address of a pull request in ${names.owner}/${names.repo}.`,
      });
    }
    throw error;
  }
  const head = isRecord(pull) ? pull.head : undefined;
  const ref = isRecord(head) ? head.ref : undefined;
  const sha = isRecord(head) ? head.sha : undefined;
  if (!isRecord(pull) || typeof pull.html_url !== "string" || typeof ref !== "string" || typeof sha !== "string") {
    throw new GitHubError(200);
  }
  // lich-revive pushes the checked fix as a new commit, which starts no run of its own, so the
  // run is found by the branch (newest first), not by the head commit.
  const runs = await githubGet<unknown>(deps, `${repoPath}/actions/runs?branch=${encodeURIComponent(ref)}&per_page=30`, app);
  const list = isRecord(runs) && Array.isArray(runs.workflow_runs) ? runs.workflow_runs.filter(isRecord) : [];
  let run: CheckRun | null = null;
  for (const found of list) {
    const workflow = typeof found.path === "string" ? LICH_WORKFLOWS[found.path] : undefined;
    if (workflow !== undefined) {
      run = await runSummary(deps, repoPath, found, workflow, app);
      break;
    }
  }
  const merged = timeOf(pull.merged_at) !== null;
  const summary: CheckSummary = {
    pull: {
      number: pr,
      url: pull.html_url,
      branch: ref,
      state: merged ? "merged" : pull.state === "closed" ? "closed" : "open",
      openedAt: timeOf(pull.created_at),
    },
    run,
    // A pull request Kiro opened from a laptop carries no Lich workflow, so nothing will run on it.
    waitsFor: run === null ? await workflowOnHead(deps, repoPath, sha, app) : null,
    proof: await proofOf(deps, repoPath, names.pkg, sha, app),
    afterlife: merged ? await afterlifeOf(deps, repoPath, pull, ref, isPublic, app) : null,
  };
  return Response.json(summary, { status: 200, headers: { "Cache-Control": "no-store" } });
}

export function createRevive(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST" && request.method !== "GET") {
        return methodNotAllowed("GET, POST");
      }
      try {
        const env = readEnv(deps.env);
        const loaded = await loadSession(request, deps, env);
        if ("signedOut" in loaded) {
          return errorResponse(401, SIGNED_OUT);
        }
        if ("refreshFailed" in loaded) {
          return errorResponse(401, SIGN_IN_AGAIN, {
            "Set-Cookie": clearCookie(SESSION_COOKIE),
          });
        }
        // GitHub refresh tokens work once, so a refreshed cookie must reach
        // the browser on every answer from here on.
        const withCookie = (response: Response): Response => {
          if (loaded.setCookie !== undefined) {
            response.headers.append("Set-Cookie", loaded.setCookie);
          }
          return response;
        };

        // GET reads the check of one pull request; POST opens or closes one.
        const check = request.method === "GET" ? readCheckQuery(request) : undefined;
        const names = request.method === "GET" ? check : await readNames(request);
        if (names === undefined) {
          return withCookie(errorResponse(400, request.method === "GET" ? BAD_QUERY : BAD_BODY));
        }
        const repoPath = `/repos/${encodeURIComponent(names.owner)}/${encodeURIComponent(names.repo)}`;

        // The user token must see the repo first, so an app installation alone
        // never lets someone open a pull request on, or read the checks of, a repo they cannot see.
        let defaultBranch: unknown;
        let isPublic = false;
        try {
          const repoInfo = await githubGet<unknown>(
            deps,
            repoPath,
            loaded.session.token,
          );
          defaultBranch = isRecord(repoInfo)
            ? repoInfo.default_branch
            : undefined;
          isPublic = isRecord(repoInfo) && repoInfo.private === false;
          // Seeing a public repo is not enough: the pull request comes from the app, so only a
          // user who could push the change themselves may ask for it.
          const userPermissions = isRecord(repoInfo) ? repoInfo.permissions : undefined;
          if (!isRecord(userPermissions) || userPermissions.push !== true) {
            return withCookie(errorResponse(403, NO_PUSH));
          }
        } catch (error) {
          if (error instanceof GitHubError && error.status === 404) {
            return withCookie(errorResponse(404, cannotSee(env)));
          }
          if (error instanceof GitHubError && error.status === 401) {
            // The user token is dead. Clear the cookie instead of resending it.
            return errorResponse(401, SIGN_IN_AGAIN, {
              "Set-Cookie": clearCookie(SESSION_COOKIE),
            });
          }
          if (error instanceof GitHubError || error instanceof TypeError) {
            return withCookie(errorResponse(502, GITHUB_FAILED));
          }
          throw error;
        }
        if (typeof defaultBranch !== "string" || defaultBranch === "") {
          return withCookie(errorResponse(502, GITHUB_FAILED));
        }

        try {
          return withCookie(
            check !== undefined
              ? await readCheck(deps, env, names, check.pr, repoPath, isPublic)
              : await revive(deps, env, names, defaultBranch),
          );
        } catch (error) {
          if (
            error instanceof GitHubError ||
            error instanceof TypeError ||
            error instanceof CatalogueError ||
            error instanceof AfterlifeDataError
          ) {
            return withCookie(errorResponse(502, GITHUB_FAILED));
          }
          throw error;
        }
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createRevive({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
