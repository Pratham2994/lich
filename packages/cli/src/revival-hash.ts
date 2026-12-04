// The sha256 of a revival folder: every file in path order, each as its path, its size and its
// bytes. `install` writes it into the proof and `verify` computes it again, so the committed
// revival can be tied to its proof. .lich/.gitattributes keeps git from changing line endings.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

function files(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      // npm may install into the folder; that is not part of the revival.
      if (entry.name !== "node_modules") out.push(...files(dir, child));
    } else if (entry.isFile()) {
      out.push(child);
    }
  }
  return out;
}

export function revivalHash(dir: string): string {
  const hash = createHash("sha256");
  for (const rel of files(dir).sort()) {
    const bytes = readFileSync(path.join(dir, rel));
    hash.update(`${rel}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}
