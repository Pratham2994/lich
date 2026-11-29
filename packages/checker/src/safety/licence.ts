// licence: the revival keeps the old licence field and ships a licence file.
import { readdir } from "node:fs/promises";
import type { SafetyCheck } from "@lich/core";
import type { ExtensionContext } from "../protocol.js";
import { packageDir } from "./source.js";

const LICENCE_FILE = /^licen[cs]e(\..+)?$/i;

export async function run(context: ExtensionContext): Promise<SafetyCheck> {
  const { old: oldSide, new: newSide } = context.sides;
  const oldLicence = oldSide.packageJson.license;
  const newLicence = newSide.packageJson.license;
  if (newLicence !== oldLicence) {
    return {
      name: "licence",
      status: "fail",
      detail: `license field is ${JSON.stringify(newLicence)}, the old version has ${JSON.stringify(oldLicence)}`,
    };
  }
  const entries = await readdir(packageDir(newSide), { withFileTypes: true });
  const file = entries.find((entry) => entry.isFile() && LICENCE_FILE.test(entry.name));
  if (file === undefined) {
    return { name: "licence", status: "fail", detail: "no licence file at the top of the package" };
  }
  return {
    name: "licence",
    status: "pass",
    detail: `license field unchanged (${JSON.stringify(newLicence)}) and ${file.name} present`,
  };
}
