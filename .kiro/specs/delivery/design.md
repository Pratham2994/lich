# Design Document

## Overview

Delivery has two halves. The web half is one new route, `POST /api/revive`, which opens a pull request in the user's repo. The CI half is a composite action, `actions/lich-check`, which the `lich.yml` workflow in that pull request calls on every change.

## Architecture

The route never runs user code and never runs npm. It reads the catalogue and the proof report from the afterlife, edits `package.json` as text, and writes files through the GitHub Git Data API. The action runs only in the user's CI. It records the soul against the base branch, installs the revival, runs `lich-cli check` and reports one comment and one status.

The spec adds no npm dependency. The action script is plain JavaScript (`run.mjs`) with Node built-ins only, so it needs no build step and no install.

## Components and Interfaces

| File | New or changed | Purpose |
| --- | --- | --- |
| `apps/web/api/revive.ts` | new | The route factory `createRevive(deps)` and a default export wired to the real fetch, clock and environment, like `scan.ts`. |
| `apps/web/api/_lib/lich-yml.ts` | new | `lichYml(pkg)` returns the workflow text. Exports `ACTION_REF`, `CLI_VERSION`, `COMMENT_MARKER` (`<!-- lich-check -->`) and `STATUS_CONTEXT` (`lich`). |
| `apps/web/api/_lib/github.ts` | addition | `githubSend<T>(deps, method, path, token, body)` for POST and PATCH with a JSON body. It throws `GitHubError(status)` on any non-2xx answer, like `githubGet`. |
| `apps/web/api/_lib/afterlife.ts` | addition | `readAfterlifeText(deps, env, path)` returns the file text or `undefined`. `attackPath(pkg, version)` returns `revivals/<Segment>/attacks/<version>.json`, built from core's `revivalDir`. |
| `actions/lich-check/action.yml` | new | Composite action. Inputs `package`, `cli-version` and `github-token` (default `${{ github.token }}`). One step runs `node "$GITHUB_ACTION_PATH/run.mjs"`. |
| `actions/lich-check/run.mjs` | new | The whole check flow, described below. |
| `actions/lich-check/tsconfig.json` | new | `allowJs`, `checkJs`, `noEmit`, including `run.mjs` and `test/**/*.ts`, so the root typecheck covers the script and its test. |
| `tsconfig.json` (root) | one line | Adds `{ "path": "./actions/lich-check" }` to `references`. |
| `apps/web/test/revive.test.ts` | new | End-to-end test of the route with a fake fetch. |
| `actions/lich-check/test/run.test.ts` | new | End-to-end test of `run.mjs` on a fixture copy. |

`actions/lich-check` has no `package.json`. npm workspaces only list folders that hold one, and the action has no dependencies to declare. Vitest's existing `include` pattern already covers `actions/*/test`.

The installation permission check needs the app JWT, which lives in `github-app.ts`. `revive.ts` calls the existing exports `appJwt` and `installationToken` from there, so `github-app.ts` does not change.

## Revive request flow

Every step below runs inside one `try`. Any error not handled at its step gives 500 with the shared `SERVER_ERROR` body. Every answer after the session step carries the refreshed cookie, using the same `withCookie` wrapper as `scan.ts`.

1. **Method and session.** A method other than POST gives 405. `loadSession` decides the session. Signed out gives 401 with `SIGNED_OUT`. A failed refresh gives 401 with `SIGN_IN_AGAIN` and clears the cookie.
2. **Body and names.** The body must be a JSON object with string `owner`, `repo` and `package`. `owner` and `repo` must pass `validRepoName`. `package` must pass `catalogueEntryPath`, which throws `InvalidNameError` for a bad name. Any failure gives 400.
3. **User can see the repo.** `GET /repos/{owner}/{repo}` with the user token, as in `scan.ts`. 404 gives 404 with the "Lich cannot see this repo" body. 401 gives 401 and clears the cookie. Other GitHub failures give 502. The answer's `default_branch` is kept.
4. **Catalogue lookup.** `readCatalogueFile` at `catalogueEntryPath(package)`. A missing entry or an empty `versions` list gives 404 with the error "No revival yet: revive it with the Lich Power in Kiro". An entry that fails `validateCatalogueEntry` gives 502. The Latest_Revival is the last item of `versions`.
5. **Installation permissions.** `GET /repos/{owner}/{repo}/installation` with `appJwt`. The answer's `permissions` must have `contents`, `workflows` and `pull_requests` equal to `write`. Any missing one gives 403, with `nextStep` naming each missing permission and linking to the installation settings. 404 here gives the same "cannot see" 404 as step 3. Then `installationToken(deps, env, id)` gives the Installation_Token used for every later call to the user's repo.
6. **Idempotency lookup.** `GET /repos/{owner}/{repo}/pulls?state=open&head={owner}:lich/revive-<Segment>`. If the list has a pull request, the route answers 200 with `{ url, number, created: false }` and makes no write call.
7. **Read afterlife files.** `readAfterlifeText` at the Latest_Revival's `proofReport` path. A missing proof report gives 502, because the catalogue points at it. `readAfterlifeText` at `attackPath(package, version)`. A missing attack file is normal and means no Attack_File.
8. **Read the user's files.** `GET /repos/{owner}/{repo}/git/ref/heads/<default>` gives the base commit. `GET /repos/{owner}/{repo}/git/ref/heads/lich/revive-<Segment>` tells whether the branch exists (404 means no). `package.json` is read raw from the default branch at the base commit. A missing `package.json` gives 422 with an Error_Body.
9. **Edit `package.json`.** See "package.json edit" below.
10. **Write.** `POST /git/blobs` once for each file, with `encoding: "utf-8"`. `POST /git/trees` with `base_tree` and one `100644` entry per file. `POST /git/commits` with the message `Revive <name> with <revival>@<version>`. For a new branch the parent is the default branch head and `POST /git/refs` creates `refs/heads/lich/revive-<Segment>`. For an existing branch the parent and `base_tree` are the branch head, and `PATCH /git/refs/heads/lich/revive-<Segment>` moves it with `force: false`.
11. **Open the pull request.** `POST /pulls` with head `lich/revive-<Segment>`, base `<default>`, title `Revive <name> with <revival>@<version>` and the body below. The route answers 200 with `{ url: html_url, number, created: true }`. If GitHub answers 422 because a pull request appeared in the meantime, the route repeats step 6 and answers with `created: false`.

GitHub failures in steps 4 to 11 give 502 with `GITHUB_FAILED`, except where a step names another answer.

### Files written

| Path in user repo | Content |
| --- | --- |
| `package.json` | The edited text. |
| `.github/workflows/lich.yml` | `lichYml(package)`. |
| `.lich/proof/<Segment>.json` | The proof report text, unchanged. |
| `.lich/attacks/<Segment>.json` | The attack file text, unchanged, only when it exists. |

### package.json edit

The edit parses the text with `JSON.parse` and writes it back with `JSON.stringify`, so JavaScript's key order is kept. The indent is taken from the first indented line (a tab or a run of spaces, 2 when the file has none). The final newline is kept when the original had one. `\r\n` line endings are kept when the original used them.

The value is `npm:<revival>@<version>`, for example `npm:@lich-afterlife/url-regex@5.0.1`. The route sets `overrides[<name>]` to it, adding `overrides` as the last key when absent. When `<name>` is a key in `dependencies`, `devDependencies` or `optionalDependencies`, that entry gets the same value, because npm refuses an override that conflicts with a direct dependency spec.

### Pull request body

The body is plain Markdown built from the proof report:

```
Lich revives `<name>` with `<revival>@<version>`.
Why it is dead: <reasons>

<recordedMatched> of <recordedReplayed> recorded calls match.

The override in package.json points <name> at <revival>@<version> everywhere in your dependency tree.

- Spec: https://github.com/<afterlife>/tree/main/<revivalSpecPath(name)>
- Diff: <diff link>
- Proof report: `.lich/proof/<Segment>.json`

The `lich` check in this pull request records your soul on the base branch and replays it against the revival. Review the diff, then merge when the check passes. Lich never merges.
```

`<reasons>` has one plain phrase per item of the catalogue entry's `deadReasons` (core `DeadReasonDef`), joined with `"; "`. By `kind`: `advisory` gives its `advisories[].id` joined with `", "`; `deprecated`, "deprecated on npm"; `archived`, "source repo archived"; `stale`, "no release in years"; `node-incompatible`, "breaks on the next Node.js version"; `replaceable`, "a maintained replacement exists".

The diff link is `diff.ref` when it is an absolute `https://` address, and otherwise `https://github.com/<afterlife>/blob/main/<diff.ref>`. When the proof report has no `diff.ref`, the line reads "Diff: not in the proof report".

## lich.yml shape

`lichYml(pkg)` returns this text. The package name and `CLI_VERSION` are written as quoted YAML strings:

```yaml
name: lich
on:
  pull_request:
permissions:
  contents: write
  pull-requests: write
  statuses: write
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          ref: ${{ github.head_ref }}
          fetch-depth: 0
      - id: node
        run: node -e "<project is max(.nvmrc major, 22), or 22; other is 24 for 22, else 22>" >> "$GITHUB_OUTPUT"
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ steps.node.outputs.other }}
      - run: echo "LICH_NEXT_NODE=$(node -p process.execPath)" >> "$GITHUB_ENV"
      - uses: actions/setup-node@v5
        with:
          node-version: ${{ steps.node.outputs.project }}
          cache: npm
      - uses: <ACTION_REF>
        with:
          package: "<pkg>"
          cli-version: "<CLI_VERSION>"
        env:
          LICH_BASE_REF: ${{ github.base_ref }}
```

The `node` step computes `project = max(<.nvmrc major>, 22)`. It uses 22 when `.nvmrc` is missing or its major is not a number (such as `lts/*`). `other` is 24 when `project` is 22, and 22 otherwise.

The job has no other write permission. `statuses: write` is a permission of this workflow token, not of the GitHub App. Checkout uses the pull request's head branch so the action can push the lockfile commit to it. The second `setup-node` runs last, so `node` on the path is the project's Node and `LICH_NEXT_NODE` holds the other one.

## run.mjs flow

### Environment

| Variable | Meaning |
| --- | --- |
| `LICH_CLI` | Path to a `lich-cli` JavaScript entry, run with `process.execPath`. Unset means `npx --yes lich-cli@<LICH_CLI_VERSION>`. |
| `LICH_CLI_VERSION` | The `cli-version` input, which `lich.yml` sets from `CLI_VERSION`. Required when `LICH_CLI` is unset. |
| `LICH_BASE_REF` | The branch to record against. Required. |
| `LICH_NEXT_NODE` | Path to the next Node binary, passed to `--next-node` only when set. |
| `LICH_COMMENT_FILE` | When set, the comment text goes to this file and the script makes no GitHub call and no push. |
| `LICH_TARBALL_CACHE` | When set, passed to `lich-cli check --tarball-cache`. |
| `LICH_GITHUB_TOKEN` | The token from the `github-token` input. Read once, then deleted from the environment that child processes get. |

The composite step's `env:` in `action.yml` sets `LICH_CLI_VERSION` and `LICH_GITHUB_TOKEN` from the inputs `cli-version` and `github-token`.

The script also reads the standard `GITHUB_REPOSITORY`, `GITHUB_EVENT_NAME` and `GITHUB_EVENT_PATH` for the repo and the pull request number.

### Steps

1. **Packages.** List `.lich/proof/*.json` in the workspace. From each file read only the `package` string. The result is sorted by name.
2. **Base files.** `git fetch --no-tags origin <LICH_BASE_REF>`, then `git show FETCH_HEAD:package.json` and `git show FETCH_HEAD:package-lock.json`. A missing base lockfile fails the step with a message naming the base ref.
3. **Base copy.** Copy the workspace to a folder under `RUNNER_TEMP` (or the OS temp folder), leaving out `.git`, `node_modules` and `.lich`. Write the base `package.json` and `package-lock.json` into it. Run a normal `npm ci` there, with install scripts, because the user's tests need it. The copy has no `.git`, so it holds no push token.
4. **Record.** For each package run `lich-cli record <package>` in the base copy. A non-zero exit fails the step with "lich-cli record failed for <package>". The soul at `.lich/souls/<Segment>.soul.json` in the copy is copied to the same path in the workspace.
5. **Pins.** Build the Pins_File for each package from the base lockfile with the rule from `packages/cli/src/lockfile.ts`: every `node_modules/` entry except the package itself, with a string `version` and `integrity`, named by the text after the last `node_modules/`, deduplicated by `name@version`. The file goes in the temp folder, never in the workspace.
6. **Install.** Save the bytes of the workspace `package-lock.json`, run `npm install --ignore-scripts --no-audit --no-fund`, and compare. A difference marks the lockfile as changed.
7. **Check.** For each package run `lich-cli check <package> --new node_modules/<package> --soul <soul> --pins <pins>`, plus `--next-node <LICH_NEXT_NODE>` only when that variable is set (never `--next-node undefined`), `--attack .lich/attacks/<Segment>.json` when that file exists and `--tarball-cache <LICH_TARBALL_CACHE>` when set. The exit code is ignored.
8. **Verdict.** Read `.lich/reports/<Segment>.json`. It gives the fields that the comment shows. A missing or unreadable report gives the verdict `missing`.
9. **Comment.** Build the text below. With `LICH_COMMENT_FILE` set, write it there and go to step 11.
10. **Report on GitHub.** Only on `pull_request` events. List the issue comments and `PATCH` the first one holding the Comment_Marker, or `POST` a new one. When the lockfile changed: `git add package-lock.json`, commit as `github-actions[bot]` with the message "Update package-lock.json for the Lich revival", `git push origin HEAD:<head ref>`, then `POST /repos/{repo}/statuses/<new sha>` with context `lich`, state `success` when every verdict is `pass` and `failure` otherwise. A 403 from the comment call (a fork's read-only token) prints one line and does not change the result.
11. **Exit.** Exit 1 when any verdict is not `pass`, with one line per failing package. Otherwise exit 0.

### Comment text

The Comment_Marker comes once, on the first line. Then each package, in name order, gets this block:

```
### url-regex
Verdict: pass
12 of 12 calls match
Safety checks:
- redos: pass
- no-eval: pass
(one line for each entry of `safety`)
Attack timings:
- GHSA-v4rh-8p82-6h5w input 1: old 3000 ms, new 1 ms
```

The lines come from these fields of the report (core's `ProofReport`):

- `verdict` gives the `Verdict:` line.
- `totals.recordedMatched` and `totals.recordedReplayed` give the calls line.
- Each item of `safety` gives `- <name>: <status>`, in report order.
- Each item of `advisories[].attackTimings` gives `- <advisoryId> input <i>: old <oldMs> ms, new <newMs> ms`, with `i` counted from 1 and both times rounded to whole milliseconds.

When the package has no Attack_File, the only line under "Attack timings:" is `No attack file`. A missing report gives `Verdict: missing` and the single line `No report`.

### Token handling

The token travels only in an `Authorization` header. Child processes (`npm`, `lich-cli`, `git`) get an environment without it, because `lich-cli record` runs the user's own tests and they must not see a write token. `git push` uses the credentials that `actions/checkout` stores. No log line, comment or commit holds the token, and errors print only the GitHub status number. On the server side, `GitHubError` already carries only the status.

## Data Models

The route adds no stored data. These are the shapes it and the action pass around.

```ts
// POST /api/revive request and answer
interface ReviveRequest { owner: string; repo: string; package: string }
interface ReviveAnswer { url: string; number: number; created: boolean }

// One item of the Pins_File, the same shape as the checker's DependencyPin
interface Pin { name: string; version: string; integrity: string }
```

From the catalogue entry the route reads `revival`, `deadReasons` and the last item of `versions` (`version`, `proofReport`). From the proof report it reads `totals.recordedMatched`, `totals.recordedReplayed` and `diff.ref`. The action reads `package` from each Proof_File, and the comment fields listed under "Comment text" from each report that `lich-cli check` writes.

## Error handling

| Case | Answer |
| --- | --- |
| Not POST | 405 |
| No session, or refresh failed | 401 |
| Bad JSON, missing field, bad repo or package name | 400 |
| User token cannot see repo, or app not installed | 404 "Lich cannot see this repo" |
| No catalogue entry or empty `versions` | 404 "No revival yet: revive it with the Lich Power in Kiro" |
| Installation lacks `contents`, `workflows` or `pull_requests` write | 403, `nextStep` names the missing ones |
| No `package.json` in the repo | 422 |
| Invalid catalogue entry, missing proof report, other GitHub failure | 502 |
| Anything else | 500 |

Every error body is `{ error, nextStep }`. In the action, a failed record, a missing base lockfile or any verdict other than `pass` fails the step with a one-line reason.

## Decisions

1. **One pull request per package on `lich/revive-<Segment>`.** The branch name is the idempotency key, so no store is needed.
2. **The Latest_Revival is the last item of `versions`.** The request names no version, and the catalogue already orders them.
3. **The Override is an `npm:` alias at an exact version.** The user's tree then resolves to the exact revival the proof report covers.
4. **Direct dependency entries get the same alias.** npm rejects an override that conflicts with a direct dependency spec.
5. **The server never writes `package-lock.json`.** It would have to run npm, so CI's `npm install` updates the lockfile and commits it.
6. **The user token checks the repo first, as in `scan.ts`.** A user cannot open a pull request on a repo they cannot see just because the app is installed there.
7. **Permissions are checked before any write.** A missing permission found halfway would leave a branch with no pull request.
8. **An open pull request ends the request with no writes, and an existing branch is reused.** A second click gives the same pull request, and a closed one can be reopened by a new click.
9. **The Git Data API writes one commit.** The contents API makes one commit per file, and the user should review one commit.
10. **A reused branch moves forward without force.** Lich never rewrites history, even on its own branch.
11. **The proof report and attack file are copied into `.lich/`.** CI then needs no access to the afterlife and checks exactly what the pull request shows.
12. **The action reads only `package` from the Proof_File.** The verdict in a committed file proves nothing, so CI makes its own.
13. **The soul is recorded on the base branch in a copy.** That is the old package the user really ran, and the workspace stays untouched.
14. **Pins come from the base lockfile with the `lockfile.ts` rule.** Old and new then run with the same dependencies as the recording.
15. **The result comes from the report's `verdict`, not the exit code.** The exit code mixes usage errors with check results.
16. **One comment with a marker, updated in place.** Every push would otherwise add a comment.
17. **The lockfile commit gets a `lich` status.** A push made with the workflow token does not start a new workflow run, so the new head commit would have no result.
18. **Attack files live at `revivals/<Segment>/attacks/<version>.json`.** They sit beside the proof report for the same version and use core's `revivalDir`, so the path rules stay in one place.
19. **`ACTION_REF` is a tag such as `v1`.** A change on `main` then never changes a user's check without a new revival pull request.
20. **`CLI_VERSION` is a pinned constant in `_lib/lich-yml.ts`, beside `ACTION_REF`.** `lich.yml` passes it to the action as the `cli-version` input, so `run.mjs` has no copy of it and the version has one source. The same pull request then gives the same result next week.
21. **The workspace install runs with `--ignore-scripts`.** `actions/checkout` stores the write token in the workspace's `.git/config`, and the install only has to update `package-lock.json` and put the revival in `node_modules`, which the checker's `no-new-deps` check keeps free of install scripts anyway.
22. **The project Node is at least 22.** `lich-cli` needs Node 22.12 or later, so a lower or unreadable `.nvmrc` major gives 22.
23. **The action's environment names are `LICH_CLI_VERSION` and `LICH_GITHUB_TOKEN`.** A hyphen in an environment variable name is easy to get wrong across shells, and these are our own names.

## Testing strategy

Tests are end-to-end only, with fixed expected values. There are no unit tests and no property tests.

**`apps/web/test/revive.test.ts`** calls `createRevive` with a fake fetch that answers from fixed fixtures (a session, a repo, an installation, a catalogue entry with one advisory reason, a proof report, an attack file and a `package.json`). It records every write call. It expects:

- the exact list of written paths and their texts, including the full `package.json` text with the Override and the rewritten direct dependency, and the exact `lich.yml` text
- a pull request body holding the line `Why it is dead: GHSA-v4rh-8p82-6h5w`
- the 404 message for a package with no revival
- the 403 answer and its `nextStep` for an installation missing `workflows`
- a second call, with the fake now listing the open pull request, that returns the same `url` and `number` with `created: false` and makes no write call

**`actions/lich-check/test/run.test.ts`** builds the CLI with the existing `packages/cli/test/build-cli.ts` helper and sets `LICH_CLI` to the built entry. It copies the url-regex recorder fixture `fixtures/recorder/cjs node-test é` to a temp folder, and `fixtures/checker/revivals/url-regex-good` to a second temp folder. It makes a git repo with a bare `origin` and commits the fixture as the base. On a branch it commits the pull request files: a `package.json` whose Override and `dependencies` entry are `file:<url-regex-good copy>`, and a Proof_File for `url-regex`. It runs `run.mjs` with `LICH_COMMENT_FILE` set, `LICH_TARBALL_CACHE` set to the checker's existing tarball cache `fixtures/checker/cache` (read only) and `LICH_NEXT_NODE` passed through, and expects the comment to contain the line `Verdict: pass` and the exit code 0. This case needs `LICH_NEXT_NODE`: without the next Node the node-versions check is `not run` and the verdict cannot be `pass`. When it is unset, the case fails if `CI` is set and is otherwise skipped with a message. The same run with a copy of `fixtures/checker/revivals/url-regex-old` in place of `url-regex-good` always runs and expects exit code 1. The test checks that the fixture folders, `fixtures/checker/cache` included, are byte-for-byte unchanged afterwards.

This test needs the npm registry. `npm ci` in the base copy and `npm install` in the workspace download packages, as `packages/cli/test/prepare.ts` and the recorder's global setup already do. `LICH_TARBALL_CACHE` covers only `lich-cli check`.

## For review

1. **The real run needs three things outside this spec:** `lich-cli` on npm, the public `lich` repo and a published revival (the revival publish step). Suggestion: build and test offline now. The live demo pull request waits for those three.
2. **A project with no tests that touch the package.** Suggestion: not in this spec. Later the comment says "no test here calls <package>, so this PR was not checked on your code" and the step stays neutral. For now a failed record fails the step.
3. **The lockfile commit.** Suggestion: the action commits the updated `package-lock.json`, because editing the lockfile by hand in `api/revive` is easy to get wrong for nested copies.

## Outside this spec / stop items

- **Attack file publishing.** The revival publish work (Pratham) must publish each attack file at `revivals/<Segment>/attacks/<version>.json`. Without it, no pull request gets an Attack_File and security revivals are checked without the attack input.
- **`lich-cli` on npm.** The action runs `npx lich-cli@<CLI_VERSION>`, so the package must be published first. `packages/cli/package.json` is `0.0.0` today, so `CLI_VERSION` must be set to the first real published version when `lich-cli` goes to npm.
- **Public `lich` repo.** `ACTION_REF` points at `actions/lich-check` in it, so it must be public for user workflows to load the action.
- **`v1` tag.** `ACTION_REF` points at `v1`, so the `lich` repo needs a `v1` tag at the merge commit.
- **GitHub App permissions.** The app owner must change the Lich GitHub App settings by hand to ask for write access to `contents`, `workflows` and `pull_requests`. `statuses: write` is not an app permission: `lich.yml` grants it to the workflow token. Existing installs must accept the new permissions before Revive works for them.
- **Checker-extras, PR #20.** Delivery needs `--pins`, `--attack` and `--next-node` on `lich-cli check`, the `url-regex-old` fixture, and `LICH_NEXT_NODE` set in `ci.yml`. It must merge first.
- **Root `tsconfig.json`.** The one-line reference to `./actions/lich-check` touches a shared file, so the other team member should know it is coming.
