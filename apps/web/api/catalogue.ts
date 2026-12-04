import {
  catalogueEntryPath,
  catalogueIndexPath,
  InvalidNameError,
  validateCatalogueEntry,
  validateCatalogueIndex,
} from "@lich/core";
import { afterlifeRepo, CatalogueError, readCatalogueFile } from "./_lib/afterlife.js";
import { readEnv, type Deps } from "./_lib/env.js";
import { GitHubError } from "./_lib/github.js";
import { errorResponse, methodNotAllowed } from "./_lib/http.js";
import { SERVER_ERROR } from "./_lib/scan-run.js";

const BAD_NAME = {
  error: "That is not a valid npm package name.",
  nextStep: "Check the name in the package query.",
};

const NO_ENTRY = {
  error: "There is no catalogue entry for this package.",
  nextStep: "See /api/catalogue for every revival.",
};

const CATALOGUE_FAILED = {
  error: "The afterlife catalogue could not be read.",
  nextStep: "Try again in a few minutes.",
};

function json(body: unknown): Response {
  return Response.json(body, {
    status: 200,
    headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" },
  });
}

/**
 * The old version and the call counts from the latest version's proof report, so the revival page
 * can say "url-regex 5.0.0" and "14 of 14 calls match". Null when the report is missing or unreadable.
 */
async function proofSummary(
  deps: Deps,
  env: ReturnType<typeof readEnv>,
  entry: unknown,
): Promise<{ oldVersion: string; replayed: number; matched: number } | null> {
  const versions = (entry as { versions?: { proofReport?: unknown }[] }).versions ?? [];
  const path = versions[versions.length - 1]?.proofReport;
  if (typeof path !== "string") return null;
  try {
    const report = (await readCatalogueFile(deps, env, path)) as
      | { oldVersion?: unknown; totals?: { recordedReplayed?: unknown; recordedMatched?: unknown } }
      | undefined;
    const oldVersion = report?.oldVersion;
    const replayed = report?.totals?.recordedReplayed;
    const matched = report?.totals?.recordedMatched;
    if (typeof oldVersion !== "string" || typeof replayed !== "number" || typeof matched !== "number") return null;
    return { oldVersion, replayed, matched };
  } catch {
    return null;
  }
}

export function createCatalogue(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "GET") {
        return methodNotAllowed("GET");
      }
      try {
        const env = readEnv(deps.env);
        afterlifeRepo(env);
        const name = new URL(request.url).searchParams.get("package");

        try {
          if (name === null) {
            const index = await readCatalogueFile(
              deps,
              env,
              catalogueIndexPath(),
            );
            if (index === undefined) {
              return json({ formatVersion: 1, items: [] });
            }
            if (!validateCatalogueIndex(index).valid) {
              return errorResponse(502, CATALOGUE_FAILED);
            }
            return json(index);
          }

          let path: string;
          try {
            path = catalogueEntryPath(name);
          } catch (error) {
            if (error instanceof InvalidNameError) {
              return errorResponse(400, BAD_NAME);
            }
            throw error;
          }
          const entry = await readCatalogueFile(deps, env, path);
          if (entry === undefined) {
            return errorResponse(404, NO_ENTRY);
          }
          if (!validateCatalogueEntry(entry).valid) {
            return errorResponse(502, CATALOGUE_FAILED);
          }
          return json({ ...entry, proof: await proofSummary(deps, env, entry) });
        } catch (error) {
          if (
            error instanceof GitHubError ||
            error instanceof CatalogueError ||
            error instanceof TypeError
          ) {
            return errorResponse(502, CATALOGUE_FAILED);
          }
          throw error;
        }
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createCatalogue({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
