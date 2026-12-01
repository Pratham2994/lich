import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

import type { Deps, Env } from "./env.js";
import { refreshUserToken, type TokenAnswer } from "./github.js";
import { readCookie, serialiseCookie } from "./http.js";

export const SESSION_COOKIE = "__Host-lich_session";
export const STATE_COOKIE = "__Host-lich_state";
/** The page a visitor asked to sign in from, so the callback sends them back to it. */
export const RETURN_COOKIE = "__Host-lich_to";

/**
 * The path to return to after sign-in, or undefined when it is not a plain path on this site.
 * Only "/x..." passes: never "//host", a backslash, an API route or anything with control characters,
 * so the value can never send a visitor to another site. The value is the path as the address
 * writes it, so a scoped package keeps its "%2F" and stays one part of the path.
 */
export function returnPath(path: string | null | undefined): string | undefined {
  if (path === null || path === undefined) return undefined;
  if (path.length > 512 || !path.startsWith("/") || path.startsWith("//")) return undefined;
  if (path.startsWith("/api/") || path.startsWith("/sign-in") || path.startsWith("/auth/")) return undefined;
  // No backslash anywhere (browsers read "/\host" as another site) and no control characters.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return undefined;
  return path;
}

/** The return path kept in the cookie, which holds it URI-encoded. */
export function returnPathFromCookie(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    return returnPath(decodeURIComponent(value));
  } catch {
    return undefined;
  }
}

export interface Session {
  token: string;
  /** Milliseconds since the epoch; absent when the token has no expiry or no refresh token. */
  expiresAt?: number;
  refreshToken?: string;
  login: string;
  avatarUrl: string;
}

export interface GitHubUser {
  login: string;
  avatar_url: string;
}

export type LoadedSession =
  | { session: Session; setCookie?: string }
  | { signedOut: true }
  | { refreshFailed: true };

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const REFRESH_MARGIN_MS = 60_000;

// The fixed label ties the derived key to this one use, so COOKIE_SECRET
// reused elsewhere cannot produce the same key.
export function cookieKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", secret, "", "lich session cookie v1", 32),
  );
}

export function sealSession(session: Session, key: Buffer): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_LENGTH,
  });
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(session), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString(
    "base64url",
  );
}

function toSession(value: unknown): Session | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.token !== "string" ||
    record.token === "" ||
    typeof record.login !== "string" ||
    record.login === "" ||
    typeof record.avatarUrl !== "string"
  ) {
    return undefined;
  }
  const session: Session = {
    token: record.token,
    login: record.login,
    avatarUrl: record.avatarUrl,
  };
  // Expiry and refresh token only make sense together, so keep both or neither.
  if (
    typeof record.expiresAt === "number" &&
    Number.isFinite(record.expiresAt) &&
    typeof record.refreshToken === "string" &&
    record.refreshToken !== ""
  ) {
    session.expiresAt = record.expiresAt;
    session.refreshToken = record.refreshToken;
  }
  return session;
}

/** Any decode, authentication or shape failure gives undefined, which means signed out. */
export function openSession(value: string, key: Buffer): Session | undefined {
  try {
    const raw = Buffer.from(value, "base64url");
    if (raw.length <= IV_LENGTH + TAG_LENGTH) {
      return undefined;
    }
    const iv = raw.subarray(0, IV_LENGTH);
    const tag = raw.subarray(raw.length - TAG_LENGTH);
    const ciphertext = raw.subarray(IV_LENGTH, raw.length - TAG_LENGTH);
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    return toSession(JSON.parse(plain));
  } catch {
    return undefined;
  }
}

export function newState(): string {
  return randomBytes(32).toString("base64url");
}

export function sessionFromTokens(
  tokens: TokenAnswer,
  user: GitHubUser,
  now: number,
): Session {
  const session: Session = {
    token: tokens.access_token,
    login: user.login,
    avatarUrl: user.avatar_url,
  };
  // Without both an expiry and a refresh token there is nothing to refresh,
  // so the session holds no expiry and refresh is skipped.
  if (tokens.expires_in !== undefined && tokens.refresh_token !== undefined) {
    session.expiresAt = now + tokens.expires_in * 1000;
    session.refreshToken = tokens.refresh_token;
  }
  return session;
}

/**
 * The cookie lives as long as the refresh token that can renew it. Without
 * refresh_token_expires_in it has no Max-Age and ends with the browser session.
 */
export function sessionCookie(
  session: Session,
  key: Buffer,
  refreshTokenExpiresIn?: number,
): string {
  return serialiseCookie(
    SESSION_COOKIE,
    sealSession(session, key),
    refreshTokenExpiresIn,
  );
}

export async function loadSession(
  request: Request,
  deps: Deps,
  env: Env,
): Promise<LoadedSession> {
  const value = readCookie(request, SESSION_COOKIE);
  if (value === undefined || value === "") {
    return { signedOut: true };
  }
  const key = cookieKey(env.cookieSecret);
  const session = openSession(value, key);
  if (session === undefined) {
    return { signedOut: true };
  }
  if (session.expiresAt === undefined || session.refreshToken === undefined) {
    return { session };
  }
  const now = deps.now();
  if (now < session.expiresAt - REFRESH_MARGIN_MS) {
    return { session };
  }
  // One try only: a failure ends the session, so a dead token never loops.
  let tokens: TokenAnswer;
  try {
    tokens = await refreshUserToken(deps, env, session.refreshToken);
  } catch {
    return { refreshFailed: true };
  }
  const renewed = sessionFromTokens(
    tokens,
    { login: session.login, avatar_url: session.avatarUrl },
    now,
  );
  return {
    session: renewed,
    setCookie: sessionCookie(renewed, key, tokens.refresh_token_expires_in),
  };
}
