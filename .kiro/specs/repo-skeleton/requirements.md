# Requirements Document

## Introduction

This spec sets up the Lich monorepo so that every later spec can add a workspace and get typecheck, lint, tests, build and CI with no extra set-up. It adds no product logic.

The skeleton has a root `package.json` with npm workspaces, a shared TypeScript configuration, a shared ESLint flat configuration, a root Vitest set-up, one placeholder workspace (`packages/core`), Git and editor settings for LF line endings, a GitHub Actions CI workflow and a short README. The existing MIT `LICENSE` stays as it is.

The spec follows `.kiro/steering/tech.md` (TypeScript, npm workspaces `packages/*`, `apps/*` and `actions/*`, internal packages named `@lich/<name>` and never published, Vitest, root scripts only) and `.kiro/steering/structure.md` (`core` depends on nothing internal). The `core-contracts` spec fills `packages/core` later.

The spec is done when:

- `npm ci`, then `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` all pass from the root on Windows and macOS.
- CI passes on the pull request that adds the skeleton, and that pull request is squash-merged to `main`.
- `.kiro/` is committed and not ignored.

### Decisions

The brief left three decisions open, and the steering files settle none of them. The team has confirmed each one as written below. The requirements mark each use with the decision number.

- **D1. Node version (confirmed).** Node 22.12 is the minimum, because Vitest 5 needs Node 22.12 or newer. CI runs on Node 22 and Node 24. The steering files name no Node version. Used in Requirements 1, 9 and 11.
- **D2. CI operating systems (confirmed).** CI runs on Ubuntu only while the repo is private, because private repos have limited Actions minutes and macOS minutes count ten times. Windows and macOS join CI when the repo goes public or when `lich-cli` gets its end-to-end tests. `tech.md` says `lich-cli` must work on Windows, macOS and Linux, so Windows and macOS CI must arrive no later than the `lich-cli` end-to-end tests. Until then, the Windows and macOS checks in Requirement 12 are run by hand. Used in Requirements 9 and 12.
- **D3. Build tool per package (confirmed).** Plain `tsc` builds every internal package. `tsup` is used only for the bundled `lich-cli`, and that choice belongs to the `lich-cli` spec. This fits `tech.md`, which says only `lich-cli` is published and bundles the internal packages. Used in Requirement 5.

## Glossary

- **Skeleton**: everything this spec adds to the repo: the files listed in these requirements and nothing else.
- **Root_Manifest**: the `package.json` file at the repo root.
- **Root_Scripts**: the four scripts in the Root_Manifest: `typecheck`, `lint`, `test` and `build`.
- **Workspace**: a folder matched by one of the npm workspace patterns `packages/*`, `apps/*` or `actions/*` that holds its own `package.json`.
- **Core_Workspace**: the placeholder Workspace at `packages/core`, named `@lich/core`.
- **Base_TSConfig**: the shared `tsconfig.base.json` file at the repo root.
- **Typecheck**: the `npm run typecheck` command run from the repo root.
- **Lint_Config**: the shared ESLint flat configuration file at the repo root, using typescript-eslint.
- **Lint**: the `npm run lint` command run from the repo root.
- **Test_Config**: the Vitest configuration at the repo root.
- **Test_Run**: the `npm test` command run from the repo root.
- **Build**: the `npm run build` command run from the repo root.
- **Build_Output**: files written by the Build, for example `dist/` folders and `*.tsbuildinfo` files.
- **CI_Workflow**: the GitHub Actions workflow at `.github/workflows/ci.yml`.
- **Git_Settings**: the `.gitignore` and `.gitattributes` files at the repo root.
- **Editor_Settings**: the `.editorconfig` file at the repo root.
- **README**: the `README.md` file at the repo root.
- **Skeleton_PR**: the pull request that adds the Skeleton to `main`.
- **Supported_Node**: the Node.js versions the Skeleton supports. Under D1: Node 22.12 as the minimum, with Node 22 and Node 24 tested in CI.
- **Supported_OS**: Windows and macOS for local development, and the CI operating systems set by D2 (Ubuntu only while the repo is private).
- **Allowed_Tools**: the development tools this spec names: TypeScript, ESLint, `@eslint/js`, typescript-eslint, Vitest and `@types/node`.

## Requirements

### Requirement 1: Root manifest and workspaces

**User Story:** As a Lich developer, I want one private root manifest that knows every Workspace, so that I can install and run everything from the repo root.

#### Acceptance Criteria

1. THE Root_Manifest SHALL set `"private": true`.
2. THE Root_Manifest SHALL declare the npm workspaces `packages/*`, `apps/*` and `actions/*`, in that order.
3. THE Root_Manifest SHALL define the Root_Scripts `typecheck`, `lint`, `test` and `build`.
4. THE Root_Manifest SHALL set `engines.node` to the Supported_Node minimum (D1: `>=22.12`).
5. THE Skeleton SHALL include a `.nvmrc` file at the repo root that names the Supported_Node minimum major version (D1: `22`).
6. THE Skeleton SHALL include a committed `package-lock.json` at the repo root, so that `npm ci` installs the same dependency versions on every machine.
7. THE Skeleton SHALL add only the Allowed_Tools as development dependencies of the Root_Manifest.

Note on criterion 5: `.nvmrc` names only the major version `22`. nvm resolves `22` to the latest 22.x release, which is newer than 22.12, so it still meets the floor in criterion 4.

Note on criterion 7: the limit applies to this spec only. A later spec may add another root development tool (for example Prettier, Turborepo, Husky or Changesets) when its own design gives the reason.

### Requirement 2: Placeholder core workspace

**User Story:** As a Lich developer, I want one placeholder Workspace, so that every Root_Script has real input before any product code exists.

#### Acceptance Criteria

1. THE Core_Workspace SHALL contain a `package.json` with the name `@lich/core` and `"private": true`.
2. THE Core_Workspace SHALL contain a `tsconfig.json` that extends the Base_TSConfig.
3. THE Core_Workspace SHALL contain a `src/index.ts` file that is a valid ES module with no exports.
4. THE Core_Workspace SHALL contain exactly one test, and that test SHALL pass.
5. THE Core_Workspace SHALL have no dependencies on other Workspaces.
6. THE Skeleton SHALL contain no Workspace other than the Core_Workspace.
7. THE Skeleton SHALL contain no product code.

### Requirement 3: Shared TypeScript configuration and typecheck

**User Story:** As a Lich developer, I want one strict TypeScript set-up shared by every Workspace, so that one command checks the types of the whole repo.

#### Acceptance Criteria

1. THE Base_TSConfig SHALL enable TypeScript strict mode.
2. THE Skeleton SHALL require each Workspace `tsconfig.json` to extend the Base_TSConfig.
3. WHEN a developer runs the Typecheck, THE Typecheck SHALL check, in one command, the source files and test files of every Workspace and the root configuration files written in TypeScript (for example `vitest.config.ts`).
4. IF any checked file in any Workspace has a type error, THEN THE Typecheck SHALL print the file, line and error and exit with a non-zero code.
5. WHEN every checked file is free of type errors, THE Typecheck SHALL exit with code 0.
6. WHEN a developer runs the Typecheck, THE Typecheck SHALL leave the source folders of every Workspace unchanged.

Note on criterion 3: "root configuration files written in TypeScript" means files such as `vitest.config.ts`. The `tsconfig.json` files configure the Typecheck and are not among the files it checks.

### Requirement 4: Shared lint configuration

**User Story:** As a Lich developer, I want one ESLint configuration for the whole repo, so that every Workspace follows the same rules with no per-package set-up.

#### Acceptance Criteria

1. THE Lint_Config SHALL use the ESLint flat configuration format.
2. THE Lint_Config SHALL apply the recommended typescript-eslint rules to every TypeScript file in every Workspace.
3. WHEN a developer runs the Lint, THE Lint SHALL check every TypeScript and JavaScript file in the repo, including the root configuration files.
4. THE Lint SHALL skip Build_Output and `node_modules` folders.
5. IF any checked file breaks a rule set to error level, THEN THE Lint SHALL print the file, line and rule and exit with a non-zero code.
6. WHEN no checked file breaks a rule set to error level, THE Lint SHALL exit with code 0.

### Requirement 5: Build

**User Story:** As a Lich developer, I want one command that builds every Workspace, so that later specs and CI can depend on built output.

#### Acceptance Criteria

1. WHEN a developer runs the Build, THE Build SHALL compile every Workspace with `tsc` (D3).
2. WHEN the Build compiles a Workspace, THE Build SHALL write JavaScript files and type declaration files into that Workspace's `dist/` folder.
3. THE Build SHALL leave test files out of every `dist/` folder.
4. IF any Workspace fails to compile, THEN THE Build SHALL print the error and exit with a non-zero code.
5. WHEN every Workspace compiles, THE Build SHALL exit with code 0.
6. WHEN a developer runs the Build twice with no source change in between, THE second Build SHALL exit with code 0 and produce the same `dist/` contents as the first.

### Requirement 6: Tests

**User Story:** As a Lich developer, I want one test run across every Workspace, so that I can check the whole repo with one command.

#### Acceptance Criteria

1. THE Test_Config SHALL find test files in every Workspace.
2. WHEN a developer runs the Test_Run, THE Test_Run SHALL run the tests of every Workspace in one Vitest run.
3. WHEN a developer runs the Test_Run, THE Test_Run SHALL run each test once and then exit.
4. IF any test fails, THEN THE Test_Run SHALL print the failing test name and exit with a non-zero code.
5. WHEN every test passes, THE Test_Run SHALL exit with code 0.
6. THE Test_Config SHALL make fast-check usable by later specs with no change to the Test_Config.

### Requirement 7: Adding a workspace later

**User Story:** As a developer on a later spec, I want a new Workspace to join every Root_Script with almost no set-up, so that each spec can focus on its own code.

#### Acceptance Criteria

1. WHEN a developer adds a new Workspace with the same layout as the Core_Workspace (`package.json`, `tsconfig.json` extending the Base_TSConfig, `src/` and tests), THE Lint SHALL check the new Workspace with no change to the Lint_Config.
2. WHEN a developer adds a new Workspace with the same layout as the Core_Workspace, THE Test_Run SHALL run the new Workspace's tests with no change to the Test_Config.
3. WHEN a developer adds a new Workspace with the same layout as the Core_Workspace, THE CI_Workflow SHALL run the Root_Scripts on the new Workspace with no change to the CI_Workflow.
4. WHEN a developer adds a new Workspace with the same layout as the Core_Workspace, THE Typecheck and THE Build SHALL include the new Workspace after at most one change to one root file. The design lists the exact steps to add a Workspace, including that root file change.

### Requirement 8: Same behaviour on Windows and macOS

**User Story:** As a Lich developer on Windows or macOS, I want every command to behave the same on my machine, so that a change that passes for one of us passes for the other.

#### Acceptance Criteria

1. THE Root_Scripts and every Workspace script SHALL run under both `cmd.exe` on Windows and `sh` on macOS with the same result.
2. THE Root_Scripts and every Workspace script SHALL call only Node-based commands installed by npm, and SHALL use no shell-specific commands such as `rm`, `cp`, `export` or environment variable syntax tied to one shell.
3. THE Git_Settings SHALL include a `.gitattributes` file with the line `* text=auto eol=lf`.
4. THE Editor_Settings SHALL set LF line endings for all files.
5. WHEN a developer on Windows clones the repo and runs the Root_Scripts, THE Lint SHALL report no line-ending errors.

### Requirement 9: Continuous integration

**User Story:** As a Lich developer, I want CI to run every Root_Script on every pull request and on `main`, so that broken changes cannot be merged unseen.

#### Acceptance Criteria

1. WHEN a pull request is opened or updated, THE CI_Workflow SHALL run.
2. WHEN a commit is pushed to `main`, THE CI_Workflow SHALL run.
3. WHEN the CI_Workflow runs, THE CI_Workflow SHALL run these steps in this order: `npm ci`, Typecheck, Lint, Test_Run, Build.
4. IF any step fails, THEN THE CI_Workflow SHALL stop that job and report the job as failed.
5. THE CI_Workflow SHALL run every step on each Supported_Node version tested in CI (D1: Node 22 and Node 24).
6. THE CI_Workflow SHALL run on the CI operating systems set by D2 (Ubuntu only while the repo is private).
7. THE CI_Workflow SHALL cache the npm download cache, keyed on `package-lock.json`.
8. THE CI_Workflow SHALL grant the workflow token read-only access to repository contents and no other permission.
9. THE CI_Workflow SHALL use no stored secrets.
10. WHEN a new CI_Workflow run starts on a ref (a branch or a pull request ref) that already has a CI_Workflow run in progress, THE CI_Workflow SHALL cancel the older run on that ref.

### Requirement 10: Git ignore rules

**User Story:** As a Lich developer, I want Git to ignore installed and built files but keep the project rules, so that commits hold only source and the spec history.

#### Acceptance Criteria

1. THE Git_Settings SHALL ignore `node_modules` folders, Build_Output, test coverage output and log files.
2. THE Git_Settings SHALL ignore `.env` files and `.env.*` files.
3. THE Git_Settings SHALL keep the `.kiro/` folder and all files under `.kiro/` tracked.
4. THE Git_Settings SHALL keep `package-lock.json` tracked.
5. WHEN a developer runs `git check-ignore` on any file under `.kiro/`, THE Git_Settings SHALL report the file as not ignored.
6. THE Git_Settings SHALL keep `.env.example` files tracked, as the one exception to criterion 2.

### Requirement 11: README and licence

**User Story:** As a new contributor, I want a short README, so that I know what Lich is and how to run the repo.

#### Acceptance Criteria

1. THE README SHALL contain one paragraph that says what Lich is, consistent with `.kiro/steering/product.md`.
2. THE README SHALL tell the reader to install dependencies with `npm ci`.
3. THE README SHALL list the four Root_Scripts with one line on what each one does.
4. THE README SHALL be written in British English, in plain short sentences, with no em dashes.
5. THE Skeleton SHALL keep the existing MIT `LICENSE` file unchanged.
6. THE README SHALL list Node 22.12 or later as a prerequisite (D1).

### Requirement 12: Done check

**User Story:** As the team, I want a clear finish line for the skeleton, so that later specs start from a known good state.

#### Acceptance Criteria

1. WHEN a developer runs `npm ci` and then the Typecheck, Lint, Test_Run and Build from the repo root on Windows with a Supported_Node version, THE Root_Scripts SHALL each exit with code 0.
2. WHEN a developer runs `npm ci` and then the Typecheck, Lint, Test_Run and Build from the repo root on macOS with a Supported_Node version, THE Root_Scripts SHALL each exit with code 0.
3. WHEN the Skeleton_PR is opened, THE CI_Workflow SHALL pass on every job.
4. WHILE CI runs on Ubuntu only (D2), THE Skeleton_PR SHALL state the Windows and macOS results from criteria 1 and 2, checked by hand.
