// The preload that `record` loads with `--require` through NODE_OPTIONS. It must be CommonJS,
// because `--require` cannot load an ES module. It runs once in each Test_Process, before the
// app's code.

interface HooksModule {
  install(options: { target: string; targetPath: string; soulDir: string }): void;
}

try {
  const target = process.env["LICH_RECORDER_TARGET"];
  const targetPath = process.env["LICH_RECORDER_TARGET_PATH"];
  // The Soul_Dir is passed in, not worked out here, because a worker's working folder can differ
  // from the project folder.
  const soulDir = process.env["LICH_RECORDER_SOUL_DIR"];

  // Without all three this is not a recording run (for example a child process of an unrelated
  // tool), so do nothing.
  if (target && targetPath && soulDir) {
    // The hooks are built as ES modules. `require` loads them without a flag from Node 22.12.0.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a preload cannot use `import`
    const hooks = require("./hooks.js") as HooksModule;
    hooks.install({ target, targetPath, soulDir });
  }
} catch {
  // A fault here must never break the project's process, and nothing may reach standard output or
  // standard error (12.6). With no `load` event written, the merge reports the Target as mocked.
}
