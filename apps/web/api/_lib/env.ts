export interface Env {
  appId: string;
  appSlug: string;
  appPrivateKey: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  cookieSecret: string;
  /** Origin of PUBLIC_BASE_URL, with no trailing slash. */
  baseUrl: string;
  /** "owner/repo" of the afterlife repo, from AFTERLIFE_REPO. Unset when empty. */
  afterlifeRepo?: string;
  /** Token for public reads, from GITHUB_SCAN_TOKEN. Unset when empty. */
  scanToken?: string;
}

/** What every route factory receives, so tests can swap in a fake GitHub and clock. */
export interface Deps {
  fetch: typeof globalThis.fetch;
  /** Milliseconds since the epoch, like Date.now. */
  now: () => number;
  /** Read on every request, so a fixed config error is not cached. */
  env: Record<string, string | undefined>;
}

/** Messages name the variable but never its value, so logs cannot leak a secret. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const MIN_COOKIE_SECRET_LENGTH = 32;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function required(
  source: Record<string, string | undefined>,
  name: string,
): string {
  const value = source[name];
  if (value === undefined || value === "") {
    throw new ConfigError(`Missing ${name}`);
  }
  return value;
}

function readBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("PUBLIC_BASE_URL must be a valid URL");
  }
  const httpAllowed = LOCAL_HOSTS.has(url.hostname);
  const protocolOk =
    url.protocol === "https:" || (url.protocol === "http:" && httpAllowed);
  if (!protocolOk) {
    throw new ConfigError(
      "PUBLIC_BASE_URL must use https (http only for localhost)",
    );
  }
  // A path, query, hash or credentials would make the callback address differ from the origin.
  if (
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new ConfigError("PUBLIC_BASE_URL must be an origin with no path");
  }
  return url.origin;
}

export function readEnv(source: Record<string, string | undefined>): Env {
  const cookieSecret = required(source, "COOKIE_SECRET");
  if (cookieSecret.length < MIN_COOKIE_SECRET_LENGTH) {
    throw new ConfigError(
      `COOKIE_SECRET must be at least ${MIN_COOKIE_SECRET_LENGTH} characters`,
    );
  }
  const env: Env = {
    appId: required(source, "GITHUB_APP_ID"),
    appSlug: required(source, "GITHUB_APP_SLUG"),
    appPrivateKey: required(source, "GITHUB_APP_PRIVATE_KEY"),
    clientId: required(source, "GITHUB_CLIENT_ID"),
    clientSecret: required(source, "GITHUB_CLIENT_SECRET"),
    webhookSecret: required(source, "GITHUB_WEBHOOK_SECRET"),
    cookieSecret,
    baseUrl: readBaseUrl(required(source, "PUBLIC_BASE_URL")),
  };
  const afterlifeRepo = source.AFTERLIFE_REPO;
  if (typeof afterlifeRepo === "string" && afterlifeRepo !== "") {
    env.afterlifeRepo = afterlifeRepo;
  }
  const scanToken = source.GITHUB_SCAN_TOKEN;
  if (typeof scanToken === "string" && scanToken !== "") {
    env.scanToken = scanToken;
  }
  return env;
}
