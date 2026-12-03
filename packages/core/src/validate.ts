// The Format_Validator (Requirements 25.4, 25.5 and 26.2).
// TypeBox's `Check` recurses and overflows the stack long before the Depth_Limit, so the shape
// check is a small interpreter for the JSON Schema keywords that `src/schema-defs.ts` uses. It
// reads the same definitions as the schema files and walks an explicit work stack, so a document
// of any depth is checked without language recursion.
import { PROJECT_ID_PATTERN } from "./afterlife.js";
import { sha256Hex } from "./sha256.js";
import type { ProofReport, TimedInput } from "./report.js";
import { REASON_KINDS_BY_SOURCE, type DataSource, type DeadReason, type ScanResult } from "./scan.js";
import {
  CatalogueEntrySchema,
  CatalogueIndexSchema,
  ProofReportSchema,
  ScanResultSchema,
  SoulSchema,
} from "./schema-defs.js";
import type { SoulCall, SoulDocument } from "./soul.js";
import {
  CATALOGUE_ENTRY_FORMAT_VERSION,
  CATALOGUE_INDEX_FORMAT_VERSION,
  PROOF_REPORT_FORMAT_VERSION,
  SCAN_RESULT_FORMAT_VERSION,
  SOUL_FORMAT_VERSION,
} from "./versions.js";

export interface FormatError {
  readonly pointer: string; // JSON Pointer, e.g. "/calls/3/args/0"
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly FormatError[];
}

// A step in the document. Pointers are built only for errors, so a deep walk does not
// copy its path at every level.
interface PathNode {
  readonly parent: PathNode | undefined;
  readonly key: string;
  readonly depth: number;
}

interface Issue {
  readonly path: PathNode;
  readonly message: string;
  // How far into the value the check got before it failed. A wrong discriminator or a missing
  // field counts as the level above, so a union reports the branch that matched the most.
  readonly progress: number;
  // Set on a `const` mismatch, so a union whose branches differ only there can list them all.
  readonly expected?: unknown;
  readonly found?: unknown;
}

type Sink = Issue[];
type SchemaNode = Readonly<Record<string, unknown>> | boolean;

type Task =
  | {
      readonly op: "check";
      readonly value: unknown;
      readonly schema: SchemaNode;
      readonly path: PathNode;
      readonly sink: Sink;
    }
  | { readonly op: "leave"; readonly container: object }
  | {
      readonly op: "anyOf";
      readonly value: unknown;
      readonly options: readonly SchemaNode[];
      readonly path: PathNode;
      readonly branches: readonly Sink[];
      readonly sink: Sink;
    }
  | {
      readonly op: "if";
      readonly value: unknown;
      readonly cond: Sink;
      readonly then: SchemaNode | undefined;
      readonly otherwise: SchemaNode | undefined;
      readonly path: PathNode;
      readonly sink: Sink;
    };

// Called after the shape check passes, so a rule can rely on every type the schema states.
// Tasks 12.2, 12.5 and 12.8 add the cross-field rules for each format here.
export type CrossFieldRule<T = unknown> = (doc: T, report: (pointer: string, message: string) => void) => void;

interface FormatSpec {
  readonly name: string;
  readonly root: object; // a schema root from `src/schema-defs.ts`
  readonly versions: readonly number[];
  readonly rules: readonly CrossFieldRule[];
  // Rules that run even when the shape check fails, so their message is not lost behind a
  // shape error at the same place. Each reads the raw document and assumes no shape.
  readonly guards?: readonly CrossFieldRule[];
}

const ROOT_PATH: PathNode = { parent: undefined, key: "", depth: 0 };

function child(path: PathNode, key: string): PathNode {
  return { parent: path, key, depth: path.depth + 1 };
}

// RFC 6901: "~" becomes "~0" and "/" becomes "~1".
function pointerOf(path: PathNode): string {
  const keys: string[] = [];
  for (let node: PathNode | undefined = path; node !== undefined && node.parent !== undefined; node = node.parent) {
    keys.push(node.key.replace(/~/g, "~0").replace(/\//g, "~1"));
  }
  let out = "";
  for (let i = keys.length - 1; i >= 0; i--) out += `/${keys[i]}`;
  return out;
}

function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return String(value);
  if (typeof value === "bigint") return `${value}n (a bigint)`;
  if (Array.isArray(value)) return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Reads an own data property without running a getter. An undefined value counts as absent,
// because `JSON.stringify` drops it.
type Read = { kind: "absent" } | { kind: "accessor" } | { kind: "value"; value: unknown };

function readOwn(target: object, key: string): Read {
  const desc = Object.getOwnPropertyDescriptor(target, key);
  if (desc === undefined) return { kind: "absent" };
  if (!("value" in desc)) return { kind: "accessor" };
  return desc.value === undefined ? { kind: "absent" } : { kind: "value", value: desc.value };
}

const patternCache = new Map<string, RegExp>();
function regexOf(pattern: string): RegExp {
  let re = patternCache.get(pattern);
  if (re === undefined) {
    re = new RegExp(pattern, "u");
    patternCache.set(pattern, re);
  }
  return re;
}

function codePointLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

const TYPE_NAMES: Readonly<Record<string, string>> = {
  object: "an object",
  array: "an array",
  string: "a string",
  number: "a finite number",
  integer: "an integer",
  boolean: "a boolean",
  null: "null",
};

function hasType(value: unknown, type: string): boolean {
  switch (type) {
    case "object":
      if (!isRecord(value)) return false;
      {
        const proto: unknown = Object.getPrototypeOf(value);
        return proto === Object.prototype || proto === null;
      }
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return false;
  }
}

// The constants in the definitions are primitives, so `Object.is` with 0 and -0 equal is enough.
function sameConst(a: unknown, b: unknown): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

// Resolves a local reference such as "#/$defs/TaggedValue" against the schema root.
function resolveRef(root: Readonly<Record<string, unknown>>, ref: string): SchemaNode | undefined {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = decodeURIComponent(raw).replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isRecord(node) || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return isRecord(node) || typeof node === "boolean" ? node : undefined;
}

class Walker {
  private readonly stack: Task[] = [];
  // Containers on the current document path, with their depth. The work stack is last in,
  // first out, so every task above a container's "leave" task is about that container's
  // subtree: this map always holds exactly the ancestors of the value being checked.
  private readonly open = new Map<object, PathNode>();

  constructor(private readonly root: Readonly<Record<string, unknown>>) {}

  run(value: unknown): Sink {
    const sink: Sink = [];
    this.stack.push({ op: "check", value, schema: this.root, path: ROOT_PATH, sink });
    for (let task = this.stack.pop(); task !== undefined; task = this.stack.pop()) {
      switch (task.op) {
        case "check":
          this.check(task.value, task.schema, task.path, task.sink);
          break;
        case "leave":
          this.open.delete(task.container);
          break;
        case "anyOf":
          this.settleAnyOf(task.value, task.options, task.path, task.branches, task.sink);
          break;
        case "if": {
          const next = task.cond.length === 0 ? task.then : task.otherwise;
          if (next !== undefined) {
            this.stack.push({ op: "check", value: task.value, schema: next, path: task.path, sink: task.sink });
          }
          break;
        }
      }
    }
    return sink;
  }

  private check(value: unknown, schema: SchemaNode, path: PathNode, sink: Sink): void {
    if (schema === true) return;
    if (schema === false) {
      sink.push({ path, message: "is not allowed here", progress: path.depth });
      return;
    }
    if (typeof value === "object" && value !== null) {
      const seen = this.open.get(value);
      if (seen !== undefined && seen.depth < path.depth) {
        const at = pointerOf(seen);
        sink.push({
          path,
          message: `must not be a cycle: this value is its own ancestor at "${at}"`,
          progress: path.depth,
        });
        return;
      }
      if (seen === undefined) {
        this.open.set(value, path);
        this.stack.push({ op: "leave", container: value });
      }
    }

    const type = schema.type;
    if (typeof type === "string" && !hasType(value, type)) {
      const plain = type === "object" && isRecord(value) ? "a plain object" : (TYPE_NAMES[type] ?? type);
      sink.push({ path, message: `must be ${plain}, found ${show(value)}`, progress: path.depth - 1 });
      return;
    }

    if ("const" in schema && !sameConst(value, schema.const)) {
      sink.push({
        path,
        message: `must be ${show(schema.const)}, found ${show(value)}`,
        progress: path.depth - 1,
        expected: schema.const,
        found: value,
      });
    }
    if (Array.isArray(schema.enum) && !schema.enum.some((e) => sameConst(value, e))) {
      sink.push({
        path,
        message: `must be one of ${schema.enum.map(show).join(", ")}, found ${show(value)}`,
        progress: path.depth - 1,
      });
    }

    if (typeof value === "number") this.checkNumber(value, schema, path, sink);
    if (typeof value === "string") this.checkString(value, schema, path, sink);

    // Pushed in reverse so the work stack reports errors in document order.
    if (typeof schema.$ref === "string") {
      const target = resolveRef(this.root, schema.$ref);
      if (target === undefined) {
        sink.push({ path, message: `schema reference "${schema.$ref}" does not resolve`, progress: path.depth });
      } else {
        this.stack.push({ op: "check", value, schema: target, path, sink });
      }
    }
    if (Array.isArray(schema.allOf)) {
      for (let i = schema.allOf.length - 1; i >= 0; i--) {
        this.stack.push({ op: "check", value, schema: schema.allOf[i] as SchemaNode, path, sink });
      }
    }
    if (Array.isArray(schema.anyOf)) this.pushAnyOf(value, schema.anyOf as SchemaNode[], path, sink);
    if (schema.if !== undefined) {
      const cond: Sink = [];
      this.stack.push({
        op: "if",
        value,
        cond,
        then: schema.then as SchemaNode | undefined,
        otherwise: schema.else as SchemaNode | undefined,
        path,
        sink,
      });
      this.stack.push({ op: "check", value, schema: schema.if as SchemaNode, path, sink: cond });
    }

    if (Array.isArray(value)) this.checkArray(value, schema, path, sink);
    else if (isRecord(value)) this.checkObject(value, schema, path, sink);
  }

  private checkNumber(value: number, schema: Readonly<Record<string, unknown>>, path: PathNode, sink: Sink): void {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      sink.push({ path, message: `must be at least ${schema.minimum}, found ${show(value)}`, progress: path.depth });
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      sink.push({ path, message: `must be at most ${schema.maximum}, found ${show(value)}`, progress: path.depth });
    }
  }

  private checkString(value: string, schema: Readonly<Record<string, unknown>>, path: PathNode, sink: Sink): void {
    if (typeof schema.minLength === "number" && codePointLength(value) < schema.minLength) {
      sink.push({
        path,
        message: `must be at least ${schema.minLength} character${schema.minLength === 1 ? "" : "s"} long`,
        progress: path.depth,
      });
    }
    if (typeof schema.pattern === "string" && !regexOf(schema.pattern).test(value)) {
      sink.push({ path, message: `must match the pattern ${schema.pattern}`, progress: path.depth });
    }
  }

  private checkArray(
    value: readonly unknown[],
    schema: Readonly<Record<string, unknown>>,
    path: PathNode,
    sink: Sink,
  ): void {
    const length = value.length;
    if (typeof schema.minItems === "number" && length < schema.minItems) {
      sink.push({
        path,
        message: `must have at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}, found ${length}`,
        progress: path.depth,
      });
    }
    const items = schema.items;
    if (items === undefined) return;
    // TypeBox writes a tuple as an `items` list with `additionalItems: false`.
    const tuple = Array.isArray(items) ? (items as SchemaNode[]) : undefined;
    if (tuple !== undefined && schema.additionalItems === false && length > tuple.length) {
      sink.push({
        path,
        message: `must have at most ${tuple.length} item${tuple.length === 1 ? "" : "s"}, found ${length}`,
        progress: path.depth,
      });
    }
    const checked = tuple === undefined ? length : Math.min(length, tuple.length);
    for (let i = checked - 1; i >= 0; i--) {
      const itemSchema = tuple === undefined ? (items as SchemaNode) : (tuple[i] as SchemaNode);
      const key = String(i);
      const itemPath = child(path, key);
      const read = readOwn(value, key);
      if (read.kind === "accessor") {
        sink.push({ path: itemPath, message: "must be a data property, not an accessor", progress: itemPath.depth });
      } else {
        // A hole or an undefined item is not JSON, so the item's schema rejects it.
        this.stack.push({
          op: "check",
          value: read.kind === "value" ? read.value : undefined,
          schema: itemSchema,
          path: itemPath,
          sink,
        });
      }
    }
  }

  private checkObject(
    value: Record<string, unknown>,
    schema: Readonly<Record<string, unknown>>,
    path: PathNode,
    sink: Sink,
  ): void {
    const pending: Task[] = [];
    if (Array.isArray(schema.required)) {
      for (const key of schema.required as string[]) {
        if (readOwn(value, key).kind === "absent") {
          sink.push({ path: child(path, key), message: "is required", progress: path.depth });
        }
      }
    }
    const properties = isRecord(schema.properties) ? schema.properties : undefined;
    if (properties !== undefined) {
      for (const key of Object.keys(properties)) {
        this.pushMember(value, key, properties[key] as SchemaNode, path, sink, pending);
      }
    }
    const patterns = isRecord(schema.patternProperties) ? schema.patternProperties : undefined;
    if (patterns !== undefined) {
      const patternKeys = Object.keys(patterns);
      for (const key of Object.keys(value)) {
        for (const pattern of patternKeys) {
          if (regexOf(pattern).test(key)) {
            this.pushMember(value, key, patterns[pattern] as SchemaNode, path, sink, pending);
          }
        }
      }
    }
    for (let i = pending.length - 1; i >= 0; i--) this.stack.push(pending[i] as Task);
  }

  private pushMember(
    value: Record<string, unknown>,
    key: string,
    schema: SchemaNode,
    path: PathNode,
    sink: Sink,
    pending: Task[],
  ): void {
    const read = readOwn(value, key);
    if (read.kind === "absent") return;
    const memberPath = child(path, key);
    if (read.kind === "accessor") {
      sink.push({ path: memberPath, message: "must be a data property, not an accessor", progress: memberPath.depth });
      return;
    }
    pending.push({ op: "check", value: read.value, schema, path: memberPath, sink });
  }

  private pushAnyOf(value: unknown, options: readonly SchemaNode[], path: PathNode, sink: Sink): void {
    const branches = options.map((): Sink => []);
    this.stack.push({ op: "anyOf", value, options, path, branches, sink });
    for (let i = options.length - 1; i >= 0; i--) {
      this.stack.push({ op: "check", value, schema: options[i] as SchemaNode, path, sink: branches[i] as Sink });
    }
  }

  // Passes when one branch passes. Otherwise it reports the branch that got furthest into the
  // value, or one summary error when no branch got past the value's own level.
  private settleAnyOf(
    value: unknown,
    options: readonly SchemaNode[],
    path: PathNode,
    branches: readonly Sink[],
    sink: Sink,
  ): void {
    if (branches.length === 0 || branches.some((b) => b.length === 0)) return;
    let best: Sink | undefined;
    let bestProgress = -Infinity;
    for (const branch of branches) {
      let progress = -Infinity;
      for (const issue of branch) progress = Math.max(progress, issue.progress);
      if (progress > bestProgress || (progress === bestProgress && best !== undefined && branch.length < best.length)) {
        best = branch;
        bestProgress = progress;
      }
    }
    const shared = sharedDiscriminator(branches);
    if (shared !== undefined && bestProgress <= shared.path.depth - 1) {
      sink.push({
        path: shared.path,
        message: `must be ${alternatives(shared.values.map(show))}, found ${show(shared.found)}`,
        progress: shared.path.depth - 1,
      });
      return;
    }
    if (best === undefined || bestProgress < path.depth) {
      const shapes: string[] = [];
      for (const option of options) {
        const text = describe(option);
        if (!shapes.includes(text)) shapes.push(text);
      }
      sink.push({ path, message: `must be ${alternatives(shapes)}, found ${show(value)}`, progress: path.depth - 1 });
      return;
    }
    for (const issue of best) sink.push(issue);
  }
}

function alternatives(options: readonly string[]): string {
  return options.length > 2 ? `one of ${options.join(", ")}` : options.join(" or ");
}

// A short name for one branch of a union, for the summary error.
function describe(schema: SchemaNode): string {
  if (typeof schema === "boolean") return schema ? "any value" : "nothing";
  if ("const" in schema) return show(schema.const);
  if (typeof schema.$ref === "string") return `a ${schema.$ref.slice(schema.$ref.lastIndexOf("/") + 1)}`;
  const type = typeof schema.type === "string" ? TYPE_NAMES[schema.type] : undefined;
  if (type === undefined) return "an allowed shape";
  if (schema.type === "object" && isRecord(schema.properties)) {
    return `an object with ${Object.keys(schema.properties).join(", ")}`;
  }
  return type;
}

// When every branch failed on a `const` at the same place (a literal union, or the `kind` of a
// tagged union), name every allowed value at that place.
function sharedDiscriminator(
  branches: readonly Sink[],
): { path: PathNode; values: unknown[]; found: unknown } | undefined {
  let pointer: string | undefined;
  let path: PathNode | undefined;
  let found: unknown;
  const values: unknown[] = [];
  for (const branch of branches) {
    const hit = branch.find((issue) => "expected" in issue);
    if (hit === undefined) return undefined;
    const p = pointerOf(hit.path);
    if (pointer === undefined) {
      pointer = p;
      path = hit.path;
    } else if (p !== pointer) {
      return undefined;
    }
    if (!values.some((v) => sameConst(v, hit.expected))) values.push(hit.expected);
    found = hit.found;
  }
  return path === undefined ? undefined : { path, values, found };
}

function finish(issues: readonly Issue[]): ValidationResult {
  const errors: FormatError[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const pointer = pointerOf(issue.path);
    const id = `${pointer}\u0000${issue.message}`;
    if (seen.has(id)) continue;
    seen.add(id);
    errors.push({ pointer, message: issue.message });
  }
  return { valid: errors.length === 0, errors };
}

function validateFormat(doc: unknown, spec: FormatSpec): ValidationResult {
  try {
    const supported = spec.versions.join(", ");
    if (!isRecord(doc)) {
      return finish([{ path: ROOT_PATH, message: `must be ${spec.name} object, found ${show(doc)}`, progress: 0 }]);
    }
    const version = readOwn(doc, "formatVersion");
    const versionPath = child(ROOT_PATH, "formatVersion");
    if (version.kind !== "value") {
      return finish([{ path: versionPath, message: `is required (supported versions: ${supported})`, progress: 0 }]);
    }
    if (!spec.versions.some((v) => v === version.value)) {
      return finish([
        {
          path: versionPath,
          message: `format version ${show(version.value)} is not supported (supported versions: ${supported})`,
          progress: 0,
        },
      ]);
    }
    const issues = new Walker(spec.root as Readonly<Record<string, unknown>>).run(doc);
    const report: Report = (pointer, message) => {
      issues.push({ path: pointerPath(pointer), message, progress: 0 });
    };
    const rules = issues.length === 0 ? spec.rules : [];
    for (const rule of [...(spec.guards ?? []), ...rules]) rule(doc, report);
    return finish(issues);
  } catch (error) {
    // A Proxy trap or a revoked Proxy can throw while the document is read.
    const name = error instanceof Error ? error.name : typeof error;
    return finish([{ path: ROOT_PATH, message: `could not be read (${name})`, progress: 0 }]);
  }
}

// Turns a pointer that a rule reports back into a path node, so `finish` handles both alike.
function pointerPath(pointer: string): PathNode {
  let path = ROOT_PATH;
  if (pointer === "") return path;
  for (const raw of pointer.slice(1).split("/")) {
    path = child(path, raw.replace(/~1/g, "/").replace(/~0/g, "~"));
  }
  return path;
}

// Soul rules (Requirements 8.6, 8.7, 10.6, 11.6, 11.10, 15 and 16).

type Report = (pointer: string, message: string) => void;
type RawNode = Readonly<Record<string, unknown>>;

// Exactly one npm-style SRI token, with the base64 length that the algorithm's digest gives (D8).
// sha1 stays because old lockfiles hold only sha1.
const SRI = /^(?:sha1-[A-Za-z0-9+/]{27}=|sha256-[A-Za-z0-9+/]{43}=|sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/u;
const SRI_LIST = /\S\s+\S/u;
const GITHUB_REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/u;
const COMMIT_SHA = /^[0-9a-f]{40}$/u;
const MARKER_REASONS: ReadonlySet<string> = new Set(["unsupported", "depth-limit", "read-threw", "proxy"]);

// What one walk over some Tagged_Values found, without following tableRefs.
interface Marks {
  unsupported: boolean;
  redacted: boolean;
  readonly stickyRegExps: Set<string>; // Instance_Ids of RegExps with the `g` or `y` flag
  readonly tableKeys: Set<string>;
}

function emptyMarks(): Marks {
  return { unsupported: false, redacted: false, stickyRegExps: new Set(), tableKeys: new Set() };
}

// Facts that must agree across the whole soul, wherever a Tagged_Value sits.
class SoulScan {
  private readonly kinds = new Map<string, { kind: string; at: PathNode }>();
  private readonly callbacks = new Map<string, { name: unknown; length: unknown; at: PathNode }>();

  constructor(
    private readonly table: Readonly<Record<string, unknown>>,
    private readonly callCount: number,
    private readonly report: Report,
  ) {}

  // Walks the values with an explicit stack, because a value may be nested to the Depth_Limit.
  // The shape check has passed, so every node is a Tagged_Value of the shape its `t` names.
  walk(starts: readonly (readonly [unknown, PathNode])[], marks: Marks): void {
    // Reversed so the first start comes off the stack first, and errors follow document order.
    const stack: [unknown, PathNode][] = starts.map(([value, path]): [unknown, PathNode] => [value, path]).reverse();
    for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
      const [value, path] = item;
      const node = value as RawNode;
      this.visit(node, path, marks);
      pushChildren(node, path, stack);
    }
  }

  private visit(node: RawNode, path: PathNode, marks: Marks): void {
    const t = node.t as string;
    if (typeof node.instanceId === "string") {
      const id = node.instanceId;
      const seen = this.kinds.get(id);
      if (seen === undefined) this.kinds.set(id, { kind: t, at: path });
      else if (seen.kind !== t) {
        this.report(
          pointerOf(child(path, "instanceId")),
          `Instance_Id ${show(id)} names Kind "${t}" here and Kind "${seen.kind}" at "${pointerOf(seen.at)}"`,
        );
      }
      if (t === "regexp" && /[gy]/u.test(node.flags as string)) marks.stickyRegExps.add(id);
    }
    switch (t) {
      case "function": {
        const id = node.callbackId as string;
        const seen = this.callbacks.get(id);
        if (seen === undefined) this.callbacks.set(id, { name: node.name, length: node.length, at: path });
        else if (seen.name !== node.name || seen.length !== node.length) {
          this.report(
            pointerOf(child(path, "callbackId")),
            `Callback_Id ${show(id)} names a function with name ${show(node.name)} and length ${show(node.length)} here and one with name ${show(seen.name)} and length ${show(seen.length)} at "${pointerOf(seen.at)}"`,
          );
        }
        break;
      }
      case "unsupported":
        marks.unsupported = true;
        break;
      case "redacted":
        marks.redacted = true;
        break;
      case "tableRef": {
        const key = node.key as string;
        if (Object.hasOwn(this.table, key)) marks.tableKeys.add(key);
        else this.report(pointerOf(child(path, "key")), `names no Value_Table entry: ${show(key)} is not a key in /valueTable`);
        break;
      }
      case "promise": {
        const state = node.state as RawNode;
        if (state.status !== "pending") this.checkSettlement(state.at, child(child(path, "state"), "at"));
        break;
      }
      case "iterator": {
        (node.yields as RawNode[]).forEach((y, i) => this.checkSettlement(y.at, child(child(child(path, "yields"), String(i)), "at")));
        this.checkSettlement((node.end as RawNode).at, child(child(path, "end"), "at"));
        break;
      }
      default:
        break;
    }
  }

  private checkSettlement(at: unknown, path: PathNode): void {
    if ((at as number) > this.callCount) {
      this.report(
        pointerOf(path),
        `must be a Settlement_Position of at most ${this.callCount}, the length of the calls list, found ${show(at)}`,
      );
    }
  }
}

function pushEntries(entries: unknown, path: PathNode, stack: [unknown, PathNode][]): void {
  if (!Array.isArray(entries)) return;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as RawNode;
    const at = child(path, String(i));
    if (entry.value !== undefined) stack.push([entry.value, child(at, "value")]);
    stack.push([entry.key, child(at, "key")]);
  }
}

// The Tagged_Values directly inside a node, pushed in reverse so they come off in document order.
// Entry wrappers, Map pairs, holes, promise states, yields and iterator ends are not Tagged_Values.
function pushChildren(node: RawNode, path: PathNode, stack: [unknown, PathNode][]): void {
  switch (node.t) {
    case "array": {
      pushEntries(node.props, child(path, "props"), stack);
      const items = node.v as RawNode[];
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i] as RawNode;
        if ("t" in item) stack.push([item, child(child(path, "v"), String(i))]);
      }
      break;
    }
    case "object":
      pushEntries(node.v, child(path, "v"), stack);
      break;
    case "class":
      pushEntries(node.own, child(path, "own"), stack);
      break;
    case "error": {
      pushEntries(node.own, child(path, "own"), stack);
      const errors = node.errors as unknown[] | undefined;
      if (errors !== undefined) {
        for (let i = errors.length - 1; i >= 0; i--) stack.push([errors[i], child(child(path, "errors"), String(i))]);
      }
      if (node.cause !== undefined) stack.push([node.cause, child(path, "cause")]);
      if (node.code !== undefined) stack.push([node.code, child(path, "code")]);
      break;
    }
    case "map": {
      const pairs = node.v as unknown[][];
      for (let i = pairs.length - 1; i >= 0; i--) {
        const at = child(child(path, "v"), String(i));
        stack.push([pairs[i]?.[1], child(at, "1")]);
        stack.push([pairs[i]?.[0], child(at, "0")]);
      }
      break;
    }
    case "set": {
      const items = node.v as unknown[];
      for (let i = items.length - 1; i >= 0; i--) stack.push([items[i], child(child(path, "v"), String(i))]);
      break;
    }
    case "promise": {
      const state = node.state as RawNode;
      const at = child(path, "state");
      if (state.status === "fulfilled") stack.push([state.value, child(at, "value")]);
      if (state.status === "rejected") stack.push([state.reason, child(at, "reason")]);
      break;
    }
    case "iterator": {
      const end = node.end as RawNode;
      if (end.value !== undefined) stack.push([end.value, child(child(path, "end"), "value")]);
      const yields = node.yields as RawNode[];
      for (let i = yields.length - 1; i >= 0; i--) {
        stack.push([yields[i]?.value, child(child(child(path, "yields"), String(i)), "value")]);
      }
      break;
    }
    default:
      break;
  }
}

// Adds what the Value_Table entries behind `marks.tableKeys` hold, following tableRefs inside
// entries too. The visited set stops a loop of entries that name each other.
function resolveMarks(marks: Marks, tableMarks: ReadonlyMap<string, Marks>): Marks {
  const out: Marks = {
    unsupported: marks.unsupported,
    redacted: marks.redacted,
    stickyRegExps: new Set(marks.stickyRegExps),
    tableKeys: new Set(),
  };
  const pending = [...marks.tableKeys];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (out.tableKeys.has(key)) continue;
    out.tableKeys.add(key);
    const entry = tableMarks.get(key);
    if (entry === undefined) continue;
    out.unsupported ||= entry.unsupported;
    out.redacted ||= entry.redacted;
    for (const id of entry.stickyRegExps) out.stickyRegExps.add(id);
    for (const next of entry.tableKeys) pending.push(next);
  }
  return out;
}

function stateHasLastIndex(state: unknown): boolean {
  return isRecord(state) && Object.hasOwn(state, "lastIndex");
}

function checkSoulHeader(soul: SoulDocument, report: Report): void {
  if (SRI_LIST.test(soul.integrity)) {
    report(
      "/integrity",
      "must hold one Subresource Integrity hash, not a list: keep only the strongest, in the order sha512, sha384, sha256, sha1",
    );
  } else if (!SRI.test(soul.integrity)) {
    report("/integrity", 'must be a Subresource Integrity hash such as "sha512-<base64 digest>"');
  }
  const source = soul.source;
  if (source.kind !== "ci") return;
  if (source.repo === undefined) report("/source/repo", 'is required when the source is "ci"');
  else if (!GITHUB_REPO.test(source.repo)) report("/source/repo", `must be "owner/name", found ${show(source.repo)}`);
  if (source.commit === undefined) report("/source/commit", 'is required when the source is "ci"');
  else if (!COMMIT_SHA.test(source.commit)) {
    report("/source/commit", `must be 40 lower-case hex characters, found ${show(source.commit)}`);
  }
  if (source.runId === undefined || source.runId === "") {
    report("/source/runId", 'is required when the source is "ci" and must not be empty');
  }
}

// Which fields name the target of each call kind (16.2, 16.3, 16.7, 16.9).
function checkCallTarget(call: SoulCall, at: string, report: Report): void {
  const kind = call.kind;
  const onInstance = call.instanceId !== undefined || call.member !== undefined || call.seq !== undefined;
  if (Object.hasOwn(call, "this")) {
    report(`${at}/this`, "is not part of the soul format: a method call records `this` only as instanceId");
  }
  const requireInstance = (): void => {
    for (const field of ["instanceId", "member", "seq"] as const) {
      if (call[field] === undefined) report(`${at}/${field}`, `is required on a "${kind}" call`);
    }
  };
  switch (kind) {
    case "call":
    case "construct":
      if (call.exportPath === undefined) report(`${at}/exportPath`, `is required on a "${kind}" call`);
      break;
    case "method":
    case "set":
      requireInstance();
      break;
    case "get":
      if (call.exportPath !== undefined && onInstance) {
        report(at, 'a "get" call must hold either exportPath, or instanceId, member and seq, not both');
      } else if (call.exportPath === undefined) {
        if (!onInstance) report(at, 'a "get" call must hold either exportPath, or instanceId, member and seq');
        else requireInstance();
      }
      break;
    case "callback":
      if (call.callbackId === undefined) report(`${at}/callbackId`, 'is required on a "callback" call');
      break;
  }
  if (call.subpath !== undefined) {
    if (call.exportPath === undefined) report(`${at}/subpath`, "is allowed only with exportPath");
    else if (!isSafeSubpath(call.subpath)) report(`${at}/subpath`, `must be a relative module path inside the package, found ${JSON.stringify(call.subpath)}`);
  }
  if (kind === "call" || kind === "construct" || kind === "callback") {
    for (const field of ["instanceId", "member", "seq"] as const) {
      if (call[field] !== undefined) {
        report(`${at}/${field}`, `is not allowed on a "${kind}" call: only method, get and set calls name an instance`);
      }
    }
  }
}

// A sub-path names a module inside the package, so a replay of it loads `<package>/<subpath>`
// and never a file outside the package.
function isSafeSubpath(subpath: string): boolean {
  if (subpath.startsWith("/") || subpath.includes("\\")) return false;
  return subpath.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const soulRules: CrossFieldRule<SoulDocument> = (soul, report) => {
  checkSoulHeader(soul, report);
  const calls = soul.calls;

  // Reasons recorded for each Call_Position (15.7).
  const reasonsAt = new Map<number, Set<string>>();
  soul.notProvable.forEach((entry, i) => {
    const at = `/notProvable/${i}`;
    const hasPath = entry.exportPath !== undefined;
    const hasCall = entry.call !== undefined;
    if (hasPath === hasCall) {
      report(at, "must hold exactly one of exportPath or call (a Call_Position)");
    }
    if (entry.subpath !== undefined && (!hasPath || !isSafeSubpath(entry.subpath))) {
      report(`${at}/subpath`, "must go with exportPath and be a relative module path inside the package");
    }
    if (entry.call === undefined) return;
    if (entry.call >= calls.length) {
      report(`${at}/call`, `must be a Call_Position below ${calls.length}, the length of the calls list, found ${entry.call}`);
      return;
    }
    let set = reasonsAt.get(entry.call);
    if (set === undefined) reasonsAt.set(entry.call, (set = new Set()));
    set.add(entry.reason);
  });

  const scan = new SoulScan(soul.valueTable, calls.length, report);
  const tableMarks = new Map<string, Marks>();
  for (const [key, value] of Object.entries(soul.valueTable)) {
    const marks = emptyMarks();
    scan.walk([[value, child(child(ROOT_PATH, "valueTable"), key)]], marks);
    tableMarks.set(key, marks);
  }

  const nextSeq = new Map<string, number>();
  const stickyIds = new Set<string>(); // RegExps with `g` or `y` seen in an earlier result
  calls.forEach((call, position) => {
    const at = `/calls/${position}`;
    const path = child(child(ROOT_PATH, "calls"), String(position));
    checkCallTarget(call, at, report);

    if (call.instanceId !== undefined && call.seq !== undefined) {
      const expected = nextSeq.get(call.instanceId) ?? 0;
      if (call.seq !== expected) {
        report(`${at}/seq`, `must be ${expected}, the next Sequence_Number on Instance_Id ${show(call.instanceId)}, found ${call.seq}`);
      }
      nextSeq.set(call.instanceId, call.seq + 1);
    }

    const reasons = reasonsAt.get(position);
    if (call.result !== undefined && call.thrown !== undefined) {
      report(at, "must not hold both result and thrown");
    } else if (call.result === undefined && call.thrown === undefined && reasons?.has("unfinished-call") !== true) {
      report(at, `holds neither result nor thrown, so it needs a Not_Provable_Entry with reason "unfinished-call" and call ${position}`);
    }

    if (call.duringCall !== undefined && call.duringCall >= position) {
      report(`${at}/duringCall`, `must be the Call_Position of an earlier call, below ${position}, found ${call.duringCall}`);
    }

    if (call.kind === "method" && call.instanceId !== undefined && stickyIds.has(call.instanceId)) {
      for (const field of ["stateBefore", "stateAfter"] as const) {
        if (!stateHasLastIndex(call[field])) {
          report(
            `${at}/${field}`,
            `must hold lastIndex, because Instance_Id ${show(call.instanceId)} names a RegExp with the g or y flag`,
          );
        }
      }
    }

    // The result is walked on its own, because only a result can show a RegExp to later calls.
    // The three walks go in document order: args, result, then thrown and Instance_State.
    const otherMarks = emptyMarks();
    scan.walk(
      call.args.map((arg, i): [unknown, PathNode] => [arg, child(child(path, "args"), String(i))]),
      otherMarks,
    );
    const resultMarks = emptyMarks();
    if (call.result !== undefined) scan.walk([[call.result, child(path, "result")]], resultMarks);
    const rest: [unknown, PathNode][] = [];
    if (call.thrown !== undefined) rest.push([call.thrown, child(path, "thrown")]);
    for (const field of ["stateBefore", "stateAfter"] as const) {
      const state = call[field];
      if (state === undefined) continue;
      for (const [member, value] of Object.entries(state)) rest.push([value, child(child(path, field), member)]);
    }
    scan.walk(rest, otherMarks);

    const result = resolveMarks(resultMarks, tableMarks);
    const other = resolveMarks(otherMarks, tableMarks);
    if ((result.unsupported || other.unsupported) && ![...(reasons ?? [])].some((r) => MARKER_REASONS.has(r))) {
      report(
        at,
        `holds an Unsupported_Marker, so it needs a Not_Provable_Entry with call ${position} and reason "unsupported", "depth-limit", "read-threw" or "proxy"`,
      );
    }
    if ((result.redacted || other.redacted) && reasons?.has("redacted") !== true) {
      report(at, `holds a Redacted_Marker, so it needs a Not_Provable_Entry with call ${position} and reason "redacted"`);
    }
    for (const id of result.stickyRegExps) stickyIds.add(id);
  });
};

// Proof_Report rules (Requirements 18.2, 18.17, 18.18 and 20).
const PROJECT_ID = new RegExp(PROJECT_ID_PATTERN, "u");

function advisoryName(id: unknown, index: number): string {
  return typeof id === "string" ? `advisory ${JSON.stringify(id)}` : `the advisory at position ${index}`;
}

// 20.10 as a guard: the shape check already rejects a tolerance below 1 or not finite
// (`JSON.parse` turns 1e400 into Infinity), but its message cannot name the advisory.
const timingToleranceGuard: CrossFieldRule = (doc, report) => {
  if (!isRecord(doc)) return;
  const advisories = readOwn(doc, "advisories");
  if (advisories.kind !== "value" || !Array.isArray(advisories.value)) return;
  const list: unknown[] = advisories.value;
  for (let i = 0; i < list.length; i++) {
    const item = readOwn(list, String(i));
    if (item.kind !== "value" || !isRecord(item.value)) continue;
    const advisory = item.value;
    const slowInput = readOwn(advisory, "slowInput");
    const isSlowInput =
      (slowInput.kind === "value" && slowInput.value === true) ||
      readOwn(advisory, "attackTimings").kind !== "absent" ||
      readOwn(advisory, "slowCases").kind !== "absent";
    if (!isSlowInput) continue;
    const id = readOwn(advisory, "advisoryId");
    const name = advisoryName(id.kind === "value" ? id.value : undefined, i);
    const tolerance = readOwn(advisory, "timingTolerance");
    const at = `/advisories/${i}/timingTolerance`;
    if (tolerance.kind === "absent") {
      report(at, `${name} is a slow-input advisory, so it must hold timingTolerance`);
    } else if (tolerance.kind === "accessor") {
      report(at, `${name} is a slow-input advisory, so timingTolerance must be a finite number of at least 1, found a getter`);
    } else {
      const value = tolerance.value;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
        report(at, `${name} is a slow-input advisory, so timingTolerance must be a finite number of at least 1, found ${show(value)}`);
      }
    }
  }
};

const proofReportRules: CrossFieldRule<ProofReport> = (r, report) => {
  const pass = r.verdict === "pass";
  const notPass = 'so the verdict must not be "pass"';

  // 20.1: each matched count against its run or replayed count, naming both fields.
  const atMost = (at: string, matchedField: string, matched: number, runField: string, run: number): void => {
    if (matched > run) report(`${at}/${matchedField}`, `${matchedField} (${matched}) must not be larger than ${runField} (${run})`);
  };
  r.souls.forEach((soul, i) => atMost(`/souls/${i}`, "matched", soul.matched, "replayed", soul.replayed));
  atMost("/totals", "recordedMatched", r.totals.recordedMatched, "recordedReplayed", r.totals.recordedReplayed);
  atMost("/totals", "variantsMatched", r.totals.variantsMatched, "variantsRun", r.totals.variantsRun);
  r.advisories.forEach((a, i) => atMost(`/advisories/${i}`, "attackInputsSafe", a.attackInputsSafe, "attackInputsRun", a.attackInputsRun));
  if (r.nodeCompat !== undefined) {
    const c = r.nodeCompat;
    atMost("/nodeCompat", "currentMatched", c.currentMatched, "currentReplayed", c.currentReplayed);
    atMost("/nodeCompat", "nextMatched", c.nextMatched, "nextReplayed", c.nextReplayed);
  }
  const { mutantsCaught, mutantsRun } = r.mutation;
  if (mutantsCaught !== undefined && mutantsRun !== undefined) {
    atMost("/mutation", "mutantsCaught", mutantsCaught, "mutantsRun", mutantsRun);
  }

  // 20.2 to 20.5: a pass verdict with an entry that contradicts it.
  if (pass) {
    r.failures.forEach((_, i) => report(`/failures/${i}`, `is a failure entry, ${notPass}`));
    r.safety.forEach((s, i) => {
      if (s.status === "fail" || s.status === "not run") {
        report(`/safety/${i}/status`, `safety check ${JSON.stringify(s.name)} has status ${JSON.stringify(s.status)}, ${notPass}`);
      }
    });
    r.advisories.forEach((a, i) => {
      if (a.status === "fail") report(`/advisories/${i}/status`, `${advisoryName(a.advisoryId, i)} has status "fail", ${notPass}`);
    });
    if (r.mutation.weakProof) report("/mutation/weakProof", `is set, ${notPass}`);
    const { recordedReplayed, recordedMatched } = r.totals;
    if (recordedReplayed !== recordedMatched) {
      report(
        "/totals",
        `recordedReplayed (${recordedReplayed}) must equal recordedMatched (${recordedMatched}) when the verdict is "pass"`,
      );
    }
  }

  r.advisories.forEach((a, i) => {
    const name = advisoryName(a.advisoryId, i);
    // 20.6: only `growth`, the new version's class, decides; `oldGrowth` is never read.
    if (pass || a.status === "pass") {
      const timed: [string, string, readonly TimedInput[] | undefined][] = [
        ["attackTimings", "attack input", a.attackTimings],
        ["slowCases", "Slow_Case", a.slowCases],
      ];
      for (const [field, label, inputs] of timed) {
        (inputs ?? []).forEach((t, j) => {
          if (t.growth !== "exponential") return;
          const whose = a.status === "pass" ? `${name} has status "pass"` : 'the verdict is "pass"';
          report(
            `/advisories/${i}/${field}/${j}/growth`,
            `${name}, ${label} ${j}, has growth "exponential" for the new version, but ${whose}`,
          );
        });
      }
    }
    // 20.7: the timing rule exactly as written, with no epsilon, rounding or division. A missing
    // tolerance gives NaN, so the case fails here too and 20.10 names the missing field.
    if (a.status === "pass") {
      const tolerance = a.timingTolerance ?? Number.NaN;
      (a.slowCases ?? []).forEach((c, j) => {
        if (c.newMs <= c.oldMs * tolerance) return;
        report(
          `/advisories/${i}/slowCases/${j}/newMs`,
          `${name} has status "pass", but Slow_Case ${j} has newMs ${c.newMs}, more than oldMs ${c.oldMs} times timingTolerance ${show(a.timingTolerance)}`,
        );
      });
    }
  });

  // 20.8
  if (sha256Hex(r.seed.value) !== r.seed.commitment) {
    report("/seed/commitment", "seed.commitment must be the lower-case hex sha256 of seed.value");
  }

  // 20.9
  r.safety.forEach((s, i) => {
    if (s.status === "not applicable" && s.detail === "") {
      report(`/safety/${i}/detail`, `safety check ${JSON.stringify(s.name)} has status "not applicable", so its detail must give the reason`);
    }
  });

  // 18.2: the shape check holds the same pattern; this keeps the rule if the schema changes.
  r.souls.forEach((soul, i) => {
    if (soul.projectId !== undefined && !PROJECT_ID.test(soul.projectId)) {
      report(`/souls/${i}/projectId`, `must be a project id matching PROJECT_ID_PATTERN, found ${show(soul.projectId)}`);
    }
  });
};

// Scan_Result rules (Requirement 21). The shape check already rejects a `pulse` or a Forecast
// probability that is not finite (`JSON.parse` turns 1e400 into Infinity) or out of range,
// with the field's own pointer (21.7, 21.8).
function deadEntryName(name: unknown, index: number): string {
  return typeof name === "string" ? `Dead_Entry ${JSON.stringify(name)} at /dead/${index}` : `the Dead_Entry at /dead/${index}`;
}

// 21.5 and 21.18 as a guard, so a lone `replaceable` reason is named even when another part
// of the result fails the shape check.
const loneReplaceableGuard: CrossFieldRule = (doc, report) => {
  if (!isRecord(doc)) return;
  const dead = readOwn(doc, "dead");
  if (dead.kind !== "value" || !Array.isArray(dead.value)) return;
  const entries: unknown[] = dead.value;
  for (let i = 0; i < entries.length; i++) {
    const item = readOwn(entries, String(i));
    if (item.kind !== "value" || !isRecord(item.value)) continue;
    const reasons = readOwn(item.value, "reasons");
    if (reasons.kind !== "value" || !Array.isArray(reasons.value)) continue;
    const list: unknown[] = reasons.value;
    if (list.length === 0) continue; // the shape check reports an empty list
    let lone = true;
    for (let j = 0; j < list.length && lone; j++) {
      const reason = readOwn(list, String(j));
      const kind = reason.kind === "value" && isRecord(reason.value) ? readOwn(reason.value, "kind") : undefined;
      lone = kind?.kind === "value" && kind.value === "replaceable";
    }
    if (!lone) continue;
    const name = readOwn(item.value, "name");
    report(
      `/dead/${i}/reasons`,
      `${deadEntryName(name.kind === "value" ? name.value : undefined, i)} has "replaceable" as its only Dead_Reason, so it needs at least one other Dead_Reason`,
    );
  }
};

// The Data_Sources a reason holds evidence from (21.14): REASON_KINDS_BY_SOURCE, except that a
// `stale` reason needs `repo-host` only when it holds `lastCommit`.
function reasonSources(reason: DeadReason): { source: DataSource; field?: string }[] {
  const out: { source: DataSource; field?: string }[] = [];
  for (const source of Object.keys(REASON_KINDS_BY_SOURCE) as DataSource[]) {
    if (!REASON_KINDS_BY_SOURCE[source].includes(reason.kind)) continue;
    if (reason.kind === "stale" && source === "repo-host") {
      if (reason.lastCommit !== undefined) out.push({ source, field: "lastCommit" });
    } else {
      out.push({ source });
    }
  }
  return out;
}

const scanResultRules: CrossFieldRule<ScanResult> = (r, report) => {
  // 21.14: exactly one Data_Source_Status for each Data_Source.
  const statusAt = new Map<DataSource, number>();
  r.sources.forEach((s, i) => {
    const first = statusAt.get(s.source);
    if (first === undefined) {
      statusAt.set(s.source, i);
    } else {
      report(`/sources/${i}/source`, `repeats the Data_Source_Status for ${show(s.source)} already at /sources/${first}`);
    }
  });
  for (const source of Object.keys(REASON_KINDS_BY_SOURCE) as DataSource[]) {
    if (!statusAt.has(source)) report("/sources", `must hold a Data_Source_Status for ${show(source)}`);
  }
  const silent = new Set(r.sources.filter((s) => !s.answered).map((s) => s.source));
  // 21.19 and 21.20: for each package, the Data_Sources its Not_Checked_Entries name, each with
  // the first entry that names it, so a repeated Not_Checked_Entry gives no second error.
  const notCheckedAt = new Map<string, Map<DataSource, number>>();
  r.notChecked.forEach((entry, k) => {
    let bySource = notCheckedAt.get(entry.package);
    if (bySource === undefined) notCheckedAt.set(entry.package, (bySource = new Map<DataSource, number>()));
    if (!bySource.has(entry.source)) bySource.set(entry.source, k);
  });
  const article = (kind: string): string => (/^[aeiou]/.test(kind) ? "an" : "a");

  r.dead.forEach((entry, i) => {
    const name = deadEntryName(entry.name, i);
    // 21.4
    if (!entry.direct && (entry.path === undefined || entry.path.length === 0)) {
      report(`/dead/${i}/path`, `${name} is an indirect dependency, so it must hold a dependency path from a direct dependency`);
    }
    // 21.15 and 21.17: a check whose Data_Source did not answer is not checked, so no reason
    // may hold evidence from that source.
    entry.reasons.forEach((reason, j) => {
      for (const { source, field } of reasonSources(reason)) {
        if (!silent.has(source)) continue;
        const kind = `${article(reason.kind)} ${show(reason.kind)} Dead_Reason`;
        const what = field === undefined ? kind : `${kind} with ${field}`;
        report(
          `/dead/${i}/reasons/${j}${field === undefined ? "" : `/${field}`}`,
          `${name} holds ${what}, but Data_Source ${show(source)} did not answer, so that check must be not checked`,
        );
      }
      // Unlike the rule above, a `stale` reason is ruled out by either of its sources as a
      // whole, `lastCommit` or not, because the Not_Checked_Entry says the check did not run.
      for (const [source, k] of notCheckedAt.get(entry.name) ?? []) {
        if (!REASON_KINDS_BY_SOURCE[source].includes(reason.kind)) continue;
        report(
          `/dead/${i}/reasons/${j}`,
          `${name} holds ${article(reason.kind)} ${show(reason.kind)} Dead_Reason, but the Not_Checked_Entry at /notChecked/${k} says Data_Source ${show(source)} was not checked for this package`,
        );
      }
    });
  });

  // 21.16: a Not_Checked_Entry names only reason kinds that depend on its Data_Source.
  r.notChecked.forEach((entry, i) => {
    const allowed: readonly string[] = REASON_KINDS_BY_SOURCE[entry.source];
    entry.reasonKinds.forEach((kind, j) => {
      if (allowed.includes(kind)) return;
      report(
        `/notChecked/${i}/reasonKinds/${j}`,
        `${show(kind)} does not depend on Data_Source ${show(entry.source)} (it allows ${allowed.map(show).join(", ")})`,
      );
    });
  });
};

const SOUL: FormatSpec = {
  name: "a Soul_Document",
  root: SoulSchema,
  versions: [SOUL_FORMAT_VERSION],
  rules: [soulRules as CrossFieldRule],
};
const PROOF_REPORT: FormatSpec = {
  name: "a Proof_Report",
  root: ProofReportSchema,
  versions: [PROOF_REPORT_FORMAT_VERSION],
  rules: [proofReportRules as CrossFieldRule],
  guards: [timingToleranceGuard],
};
const SCAN_RESULT: FormatSpec = {
  name: "a Scan_Result",
  root: ScanResultSchema,
  versions: [SCAN_RESULT_FORMAT_VERSION],
  rules: [scanResultRules as CrossFieldRule],
  guards: [loneReplaceableGuard],
};
const CATALOGUE_ENTRY: FormatSpec = {
  name: "a Catalogue_Entry",
  root: CatalogueEntrySchema,
  versions: [CATALOGUE_ENTRY_FORMAT_VERSION],
  rules: [],
};
const CATALOGUE_INDEX: FormatSpec = {
  name: "a Catalogue_Index",
  root: CatalogueIndexSchema,
  versions: [CATALOGUE_INDEX_FORMAT_VERSION],
  rules: [],
};

export function validateSoul(doc: unknown): ValidationResult {
  return validateFormat(doc, SOUL);
}

export function validateProofReport(doc: unknown): ValidationResult {
  return validateFormat(doc, PROOF_REPORT);
}

export function validateScanResult(doc: unknown): ValidationResult {
  return validateFormat(doc, SCAN_RESULT);
}

export function validateCatalogueEntry(doc: unknown): ValidationResult {
  return validateFormat(doc, CATALOGUE_ENTRY);
}

export function validateCatalogueIndex(doc: unknown): ValidationResult {
  return validateFormat(doc, CATALOGUE_INDEX);
}
