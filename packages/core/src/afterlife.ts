// Afterlife names (Requirements 23 and 24, design O4).
// Pure string code: no `node:path`, so every result uses `/` on every OS (23.5).

// A project id becomes `<id>.json`, so it must be a safe, case-unique file name on every OS.
export const PROJECT_ID_PATTERN =
  "^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9_-]{0,127}$";

const PROJECT_ID = new RegExp(PROJECT_ID_PATTERN);

const REVIVAL_SCOPE = "@lich-afterlife/";

// The longest name `validate-npm-package-name@8.0.0` accepts.
const MAX_NAME_LENGTH = 214;

// `<segment>.json` must fit in the 255-byte file name limit. Every segment is ASCII.
const MAX_SEGMENT_LENGTH = 250;

// The characters `encodeURIComponent` leaves alone. A regex instead of the call itself,
// because the call throws on a lone surrogate.
const URL_SAFE = /^[A-Za-z0-9\-_.!~*'()]+$/;
const SCOPED = /^@([^/]+)\/([^/]+)$/;
const SIMPLE = /^[a-z0-9][a-z0-9-]*$/;
const DEVICE_WORD = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const KEPT = /^[a-z0-9-]$/;
const ESCAPE = /^_([0-9a-f]{4})/;

// The regex from the semver 2.0.0 spec (semver.org, FAQ).
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

type NameKind = "package name" | "project id" | "revival name" | "path segment" | "version";

export class InvalidNameError extends Error {
  readonly input: string;
  readonly rule: string;

  constructor(kind: NameKind, input: string, rule: string) {
    super(`invalid ${kind} ${JSON.stringify(input)}: ${rule}`);
    this.name = "InvalidNameError";
    this.input = input;
    this.rule = rule;
  }
}

// A valid npm name whose revival name or path segment would break a length limit (24.6).
export class NameTooLongError extends InvalidNameError {
  readonly limit: number;

  constructor(kind: NameKind, input: string, rule: string, limit: number) {
    super(kind, input, rule);
    this.name = "NameTooLongError";
    this.limit = limit;
  }
}

// The first rule an existing npm name breaks, or undefined when it is valid.
// Capitals are allowed, because legacy names such as `JSONStream` keep them.
function npmNameProblem(name: string): string | undefined {
  if (name.length === 0) return "a package name cannot be empty";
  if (name.length > MAX_NAME_LENGTH) return `a package name cannot be longer than ${MAX_NAME_LENGTH} characters`;
  if (/^[.\-_]/.test(name)) return "a package name cannot start with '.', '-' or '_'";
  if (name.startsWith("@")) {
    const match = SCOPED.exec(name);
    if (match === null) return "a scoped package name must have the form @scope/name";
    const scope = match[1] as string;
    const part = match[2] as string;
    if (!URL_SAFE.test(scope) || !URL_SAFE.test(part)) return "a package name can only hold URL-safe characters";
    // 8.0.0 checks the first character of the part after the scope for `.` only.
    if (part.startsWith(".")) return "the name after the scope cannot start with '.'";
    return undefined;
  }
  if (!URL_SAFE.test(name)) return "a package name can only hold URL-safe characters";
  return undefined;
}

// True when `name` is a valid existing npm package name. Exported for the name tests (9.4).
export function isValidPackageName(name: string): boolean {
  return npmNameProblem(name) === undefined;
}

function checkPackageName(name: string): void {
  const problem = npmNameProblem(name);
  if (problem !== undefined) throw new InvalidNameError("package name", name, problem);
}

// Throws an InvalidNameError for a project id that `PROJECT_ID_PATTERN` rejects (23.8).
function checkProjectId(id: string): void {
  if (!PROJECT_ID.test(id)) {
    throw new InvalidNameError(
      "project id",
      id,
      "a project id must be 1 to 128 characters of a-z, 0-9, '-' and '_', start with a letter or digit, and not be a Windows device word",
    );
  }
}

function isSimple(name: string): boolean {
  return SIMPLE.test(name) && !DEVICE_WORD.test(name);
}

function escapeUnit(unit: number): string {
  return `_${unit.toString(16).padStart(4, "0")}`;
}

// E(name): keeps a-z, 0-9 and `-`, and writes every other UTF-16 code unit as `_hhhh`.
// A token that would equal a device word gets its first character escaped instead.
function escapeName(name: string): string {
  if (DEVICE_WORD.test(name)) return escapeUnit(name.charCodeAt(0)) + name.slice(1);
  let out = "";
  for (let i = 0; i < name.length; i++) {
    const char = name.charAt(i);
    out += KEPT.test(char) ? char : escapeUnit(name.charCodeAt(i));
  }
  return out;
}

// Reverses `escapeName`, or returns undefined for text that holds a character E never writes.
function unescapeName(token: string): string | undefined {
  let out = "";
  let i = 0;
  while (i < token.length) {
    const char = token.charAt(i);
    if (KEPT.test(char)) {
      out += char;
      i += 1;
      continue;
    }
    const match = ESCAPE.exec(token.slice(i, i + 5));
    if (match === null) return undefined;
    out += String.fromCharCode(parseInt(match[1] as string, 16));
    i += 5;
  }
  return out;
}

// S(name) and R(name) for an accepted name. Every function, the decoders included, maps names
// only through here, so they all accept the same set of names (24.6). `kind` and `input` name
// what the caller was given, which for a decoder is the encoded text.
function acceptName(
  name: string,
  kind: NameKind = "package name",
  input: string = name,
): { segment: string; token: string } {
  checkPackageName(name);
  const simple = isSimple(name);
  const segment = simple ? name : escapeName(name);
  // The leading `0` keeps the token a valid unscoped name on its own, which may not start with `_`.
  const token = simple ? name : `0${segment}`;
  const source = input === name ? "" : `it decodes to ${JSON.stringify(name)}, and `;
  const revivalLength = REVIVAL_SCOPE.length + token.length;
  if (revivalLength > MAX_NAME_LENGTH) {
    throw new NameTooLongError(
      kind,
      input,
      `${source}its revival name would be ${revivalLength} characters, over the limit of ${MAX_NAME_LENGTH}`,
      MAX_NAME_LENGTH,
    );
  }
  if (segment.length > MAX_SEGMENT_LENGTH) {
    throw new NameTooLongError(
      kind,
      input,
      `${source}its path segment would be ${segment.length} characters, over the limit of ${MAX_SEGMENT_LENGTH}`,
      MAX_SEGMENT_LENGTH,
    );
  }
  return { segment, token };
}

function pathSegment(name: string): string {
  return acceptName(name).segment;
}

export function revivalName(pkg: string): string {
  return REVIVAL_SCOPE + acceptName(pkg).token;
}

export function originalFromSegment(segment: string): string {
  const original = unescapeName(segment);
  // Re-encoding and comparing rejects every string S never writes, such as `con`, upper-case
  // hex or an escaped character that S keeps.
  const fail = (): never => {
    throw new InvalidNameError("path segment", segment, "no valid package name maps to this path segment");
  };
  if (original === undefined || !isValidPackageName(original)) return fail();
  if (acceptName(original, "path segment", segment).segment !== segment) return fail();
  return original;
}

export function originalFromRevivalName(name: string): string {
  const fail = (): never => {
    throw new InvalidNameError("revival name", name, "no valid package name maps to this revival name");
  };
  if (!name.startsWith(REVIVAL_SCOPE)) return fail();
  const token = name.slice(REVIVAL_SCOPE.length);
  // A token with no `_` is a simple name as it is. Any other token is `0` followed by E(name).
  const escaped = token.includes("_") ? (token.startsWith("0") ? token.slice(1) : undefined) : token;
  const original = escaped === undefined ? undefined : unescapeName(escaped);
  if (original === undefined || !isValidPackageName(original)) return fail();
  if (acceptName(original, "revival name", name).token !== token) return fail();
  return original;
}

// The version becomes `<version>.json`. Upper case is rejected so two versions never collide
// on a case-insensitive file system.
function checkVersion(version: string): void {
  if (!SEMVER.test(version)) {
    throw new InvalidNameError("version", version, "a version must be a valid semver 2.0.0 version");
  }
  if (version !== version.toLowerCase()) {
    throw new InvalidNameError("version", version, "a version cannot hold an upper-case letter");
  }
}

export function revivalDir(pkg: string): string {
  return `revivals/${pathSegment(pkg)}/`;
}

export function revivalSourceDir(pkg: string): string {
  return `${revivalDir(pkg)}source/`;
}

export function revivalSpecPath(pkg: string): string {
  return `${revivalDir(pkg)}spec/`;
}

export function revivalProofReportPath(pkg: string, version: string): string {
  const dir = revivalDir(pkg);
  checkVersion(version);
  return `${dir}proof/${version}.json`;
}

export function revivalHistoryPath(pkg: string): string {
  return `${revivalDir(pkg)}history.json`;
}

export function soulPath(pkg: string, projectId: string): string {
  const segment = pathSegment(pkg);
  checkProjectId(projectId);
  return `souls/${segment}/${projectId}.json`;
}

export function catalogueIndexPath(): string {
  return "catalogue/index.json";
}

export function catalogueEntryPath(pkg: string): string {
  return `catalogue/entries/${pathSegment(pkg)}.json`;
}

export function npmCachePath(pkg: string): string {
  return `cache/npm/${pathSegment(pkg)}.json`;
}
