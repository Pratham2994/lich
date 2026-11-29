import type { Deps, Env } from "./env.js";

/** The parsed JSON from the access-token endpoint. Omitted fields stay absent. */
export interface TokenAnswer {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

/** Carries only the status, so a token or GitHub response body never reaches a message or log. */
export class GitHubError extends Error {
  constructor(readonly status: number) {
    super(`GitHub answered ${status}`);
    this.name = "GitHubError";
  }
}

const API_ORIGIN = "https://api.github.com";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const MAX_PAGES = 10;

export function githubHeaders(token: string): Headers {
  return new Headers({
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "lich",
    Authorization: `Bearer ${token}`,
  });
}

async function getJson(
  deps: Deps,
  url: string,
  token: string,
): Promise<{ body: unknown; link: string | null }> {
  const response = await deps.fetch(url, {
    method: "GET",
    headers: githubHeaders(token),
  });
  if (!response.ok) {
    throw new GitHubError(response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // A 2xx with a body that is not JSON is still a GitHub failure to the caller.
    throw new GitHubError(response.status);
  }
  return { body, link: response.headers.get("Link") };
}

export async function githubGet<T>(
  deps: Deps,
  path: string,
  token: string,
): Promise<T> {
  const { body } = await getJson(deps, `${API_ORIGIN}${path}`, token);
  return body as T;
}

export async function githubSend<T>(
  deps: Deps,
  method: "POST" | "PATCH",
  path: string,
  token: string,
  body: unknown,
): Promise<T> {
  const headers = githubHeaders(token);
  headers.set("Content-Type", "application/json");
  const response = await deps.fetch(`${API_ORIGIN}${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new GitHubError(response.status);
  }
  try {
    return (await response.json()) as T;
  } catch {
    // A 2xx with a body that is not JSON is still a GitHub failure to the caller.
    throw new GitHubError(response.status);
  }
}

/** Returns the file text, `undefined` when GitHub has no such file, and throws on any other status. */
export async function githubGetRaw(
  deps: Deps,
  path: string,
  token: string,
): Promise<string | undefined> {
  const headers = githubHeaders(token);
  headers.set("Accept", "application/vnd.github.raw+json");
  const response = await deps.fetch(`${API_ORIGIN}${path}`, {
    method: "GET",
    headers,
  });
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new GitHubError(response.status);
  }
  return response.text();
}

function nextLink(link: string | null): string | undefined {
  if (link === null) {
    return undefined;
  }
  for (const part of link.split(",")) {
    const match = /<([^>]*)>\s*;\s*rel="([^"]*)"/.exec(part);
    const target = match?.[1];
    const rel = match?.[2];
    if (target !== undefined && rel?.split(/\s+/).includes("next")) {
      return target;
    }
  }
  return undefined;
}

// Only api.github.com may receive the user token, so a Link header that
// points anywhere else ends paging instead of leaking the token.
function onApiOrigin(address: string): boolean {
  try {
    return new URL(address).origin === API_ORIGIN;
  } catch {
    return false;
  }
}

export async function githubGetPages<T>(
  deps: Deps,
  path: string,
  token: string,
  pick: (page: unknown) => T[],
): Promise<T[]> {
  const first = new URL(`${API_ORIGIN}${path}`);
  first.searchParams.set("per_page", "100");
  const items: T[] = [];
  let address: string | undefined = first.toString();
  // The page cap stops a Link header that loops from making endless calls.
  for (let page = 0; page < MAX_PAGES && address !== undefined; page += 1) {
    const { body, link } = await getJson(deps, address, token);
    items.push(...pick(body));
    const next = nextLink(link);
    address = next !== undefined && onApiOrigin(next) ? next : undefined;
  }
  return items;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function toTokenAnswer(body: unknown, status: number): TokenAnswer {
  if (typeof body !== "object" || body === null) {
    throw new GitHubError(status);
  }
  const record = body as Record<string, unknown>;
  // GitHub reports a bad code with status 200 and an error field.
  if (record.error !== undefined || typeof record.access_token !== "string") {
    throw new GitHubError(status);
  }
  const answer: TokenAnswer = { access_token: record.access_token };
  const expiresIn = optionalNumber(record.expires_in);
  if (expiresIn !== undefined) {
    answer.expires_in = expiresIn;
  }
  if (typeof record.refresh_token === "string" && record.refresh_token !== "") {
    answer.refresh_token = record.refresh_token;
  }
  const refreshExpiresIn = optionalNumber(record.refresh_token_expires_in);
  if (refreshExpiresIn !== undefined) {
    answer.refresh_token_expires_in = refreshExpiresIn;
  }
  return answer;
}

export async function exchangeCode(
  deps: Deps,
  env: Env,
  code: string,
): Promise<TokenAnswer> {
  // The secret and code go in the form body so they never appear in a URL.
  const form = new URLSearchParams({
    client_id: env.clientId,
    client_secret: env.clientSecret,
    code,
    redirect_uri: `${env.baseUrl}/api/auth/callback`,
  });
  const response = await deps.fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "lich",
    },
    body: form.toString(),
  });
  if (response.status !== 200) {
    throw new GitHubError(response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GitHubError(response.status);
  }
  return toTokenAnswer(body, response.status);
}

export async function refreshUserToken(
  deps: Deps,
  env: Env,
  refreshToken: string,
): Promise<TokenAnswer> {
  // The refresh token and secret go in the form body so they never appear in a URL.
  const form = new URLSearchParams({
    client_id: env.clientId,
    client_secret: env.clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const response = await deps.fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "lich",
    },
    body: form.toString(),
  });
  if (response.status !== 200) {
    throw new GitHubError(response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GitHubError(response.status);
  }
  return toTokenAnswer(body, response.status);
}
