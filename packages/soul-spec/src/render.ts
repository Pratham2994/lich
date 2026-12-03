// Short, fixed text for a Tagged_Value (Requirement 4). It reads the stored fields only and
// never decodes, so no recorded value is rebuilt or run. It looks at the top level of a value
// plus a count of its parts, so the same value always gives the same short text.
import type { SoulCall, SoulDocument, TaggedValue } from "@lich/core";
import type { CallGroup } from "./group.js";

const MAX_CHARS = 80;

// "1 item" but "2 items", so a count of 1 reads correctly.
function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

// Strings and error messages share one cut, so a long attack input stays on a readable line.
function quoted(text: string): string {
  if (text.length <= MAX_CHARS) return JSON.stringify(text);
  return `${JSON.stringify(text.slice(0, MAX_CHARS))}... (${count(text.length, "char", "chars")})`;
}

// Flags only: a revival may change the source, and the checker compares a returned RegExp by
// flags and lastIndex, then checks its behaviour through the later calls on it.
function regexpText(flags: string): string {
  return flags === "" ? "regular expression with no flags" : `regular expression with flags ${flags}`;
}

// `seen` holds the table keys already followed, so a table entry that points back at itself
// renders as a plain tableRef instead of looping.
function render(value: TaggedValue, soul: SoulDocument, seen: ReadonlySet<string>): string {
  switch (value.t) {
    case "undefined":
    case "null":
      return value.t;
    case "boolean":
      return value.v ? "true" : "false";
    case "number":
      return String(value.v);
    case "bigint":
      return `${value.v}n`;
    case "string":
      return quoted(value.v);
    case "regexp":
      return regexpText(value.flags);
    case "array": {
      const items = value.v.map((item) => ("hole" in item ? "<empty>" : render(item, soul, seen)));
      const text = `[${items.join(", ")}]`;
      if (text.length <= MAX_CHARS) return text;
      return `${text.slice(0, MAX_CHARS)}... (${count(items.length, "item", "items")})`;
    }
    case "object":
      return `object(${count(value.v.length, "key", "keys")})`;
    case "date":
      return `Date(${value.v})`;
    case "error":
      return `${value.name}(${quoted(value.message)})`;
    case "map":
      return `Map(${count(value.v.length, "entry", "entries")})`;
    case "set":
      return `Set(${count(value.v.length, "value", "values")})`;
    case "binary":
      return `${value.sub}(${count(value.v.length, "base64 char", "base64 chars")})`;
    case "symbol":
      return value.description === undefined ? "Symbol()" : `Symbol(${value.description})`;
    case "function":
      return value.name === "" ? "function (anonymous)" : `function ${value.name}`;
    case "promise":
      return `Promise(${value.state.status})`;
    case "iterator":
      return value.async ? "async iterator" : "iterator";
    case "class":
      return `${value.className} instance`;
    case "ref":
      return `ref(${value.ref})`;
    case "tableRef": {
      // Object.hasOwn keeps a key such as "__proto__" from reading the prototype.
      const entry = Object.hasOwn(soul.valueTable, value.key) ? soul.valueTable[value.key] : undefined;
      if (entry === undefined || seen.has(value.key)) return `tableRef(${value.key.slice(0, 12)})`;
      return render(entry, soul, new Set([...seen, value.key]));
    }
    case "unsupported":
      return `unsupported(${value.v})`;
    case "redacted":
      return `redacted(${value.typeName})`;
  }
}

export function renderValue(value: TaggedValue, soul: SoulDocument): string {
  return render(value, soul, new Set());
}

// "(a, b)", with each argument in its short form.
export function renderArgs(call: SoulCall, soul: SoulDocument): string {
  return `(${call.args.map((arg) => renderValue(arg, soul)).join(", ")})`;
}

// "returns X" or "throws X". A valid soul call has exactly one of the two; a call with
// neither reads as returning undefined, which is what the caller saw.
export function renderOutcome(call: SoulCall, soul: SoulDocument): string {
  if (call.thrown !== undefined) return `throws ${renderValue(call.thrown, soul)}`;
  return `returns ${renderValue(call.result ?? { t: "undefined" }, soul)}`;
}
// The default export is named by the camel-cased package name without its scope, so the text
// reads like the project's own code and the source never names a package.
export function exportName(packageName: string): string {
  const words = packageName
    .replace(/^@[^/]*\//, "")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== "");
  const [head, ...rest] = words;
  if (head === undefined) return "default";
  return head.toLowerCase() + rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}

function exportText(exportPath: readonly string[], packageName: string, subpath?: string): string {
  const name = exportName(subpath === undefined ? packageName : `${packageName}/${subpath}`);
  return exportPath.length === 0 ? name : `${name}.${exportPath.join(".")}`;
}

// The member part of an instance call. A property read is not a call, so `get` has no
// parentheses, and `set` shows the value written.
function memberText(call: SoulCall, soul: SoulDocument): string {
  const member = call.member ?? "";
  if (call.kind === "get") return `.${member}`;
  if (call.kind === "set") {
    const value = call.args[0];
    return `.${member} = ${value === undefined ? "undefined" : renderValue(value, soul)}`;
  }
  return `.${member}${renderArgs(call, soul)}`;
}

function isExportCall(call: SoulCall): boolean {
  return call.kind === "call" || call.kind === "construct" || (call.kind === "get" && call.exportPath !== undefined);
}

// The text of one call on its own, without naming the object an instance call acts on.
function ownText(call: SoulCall, soul: SoulDocument, packageName: string): string {
  if (call.kind === "callback") return "a callback";
  if (isExportCall(call)) {
    const target = exportText(call.exportPath ?? [], packageName, call.subpath);
    if (call.kind === "call") return `${target}${renderArgs(call, soul)}`;
    if (call.kind === "construct") return `new ${target}${renderArgs(call, soul)}`;
    return target;
  }
  return memberText(call, soul);
}

// The creator is shown by its own text only, so the text never chains more than one level.
export function callText(group: CallGroup, packageName: string): string {
  const { first, firstSoul, creator } = group;
  const own = ownText(first, firstSoul, packageName);
  if (first.kind === "callback" || isExportCall(first)) return own;
  if (creator === undefined) return `${own} on an object from an unrecorded call`;
  return `${own} on the object returned by ${ownText(creator, firstSoul, packageName)}`;
}
