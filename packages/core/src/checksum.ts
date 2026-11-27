// Canonical_Form and the soul checksum (Requirement 17).
// Only `createHash` is used from `node:crypto`: hashing has no side effects (1.5, O8).
import { createHash } from "node:crypto";
import type { SoulDocument } from "./soul.js";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

// Sorts by UTF-16 code units, as RFC 8785 asks. The `<` operator on strings compares code units.
function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// A string on the work stack is text to write as it is. A `Leave` marks the end of a container,
// so the container can leave the set of open containers that finds a cycle.
interface Leave { readonly leave: object }
type Work = { readonly value: unknown } | Leave | string;

// RFC 8785 canonical JSON of any JSON value: keys sorted by UTF-16 code units, no whitespace,
// and numbers and strings written as `JSON.stringify` writes them. It walks with an explicit
// stack instead of recursing, so a value nested to the Depth_Limit cannot overflow (11.4).
// As in `JSON.stringify`, an object member whose value is undefined is left out.
export function canonicalJson(value: JsonValue): string {
  const parts: string[] = [];
  const open = new Set<object>();
  const stack: Work[] = [{ value }];
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    if (typeof task === "string") {
      parts.push(task);
      continue;
    }
    if ("leave" in task) {
      open.delete(task.leave);
      continue;
    }
    const item = task.value;
    if (item === null || typeof item === "boolean" || typeof item === "string") {
      parts.push(JSON.stringify(item));
      continue;
    }
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new TypeError(`canonicalJson: ${String(item)} is not a JSON number`);
      parts.push(JSON.stringify(item));
      continue;
    }
    if (typeof item !== "object") throw new TypeError(`canonicalJson: a ${typeof item} is not a JSON value`);
    if (open.has(item)) throw new TypeError("canonicalJson: the value is circular");
    open.add(item);
    // Pushed last part first, so the parts pop in writing order.
    const work: Work[] = [];
    if (Array.isArray(item)) {
      work.push("[");
      // An index loop, not `forEach`, so a hole is read as undefined and rejected.
      const items = item as unknown[];
      for (let i = 0; i < items.length; i++) {
        if (i > 0) work.push(",");
        work.push({ value: items[i] });
      }
      work.push("]");
    } else {
      const record = item as Record<string, unknown>;
      const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort(byCodeUnits);
      work.push("{");
      keys.forEach((key, i) => {
        work.push(i > 0 ? `,${JSON.stringify(key)}:` : `${JSON.stringify(key)}:`);
        work.push({ value: record[key] });
      });
      work.push("}");
    }
    work.push({ leave: item });
    for (let i = work.length - 1; i >= 0; i--) stack.push(work[i] as Work);
  }
  return parts.join("");
}

// The lower-case hex sha256 of the UTF-8 bytes of a text. Kept here so `node:crypto` is
// imported in one file only (O8).
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// The lower-case hex sha256 of the soul's Canonical_Form without its `checksum` field (O2).
// The Value_Table stays in, so a different layout of the same soul gives a different checksum (O3).
// A shallow copy drops the field, so the caller's soul is left unchanged.
export function soulChecksum(soul: SoulDocument): string {
  const rest: Record<string, unknown> = { ...soul };
  delete rest.checksum;
  return sha256Hex(canonicalJson(rest as JsonValue));
}

// True when the stored `checksum` equals the checksum computed from the rest of the soul (17.7).
export function verifyChecksum(soul: SoulDocument): boolean {
  return soul.checksum === soulChecksum(soul);
}
