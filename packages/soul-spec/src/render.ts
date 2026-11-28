// Short, fixed text for a Tagged_Value (Requirement 4). It reads the stored fields only and
// never decodes, so no recorded value is rebuilt or run. It looks at the top level of a value
// plus a count of its parts, so the same value always gives the same short text.
import type { SoulCall, SoulDocument, TaggedValue } from "@lich/core";

const MAX_CHARS = 80;

// Strings and error messages share one cut, so a long attack input stays on a readable line.
function quoted(text: string): string {
  if (text.length <= MAX_CHARS) return JSON.stringify(text);
  return `${JSON.stringify(text.slice(0, MAX_CHARS))}... (${text.length} chars)`;
}

function regexpText(source: string, flags: string): string {
  if (source.length <= MAX_CHARS) return `/${source}/${flags}`;
  return `/${source.slice(0, MAX_CHARS)}.../${flags} (${source.length} chars)`;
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
      return regexpText(value.source, value.flags);
    case "array":
      return `array(${value.v.length} items)`;
    case "object":
      return `object(${value.v.length} keys)`;
    case "date":
      return `Date(${value.v})`;
    case "error":
      return `${value.name}(${quoted(value.message)})`;
    case "map":
      return `Map(${value.v.length})`;
    case "set":
      return `Set(${value.v.length})`;
    case "binary":
      return `${value.sub}(${value.v.length} base64 chars)`;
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
