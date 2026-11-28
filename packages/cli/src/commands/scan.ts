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

function entryLine(entry: DeadEntry): string {
  return [
    `${entry.name}@${entry.versions.join(",")}`,
    entry.direct ? "direct" : "indirect",
    entry.reasons.flatMap(reasonText).join("; "),
    `fix: ${entry.recommended.fix}`,
    `Pulse ${entry.pulse}`,
  ].join("  ");
}

export function formatReport(result: ScanResult, hasToken: boolean): string {
  const sorted = [...result.dead].sort(
    (a, b) => b.pulse - a.pulse || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  const lines = sorted.map(entryLine);
  const n = result.dead.length;
  lines.push(
    n === 1
      ? `1 dead package out of ${result.totalPackages}`
      : `${n} dead packages out of ${result.totalPackages}`,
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
    options: [{ flags: "--fail-on-dead", description: "Exit with code 1 when any dead package is found" }],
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

      const fail = options["failOnDead"] === true && result.dead.length > 0;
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
