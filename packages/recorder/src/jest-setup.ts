// The Jest setup file. Jest runs each test file in its own module registry, so the `--require`
// preload never reaches the code under test; this file asks Jest's registry to hand the test
// file's code the Wrapped_Value instead (4.3). The build bundles it as CommonJS into
// `dist/jest-setup.cjs`, because Jest's registry cannot `require` an ES module. Jest loads one
// copy per test file, so each test file gets its own Id_Prefix and Process_File from `writer.ts`
// (12.3). It must not use `import.meta`, top-level await, `node:module` or
// `process.getBuiltinModule`: Jest replaces the last two with its own versions.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { processEnvironment } from "./env.js";
import { configureRecording } from "./recording.js";
import { wrapNamespace } from "./wrap.js";
import { appendEvent, configureWriter } from "./writer.js";

// The part of Jest's `jest` object this file uses. Jest passes `jest` to every module it loads
// through its registry, so the Recorder needs no Jest dependency for it.
interface JestObject {
  mock(moduleName: string, factory: () => unknown): unknown;
  requireActual(moduleName: string): unknown;
}
declare const jest: JestObject;

interface TargetCopy {
  readonly dir: string;
  readonly version: string;
}

// The Target_Copy folder is the one that holds the Target's own `package.json`. The entry can sit
// in a subfolder, and a subfolder can hold a `package.json` of its own (often only a `type`
// field), so the walk goes up from the entry until the `name` matches the Target.
function findTargetCopy(entryPath: string, target: string): TargetCopy | undefined {
  let dir = dirname(entryPath);
  for (;;) {
    const manifest = readManifest(join(dir, "package.json"));
    if (manifest !== undefined && manifest.name === target && typeof manifest.version === "string") {
      return { dir, version: manifest.version };
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readManifest(path: string): { name?: unknown; version?: unknown } | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null ? value : undefined;
  } catch {
    return undefined;
  }
}

function setUp(): void {
  const target = process.env.LICH_RECORDER_TARGET;
  const entryPath = process.env.LICH_RECORDER_TARGET_PATH;
  const soulDir = process.env.LICH_RECORDER_SOUL_DIR;
  // Outside a Recording_Run the file does nothing, as `register.cts` does.
  if (target === undefined || entryPath === undefined || soulDir === undefined) return;
  const copy = findTargetCopy(entryPath, target);
  // Without the folder the caller check cannot run, so the Target is left unwrapped. No `load`
  // event is then written, and the merge reports the Target as mocked rather than guessing.
  if (copy === undefined) return;

  configureWriter(soulDir, target);
  configureRecording({ targetCopyDir: copy.dir });

  // An absolute path, so Jest matches it to the module that the test file's `require` resolves.
  // A `jest.mock` of the Target in the test file itself runs later and replaces this factory, so
  // the factory never runs, no `load` event is written and the merge marks the soul as mocked.
  jest.mock(entryPath, () => {
    // A throw from the Target's own code reaches the test as it would without the Recorder.
    const actual = jest.requireActual(entryPath);
    try {
      appendEvent({ type: "load", env: processEnvironment(), version: copy.version, path: copy.dir, wrapped: true });
    } catch {
      // The Recorder writes nothing to standard output or standard error (12.6). With no `load`
      // event the merge treats the soul as mocked, so the failure is not hidden.
    }
    return wrapNamespace(actual);
  });
}

try {
  setUp();
} catch {
  // A fault in the Recorder must not change the test results (16.1). The test file then gets the
  // real Target, and with no `load` event the merge reports it rather than writing a soul.
}
