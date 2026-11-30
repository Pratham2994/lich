// Puts a checked revival into the user's project. Shared by `lich-cli revive --vendor` and the
// Power's `install` tool, so the laptop path and the CI path end in the same files.
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { segment } from "./proof-io.js";

/**
 * Puts a checked revival into the project itself, for a pull request (made in CI by `revive --vendor`, or on a laptop by the Power's `install` tool): the fixed copy in
 * .lich/revivals/<segment>/, the proof report in .lich/proof/<segment>.json, and package.json
 * pointing the package at the copy (an override, and the direct entry when there is one).
 */
export function vendorRevival(projectDir: string, pkg: string, revival: string, reportPath: string): string[] {
  const seg = segment(pkg);
  const dest = path.join(projectDir, ".lich", "revivals", seg);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(revival, dest, { recursive: true });
  const proof = path.join(projectDir, ".lich", "proof", `${seg}.json`);
  mkdirSync(path.dirname(proof), { recursive: true });
  copyFileSync(reportPath, proof);

  const manifestPath = path.join(projectDir, "package.json");
  const text = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(text) as Record<string, unknown>;
  const spec = `file:./.lich/revivals/${seg}`;
  const overrides = (manifest["overrides"] ?? {}) as Record<string, unknown>;
  overrides[pkg] = spec;
  manifest["overrides"] = overrides;
  // npm only takes an override for a direct dependency when the direct entry says the same.
  for (const field of ["dependencies", "devDependencies"]) {
    const deps = manifest[field] as Record<string, unknown> | undefined;
    if (deps !== undefined && pkg in deps) deps[pkg] = spec;
  }
  const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(manifestPath, JSON.stringify(manifest, null, indent).replace(/\n/g, eol) + eol);
  return [`Revival copied to .lich/revivals/${seg}/`, `Proof report copied to .lich/proof/${seg}.json`, `package.json now points ${pkg} at ${spec}`];
}
