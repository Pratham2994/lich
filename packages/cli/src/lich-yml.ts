// The lich.yml workflow that checks a revive pull request. The web revive writes the same file
// (apps/web/api/_lib/lich-yml.ts); the Power's `install` tool writes it here, pinned to this
// lich-cli version. A test compares the two, so they cannot drift apart.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pkg from "../package.json" with { type: "json" };

const ACTION_REF = "Pratham2994/lich/actions/lich-check@v1";

// The script sits inside a YAML plain scalar and a double-quoted shell string, so it has no double
// quotes, no dollar signs, no backticks and no ": " or " #". lich-cli needs Node 22.12 or later,
// so the project Node is never below 22.
const NODE_SCRIPT =
  "let s='';try{s=require('fs').readFileSync('.nvmrc','utf8').trim().replace(/^v/,'').split('.')[0]}catch{}" +
  "const m=parseInt(s,10);const p=String(m)===s&&m>22?m:22;" +
  "console.log('project='+p);console.log('other='+(p===22?24:22))";

export function lichYml(name: string, cliVersion: string = pkg.version): string {
  return [
    "name: lich",
    "on:",
    "  pull_request:",
    "permissions:",
    "  contents: write",
    "  pull-requests: write",
    "  statuses: write",
    "jobs:",
    "  check:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@v5",
    "        with:",
    "          ref: ${{ github.head_ref }}",
    "          fetch-depth: 0",
    "      - id: node",
    `        run: node -e "${NODE_SCRIPT}" >> "$GITHUB_OUTPUT"`,
    "      - uses: actions/setup-node@v5",
    "        with:",
    "          node-version: ${{ steps.node.outputs.other }}",
    '      - run: echo "LICH_NEXT_NODE=$(node -p process.execPath)" >> "$GITHUB_ENV"',
    "      - uses: actions/setup-node@v5",
    "        with:",
    "          node-version: ${{ steps.node.outputs.project }}",
    "          cache: npm",
    `      - uses: ${ACTION_REF}`,
    "        with:",
    `          package: ${JSON.stringify(name)}`,
    `          cli-version: ${JSON.stringify(cliVersion)}`,
    "        env:",
    "          LICH_BASE_REF: ${{ github.base_ref }}",
    "",
  ].join("\n");
}

// Writes .github/workflows/lich.yml unless the project already has one (it may check other
// revivals too, so it is never replaced). Returns the line for the tool's answer.
export function writeLichYml(projectDir: string, name: string): string {
  const file = path.join(projectDir, ".github", "workflows", "lich.yml");
  if (existsSync(file)) return ".github/workflows/lich.yml already exists, so it was kept";
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, lichYml(name));
  return ".github/workflows/lich.yml added: it runs the Lich check on the pull request";
}
