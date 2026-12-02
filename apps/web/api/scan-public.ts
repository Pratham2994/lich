import { readEnv, type Deps } from "./_lib/env.js";
import { errorResponse, methodNotAllowed } from "./_lib/http.js";
import {
  GITHUB_FAILED,
  missingLockfile,
  runScan,
  SERVER_ERROR,
  validRepoName,
} from "./_lib/scan-run.js";

const WINDOW_MS = 60_000;
const MAX_SCANS_PER_WINDOW = 10;
// The most callers the limiter tracks before it sweeps (see sweep below).
const MAX_TRACKED_CALLERS = 5_000;
const MAX_LOCKFILE_BYTES = 5_242_880;
const MAX_PACKAGES = 3_000;

const URL_RULE =
  /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/;

const TOO_MANY = {
  error: "Too many scans from this address.",
  nextStep: "Wait a minute, then try again.",
};

const BAD_URL = {
  error:
    "The url must be a GitHub repo address, such as https://github.com/owner/repo.",
  nextStep: "Check the address and try again.",
};

const NO_PUBLIC_REPO = {
  code: "repo-unavailable",
  error: "Lich could not find a public repo at this address.",
  nextStep: "Check the address. To scan a private repo, sign in and give Lich access to it.",
};

const TOO_LARGE = {
  error: "The lockfile is larger than 5 MB.",
  nextStep: "Run npx lich-cli scan in the project instead.",
};

const TOO_MANY_PACKAGES = {
  error: "The lockfile has more than 3,000 packages.",
  nextStep: "Run npx lich-cli scan in the project instead.",
};

const BAD_JSON = {
  code: "invalid-project",
  error: "lockfile is not valid JSON",
  nextStep: "Fix the file in the repo, then scan again.",
};

/** raw.githubusercontent.com answered something other than 2xx or 404. */
class RawError extends Error {
  constructor() {
    super("raw file request failed");
    this.name = "RawError";
  }
}

type RawResult =
  | { kind: "text"; text: string }
  | { kind: "missing" }
  | { kind: "tooLarge" };

async function getRaw(
  deps: Deps,
  owner: string,
  repo: string,
  file: string,
  limitSize: boolean,
): Promise<RawResult> {
  // Public read: no token is sent, only a User-Agent.
  const response = await deps.fetch(
    `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${file}`,
    { method: "GET", headers: { "User-Agent": "lich" } },
  );
  if (response.status === 404) {
    return { kind: "missing" };
  }
  if (!response.ok) {
    throw new RawError();
  }
  if (limitSize) {
    const length = Number(response.headers.get("Content-Length"));
    if (Number.isFinite(length) && length > MAX_LOCKFILE_BYTES) {
      return { kind: "tooLarge" };
    }
  }
  const text = await response.text();
  if (limitSize && text.length > MAX_LOCKFILE_BYTES) {
    return { kind: "tooLarge" };
  }
  return { kind: "text", text };
}

function packageCount(lockfileText: string): number | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(lockfileText);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return 0;
  }
  const packages = (parsed as Record<string, unknown>).packages;
  if (typeof packages !== "object" || packages === null) {
    return 0;
  }
  return Object.keys(packages).filter((key) => key !== "").length;
}

export function createScanPublic(deps: Deps): {
  fetch(request: Request): Promise<Response>;
} {
  const seen = new Map<string, number[]>();

  // A warm function serves many callers, so the map is swept once it grows:
  // callers with no scan inside the window go first, then the oldest entries.
  function sweep(now: number): void {
    if (seen.size <= MAX_TRACKED_CALLERS) return;
    for (const [key, times] of seen) {
      if ((times[times.length - 1] ?? 0) <= now - WINDOW_MS) seen.delete(key);
    }
    for (const key of seen.keys()) {
      if (seen.size <= MAX_TRACKED_CALLERS) break;
      seen.delete(key);
    }
  }

  function limited(request: Request): Response | undefined {
    const key =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const now = deps.now();
    sweep(now);
    const recent = (seen.get(key) ?? []).filter((t) => t > now - WINDOW_MS);
    if (recent.length === 0) {
      seen.delete(key);
    }
    if (recent.length >= MAX_SCANS_PER_WINDOW) {
      seen.set(key, recent);
      const wait = Math.max(
        1,
        Math.ceil((recent[0]! + WINDOW_MS - now) / 1000),
      );
      return errorResponse(429, TOO_MANY, { "Retry-After": String(wait) });
    }
    recent.push(now);
    seen.set(key, recent);
    return undefined;
  }

  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== "POST") {
        return methodNotAllowed("POST");
      }
      try {
        const blocked = limited(request);
        if (blocked !== undefined) {
          return blocked;
        }
        const env = readEnv(deps.env);

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return errorResponse(400, BAD_URL);
        }
        const url =
          typeof body === "object" && body !== null
            ? (body as Record<string, unknown>).url
            : undefined;
        const match = typeof url === "string" ? URL_RULE.exec(url) : null;
        const owner = match?.[1];
        const repo = match?.[2];
        if (
          owner === undefined ||
          repo === undefined ||
          !validRepoName(owner, repo)
        ) {
          return errorResponse(400, BAD_URL);
        }

        let lockfileText: string;
        let packageJsonText: string | undefined;
        try {
          const lock = await getRaw(deps, owner, repo, "package-lock.json", true);
          if (lock.kind === "missing") {
            const root = await deps.fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`, {
              headers: { Accept: "application/vnd.github+json", "User-Agent": "lich" },
            });
            if (root.status === 404) return errorResponse(404, NO_PUBLIC_REPO);
            if (root.status === 409) return errorResponse(422, missingLockfile([]));
            if (!root.ok) throw new RawError();
            return errorResponse(422, missingLockfile(await root.json()));
          }
          if (lock.kind === "tooLarge") {
            return errorResponse(413, TOO_LARGE);
          }
          lockfileText = lock.text;

          const count = packageCount(lockfileText);
          if (count === undefined) {
            return errorResponse(422, BAD_JSON);
          }
          if (count > MAX_PACKAGES) {
            return errorResponse(413, TOO_MANY_PACKAGES);
          }

          const pkg = await getRaw(deps, owner, repo, "package.json", false);
          packageJsonText = pkg.kind === "text" ? pkg.text : undefined;
        } catch (error) {
          if (error instanceof RawError || error instanceof TypeError) {
            return errorResponse(502, GITHUB_FAILED);
          }
          throw error;
        }

        return await runScan(deps, env, {
          lockfileText,
          ...(packageJsonText !== undefined ? { packageJsonText } : {}),
          ...(env.scanToken !== undefined ? { githubToken: env.scanToken } : {}),
        });
      } catch {
        return errorResponse(500, SERVER_ERROR);
      }
    },
  };
}

export default createScanPublic({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  env: process.env,
});
