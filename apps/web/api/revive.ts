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
import { lichYml } from "./_lib/lich-yml.js";
import { KIRO_SECRET, lichReviveYml } from "./_lib/lich-revive-yml.js";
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
  /** "ci": no revival yet, so the pull request adds lich-revive.yml and Kiro writes the fix in CI. */
  mode?: "ci";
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
  const { owner, repo, package: pkg, mode } = body as Record<string, unknown>;
  if (mode !== undefined && mode !== "ci") {
    return undefined;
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
  return mode === "ci" ? { owner, repo, pkg, mode } : { owner, repo, pkg };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A branch name may hold `/`, which GitHub reads as part of the ref path, so
// each part is encoded on its own and the slashes stay.
function refPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

function segmentOf(pkg: string): string {
  return revivalDir(pkg).slice("revivals/".length, -1);
}

async function branchSha(
  deps: Deps,
  repoPath: string,
  branch: string,
  token: string,
): Promise<string> {
  const ref = await githubGet<unknown>(
    deps,
    `${repoPath}/git/ref/heads/${refPath(branch)}`,
    token,
  );
  const object = isRecord(ref) ? ref.object : undefined;
  const sha = isRecord(object) ? object.sha : undefined;
  if (typeof sha !== "string" || sha === "") {
    throw new GitHubError(200);
  }
  return sha;
}

async function findOpenPull(
  deps: Deps,
  repoPath: string,
  owner: string,
  branch: string,
  token: string,
): Promise<{ url: string; number: number } | undefined> {
  const query = new URLSearchParams({
    state: "open",
    head: `${owner}:${branch}`,
  });
  const list = await githubGet<unknown>(
    deps,
    `${repoPath}/pulls?${query.toString()}`,
    token,
  );
  if (!Array.isArray(list)) {
    throw new GitHubError(200);
  }
  const first: unknown = list[0];
  if (first === undefined) {
    return undefined;
  }
  return pullAnswer(first);
}

function pullAnswer(pull: unknown): { url: string; number: number } {
  if (
    !isRecord(pull) ||
    typeof pull.html_url !== "string" ||
    typeof pull.number !== "number"
  ) {
    throw new GitHubError(200);
  }
  return { url: pull.html_url, number: pull.number };
}

function answer(
  pull: { url: string; number: number },
  created: boolean,
): Response {
  return Response.json(
    { url: pull.url, number: pull.number, created },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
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
 * installed there or cannot write what the pull request needs.
 */
async function appToken(deps: Deps, env: Env, repoPath: string): Promise<string | Response> {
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
  const missing = REQUIRED_PERMISSIONS.filter(
    (name) => !isRecord(permissions) || permissions[name] !== "write",
  );
  if (missing.length > 0) {
    return errorResponse(403, {
      error: "The Lich GitHub App cannot write to this repo.",
      nextStep: `Give the Lich GitHub App write access to ${missing.join(" and ")} at https://github.com/apps/${encodeURIComponent(env.appSlug)}/installations/new`,
    });
  }
  // Write access to this one repo only, with just the permissions the pull request needs.
  const repo = decodeURIComponent(repoPath.slice(repoPath.lastIndexOf("/") + 1));
  return installationToken(deps, env, installationId, {
    repositories: [repo],
    permissions: { metadata: "read", ...Object.fromEntries(REQUIRED_PERMISSIONS.map((name) => [name, "write" as const])) },
  });
}

interface PullTarget {
  repoPath: string;
  owner: string;
  branch: string;
  defaultBranch: string;
  baseSha: string;
  token: string;
}

/** One commit on Lich's branch with these files, then the pull request, or the one already open. */
async function commitAndOpenPull(
  deps: Deps,
  target: PullTarget,
  files: Array<{ path: string; content: string }>,
  title: string,
  body: string,
): Promise<Response> {
  const { repoPath, owner, branch, defaultBranch, baseSha, token } = target;
  let branchHead: string | undefined;
  try {
    branchHead = await branchSha(deps, repoPath, branch, token);
  } catch (error) {
    if (!(error instanceof GitHubError && error.status === 404)) {
      throw error;
    }
  }
  const tree: Array<{ path: string; mode: string; type: string; sha: string }> =
    [];
  for (const file of files) {
    const blob = await githubSend<unknown>(
      deps,
      "POST",
      `${repoPath}/git/blobs`,
      token,
      { content: file.content, encoding: "utf-8" },
    );
    tree.push({
      path: file.path,
      mode: "100644",
      type: "blob",
      sha: shaOf(blob),
    });
  }
  const parent = branchHead ?? baseSha;
  const newTree = await githubSend<unknown>(
    deps,
    "POST",
    `${repoPath}/git/trees`,
    token,
    { base_tree: parent, tree },
  );
  const commit = await githubSend<unknown>(
    deps,
    "POST",
    `${repoPath}/git/commits`,
    token,
    { message: title, tree: shaOf(newTree), parents: [parent] },
  );
  const commitSha = shaOf(commit);
  if (branchHead === undefined) {
    await githubSend<unknown>(deps, "POST", `${repoPath}/git/refs`, token, {
      ref: `refs/heads/${branch}`,
      sha: commitSha,
    });
  } else {
    // Lich never rewrites history, even on its own branch.
    await githubSend<unknown>(
      deps,
      "PATCH",
      `${repoPath}/git/refs/heads/${refPath(branch)}`,
      token,
      { sha: commitSha, force: false },
    );
  }

  try {
    const pull = await githubSend<unknown>(
      deps,
      "POST",
      `${repoPath}/pulls`,
      token,
      {
        title,
        head: branch,
        base: defaultBranch,
        body,
      },
    );
    return answer(pullAnswer(pull), true);
  } catch (error) {
    // A pull request opened by a second click in the meantime gives 422.
    if (error instanceof GitHubError && error.status === 422) {
      const raced = await findOpenPull(deps, repoPath, owner, branch, token);
      if (raced !== undefined) {
        return answer(raced, false);
      }
    }
    throw error;
  }
}

function shaOf(value: unknown): string {
  const sha = isRecord(value) ? value.sha : undefined;
  if (typeof sha !== "string" || sha === "") {
    throw new GitHubError(200);
  }
  return sha;
}

export function createRevive(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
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

        const names = await readNames(request);
        if (names === undefined) {
          return withCookie(errorResponse(400, BAD_BODY));
        }
        const repoPath = `/repos/${encodeURIComponent(names.owner)}/${encodeURIComponent(names.repo)}`;

        // The user token must see the repo first, so an app installation alone
        // never lets someone open a pull request on a repo they cannot see.
        let defaultBranch: unknown;
        try {
          const repoInfo = await githubGet<unknown>(
            deps,
            repoPath,
            loaded.session.token,
          );
          defaultBranch = isRecord(repoInfo)
            ? repoInfo.default_branch
            : undefined;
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
          return withCookie(await revive(deps, env, names, defaultBranch));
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
