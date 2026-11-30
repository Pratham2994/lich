import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import { ConfigError, type Deps, type Env } from "./env.js";
import { GitHubError, githubGet, githubHeaders } from "./github.js";

const API_ORIGIN = "https://api.github.com";
// GitHub rejects an app JWT whose expiry is more than 10 minutes after iat.
const JWT_LIFETIME_SECONDS = 600;
// Backdating iat covers clock drift between this server and GitHub.
const CLOCK_DRIFT_SECONDS = 60;

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function readPrivateKey(raw: string): KeyObject {
  // Hosting dashboards often store a multi-line PEM on one line with literal \n.
  const pem = raw.replace(/\\n/g, "\n");
  try {
    return createPrivateKey(pem);
  } catch {
    // The original error is dropped so no part of the key can reach a log.
    throw new ConfigError("GITHUB_APP_PRIVATE_KEY could not be read");
  }
}

export function appJwt(env: Env, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000) - CLOCK_DRIFT_SECONDS;
  const header = base64urlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64urlJson({
    iat,
    exp: iat + JWT_LIFETIME_SECONDS,
    iss: env.appId,
  });
  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer
    .sign(readPrivateKey(env.appPrivateKey))
    .toString("base64url");
  return `${signingInput}.${signature}`;
}

/** What a token may reach: named repos of the installation, with these permissions only. */
export interface TokenScope {
  repositories: string[];
  permissions: Record<string, "read" | "write">;
}

/** Read access to one repo's files, which is all a scan or a catalogue read needs. */
export const READ_FILES: Omit<TokenScope, "repositories"> = {
  permissions: { contents: "read", metadata: "read" },
};

export async function installationToken(
  deps: Deps,
  env: Env,
  installationId: number,
  scope?: TokenScope,
): Promise<string> {
  // The id goes into the URL path, so only a positive integer is allowed there.
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    throw new RangeError("Installation id must be a positive integer");
  }
  const headers = githubHeaders(appJwt(env, deps.now()));
  if (scope !== undefined) headers.set("Content-Type", "application/json");
  const response = await deps.fetch(
    `${API_ORIGIN}/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers,
      // A scoped token reaches only the named repos with the named permissions, so a leaked
      // one cannot touch the user's other repos or write where Lich only reads.
      ...(scope === undefined ? {} : { body: JSON.stringify(scope) }),
    },
  );
  if (!response.ok) {
    throw new GitHubError(response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GitHubError(response.status);
  }
  const token =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).token
      : undefined;
  if (typeof token !== "string" || token === "") {
    throw new GitHubError(response.status);
  }
  return token;
}

/**
 * Finds the app installation on one repo and returns a token that can only read that repo's
 * files. A repo without the app gives GitHubError(404).
 */
export async function repoInstallationToken(
  deps: Deps,
  env: Env,
  owner: string,
  repo: string,
): Promise<string> {
  const installation = await githubGet<unknown>(
    deps,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/installation`,
    appJwt(env, deps.now()),
  );
  const id =
    typeof installation === "object" && installation !== null
      ? (installation as Record<string, unknown>).id
      : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new GitHubError(200);
  }
  return installationToken(deps, env, id, { repositories: [repo], ...READ_FILES });
}
