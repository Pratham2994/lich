// no-new-deps: the revival adds no dependency and runs no script on install.
import type { SafetyCheck } from "@lich/core";
import type { ExtensionContext } from "../protocol.js";

const DEPENDENCY_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function namesIn(packageJson: Readonly<Record<string, unknown>>): Set<string> {
  const names = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    const value = packageJson[field];
    if (isRecord(value)) for (const name of Object.keys(value)) names.add(name);
  }
  return names;
}

export function run(context: ExtensionContext): Promise<SafetyCheck> {
  return Promise.resolve(check(context));
}

function check(context: ExtensionContext): SafetyCheck {
  const { old: oldSide, new: newSide } = context.sides;
  const before = namesIn(oldSide.packageJson);
  const added = [...namesIn(newSide.packageJson)].filter((name) => !before.has(name)).sort();
  if (added.length > 0) {
    return { name: "no-new-deps", status: "fail", detail: `new dependency ${added.join(", ")}` };
  }
  const scripts = newSide.packageJson.scripts;
  if (isRecord(scripts)) {
    for (const script of INSTALL_SCRIPTS) {
      if (script in scripts) {
        return { name: "no-new-deps", status: "fail", detail: `${script} script present` };
      }
    }
  }
  return {
    name: "no-new-deps",
    status: "pass",
    detail: `no dependency added and no install script, ${before.size} dependencies on the old version`,
  };
}
