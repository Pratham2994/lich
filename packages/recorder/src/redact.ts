// Redaction before a soul is saved. A soul can end up in a public pull request or in the
// afterlife, so a string that looks like a secret never goes into it: it becomes a
// Redacted_Marker, and its call gets a Not_Provable_Entry with reason "redacted" (11.7, 15.7).
// Only secrets are redacted. Paths, emails and test data stay, since the proof replays them.
import type { NotProvableEntry, SoulCall } from "@lich/core";

/** Shapes of well-known credentials, each with the name the marker gives as its reason. */
const SECRET_SHAPES: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/, "a GitHub token"],
  [/\bnpm_[A-Za-z0-9]{36}\b/, "an npm token"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/, "a Stripe key"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "an API key"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, "a signed token (JWT)"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i, "a bearer token"],
  [/[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i, "a password in a URL"],
];

// Environment variables whose names say they hold a secret. A string that holds one of their
// values is redacted too, whatever its shape.
const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|API_?KEY|AUTH/i;
const SHORTEST_ENV_SECRET = 8;

function envSecrets(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    SECRET_NAME.test(name) && value !== undefined && value.length >= SHORTEST_ENV_SECRET ? [value] : [],
  );
}

function secretKind(text: string, fromEnv: readonly string[]): string | null {
  for (const [shape, kind] of SECRET_SHAPES) if (shape.test(text)) return kind;
  if (fromEnv.some((value) => text.includes(value))) return "the value of a secret environment variable";
  return null;
}

function isTaggedString(node: unknown): node is { t: "string"; v: string } {
  return typeof node === "object" && node !== null && (node as { t?: unknown }).t === "string" && typeof (node as { v?: unknown }).v === "string";
}

/** A copy of the value with every secret string replaced by a marker, and the kinds found. */
function redactValue(node: unknown, fromEnv: readonly string[], kinds: Set<string>): unknown {
  if (isTaggedString(node)) {
    const kind = secretKind(node.v, fromEnv);
    if (kind === null) return node;
    kinds.add(kind);
    return { t: "redacted", typeName: "string", reason: kind };
  }
  if (Array.isArray(node)) return node.map((item) => redactValue(item, fromEnv, kinds));
  if (typeof node === "object" && node !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = redactValue(value, fromEnv, kinds);
    return out;
  }
  return node;
}

/**
 * Replaces the secrets in the calls' arguments, results, thrown values and instance states.
 * Returns the calls and one Not_Provable_Entry per call that lost a value.
 */
export function redactCalls(
  calls: readonly SoulCall[],
  env: NodeJS.ProcessEnv = process.env,
): { calls: SoulCall[]; notProvable: NotProvableEntry[] } {
  const fromEnv = envSecrets(env);
  const notProvable: NotProvableEntry[] = [];
  const out = calls.map((call, position) => {
    const kinds = new Set<string>();
    const redacted = redactValue(call, fromEnv, kinds) as SoulCall;
    if (kinds.size === 0) return call;
    notProvable.push({
      call: position,
      reason: "redacted",
      detail: `A value that looks like ${[...kinds].join(" and ")} was left out of the soul, so this call is not replayed.`,
    });
    return redacted;
  });
  return { calls: out, notProvable };
}

