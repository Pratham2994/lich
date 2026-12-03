import { exprString, KIRO_INSTALL, KIRO_SECRET } from "./lich-revive-yml.js";

// The workflow for "Lich opens the pull request" on an Update or a Replace. Lich cannot run npm
// on its server, so the pull request it opens adds this workflow, which makes the change in the
// user's own GitHub Actions and commits it back to the same pull request:
// - an update runs one npm command and needs nothing from the user;
// - a replace or a remove lets Kiro rewrite the code that calls the package, on the user's own
//   Kiro plan (KIRO_API_KEY), as "Kiro in your CI" does for a revival.
// Every value comes in checked, goes into the workflow as a JSON string in `env`, and the shell
// reads it as a quoted variable, so nothing the browser sends is run as code.

export type FixPlan =
  | { kind: "update"; pkg: string; how: "update" }
  | { kind: "update"; pkg: string; how: "install"; spec: string; dev: boolean }
  | { kind: "update"; pkg: string; how: "override"; version: string }
  | { kind: "replace"; pkg: string; target: string }
  | { kind: "remove"; pkg: string; instead?: string };

/** One Update: what "Update all in one pull request" collects from the scan. */
export type UpdatePlan = Extract<FixPlan, { kind: "update" }>;

/** The most updates one pull request takes; a scan rarely has more than a few dozen. */
export const MAX_UPDATES = 60;

// npm's rules for a package name, scoped or not; names are lower case and URL safe.
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]{0,213}$/;
// A version range the scanner writes: an optional caret and a plain semver version.
const RANGE = /^\^?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
// What a remove can point to instead: a built-in such as fetch or crypto.randomUUID.
const BUILTIN = /^[A-Za-z][A-Za-z0-9.]{0,63}$/;

const isName = (v: unknown): v is string => typeof v === "string" && PACKAGE_NAME.test(v);

const installRange = (spec: string): string => spec.slice(spec.lastIndexOf("@") + 1);
const exactInstall = (spec: string): boolean => !installRange(spec).startsWith("^");

/** Reads the plan the browser sends, or undefined when any part is not in the expected shape. */
export function parseFix(pkg: string, value: unknown): FixPlan | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !isName(pkg)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind === "update") {
    // The web app sends the scan's own one-line command; it is read back into the same plan.
    if (typeof v.command === "string" && v.how === undefined) return updatePlanFromCommand(pkg, v.command);
    if (v.how === "update") return { kind: "update", pkg, how: "update" };
    if (v.how === "override" && typeof v.version === "string" && RANGE.test(v.version)) {
      return { kind: "update", pkg, how: "override", version: v.version };
    }
    if (v.how === "install" && typeof v.spec === "string" && typeof v.dev === "boolean") {
      const at = v.spec.lastIndexOf("@");
      const name = v.spec.slice(0, at);
      const range = v.spec.slice(at + 1);
      if (at > 0 && isName(name) && RANGE.test(range)) return { kind: "update", pkg, how: "install", spec: v.spec, dev: v.dev };
    }
    return undefined;
  }
  if (v.kind === "replace" && isName(v.target) && v.target !== pkg) return { kind: "replace", pkg, target: v.target };
  if (v.kind === "remove") {
    if (v.instead === undefined) return { kind: "remove", pkg };
    if (typeof v.instead === "string" && BUILTIN.test(v.instead)) return { kind: "remove", pkg, instead: v.instead };
  }
  return undefined;
}

/**
 * Reads the one-line command the scan gives an Update ("npm update x", "npm install x@^1.2.3",
 * "npm install -D x@^1.2.3" or an npm override) into a plan. Undefined for anything else.
 */
export function updatePlanFromCommand(pkg: string, command: string): FixPlan | undefined {
  if (command === `npm update ${pkg}`) return parseFix(pkg, { kind: "update", how: "update" });
  const install = /^npm install (-D |--save-dev )?(?:--save-exact )?(\S+)$/.exec(command);
  if (install) return parseFix(pkg, { kind: "update", how: "install", spec: install[2], dev: install[1] !== undefined });
  const override = /^"overrides": \{ "(\S+)": "(\S+)" \}$/.exec(command);
  if (override && override[1] === pkg) return parseFix(pkg, { kind: "update", how: "override", version: override[2] });
  return undefined;
}

/**
 * Reads the list the browser sends for "Update all in one pull request": each item is a package
 * and the scan's one-line command for it. Undefined unless every item reads back into an update,
 * no package comes twice and there are 2 to MAX_UPDATES of them.
 */
export function parseUpdates(value: unknown): UpdatePlan[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_UPDATES) return undefined;
  const plans: UpdatePlan[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) return undefined;
    const { package: pkg, command } = item as Record<string, unknown>;
    if (typeof pkg !== "string" || typeof command !== "string" || seen.has(pkg)) return undefined;
    const plan = updatePlanFromCommand(pkg, command);
    if (plan?.kind !== "update") return undefined;
    seen.add(pkg);
    plans.push(plan);
  }
  return plans;
}

/** The branch and title of the pull request that makes every update at once. */
export const UPDATES_BRANCH = "lich/update-all";
export const updatesTitle = (plans: readonly UpdatePlan[]): string => `Update ${plans.length} packages`;

/** The pull request's title for a plan. */
export function fixTitle(plan: FixPlan): string {
  switch (plan.kind) {
    case "update": {
      if (plan.how !== "install") return `Update ${plan.pkg}`;
      const name = plan.spec.slice(0, plan.spec.lastIndexOf("@"));
      const range = installRange(plan.spec);
      return `Update ${name} to ${range.replace(/^\^/, "")}${exactInstall(plan.spec) ? "" : " or later"}`;
    }
    case "replace":
      return `Replace ${plan.pkg} with ${plan.target}`;
    case "remove":
      return plan.instead ? `Remove ${plan.pkg}, use ${plan.instead}` : `Remove ${plan.pkg}`;
  }
}

/** The branch Lich opens the pull request from. */
export function fixBranch(plan: FixPlan, segment: string): string {
  return `lich/${plan.kind}-${segment}`;
}

const NODE_SCRIPT =
  "let s='';try{s=require('fs').readFileSync('.nvmrc','utf8').trim().replace(/^v/,'').split('.')[0]}catch{}" +
  "const m=parseInt(s,10);console.log('project='+(String(m)===s&&m>=18?m:22))";

// Adds the override to package.json; the version comes from the env, checked above.
const OVERRIDE_SCRIPT =
  "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));" +
  "p.overrides={...(p.overrides||{}),[process.env.PACKAGE]:process.env.VERSION};" +
  "fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\\n')";

const KIRO_ENV = ["        env:", `          KIRO_API_KEY: \${{ secrets.${KIRO_SECRET} }}`];

function changeSteps(plan: FixPlan): string[] {
  if (plan.kind === "update") {
    if (plan.how === "update") return ["      - name: Update the package", '        run: npm update "$PACKAGE"'];
    if (plan.how === "install") {
      const flags = `${plan.dev ? "--save-dev " : ""}${exactInstall(plan.spec) ? "--save-exact " : ""}`;
      return ["      - name: Update the package", `        run: npm install ${flags}"$SPEC"`];
    }
    return ["      - name: Pin the fixed version", `        run: node -e "${OVERRIDE_SCRIPT}" && npm install`];
  }
  const ask =
    plan.kind === "replace"
      ? 'Replace the npm package $PACKAGE with $TARGET in this project. Change every place the code imports or calls $PACKAGE so it uses $TARGET and behaves the same, move the dependency in package.json, and run npm test until it passes. Change nothing else.'
      : plan.instead
        ? "Remove the npm package $PACKAGE from this project and use $TARGET instead. Change every place the code imports or calls $PACKAGE so it behaves the same, remove the dependency from package.json, and run npm test until it passes. Change nothing else."
        : "Remove the npm package $PACKAGE from this project. Rewrite every place the code imports or calls it with plain code that behaves the same, remove the dependency from package.json, and run npm test until it passes. Change nothing else.";
  return [
    "      - name: Install the Kiro CLI",
    "        run: |",
    `          curl -fsSL ${KIRO_INSTALL} | bash`,
    '          echo "$HOME/.local/bin" >> "$GITHUB_PATH"',
    "      - name: Kiro rewrites the calls",
    ...KIRO_ENV,
    "        run: |",
    `          kiro-cli chat --no-interactive --trust-all-tools "${ask}"`,
    "      - run: npm install --ignore-scripts",
  ];
}

export function lichFixYml(plan: FixPlan, branch: string): string {
  const kiro = plan.kind !== "update";
  const env = [`      PACKAGE: ${JSON.stringify(plan.pkg)}`];
  if (plan.kind === "update" && plan.how === "install") env.push(`      SPEC: ${JSON.stringify(plan.spec)}`);
  if (plan.kind === "update" && plan.how === "override") env.push(`      VERSION: ${JSON.stringify(plan.version)}`);
  if (plan.kind === "replace") env.push(`      TARGET: ${JSON.stringify(plan.target)}`);
  if (plan.kind === "remove" && plan.instead) env.push(`      TARGET: ${JSON.stringify(plan.instead)}`);
  const keyCheck = kiro
    ? [
        "      - name: Check for the Kiro key",
        ...KIRO_ENV,
        "        run: |",
        '          if [ -z "$KIRO_API_KEY" ]; then',
        `            msg="Add a repository secret named ${KIRO_SECRET} (Settings, Secrets and variables, Actions), then re-run this workflow. It needs a paid Kiro plan."`,
        '            echo "::error::$msg"',
        '            echo "$msg" >> "$GITHUB_STEP_SUMMARY"',
        "            exit 1",
        "          fi",
      ]
    : [];
  return fixWorkflow(branch, env, keyCheck, changeSteps(plan), fixTitle(plan), kiro);
}

// Runs every update in order: overrides go into package.json first, then each npm command, so
// one npm install at the end settles the overrides. Every value comes from the UPDATES env, read
// as JSON, and reaches npm as an argument, never through a shell.
const UPDATES_SCRIPT = [
  "const { execFileSync } = require('child_process');",
  "const fs = require('fs');",
  "const updates = JSON.parse(process.env.UPDATES);",
  "const npm = (args) => { console.log('npm ' + args.join(' ')); execFileSync('npm', args, { stdio: 'inherit' }); };",
  "const pins = updates.filter((u) => u.how === 'override');",
  "if (pins.length > 0) {",
  "  const p = JSON.parse(fs.readFileSync('package.json', 'utf8'));",
  "  p.overrides = { ...(p.overrides || {}) };",
  "  for (const u of pins) p.overrides[u.pkg] = u.version;",
  "  fs.writeFileSync('package.json', JSON.stringify(p, null, 2) + '\\n');",
  "}",
  "for (const u of updates) {",
  "  if (u.how === 'update') npm(['update', u.pkg]);",
  "  if (u.how === 'install') npm(['install', ...(u.dev ? ['--save-dev'] : []), ...(u.exact ? ['--save-exact'] : []), u.spec]);",
  "}",
  "if (pins.length > 0) npm(['install']);",
];

/** The workflow for "Update all in one pull request": every update, then the tests once. */
export function lichUpdatesYml(plans: readonly UpdatePlan[]): string {
  const list = plans.map((p) => {
    if (p.how === "install") return { how: p.how, pkg: p.pkg, spec: p.spec, dev: p.dev, exact: exactInstall(p.spec) };
    if (p.how === "override") return { how: p.how, pkg: p.pkg, version: p.version };
    return { how: p.how, pkg: p.pkg };
  });
  const change = [
    `      - name: Update ${plans.length} packages`,
    "        run: |",
    "          node <<'NODE'",
    ...UPDATES_SCRIPT.map((line) => `          ${line}`),
    "          NODE",
  ];
  return fixWorkflow(UPDATES_BRANCH, [`      UPDATES: ${JSON.stringify(JSON.stringify(list))}`], [], change, updatesTitle(plans));
}

function fixWorkflow(
  branch: string, env: string[], keyCheck: string[], change: string[], title: string, rewritesSource = false,
): string {
  const stage = rewritesSource ? "git add -A -- . ':!.github/workflows'" : "git add -- package.json package-lock.json";
  return [
    "name: lich-fix",
    "on:",
    "  pull_request:",
    "    paths:",
    "      - .github/workflows/lich-fix.yml",
    "  workflow_dispatch:",
    "permissions:",
    "  contents: write",
    "jobs:",
    "  fix:",
    // Only on Lich's own branch, so a copy of this file elsewhere does nothing.
    `    if: github.head_ref == ${exprString(branch)} || github.ref_name == ${exprString(branch)}`,
    "    runs-on: ubuntu-latest",
    "    env:",
    ...env,
    "    steps:",
    ...keyCheck,
    "      - uses: actions/checkout@v5",
    "        with:",
    "          ref: ${{ github.head_ref || github.ref_name }}",
    "          persist-credentials: false",
    "      - id: node",
    `        run: node -e "${NODE_SCRIPT}" >> "$GITHUB_OUTPUT"`,
    "      - uses: actions/setup-node@v5",
    "        with:",
    "          node-version: ${{ steps.node.outputs.project }}",
    "          cache: npm",
    "      - run: npm ci",
    ...change,
    // A push made with the workflow's own token starts no new run, so the tests run here, and
    // this check shows whether the change keeps them passing.
    "      - name: Run your tests",
    "        run: npm test --if-present",
    "      - name: Commit the change",
    "        id: commit",
    "        run: |",
    '          git config user.name "github-actions[bot]"',
    '          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"',
    `          ${stage}`,
    "          if git diff --cached --quiet; then",
    '            echo "No changes to commit. Check the installed versions before merging." >> "$GITHUB_STEP_SUMMARY"',
    "            exit 0",
    "          fi",
    `          git commit -m ${JSON.stringify(`${title}, as the lich-fix workflow made it`)}`,
    '          echo "changed=true" >> "$GITHUB_OUTPUT"',
    "      - name: Push the change to this pull request",
    "        if: steps.commit.outputs.changed == 'true'",
    "        env:",
    "          GH_TOKEN: ${{ github.token }}",
    "        run: git -c core.hooksPath=/dev/null -c credential.helper= -c 'credential.helper=!gh auth git-credential' push",
    "",
  ].join("\n");
}

/** The pull request's description: what happens, what the user does, how to stop. */
export function fixPullBody(plan: FixPlan): string {
  const what =
    plan.kind === "update"
      ? `This pull request updates \`${plan.pkg}\` to the version the scan found fixed. The **lich-fix** check runs the update in your own GitHub Actions, runs your tests, and commits \`package.json\` and \`package-lock.json\` here. Nothing to set up.`
      : `This pull request lets Kiro ${plan.kind === "replace" ? `move your code from \`${plan.pkg}\` to \`${plan.target}\`` : `remove \`${plan.pkg}\` from your code`} in your own GitHub Actions, on your own Kiro plan, then runs your tests and commits the change here.\n\n1. Add a repository secret named \`${KIRO_SECRET}\` (Settings, Secrets and variables, Actions). It needs a paid Kiro plan.\n2. Re-run the **lich-fix** check on this pull request.`;
  return [
    what,
    "",
    "Read the diff and the test result before you merge. Lich never merges. The workflow file runs only on this branch; you can delete it after the merge. Close this pull request to stop; nothing else changes.",
  ].join("\n");
}

/** The description of the pull request that makes every update at once. */
export function updatesPullBody(plans: readonly UpdatePlan[]): string {
  const line = (p: UpdatePlan): string =>
    p.how === "install" ? `- \`${p.pkg}\`: \`npm install ${p.dev ? "-D " : ""}${exactInstall(p.spec) ? "--save-exact " : ""}${p.spec}\``
      : p.how === "override" ? `- \`${p.pkg}\`: an npm override to \`${p.version}\``
        : `- \`${p.pkg}\`: \`npm update ${p.pkg}\``;
  return [
    `This pull request makes ${plans.length} updates the scan found, each in the same major version. The **lich-fix** check runs them in your own GitHub Actions, runs your tests once, and commits \`package.json\` and \`package-lock.json\` here. Nothing to set up.`,
    "",
    ...plans.map(line),
    "",
    "Read the diff and the test result before you merge. Lich never merges. The workflow file runs only on this branch; you can delete it after the merge. Close this pull request to stop; nothing else changes.",
  ].join("\n");
}
