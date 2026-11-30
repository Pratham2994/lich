# lich-cli

Finds the dead npm packages in your project and gives them a second life, with proof. A package is dead when nobody maintains it and that causes a real problem, such as a security advisory with no fixed version.

Lich records how your tests call a dead package (its soul), then replays every recorded call against a fixed copy. The fix ships only when every call gives the same answer, except the bug.

## Use

Node.js 22.12 or later. Run these in your project folder.

```sh
npx lich-cli doctor           # check Node, git, gh and your test script
npx lich-cli scan             # list dead packages with their Pulse
npx lich-cli record url-regex # run your tests and record the soul
npx lich-cli check url-regex  # replay the soul against old and new
npx lich-cli revive url-regex # fix it and prove the fix
```

`lich-cli init` adds the Lich files for Kiro to a project, and `lich-cli mcp` starts the MCP server the Lich Power uses. Add `--json` to any command for machine-readable output.

The web app is at https://lich-teal.vercel.app.

## Licence

MIT
