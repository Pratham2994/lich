// Safety_Check `node-versions`: replays every soul on the next Node version.
//
// Return shape: a SafetyCheck, plus an optional `nodeCompat` field. A SafetyCheck entry cannot
// hold the NodeCompatResult, so the safetyExtension wrapper (task 2.6) must split the result:
// `const { nodeCompat, ...entry } = await run(...)`, put `entry` in `patch.safety` and put
// `nodeCompat` in `patch.nodeCompat` when it is set. `nodeCompat` is absent when no next Node
// was given.
import { execFile } from "node:child_process";
import type { NodeCompatResult, SafetyCheck } from "@lich/core";
import type { ExtensionContext } from "../protocol.js";

export interface NodeVersionsCheck extends SafetyCheck {
  readonly nodeCompat?: NodeCompatResult;
}

export interface NodeVersionsOptions {
  readonly nextNode?: string;
}

const VERSION_LIMIT_MS = 10_000;

function versionOf(nextNode: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(nextNode, ["--version"], { timeout: VERSION_LIMIT_MS }, (error, stdout) => {
      if (error !== null) reject(new Error(`could not run ${nextNode} --version: ${error.message}`));
      else resolve(stdout.trim().replace(/^v/, ""));
    });
  });
}

export async function run(context: ExtensionContext, options: NodeVersionsOptions = {}): Promise<NodeVersionsCheck> {
  const { nextNode } = options;
  if (nextNode === undefined) {
    return { name: "node-versions", status: "not run", detail: "pass --next-node to replay on the next Node version" };
  }
  const version = await versionOf(nextNode);

  let currentReplayed = 0;
  let currentMatched = 0;
  for (const replay of context.replays) {
    for (const call of replay.calls) {
      if (call.group !== "replayed") continue;
      currentReplayed += 1;
      if (call.matched) currentMatched += 1;
    }
  }

  let nextReplayed = 0;
  let nextMatched = 0;
  let first: string | undefined;
  for (const { soul } of context.replays) {
    const replay = await context.replay(soul, { nodePath: nextNode });
    for (const call of replay.calls) {
      if (call.group !== "replayed") continue;
      nextReplayed += 1;
      if (call.matched) nextMatched += 1;
      else first ??= `soul ${soul.checksum.slice(0, 12)} call ${call.position}`;
    }
  }

  const nodeCompat: NodeCompatResult = {
    currentNode: process.versions.node,
    nextNode: version,
    currentReplayed,
    currentMatched,
    nextReplayed,
    nextMatched,
  };
  if (first === undefined) {
    return {
      name: "node-versions",
      status: "pass",
      detail: `${nextMatched} of ${nextReplayed} calls match on Node ${version}`,
      nodeCompat,
    };
  }
  return {
    name: "node-versions",
    status: "fail",
    detail: `${nextMatched} of ${nextReplayed} calls match on Node ${version}, first difference at ${first}`,
    nodeCompat,
  };
}
