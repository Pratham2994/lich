const ACTION_REPO = "Pratham2994/lich";
const ACTION_PATH = "actions/lich-check";
const ACTION_VERSION = "v1";
// A tag, so a user's check is tied to a release.
export const ACTION_REF = `${ACTION_REPO}/${ACTION_PATH}@${ACTION_VERSION}`;
export const ACTION_MANIFEST_URL = `https://raw.githubusercontent.com/${ACTION_REPO}/${ACTION_VERSION}/${ACTION_PATH}/action.yml`;

// Pinned so the same pull request gives the same result next week. It must match a
// lich-cli version published on npm.
export const CLI_VERSION = "0.1.3";

export const COMMENT_MARKER = "<!-- lich-check -->";

export const STATUS_CONTEXT = "lich";

// The script sits inside a YAML plain scalar and a double-quoted shell string, so it has
// no double quotes, no dollar signs, no backticks and no ": " or " #". lich-cli needs
// Node 22.12 or later, so the project Node is never below 22.
const NODE_SCRIPT =
  "let s='';try{s=require('fs').readFileSync('.nvmrc','utf8').trim().replace(/^v/,'').split('.')[0]}catch{}" +
  "const m=parseInt(s,10);const p=String(m)===s&&m>22?m:22;" +
  "console.log('project='+p);console.log('other='+(p===22?24:22))";

export function lichYml(pkg: string): string {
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
    `          package: ${JSON.stringify(pkg)}`,
    `          cli-version: ${JSON.stringify(CLI_VERSION)}`,
    "        env:",
    "          LICH_BASE_REF: ${{ github.base_ref }}",
    "",
  ].join("\n");
}
