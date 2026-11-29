import { readFile } from "node:fs/promises";
import type { SafetyCheck } from "@lich/core";
import type { ExtensionContext, RegExpSource } from "../protocol.js";
import { probe } from "./probe.js";
import { nestedRepeat, literalsIn } from "./regex-shape.js";
import { codeOnly, ownFiles, packageDir } from "./source.js";
import { attackInputs } from "./types.js";
import type { AttackMap } from "./types.js";

const SLOW_MS = 100;

export interface RedosOptions {
  readonly attacks?: AttackMap;
}

function compiles(re: RegExpSource): boolean {
  try {
    new RegExp(re.source, re.flags);
    return true;
  } catch {
    return false;
  }
}

export async function run(context: ExtensionContext, options: RedosOptions): Promise<SafetyCheck> {
  const unique = new Map<string, RegExpSource>();
  const add = (re: RegExpSource): void => {
    const key = `${re.flags}/${re.source}`;
    if (!unique.has(key) && compiles(re)) unique.set(key, { source: re.source, flags: re.flags });
  };

  for (const file of await ownFiles(packageDir(context.sides.new))) {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      return { name: "redos", status: "fail", detail: `could not read ${file}` };
    }
    for (const re of literalsIn(codeOnly(text))) add(re);
  }

  // Expressions built at run time only show up when the New_Side runs. If it cannot, the
  // literals from the source are all there is.
  for (const replay of context.replays) {
    try {
      const again = await context.replay(replay.soul, { collectRegExps: true });
      for (const re of again.newRegExps ?? []) add(re);
    } catch {
      break;
    }
  }

  if (unique.size === 0) {
    return { name: "redos", status: "not applicable", detail: "the package builds no regular expression" };
  }

  const attacks = Object.values(options.attacks ?? {}).flatMap(attackInputs);
  // A flagged expression fails once one input keeps it busy past this, the same bound the
  // advisory uses. The Per_Call_Limit alone let url-regex 5.0.0 pass on a fast machine, where
  // its `{ strict: false }` pattern takes 770 ms on the attack input (2,364 ms on a slower one).
  const limitMs = Math.min(SLOW_MS, context.limits.perCallMs);
  let flagged = 0;
  for (const re of unique.values()) {
    const shape = nestedRepeat(re.source);
    if (!shape.flagged) continue;
    flagged += 1;
    const inputs = [...attacks];
    if (shape.sample !== undefined) inputs.push(shape.sample.repeat(40) + "\u0000");
    for (const input of inputs) {
      if ((await probe(re, input, limitMs)) === "timeout") {
        const shown = re.source.length > 80 ? `${re.source.slice(0, 80)}...` : re.source;
        return {
          name: "redos",
          status: "fail",
          detail: `/${shown}/${re.flags} ran for over ${limitMs} ms on one input`,
        };
      }
    }
  }
  return {
    name: "redos",
    status: "pass",
    detail: `${unique.size} expressions checked, ${flagged} flagged, none hung`,
  };
}
