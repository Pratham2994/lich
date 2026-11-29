import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { DeadEntry, DeadReason, ScanResult } from "@lich/core";
import { scan } from "@lich/scanner";
import { CliError } from "../errors.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import type { CommandContext, CommandModule } from "./types.js";

export interface ScanDeps {
  fetch: typeof globalThis.fetch;
  getToken: () => Promise<string | undefined>;
}

// Looks for a token in GITHUB_TOKEN, then GH_TOKEN, then the gh CLI. Never throws.
export async function getGithubToken(): Promise<string | undefined> {
  const fromEnv = process.env["GITHUB_TOKEN"];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const fromGhEnv = process.env["GH_TOKEN"];
  if (fromGhEnv !== undefined && fromGhEnv !== "") return fromGhEnv;
  return new Promise((resolve) => {
    execFile("gh", ["auth", "token"], { timeout: 3000, shell: false, windowsHide: true }, (err, stdout) => {
      if (err !== null) {
        resolve(undefined);
        return;
      }
      const token = String(stdout).trim();
      resolve(token === "" ? undefined : token);
    });
  });
}

function reasonText(reason: DeadReason): string[] {
  switch (reason.kind) {
    case "advisory":
      return reason.advisories.map((a) =>
        a.fixed === "none" ? `advisory ${a.id}, no fix` : `advisory ${a.id}, fixed in ${a.fixed}`,
      );
    case "deprecated":
      return ["deprecated"];
    case "archived":
      return ["repo archived"];
    case "stale":
      return [`no release since ${reason.lastRelease.slice(0, 10)}`];
    case "node-incompatible":
      return [`breaks on Node ${reason.node}`];
    case "replaceable":
      return [`replaceable by ${reason.replacements.join(", ")}`];
  }
}

const TIER_WORD: Record<DeadEntry["tier"], string> = { dead: "dead", "fix-now": "fix now", plan: "plan", fine: "fine" };
const TIER_ORDER: Record<DeadEntry["tier"], number> = { dead: 0, "fix-now": 1, plan: 2, fine: 3 };

// One line per finding, then the command on its own indented line when the step has one.
function entryLines(entry: DeadEntry): string[] {
  const line = [
    `${entry.name}@${entry.versions.join(",")}`,
    entry.direct ? "direct" : "indirect",
    entry.reasons.flatMap(reasonText).join("; "),
    `${TIER_WORD[entry.tier]}: ${entry.recommended.fix}`,
    `Pulse ${entry.pulse}`,
  ].join("  ");
  return entry.recommended.command === undefined ? [line] : [line, `    ${entry.recommended.command}`];
}

export function formatReport(result: ScanResult, hasToken: boolean): string {
  // Dead first, fine last; within a group the least healthy first.
  const sorted = [...result.dead].sort(
    (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.pulse - b.pulse || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  const lines = sorted.flatMap(entryLines);
  const count = (t: DeadEntry["tier"]) => result.dead.filter((d) => d.tier === t).length;
  const groups = (Object.keys(TIER_WORD) as DeadEntry["tier"][])
    .filter((t) => count(t) > 0)
    .map((t) => `${count(t)} ${TIER_WORD[t]}`);
  lines.push(
    groups.length === 0
      ? `Nothing to fix out of ${result.totalPackages} packages`
      : `${groups.join(", ")}, out of ${result.totalPackages} packages`,
  );
  if (!hasToken) {
    lines.push("No GitHub token, so repos were not checked: set GITHUB_TOKEN or run gh auth login.");
  }
  for (const s of result.sources) {
    if (!s.answered) lines.push(`${s.source} did not answer, so its checks did not run.`);
  }
  return lines.join("\n");
}

async function readOptional(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

const USAGE_PREFIXES = ["lockfile is not valid JSON", "lockfile version", "package.json is not valid JSON"];

export function createScanCommand(deps: ScanDeps): CommandModule {
  return {
    name: "scan",
    description: "Find dead packages in this project and show their Pulse.",
    options: [{ flags: "--fail-on-dead", description: "Exit with code 1 when any package is dead or needs fixing now" }],
    async run({ globals, options, output }: CommandContext): Promise<ExitCode> {
      const lockfileText = await readOptional(path.join(globals.cwd, "package-lock.json"));
      if (lockfileText === undefined) {
        throw new CliError(
          `package-lock.json not found in ${globals.cwd}`,
          "run npm install first, or pass --cwd",
          EXIT.usage,
        );
      }
      const pkgText = await readOptional(path.join(globals.cwd, "package.json"));
      const token = await deps.getToken();

      let result: ScanResult;
      try {
        result = await scan(lockfileText, {
          fetch: deps.fetch,
          nodeVersion: process.versions.node,
          ...(pkgText !== undefined ? { packageJsonText: pkgText } : {}),
          ...(token !== undefined ? { githubToken: token } : {}),
        });
      } catch (err) {
        if (err instanceof Error && USAGE_PREFIXES.some((p) => err.message.startsWith(p))) {
          throw new CliError(err.message, "fix the file, then run lich-cli scan again", EXIT.usage);
        }
        throw err;
      }

      const fail = options["failOnDead"] === true && result.dead.some((d) => d.tier === "dead" || d.tier === "fix-now");
      output.result({
        command: "scan",
        status: fail ? "failed" : "ok",
        message: formatReport(result, token !== undefined),
        data: result,
      });
      return fail ? EXIT.checkFailed : EXIT.ok;
    },
  };
}

export default createScanCommand({ fetch: globalThis.fetch, getToken: getGithubToken });
