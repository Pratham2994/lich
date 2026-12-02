// The Lich check that lich.yml runs on every pull request. Plain JavaScript with Node built-ins
// only, so the action needs no build step and no install.
import { spawnSync } from "node:child_process";
import { Buffer } from "node:buffer";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";

const COMMENT_MARKER = "<!-- lich-check -->";
const STATUS_CONTEXT = "lich";
const MARK = "node_modules/";
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";
const LOCK_MESSAGE = "Update package-lock.json for the Lich revival";

// Read once and removed from process.env, because `lich-cli record` runs the user's own tests
// and no child process may see a write token.
const token = process.env["LICH_GITHUB_TOKEN"] ?? "";
delete process.env["LICH_GITHUB_TOKEN"];

class StepError extends Error {}

/** @param {string} message @returns {never} */
function fail(message) {
  throw new StepError(message);
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} name @returns {string | undefined} */
function env(name) {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

// Package names and path segments follow packages/core/src/afterlife.ts (npmNameProblem,
// isSimple, escapeName and acceptName). This script cannot import TypeScript without a build,
// so the rule is copied here and must change with core.
const URL_SAFE = /^[A-Za-z0-9\-_.!~*'()]+$/;
const SCOPED = /^@([^/]+)\/([^/]+)$/;
const SIMPLE = /^[a-z0-9][a-z0-9-]*$/;
const DEVICE_WORD = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const KEPT = /^[a-z0-9-]$/;

/** @param {string} name @returns {boolean} */
function isValidPackageName(name) {
  if (name.length === 0 || name.length > 214 || /^[.\-_]/.test(name)) return false;
  if (name.startsWith("@")) {
    const match = SCOPED.exec(name);
    if (match === null) return false;
    const scope = match[1] ?? "";
    const part = match[2] ?? "";
    return URL_SAFE.test(scope) && URL_SAFE.test(part) && !part.startsWith(".");
  }
  return URL_SAFE.test(name);
}

/** @param {number} unit @returns {string} */
function escapeUnit(unit) {
  return `_${unit.toString(16).padStart(4, "0")}`;
}

/** @param {string} name @returns {string} */
function segment(name) {
  if (SIMPLE.test(name) && !DEVICE_WORD.test(name)) return name;
  if (DEVICE_WORD.test(name)) return escapeUnit(name.charCodeAt(0)) + name.slice(1);
  let out = "";
  for (let i = 0; i < name.length; i++) {
    const char = name.charAt(i);
    out += KEPT.test(char) ? char : escapeUnit(name.charCodeAt(i));
  }
  return out;
}

/**
 * @typedef {{ status: number | null, stdout: string }} RunResult
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd: string, capture?: boolean, shell?: boolean }} options
 * @returns {RunResult}
 */
function run(command, args, options) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: process.env,
    shell: options.shell === true,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: options.capture === true ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  return { status: result.status, stdout: typeof result.stdout === "string" ? result.stdout : "" };
}

// npm and npx run as `node <cli.js>` so no shell is needed. The JS entry sits beside the Node
// binary in every official Node install; only an unusual Windows install falls back to a shell.
/** @param {"npm" | "npx"} tool @returns {{ command: string, prefix: string[], shell: boolean }} */
function npmTool(tool) {
  const file = `${tool}-cli.js`;
  const nodeDir = dirname(process.execPath);
  const candidates = [
    join(nodeDir, "..", "lib", "node_modules", "npm", "bin", file),
    join(nodeDir, "node_modules", "npm", "bin", file),
  ];
  const execPath = env("npm_execpath");
  if (execPath !== undefined && basename(execPath) === "npm-cli.js") {
    candidates.unshift(join(dirname(execPath), file));
  }
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found !== undefined) return { command: process.execPath, prefix: [found], shell: false };
  return { command: tool, prefix: [], shell: process.platform === "win32" };
}

/** @param {string[]} args @param {string} cwd @returns {number | null} */
function npm(args, cwd) {
  const tool = npmTool("npm");
  return run(tool.command, [...tool.prefix, ...args], { cwd, shell: tool.shell }).status;
}

/** @param {string[]} args @param {string} cwd @returns {number | null} */
function lichCli(args, cwd) {
  const entry = env("LICH_CLI");
  if (entry !== undefined) return run(process.execPath, [entry, ...args], { cwd }).status;
  const version = env("LICH_CLI_VERSION") ?? fail("The cli-version input is not set");
  const tool = npmTool("npx");
  return run(tool.command, [...tool.prefix, "--yes", `lich-cli@${version}`, ...args], { cwd, shell: tool.shell })
    .status;
}

/** @param {string[]} args @param {string} cwd @returns {RunResult} */
function git(args, cwd) {
  return run("git", args, { cwd, capture: true });
}

/** @param {string} workspace @returns {string[]} */
function readPackages(workspace) {
  const dir = join(workspace, ".lich", "proof");
  const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".json")) : [];
  /** @type {Set<string>} */
  const names = new Set();
  for (const file of files) {
    let doc;
    try {
      doc = /** @type {unknown} */ (JSON.parse(readFileSync(join(dir, file), "utf8")));
    } catch {
      return fail(`.lich/proof/${file} is not valid JSON`);
    }
    const name = isRecord(doc) ? doc["package"] : undefined;
    if (typeof name !== "string" || !isValidPackageName(name)) {
      return fail(`.lich/proof/${file} has no valid "package" name`);
    }
    names.add(name);
  }
  if (names.size === 0) fail("No proof files in .lich/proof");
  return [...names].sort();
}

/** @param {string} lockText @param {string} pkg @returns {{ name: string, version: string, integrity: string }[]} */
function pinsFor(lockText, pkg) {
  /** @type {unknown} */
  const doc = JSON.parse(lockText);
  const packages = isRecord(doc) ? doc["packages"] : undefined;
  if (!isRecord(packages)) fail('The base package-lock.json has no "packages" map');
  const ownKey = `${MARK}${pkg}`;
  /** @type {{ name: string, version: string, integrity: string }[]} */
  const pins = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const [key, entry] of Object.entries(packages)) {
    if (key === ownKey || !key.includes(MARK) || !isRecord(entry)) continue;
    const version = entry["version"];
    const integrity = entry["integrity"];
    if (typeof version !== "string" || typeof integrity !== "string") continue;
    const name = key.slice(key.lastIndexOf(MARK) + MARK.length);
    const id = `${name}@${version}`;
    if (seen.has(id)) continue;
    seen.add(id);
    pins.push({ name, version, integrity });
  }
  return pins;
}

/**
 * @typedef {{ pkg: string, verdict: string, report: Record<string, unknown> | undefined, hasAttack: boolean }} Outcome
 * @param {string} file @param {string} pkg @param {boolean} hasAttack @returns {Outcome}
 */
function readOutcome(file, pkg, hasAttack) {
  try {
    /** @type {unknown} */
    const doc = JSON.parse(readFileSync(file, "utf8"));
    if (isRecord(doc) && typeof doc["verdict"] === "string") {
      return { pkg, verdict: doc["verdict"], report: doc, hasAttack };
    }
  } catch {
    // A missing or unreadable report is the verdict `missing`.
  }
  return { pkg, verdict: "missing", report: undefined, hasAttack };
}

/** @param {unknown} value @returns {unknown[]} */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** @param {Outcome} outcome @returns {string} */
function block(outcome) {
  const lines = [`### ${outcome.pkg}`, `Verdict: ${outcome.verdict}`];
  const report = outcome.report;
  if (report === undefined) return [...lines, "No report"].join("\n");
  const totals = isRecord(report["totals"]) ? report["totals"] : {};
  lines.push(`${String(totals["recordedMatched"])} of ${String(totals["recordedReplayed"])} calls match`);
  lines.push("Safety checks:");
  for (const check of list(report["safety"])) {
    if (isRecord(check)) lines.push(`- ${String(check["name"])}: ${String(check["status"])}`);
  }
  lines.push("Attack timings:");
  if (!outcome.hasAttack) {
    lines.push("No attack file");
  } else {
    const before = lines.length;
    for (const advisory of list(report["advisories"])) {
      if (!isRecord(advisory)) continue;
      list(advisory["attackTimings"]).forEach((timing, i) => {
        if (!isRecord(timing)) return;
        const oldMs = Math.round(Number(timing["oldMs"]));
        const newMs = Math.round(Number(timing["newMs"]));
        lines.push(`- ${String(advisory["advisoryId"])} input ${i + 1}: old ${oldMs} ms, new ${newMs} ms`);
      });
    }
    if (lines.length === before) lines.push("No attack timings in the report");
  }
  return lines.join("\n");
}

/** @param {Outcome[]} outcomes @returns {string} */
function commentText(outcomes) {
  return `${[COMMENT_MARKER, ...outcomes.map(block)].join("\n\n")}\n`;
}

class GitHubError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(`GitHub answered ${status}`);
    this.status = status;
  }
}

/**
 * The token goes only in the Authorization header, and an error carries only the status.
 * @param {"GET" | "POST" | "PATCH"} method @param {string} path @param {unknown} [body]
 * @returns {Promise<unknown>}
 */
async function github(method, path, body) {
  const origin = env("GITHUB_API_URL") ?? "https://api.github.com";
  /** @type {Record<string, string>} */
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "lich-check",
  };
  /** @type {RequestInit} */
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await globalThis.fetch(`${origin}${path}`, init);
  } catch {
    throw new GitHubError(0);
  }
  if (!response.ok) throw new GitHubError(response.status);
  try {
    return /** @type {unknown} */ (await response.json());
  } catch {
    throw new GitHubError(response.status);
  }
}

/** @param {string} repo @param {number} number @param {string} text @returns {Promise<void>} */
async function postComment(repo, number, text) {
  /** @type {number | undefined} */
  let existing;
  for (let page = 1; existing === undefined; page++) {
    const comments = list(await github("GET", `/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`));
    const found = comments.find((c) => isRecord(c) && typeof c["body"] === "string" && c["body"].includes(COMMENT_MARKER));
    if (isRecord(found) && typeof found["id"] === "number") existing = found["id"];
    if (comments.length < 100) break;
  }
  if (existing !== undefined) {
    await github("PATCH", `/repos/${repo}/issues/comments/${existing}`, { body: text });
  } else {
    await github("POST", `/repos/${repo}/issues/${number}/comments`, { body: text });
  }
}

/** @param {string} workspace @param {string} repo @param {string} headRef @param {boolean} passed @returns {Promise<void>} */
async function pushLockfile(workspace, repo, headRef, passed) {
  if (git(["add", "package-lock.json"], workspace).status !== 0) fail("git add package-lock.json failed");
  const commit = git(
    ["-c", `user.name=${BOT_NAME}`, "-c", `user.email=${BOT_EMAIL}`, "commit", "-m", LOCK_MESSAGE],
    workspace,
  );
  if (commit.status !== 0) fail("git commit of package-lock.json failed");
  if (git(["push", "origin", `HEAD:${headRef}`], workspace).status !== 0) {
    fail(`git push of package-lock.json to ${headRef} failed`);
  }
  const sha = git(["rev-parse", "HEAD"], workspace).stdout.trim();
  await github("POST", `/repos/${repo}/statuses/${sha}`, {
    context: STATUS_CONTEXT,
    state: passed ? "success" : "failure",
    description: passed ? "The revival passed the Lich check" : "The revival did not pass the Lich check",
  });
}

/** @param {string} workspace @param {string} text @param {boolean} lockChanged @param {boolean} passed @returns {Promise<void>} */
async function reportOnGitHub(workspace, text, lockChanged, passed) {
  if (env("GITHUB_EVENT_NAME") !== "pull_request") return;
  const repo = env("GITHUB_REPOSITORY") ?? fail("GITHUB_REPOSITORY is not set");
  const eventPath = env("GITHUB_EVENT_PATH") ?? fail("GITHUB_EVENT_PATH is not set");
  /** @type {unknown} */
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const pr = isRecord(event) ? event["pull_request"] : undefined;
  const number = isRecord(pr) ? pr["number"] : undefined;
  const head = isRecord(pr) ? pr["head"] : undefined;
  const headRef = isRecord(head) ? head["ref"] : undefined;
  if (typeof number !== "number" || typeof headRef !== "string") fail("The event has no pull request number");
  try {
    await postComment(repo, number, text);
  } catch (err) {
    // A fork's pull request gets a read-only token, so the comment is skipped there.
    if (err instanceof GitHubError && err.status === 403) {
      console.log("The token cannot comment on this pull request (GitHub answered 403), so the comment is skipped.");
    } else if (err instanceof GitHubError) {
      fail(`The pull request comment failed: GitHub answered ${err.status}`);
    } else {
      throw err;
    }
  }
  if (!lockChanged) return;
  try {
    await pushLockfile(workspace, repo, headRef, passed);
  } catch (err) {
    if (err instanceof GitHubError) fail(`The commit status failed: GitHub answered ${err.status}`);
    throw err;
  }
}

/** @param {string} workspace @returns {Promise<number>} */
async function main(workspace) {
  const packages = readPackages(workspace);
  const baseRef = env("LICH_BASE_REF") ?? fail("LICH_BASE_REF is not set");

  if (git(["fetch", "--no-tags", "origin", baseRef], workspace).status !== 0) fail(`git fetch of ${baseRef} failed`);
  const basePackage = git(["show", "FETCH_HEAD:package.json"], workspace);
  if (basePackage.status !== 0) fail(`No package.json on the base ref ${baseRef}`);
  const baseLock = git(["show", "FETCH_HEAD:package-lock.json"], workspace);
  if (baseLock.status !== 0) fail(`No package-lock.json on the base ref ${baseRef}`);

  const temp = mkdtempSync(join(env("RUNNER_TEMP") ?? tmpdir(), "lich-check-"));
  const copy = join(temp, "base");
  // The copy holds no .git, so the push credentials that actions/checkout stores stay out of
  // reach of the user's tests.
  cpSync(workspace, copy, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => {
      const rel = relative(workspace, source);
      if (rel === "") return true;
      const first = rel.split(sep)[0];
      const name = basename(source);
      return first !== ".lich" && name !== ".git" && name !== "node_modules";
    },
  });
  writeFileSync(join(copy, "package.json"), basePackage.stdout);
  writeFileSync(join(copy, "package-lock.json"), baseLock.stdout);
  if (npm(["ci", "--no-audit", "--no-fund"], copy) !== 0) fail(`npm ci failed on the base ref ${baseRef}`);

  /** @type {Map<string, string>} */
  const pinFiles = new Map();
  for (const pkg of packages) {
    if (lichCli(["record", pkg], copy) !== 0) fail(`lich-cli record failed for ${pkg}`);
    const soulRel = join(".lich", "souls", `${segment(pkg)}.soul.json`);
    const recorded = join(copy, soulRel);
    if (!existsSync(recorded)) fail(`lich-cli record wrote no soul for ${pkg}`);
    mkdirSync(join(workspace, ".lich", "souls"), { recursive: true });
    cpSync(recorded, join(workspace, soulRel));
    const pinFile = join(temp, `${segment(pkg)}.pins.json`);
    writeFileSync(pinFile, JSON.stringify(pinsFor(baseLock.stdout, pkg)));
    pinFiles.set(pkg, pinFile);
  }

  const lockPath = join(workspace, "package-lock.json");
  const lockBefore = existsSync(lockPath) ? readFileSync(lockPath) : undefined;
  if (npm(["install", "--ignore-scripts", "--no-audit", "--no-fund"], workspace) !== 0) fail("npm install failed");
  const lockAfter = existsSync(lockPath) ? readFileSync(lockPath) : undefined;
  const lockChanged =
    lockAfter !== undefined && (lockBefore === undefined || !Buffer.from(lockBefore).equals(lockAfter));

  const nextNode = env("LICH_NEXT_NODE");
  const tarballCache = env("LICH_TARBALL_CACHE");
  /** @type {Outcome[]} */
  const outcomes = [];
  for (const pkg of packages) {
    const seg = segment(pkg);
    const attack = join(".lich", "attacks", `${seg}.json`);
    const hasAttack = existsSync(join(workspace, attack));
    const args = [
      "check",
      pkg,
      "--new",
      `node_modules/${pkg}`,
      "--soul",
      join(".lich", "souls", `${seg}.soul.json`),
      "--pins",
      pinFiles.get(pkg) ?? "",
    ];
    if (nextNode !== undefined) args.push("--next-node", nextNode);
    if (hasAttack) args.push("--attack", attack);
    if (tarballCache !== undefined) args.push("--tarball-cache", tarballCache);
    const report = join(workspace, ".lich", "reports", `${seg}.json`);
    // A check that stops before writing its report must not inherit an earlier verdict.
    rmSync(report, { force: true });
    // The verdict comes from the report, because the exit code mixes usage errors with results.
    lichCli(args, workspace);
    outcomes.push(readOutcome(report, pkg, hasAttack));
  }

  const text = commentText(outcomes);
  const passed = outcomes.every((outcome) => outcome.verdict === "pass");
  const commentFile = env("LICH_COMMENT_FILE");
  if (commentFile !== undefined) {
    writeFileSync(commentFile, text);
  } else {
    await reportOnGitHub(workspace, text, lockChanged, passed);
  }

  const failing = outcomes.filter((outcome) => outcome.verdict !== "pass");
  for (const outcome of failing) console.error(`${outcome.pkg}: verdict ${outcome.verdict}`);
  return failing.length === 0 ? 0 : 1;
}

try {
  process.exitCode = await main(process.cwd());
} catch (err) {
  if (err instanceof StepError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
