// The sabotage check: plant one small bug at a time in a revival's code and see whether the
// checker catches it. A checker that passes a broken copy proves little, so the count of planted
// bugs it caught goes into the proof. Plain string edits, no AI: each bug is one operator,
// keyword, number or regex quantifier changed in the code, never inside a comment.

export interface PlantedBug {
  /** 1-based line of the change */
  line: number;
  /** What changed, for example "=== to !==" */
  what: string;
  /** The whole file with this one bug in it */
  source: string;
}

interface Site {
  at: number;
  from: string;
  to: string;
  what: string;
}

const SWAPS: readonly [string, string][] = [
  ["===", "!=="],
  ["!==", "==="],
  ["&&", "||"],
  ["||", "&&"],
  ["<=", "<"],
  [">=", ">"],
];

// A "/" starts a regex literal, not a division, after one of these (or at the start).
const REGEX_BEFORE = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "\n", ""]);

function isWordChar(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z0-9_$]/.test(c);
}

/** Where a bug can go: operators, keywords and numbers in code, quantifiers in pattern strings. */
function sites(src: string): Site[] {
  const out: Site[] = [];
  let i = 0;
  let last = "";
  while (i < src.length) {
    const c = src[i] ?? "";
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      // A string that holds a regex pattern: a bug turns its first "+" into "*", its first "*"
      // into "+", or widens its first counted range by one.
      const body = src.slice(i + 1, j);
      if (/[\\[(]/.test(body)) {
        const plus = body.indexOf("+");
        if (plus >= 0) out.push({ at: i + 1 + plus, from: "+", to: "*", what: "pattern + to *" });
        const star = body.indexOf("*");
        if (star >= 0) out.push({ at: i + 1 + star, from: "*", to: "+", what: "pattern * to +" });
        const range = /\{(\d+),(\d+)\}/.exec(body);
        if (range) {
          const to = `{${range[1]},${Number(range[2]) + 1}}`;
          out.push({ at: i + 1 + range.index, from: range[0], to, what: `pattern ${range[0]} to ${to}` });
        }
      }
      i = j + 1;
      last = c;
      continue;
    }
    if (c === "/" && REGEX_BEFORE.has(last)) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && (src[j] !== "/" || inClass)) {
        if (src[j] === "[") inClass = true;
        else if (src[j] === "]") inClass = false;
        j += src[j] === "\\" ? 2 : 1;
      }
      const body = src.slice(i + 1, j);
      const plus = body.indexOf("+");
      if (plus >= 0) out.push({ at: i + 1 + plus, from: "+", to: "*", what: "regex + to *" });
      i = j + 1;
      last = "/";
      continue;
    }
    const swap = SWAPS.find(([from]) => src.startsWith(from, i));
    if (swap) {
      out.push({ at: i, from: swap[0], to: swap[1], what: `${swap[0]} to ${swap[1]}` });
      i += swap[0].length;
      last = swap[0].slice(-1);
      continue;
    }
    if (!isWordChar(src[i - 1])) {
      const word = /^[A-Za-z_$][A-Za-z0-9_$]*|^\d+/.exec(src.slice(i))?.[0];
      if (word !== undefined) {
        if (word === "true" || word === "false") {
          const to = word === "true" ? "false" : "true";
          out.push({ at: i, from: word, to, what: `${word} to ${to}` });
        } else if (/^\d+$/.test(word)) {
          out.push({ at: i, from: word, to: String(Number(word) + 1), what: `${word} to ${Number(word) + 1}` });
        }
        i += word.length;
        last = word === "return" ? "(" : word.slice(-1);
        continue;
      }
    }
    if (!/\s/.test(c)) last = c;
    else if (c === "\n" && last === "") last = "\n";
    i += 1;
  }
  return out;
}

/** Up to `max` copies of the file, each with one bug, spread evenly over the places one can go. */
export function plantBugs(src: string, max = 12): PlantedBug[] {
  const all = sites(src);
  const step = all.length <= max ? 1 : all.length / max;
  const chosen: Site[] = [];
  for (let k = 0; k < Math.min(max, all.length); k++) {
    const site = all[Math.floor(k * step)];
    if (site) chosen.push(site);
  }
  return chosen.map((s) => ({
    line: src.slice(0, s.at).split("\n").length,
    what: s.what,
    source: src.slice(0, s.at) + s.to + src.slice(s.at + s.from.length),
  }));
}
