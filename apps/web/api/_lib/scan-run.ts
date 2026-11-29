import { scan, type ScanOptions } from "@lich/scanner";
import { revivalLookup } from "./afterlife.js";
import type { Deps, Env } from "./env.js";
import { errorResponse } from "./http.js";

export const LOCKFILE_NEXT_STEP =
  "commit a package-lock.json; yarn and pnpm lockfiles are not supported yet";

export const SERVER_ERROR = {
  error: "The server is not set up correctly.",
  nextStep: "Try again later.",
};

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
        error: error.message,
        nextStep: "Fix the file in the repo, then scan again.",
      });
    }
    throw error;
  }
}
