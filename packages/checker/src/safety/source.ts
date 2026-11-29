// Helpers the static Safety_Checks share: where a side's package lives, which files are its own,
// and a way to read their code without the comments.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { SideFolder } from "../protocol.js";

export function packageDir(side: SideFolder): string {
  return join(side.folder, "node_modules", side.name);
}

const CODE_FILE = /\.(?:js|cjs|mjs)$/;

// Own_Files are the package's own code. Nested node_modules folders hold dependencies, which
// are pinned and the same on both sides, and links are not followed so a link cannot lead out.
export async function ownFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") await walk(path);
      } else if (entry.isFile() && CODE_FILE.test(entry.name)) {
        found.push(path);
      }
    }
  }
  await walk(dir);
  return found;
}

const REGEX_PRECEDERS = "(,=:[!&|?{};+-*%<>~^";

function blank(text: string): string {
  return text.replace(/[^\n\r]/g, " ");
}

// Blanks comments with spaces and keeps every line break, string and template as it was, so a
// match keeps its line number. A regular expression literal is copied whole, so a quote or two
// slashes inside it do not start a string or a comment.
export function codeOnly(text: string): string {
  let out = "";
  let i = 0;
  let lastSignificant = ""; // last non-space character of code, to tell a divide from a regex
  let lastWord = "";
  const templateDepths: number[] = []; // brace depth at each open "${"
  let braces = 0;
  const n = text.length;

  const copy = (end: number): void => {
    out += text.slice(i, end);
    i = end;
  };

  while (i < n) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      let end = text.indexOf("\n", i);
      if (end === -1) end = n;
      out += blank(text.slice(i, end));
      i = end;
    } else if (c === "/" && next === "*") {
      let end = text.indexOf("*/", i + 2);
      end = end === -1 ? n : end + 2;
      out += blank(text.slice(i, end));
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      copy(Math.min(j + 1, n));
      lastSignificant = c;
      lastWord = "";
    } else if (c === "`" || (c === "}" && templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === braces)) {
      // Inside template text, up to the closing quote or the next "${".
      if (c === "}") templateDepths.pop();
      let j = i + 1;
      let closed = false;
      while (j < n) {
        const d = text[j];
        if (d === "\\") j += 2;
        else if (d === "`") {
          j += 1;
          closed = true;
          break;
        } else if (d === "$" && text[j + 1] === "{") {
          j += 2;
          templateDepths.push(braces);
          break;
        } else j += 1;
      }
      copy(Math.min(j, n));
      if (closed) {
        lastSignificant = "`";
        lastWord = "";
      } else {
        lastSignificant = "{";
        lastWord = "";
      }
    } else if (c === "/" && (lastSignificant === "" || REGEX_PRECEDERS.includes(lastSignificant) || lastWord === "return")) {
      let j = i + 1;
      let inClass = false;
      while (j < n && text[j] !== "\n") {
        const d = text[j];
        if (d === "\\") j += 2;
        else if (d === "[") {
          inClass = true;
          j += 1;
        } else if (d === "]") {
          inClass = false;
          j += 1;
        } else if (d === "/" && !inClass) {
          j += 1;
          break;
        } else j += 1;
      }
      copy(Math.min(j, n));
      lastSignificant = "/";
      lastWord = "";
    } else {
      if (c === "{") braces += 1;
      else if (c === "}") braces -= 1;
      if (/[\w$]/.test(c)) {
        lastWord = /[\w$]/.test(lastSignificant) ? lastWord + c : c;
        lastSignificant = c;
      } else if (!/\s/.test(c)) {
        lastSignificant = c;
        lastWord = "";
      }
      out += c;
      i += 1;
    }
  }
  return out;
}
