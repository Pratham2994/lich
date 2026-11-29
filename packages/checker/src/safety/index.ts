// The factory that builds the Extensions for `check()`: seven Safety_Checks and the advisories.
import type { NodeCompatResult, SafetyCheck, SafetyName } from "@lich/core";
import { advisoryExtension } from "../attack.js";
import type { Extension, ExtensionContext, ExtensionResult } from "../protocol.js";
import * as licence from "./licence.js";
import * as noEval from "./no-eval.js";
import * as noNetwork from "./no-network.js";
import * as noNewDeps from "./no-new-deps.js";
import * as nodeVersions from "./node-versions.js";
import * as redos from "./redos.js";
import * as speed from "./speed.js";
import type { AttackMap } from "./types.js";

export type { AdvisoryAttack, AttackEntry, AttackMap, JsonValue } from "./types.js";
export { attackEntries, attackInputs } from "./types.js";

export interface ExtrasOptions {
  readonly attacks?: AttackMap;
  readonly nextNode?: string;
}

const SAFETY_LIMIT_FACTOR = 20; // times the Batch_Limit, 60 s by default

type SafetyRun = (context: ExtensionContext) => Promise<SafetyCheck & { readonly nodeCompat?: NodeCompatResult }>;

function failEntry(name: SafetyName, detail: string): ExtensionResult {
  return { patch: { safety: [{ name, status: "fail", detail }] } };
}

export function safetyExtension(name: SafetyName, run: SafetyRun): Extension {
  return {
    name,
    async run(context) {
      const limitMs = SAFETY_LIMIT_FACTOR * context.limits.batchMs;
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`ran past the Safety_Limit of ${limitMs} ms`));
        }, limitMs);
      });
      try {
        const { nodeCompat, ...entry } = await Promise.race([run(context), deadline]);
        return nodeCompat === undefined
          ? { patch: { safety: [entry] } }
          : { patch: { safety: [entry], nodeCompat } };
      } catch (error) {
        return failEntry(name, error instanceof Error ? error.message : String(error));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function extensionsFor(options: ExtrasOptions): Extension[] {
  return [
    safetyExtension("redos", (c) => redos.run(c, { attacks: options.attacks })),
    safetyExtension("no-eval", noEval.run),
    safetyExtension("no-network", noNetwork.run),
    safetyExtension("no-new-deps", noNewDeps.run),
    safetyExtension("licence", licence.run),
    safetyExtension("speed", speed.run),
    safetyExtension("node-versions", (c) => nodeVersions.run(c, { nextNode: options.nextNode })),
    advisoryExtension(options.attacks),
  ];
}
