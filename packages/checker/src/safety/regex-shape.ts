// The shape test for regular expressions that can backtrack badly, and a finder for the
// expressions a package's source writes down. Both are heuristics: the probe decides.
import type { RegExpSource } from "../protocol.js";

interface Frame {
  has: boolean; // holds an unbounded repeat
  sample: string | undefined; // first character that repeat matches
  first: string | undefined; // first character the group matches
}

interface Atom {
  group: boolean;
  has: boolean;
  sample: string | undefined;
  first: string | undefined;
}

const CLASS_ESCAPE_SAMPLE: Readonly<Record<string, string>> = {
  d: "0",
  w: "a",
  s: " ",
  D: "a",
  W: "-",
  S: "a",
  n: "\n",
  t: "\t",
  r: "\r",
};

function escapeSample(letter: string): string {
  return CLASS_ESCAPE_SAMPLE[letter] ?? letter;
}

// Reads a character class starting at the "[" and returns the sample and the index after "]".
function readClass(source: string, start: number): { sample: string; end: number } {
  let i = start + 1;
  const negated = source[i] === "^";
  if (negated) i += 1;
  let sample: string | undefined;
  while (i < source.length && (source[i] !== "]" || i === start + 1)) {
    const c = source[i] as string;
    if (sample === undefined) {
      sample = c === "\\" ? escapeSample(source[i + 1] ?? "") : c;
    }
    i += c === "\\" ? 2 : 1;
  }
  return { sample: negated ? "\u0001" : (sample ?? "a"), end: Math.min(i + 1, source.length) };
}

// Reads a quantifier at index i. Returns its length and whether it is unbounded.
function readQuantifier(source: string, i: number): { length: number; unbounded: boolean } | undefined {
  const c = source[i];
  let length: number;
  let unbounded = false;
  if (c === "*" || c === "+") {
    length = 1;
    unbounded = true;
  } else if (c === "?") {
    length = 1;
  } else if (c === "{") {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(i));
    if (m === null) return undefined;
    length = m[0].length;
    unbounded = m[2] !== undefined && m[3] === "";
  } else {
    return undefined;
  }
  if (source[i + length] === "?") length += 1; // lazy
  return { length, unbounded };
}

export function nestedRepeat(source: string): { flagged: boolean; sample?: string } {
  const stack: Frame[] = [{ has: false, sample: undefined, first: undefined }];
  let last: Atom | undefined;
  let i = 0;
  const top = (): Frame => stack[stack.length - 1] as Frame;

  const atom = (sample: string): void => {
    const frame = top();
    frame.first ??= sample;
    last = { group: false, has: false, sample, first: sample };
  };

  while (i < source.length) {
    const c = source[i] as string;
    if (c === "\\") {
      const letter = source[i + 1] ?? "";
      i += 2;
      if (letter === "b" || letter === "B") {
        last = undefined;
      } else {
        atom(escapeSample(letter));
      }
    } else if (c === "[") {
      const read = readClass(source, i);
      i = read.end;
      atom(read.sample);
    } else if (c === "(") {
      i += 1;
      if (source[i] === "?") {
        i += 1;
        if (source[i] === "<" && source[i + 1] !== "=" && source[i + 1] !== "!") {
          const close = source.indexOf(">", i);
          i = close === -1 ? source.length : close + 1;
        } else {
          i += source[i] === "<" ? 2 : 1;
        }
      }
      stack.push({ has: false, sample: undefined, first: undefined });
      last = undefined;
    } else if (c === ")") {
      i += 1;
      if (stack.length > 1) {
        const frame = stack.pop() as Frame;
        last = { group: true, has: frame.has, sample: frame.sample, first: frame.first };
      } else {
        last = undefined;
      }
    } else if (c === "*" || c === "+" || c === "?" || c === "{") {
      const q = readQuantifier(source, i);
      if (q === undefined) {
        i += 1;
        atom(c);
        continue;
      }
      i += q.length;
      if (last !== undefined) {
        const frame = top();
        if (q.unbounded) {
          if (last.group && last.has) return { flagged: true, ...(last.sample === undefined ? {} : { sample: last.sample }) };
          frame.has = true;
          frame.sample ??= last.first;
        } else if (last.group && last.has) {
          frame.has = true;
          frame.sample ??= last.sample;
        }
      }
      last = undefined;
    } else if (c === "|" || c === "^" || c === "$") {
      i += 1;
      last = undefined;
    } else {
      i += 1;
      atom(c === "." ? "a" : c);
    }
  }
  return { flagged: false };
}

// ---------------------------------------------------------------------------------------------
// Finding expressions in source.

const LITERAL_PRECEDERS = "(,=:[!&|?{};";
const MAX_LITERALS = 2000;

function unescapeString(body: string): string {
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_all, e: string) => {
    if (e.startsWith("u{")) return String.fromCodePoint(Number.parseInt(e.slice(2, -1), 16));
    if (e.startsWith("u") && e.length === 5) return String.fromCharCode(Number.parseInt(e.slice(1), 16));
    if (e.startsWith("x") && e.length === 3) return String.fromCharCode(Number.parseInt(e.slice(1), 16));
    switch (e) {
      case "n":
        return "\n";
      case "t":
        return "\t";
      case "r":
        return "\r";
      case "0":
        return "\0";
      case "\n":
        return "";
      default:
        return e;
    }
  });
}

// Finds `/.../flags` literals and the string arguments of RegExp(...) and new RegExp(...) in
// code that already has its comments blanked. It can miss a literal or take a division for one,
// so callers drop what does not compile.
export function literalsIn(code: string): RegExpSource[] {
  const seen = new Set<string>();
  const found: RegExpSource[] = [];
  const add = (source: string, flags: string): void => {
    const key = `${flags}/${source}`;
    if (seen.has(key) || found.length >= MAX_LITERALS) return;
    seen.add(key);
    found.push({ source, flags });
  };

  let i = 0;
  let lastSignificant = "";
  let lastWord = "";
  const n = code.length;
  while (i < n) {
    const c = code[i] as string;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && code[j] !== c && (c === "`" || code[j] !== "\n")) j += code[j] === "\\" ? 2 : 1;
      i = Math.min(j + 1, n);
      lastSignificant = c;
      lastWord = "";
    } else if (c === "/" && (lastSignificant === "" || LITERAL_PRECEDERS.includes(lastSignificant) || lastWord === "return")) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && code[j] !== "\n") {
        const d = code[j];
        if (d === "\\") j += 2;
        else if (d === "[") {
          inClass = true;
          j += 1;
        } else if (d === "]") {
          inClass = false;
          j += 1;
        } else if (d === "/" && !inClass) {
          closed = true;
          break;
        } else j += 1;
      }
      if (closed && j > i + 1) {
        const flags = /^[a-z]*/.exec(code.slice(j + 1))?.[0] ?? "";
        add(code.slice(i + 1, j), flags);
        i = j + 1 + flags.length;
      } else {
        i += 1;
      }
      lastSignificant = "/";
      lastWord = "";
    } else {
      if (/[\w$]/.test(c)) {
        lastWord = /[\w$]/.test(lastSignificant) ? lastWord + c : c;
        lastSignificant = c;
      } else if (!/\s/.test(c)) {
        lastSignificant = c;
        lastWord = "";
      }
      i += 1;
    }
  }

  const call = /\bRegExp\s*\(\s*(["'])((?:\\.|(?!\1)[^\\\n])*)\1(?:\s*,\s*(["'])([a-z]*)\3)?/g;
  for (let m = call.exec(code); m !== null; m = call.exec(code)) {
    add(unescapeString(m[2] ?? ""), m[4] ?? "");
  }
  return found;
}
