import { CLI_VERSION } from "./lich-yml.js";

// The workflow for "Kiro in your CI": the pull request Lich opens for a package
// with no revival adds it. It runs in the user's own Actions, on the user's own
// Kiro plan, with KIRO_API_KEY from the repo's secrets: it records the soul from
// the project's tests, lets Kiro write the fix headless, checks it, and commits
// the checked revival, its proof and the override back to the pull request.

/**
 * A string literal for a GitHub Actions expression. Expressions take single quotes only, and a
 * quote inside is doubled; a double-quoted string makes the whole workflow file invalid.
 */
export function exprString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** The installer the Kiro docs give for Linux and macOS. */
export const KIRO_INSTALL = "https://cli.kiro.dev/install";

/** The secret the user adds in the repo's Actions settings. */
export const KIRO_SECRET = "KIRO_API_KEY";

const NODE_SCRIPT =
  "let s='';try{s=require('fs').readFileSync('.nvmrc','utf8').trim().replace(/^v/,'').split('.')[0]}catch{}" +
  "const m=parseInt(s,10);const p=String(m)===s&&m>22?m:22;" +
  "console.log('project='+p);console.log('other='+(p===22?24:22))";

export function lichReviveYml(pkg: string, branch: string): string {
  const cli = `npx --yes lich-cli@${CLI_VERSION}`;
  return [
    "name: lich-revive",
    "on:",
    "  pull_request:",
    "    paths:",
    "      - .github/workflows/lich-revive.yml",
    "  workflow_dispatch:",
    "permissions:",
    "  contents: write",
    "jobs:",
    "  revive:",
    // Only on Lich's own branch, so a copy of this file elsewhere does nothing.
    `    if: github.head_ref == ${exprString(branch)} || github.ref_name == ${exprString(branch)}`,
    "    runs-on: ubuntu-latest",
    "    env:",
    `      PACKAGE: ${JSON.stringify(pkg)}`,
    `      KIRO_API_KEY: \${{ secrets.${KIRO_SECRET} }}`,
    "    steps:",
    "      - name: Check for the Kiro key",
    "        run: |",
    '          if [ -z "$KIRO_API_KEY" ]; then',
    `            msg="Add a repository secret named ${KIRO_SECRET} (Settings, Secrets and variables, Actions), then re-run this workflow. It needs a paid Kiro plan."`,
    '            echo "::error::$msg"',
    '            echo "$msg" >> "$GITHUB_STEP_SUMMARY"',
    "            exit 1",
    "          fi",
    "      - uses: actions/checkout@v5",
    "        with:",
    "          ref: ${{ github.head_ref || github.ref_name }}",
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
    "      - run: npm ci",
    "      - name: Install the Kiro CLI",
    "        run: |",
    `          curl -fsSL ${KIRO_INSTALL} | bash`,
    '          echo "$HOME/.local/bin" >> "$GITHUB_PATH"',
    "      - name: Record the soul from your tests",
    `        run: ${cli} record "$PACKAGE"`,
    "      - name: Kiro writes the fix, Lich checks it",
    `        run: ${cli} revive "$PACKAGE" --vendor`,
    "      - name: Put the checked revival in this pull request",
    "        run: |",
    "          npm install --package-lock-only --ignore-scripts",
    '          git config user.name "github-actions[bot]"',
    '          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"',
    // .lich/ may still ignore itself, so the fix, its proof and the soul are added by force. The
    // soul goes with the merge, so the merged pull request can send it to the afterlife.
    "          git add -f .lich/.gitignore .lich/revivals .lich/proof .lich/souls package.json package-lock.json",
    '          git commit -m "Revive $PACKAGE: the fix Kiro wrote, checked against your tests"',
    "          git push",
    "",
  ].join("\n");
}
