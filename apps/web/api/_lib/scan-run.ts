import { scan, type ScanOptions } from "@lich/scanner";
import { revivalLookup } from "./afterlife.js";
import type { Deps, Env } from "./env.js";
import { errorResponse, type ErrorBody } from "./http.js";

export const LOCKFILE_NEXT_STEP =
  "Commit a package-lock.json. Lich cannot read yarn or pnpm lockfiles yet.";

export const SERVER_ERROR = {
  error: "Lich could not finish the scan.",
  nextStep: "Try again later.",
};

const LOCK_FORMATS = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "Yarn"],
  ["bun.lock", "Bun"],
  ["bun.lockb", "Bun"],
] as const;

export function missingLockfile(listing: unknown): ErrorBody {
  const names = new Set(
    Array.isArray(listing)
      ? listing.map((item: unknown) =>
          typeof item === "object" && item !== null ? (item as { name?: unknown }).name : undefined,
        )
      : [],
  );
  const format = LOCK_FORMATS.find(([file]) => names.has(file))?.[1];
  return format === undefined
    ? {
        code: "missing-lockfile",
        error: "There is no package-lock.json at the root of this repo.",
        nextStep: LOCKFILE_NEXT_STEP,
      }
    : {
        code: "unsupported-lockfile",
        error: `This repo uses ${format}.`,
        nextStep: "Lich reads npm lockfiles. Choose a repo with a package-lock.json at its root.",
      };
}

export const GITHUB_FAILED = {
  error: "GitHub did not answer as expected.",
  nextStep: "Try again in a few minutes.",
};

export const OWNER_RULE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const REPO_RULE = /^[A-Za-z0-9._-]{1,100}$/;

export function validRepoName(owner: string, repo: string): boolean {
  return (
    OWNER_RULE.test(owner) &&
    REPO_RULE.test(repo) &&
    repo !== "." &&
    repo !== ".."
  );
}

export interface ScanInput {
  lockfileText: string;
  packageJsonText?: string;
  githubToken?: string;
}

/**
 * Runs the scanner. A bad lockfile or package.json gives 422. Any other
 * error (including a failed result check) is thrown for the route's 500.
 */
export async function runScan(
  deps: Deps,
  env: Env,
  input: ScanInput,
): Promise<Response> {
  const lookup = await revivalLookup(deps, env);
  const options: ScanOptions = {
    fetch: deps.fetch,
    now: new Date(deps.now()),
    validate: true,
    revivalLookup: lookup,
  };
  if (input.packageJsonText !== undefined) {
    options.packageJsonText = input.packageJsonText;
  }
  if (input.githubToken !== undefined) {
    options.githubToken = input.githubToken;
  }
  try {
    const result = await scan(input.lockfileText, options);
    const headers = new Headers({ "Cache-Control": "no-store" });
    return Response.json(result, { status: 200, headers });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith("lockfile ") ||
        error.message.startsWith("package.json "))
    ) {
      return errorResponse(422, {
        code: "invalid-project",
        error: error.message,
        nextStep: "Fix the file in the repo, then scan again.",
      });
    }
    throw error;
  }
}
