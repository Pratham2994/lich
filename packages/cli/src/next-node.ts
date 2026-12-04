import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const NEXT_NODE_STEP =
  "install Node 22 or 24 (the one you are not running) or set LICH_NEXT_NODE to its node binary; without it the verdict cannot be pass";

const PROBE_TIMEOUT_MS = 5000;

function runningMajor(): number {
  return Number(process.versions.node.split(".")[0]);
}

function probeMajor(bin: string): number | undefined {
  try {
    const out = execFileSync(bin, ["--version"], { timeout: PROBE_TIMEOUT_MS, encoding: "utf8" });
    const match = /^v(\d+)\./.exec(out.trim());
    return match === null ? undefined : Number(match[1]);
  } catch {
    return undefined;
  }
}

// Folders named <NN>.<minor>.<patch>, with or without a leading v, newest first.
function versionFolders(dir: string, major: number): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const pattern = new RegExp(`^v?${major}\\.(\\d+)\\.(\\d+)$`);
  return names
    .map((name) => ({ name, match: pattern.exec(name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null)
    .sort((a, b) => Number(b.match[1]) - Number(a.match[1]) || Number(b.match[2]) - Number(a.match[2]))
    .map((item) => item.name);
}

function candidates(major: number): string[] {
  const home = homedir();
  const found: string[] = [];
  const inFolder = (dir: string, ...rest: string[]): void => {
    for (const name of versionFolders(dir, major)) found.push(path.join(dir, name, ...rest));
  };
  inFolder(path.join(home, ".nvm", "versions", "node"), "bin", "node");
  const fnmBases: string[] = [];
  const fnmDir = process.env["FNM_DIR"];
  if (fnmDir !== undefined && fnmDir !== "") fnmBases.push(fnmDir);
  fnmBases.push(path.join(home, ".local", "share", "fnm"));
  if (process.platform === "darwin") fnmBases.push(path.join(home, "Library", "Application Support", "fnm"));
  for (const base of fnmBases) inFolder(path.join(base, "node-versions"), "installation", "bin", "node");
  inFolder(path.join(home, ".volta", "tools", "image", "node"), "bin", "node");
  found.push(`/opt/homebrew/opt/node@${major}/bin/node`, `/usr/local/opt/node@${major}/bin/node`);
  const nvmHome = process.env["NVM_HOME"];
  if (nvmHome !== undefined && nvmHome !== "") inFolder(nvmHome, "node.exe");
  if (process.platform === "win32") {
    // fnm, Volta and scoop keep node.exe in other places on Windows, and the official installer
    // has one version in Program Files (probed, so only the other major counts).
    const appData = process.env["APPDATA"];
    const localAppData = process.env["LOCALAPPDATA"];
    for (const base of [...fnmBases, ...(appData !== undefined && appData !== "" ? [path.join(appData, "fnm")] : [])]) {
      inFolder(path.join(base, "node-versions"), "installation", "node.exe");
    }
    if (localAppData !== undefined && localAppData !== "") inFolder(path.join(localAppData, "Volta", "tools", "image", "node"), "node.exe");
    for (const app of [`nodejs${major}`, "nodejs-lts", "nodejs"]) found.push(path.join(home, "scoop", "apps", app, "current", "node.exe"));
    for (const root of [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"]]) {
      if (root !== undefined && root !== "") found.push(path.join(root, "nodejs", "node.exe"));
    }
  }
  return found;
}

// Finds an installed node of the other current major. It never downloads one, since that would need
// the network and a checked hash.
export function findNextNode(): { path: string; source: "env" | "found" } | undefined {
  const running = runningMajor();
  const fromEnv = process.env["LICH_NEXT_NODE"];
  if (fromEnv !== undefined && fromEnv !== "") {
    const major = probeMajor(fromEnv);
    return major !== undefined && major !== running ? { path: fromEnv, source: "env" } : undefined;
  }
  const wanted = running === 22 ? 24 : running === 24 ? 22 : undefined;
  if (wanted === undefined) return undefined;
  for (const bin of candidates(wanted)) {
    if (existsSync(bin) && probeMajor(bin) === wanted) return { path: bin, source: "found" };
  }
  return undefined;
}
