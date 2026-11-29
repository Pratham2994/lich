// no-eval: the revival's own code must not build code from strings at run time.
import { readFile } from "node:fs/promises";
import { relative } from "node:path";
import type { SafetyCheck } from "@lich/core";
import type { ExtensionContext } from "../protocol.js";
import { codeOnly, ownFiles, packageDir } from "./source.js";

const PATTERNS: readonly RegExp[] = [
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/,
  /(?<![\w.$])Function\s*\(/,
  /require\(\s*["'](node:)?vm["']\s*\)/,
  /import(\s*\(|.*\bfrom)\s*["'](node:)?vm["']/,
  /\bset(Timeout|Interval)\s*\(\s*["'\x60]/,
];

export async function run(context: ExtensionContext): Promise<SafetyCheck> {
  const dir = packageDir(context.sides.new);
  const files = await ownFiles(dir);
  for (const file of files) {
    const shown = relative(dir, file);
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      return { name: "no-eval", status: "fail", detail: `could not read ${shown}` };
    }
    const code = codeOnly(text);
    let first: number | undefined;
    for (const pattern of PATTERNS) {
      const at = code.search(pattern);
      if (at !== -1 && (first === undefined || at < first)) first = at;
    }
    if (first !== undefined) {
      const line = code.slice(0, first).split("\n").length;
      return { name: "no-eval", status: "fail", detail: `code from a string at ${shown}:${line}` };
    }
  }
  return {
    name: "no-eval",
    status: "pass",
    detail: `${files.length} own files checked, no eval, Function, vm or string timer`,
  };
}
