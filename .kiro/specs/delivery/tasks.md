# Implementation Plan: Delivery

## Overview

Do not start until checker-extras PR #20 is merged into `main`. Then merge `main` into `p2/delivery` first. Delivery needs the `--pins`, `--attack` and `--next-node` options of `lich-cli check`, the `fixtures/checker/revivals/url-regex-old` fixture and `LICH_NEXT_NODE` in `ci.yml`, all from that PR.

The work adds one route (`POST /api/revive`) and one composite action (`actions/lich-check`). Rules for every task:

- No new npm dependency. No change to `packages/core`, `packages/checker`, `packages/recorder`, `apps/web/src` or the existing routes, beyond the `_lib` additions in task 1 and the one-line root `tsconfig.json` reference in task 3.
- No unit tests and no property tests. Tasks 4 and 5 write the two end-to-end tests with plain fixed expected values.
- Tokens travel only in an `Authorization` header. No token goes in a URL, a log line, a response body, a commit message, a commit file or a comment. Errors carry only the GitHub status number (`GitHubError(status)`).
- Every error body is `{ error, nextStep }`. British English in every string, no em dashes.
- Segment: the path segment of a package name, taken from core's `revivalDir(pkg)`, which returns `revivals/<Segment>/`.

## Tasks

- [ ] 1. Add the `_lib` helpers and the `lich.yml` template
  - Files owned: `apps/web/api/_lib/github.ts` (addition only), `apps/web/api/_lib/afterlife.ts` (addition only), `apps/web/api/_lib/lich-yml.ts` (new). `github-app.ts` does not change.
  - In `github.ts` add `githubSend<T>(deps, method: "POST" | "PATCH", path, token, body): Promise<T>`. It calls `${API_ORIGIN}${path}` with `githubHeaders(token)` plus `Content-Type: application/json` and `JSON.stringify(body)`. It throws `GitHubError(response.status)` on any non-2xx answer or a body that is not JSON, like `githubGet`.
  - In `afterlife.ts` add `readAfterlifeText(deps, env, path): Promise<string | undefined>`. It works like `readCatalogueFile` (afterlife installation token from `repoInstallationToken`, each path part through `encodeURIComponent`, `githubGetRaw` on `/repos/<owner>/<repo>/contents/<path>`) but returns the raw text, and `undefined` for a missing file.
  - In `afterlife.ts` add `attackPath(pkg, version): string`, returning `${revivalDir(pkg)}attacks/${version}.json`, so `url-regex` at `5.0.1` gives `revivals/url-regex/attacks/5.0.1.json`.
  - Create `lich-yml.ts` exporting:
    - `ACTION_REF = "Pratham2994/lich/actions/lich-check@v1"` (a tag, so a change on `main` never changes a user's check)
    - `CLI_VERSION`, a literal string equal to the `version` in `packages/cli/package.json` at the time of writing, with a comment saying why it is pinned
    - `COMMENT_MARKER = "<!-- lich-check -->"`
    - `STATUS_CONTEXT = "lich"`
    - `lichYml(pkg: string): string`
  - `lichYml` returns exactly this text, with a final newline. `<pkg>` and `<CLI_VERSION>` are quoted YAML strings made with `JSON.stringify`:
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
            run: node -e "<script>" >> "$GITHUB_OUTPUT"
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
  - The `<script>` is a one-line Node program with no double quotes inside. It reads the major version from `.nvmrc` (strip a leading `v`, take the digits before the first `.`) and sets `project = max(<major>, 22)`, because `lich-cli` needs Node 22.12 or later. It uses `22` when the file is missing or the major is not a number (such as `lts/*`). It prints `project=<project>` and `other=<24 when project is 22, else 22>` on two lines.
  - The second `setup-node` runs last, so `node` on the path is the project's Node.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 2.3, 2.5, 4.1, 5.1, 5.2, 5.3, 5.4_

- [ ] 2. Add the `POST /api/revive` route
  - File owned: `apps/web/api/revive.ts` (new). It imports from task 1's helpers and from existing `_lib` modules only.
  - Export `createRevive(deps: Deps): { fetch(request: Request): Promise<Response> }` and a default export `createRevive({ fetch: (input, init) => globalThis.fetch(input, init), now: () => Date.now(), env: process.env })`, like `scan.ts`.
  - Reuse the existing `_lib` exports (`readEnv`, `loadSession`, `errorResponse` and those named below) and core's `catalogueEntryPath`, `validateCatalogueEntry`, `revivalDir`, `revivalSpecPath`, `InvalidNameError`. Copy the `SIGNED_OUT`, `SIGN_IN_AGAIN` and `cannotSee(env)` bodies from `scan.ts` unchanged.
  - The flow, all inside one `try` whose `catch` answers 500 with `SERVER_ERROR`. Every answer after step 1 goes through a `withCookie` wrapper that appends `loaded.setCookie`, as in `scan.ts`:
    1. Not POST gives 405. Signed out gives 401 `SIGNED_OUT`. A failed refresh gives 401 `SIGN_IN_AGAIN` and clears the cookie.
    2. The body must be a JSON object with string `owner`, `repo` and `package`. `owner` and `repo` must pass `validRepoName`. `package` must not make `catalogueEntryPath` throw `InvalidNameError`. Any failure gives 400 with `{ error: "The request body must be JSON with a GitHub owner, repo and package name.", nextStep: 'Send { "owner": "...", "repo": "...", "package": "..." }.' }`.
    3. `githubGet` on `/repos/{owner}/{repo}` with the user token (`loaded.session.token`). 404 gives 404 `cannotSee(env)`. 401 gives 401 `SIGN_IN_AGAIN` and clears the cookie. Keep `default_branch`.
    4. `readCatalogueFile` at `catalogueEntryPath(package)`. Missing, or `versions` empty, gives 404 `{ error: "No revival yet: revive it with the Lich Power in Kiro", nextStep: "Open the project in Kiro and revive the package with the Lich Power." }`. An entry that fails `validateCatalogueEntry` gives 502 `GITHUB_FAILED`. The Latest_Revival is the last item of `versions`; read its `version` and `proofReport`, and the entry's `revival`.
    5. `githubGet` on `/repos/{owner}/{repo}/installation` with `appJwt(env, deps.now())`. 404 gives the same 404 `cannotSee(env)`. Its `permissions` `contents`, `workflows` and `pull_requests` must each be `"write"`. When any is not, answer 403 with `{ error: "The Lich GitHub App cannot write to this repo.", nextStep: "Give the Lich GitHub App write access to <missing, joined with ' and '> at https://github.com/apps/<appSlug>/installations/new" }`, listing the missing names in the order `contents`, `workflows`, `pull_requests`. Then `installationToken(deps, env, id)` gives the token for every later call to the user's repo.
    6. `GET /repos/{owner}/{repo}/pulls?state=open&head={owner}:lich/revive-<Segment>`. When the list is not empty, answer 200 `{ url: html_url, number, created: false }` with no write call.
    7. `readAfterlifeText` at the `proofReport` path; missing gives 502 `GITHUB_FAILED`. `readAfterlifeText` at `attackPath(package, version)`; missing means no Attack_File.
    8. `GET /repos/{owner}/{repo}/git/ref/heads/<default>` gives the base commit sha (`object.sha`). `GET /repos/{owner}/{repo}/git/ref/heads/lich/revive-<Segment>` tells whether the branch exists (404 means no). `githubGetRaw` on `/repos/{owner}/{repo}/contents/package.json?ref=<base sha>`. Missing gives 422 `{ error: "package.json was not found in this repo.", nextStep: "Add a package.json to the default branch, then try again." }`.
    9. Edit `package.json` (rules below).
    10. `POST /git/blobs` per file with `{ content, encoding: "utf-8" }`. `POST /git/trees` with `base_tree` and one `{ path, mode: "100644", type: "blob", sha }` entry per file. `POST /git/commits` with message `Revive <name> with <revival>@<version>`, the tree and one parent. New branch: parent and `base_tree` are the default branch head, then `POST /git/refs` with `ref: "refs/heads/lich/revive-<Segment>"`. Existing branch: parent and `base_tree` are the branch head, then `PATCH /git/refs/heads/lich/revive-<Segment>` with `{ sha, force: false }`.
    11. `POST /pulls` with `head: "lich/revive-<Segment>"`, `base: <default>`, title `Revive <name> with <revival>@<version>` and the body below. Answer 200 `{ url: html_url, number, created: true }`. When GitHub answers 422, repeat step 6 and answer with `created: false`.
  - GitHub failures (`GitHubError` or a fetch `TypeError`) in steps 3 to 11 give 502 `GITHUB_FAILED`, except where a step names another answer.
  - Files written, in this order: `package.json` (edited text), `.github/workflows/lich.yml` (`lichYml(package)`), `.lich/proof/<Segment>.json` (proof report text unchanged), and `.lich/attacks/<Segment>.json` (attack text unchanged) only when it exists.
  - `package.json` edit: parse with `JSON.parse`, write back with `JSON.stringify(doc, null, indent)`. The indent is the leading whitespace of the first indented line (a tab or a run of spaces), or 2 spaces when no line is indented. Keep the final newline when the original had one. Keep `\r\n` when the original used it. The value is `npm:<revival>@<version>`, for example `npm:@lich-afterlife/url-regex@5.0.1`. Set `overrides[<name>]` to it, adding `overrides` as the last key when absent. When `<name>` is a key in `dependencies`, `devDependencies` or `optionalDependencies`, set that entry to the same value.
  - Pull request body, plain Markdown, with `<afterlife>` from `afterlifeRepo(env)` as `owner/repo`:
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
    `<reasons>` has one phrase per item of the entry's `deadReasons` (core `DeadReasonDef`), joined with `"; "`. By `kind`: `advisory` gives its `advisories[].id` joined with `", "`; `deprecated`, `deprecated on npm`; `archived`, `source repo archived`; `stale`, `no release in years`; `node-incompatible`, `breaks on the next Node.js version`; `replaceable`, `a maintained replacement exists`. The numbers come from the proof report's `totals`. The diff link is `diff.ref` when it starts with `https://`, otherwise `https://github.com/<afterlife>/blob/main/<diff.ref>`. With no `diff.ref` the line reads `- Diff: not in the proof report`.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 4.1_

- [ ] 3. Add the `actions/lich-check` composite action
  - Files owned: `actions/lich-check/action.yml`, `actions/lich-check/run.mjs`, `actions/lich-check/tsconfig.json` (all new), and one line in the root `tsconfig.json`. No `package.json` in the action folder.
  - `action.yml`: `name: Lich check`, `runs: using: composite`. Inputs `package` (required), `cli-version` (required) and `github-token` (default `${{ github.token }}`). One step, `shell: bash`, runs `node "$GITHUB_ACTION_PATH/run.mjs"` with `env:` setting `INPUT_PACKAGE`, `LICH_CLI_VERSION` (from `cli-version`) and `LICH_GITHUB_TOKEN` (from `github-token`). These are our own names without hyphens, because a hyphen in an environment variable name is easy to get wrong across shells.
  - `run.mjs`: plain JavaScript, Node built-ins only, JSDoc types so `checkJs` passes. Run child processes with `spawnSync` and `shell: false`; run `npm` through `process.execPath` and npm's own JS entry, or with `shell: true` only on Windows.
  - Environment:
    - `LICH_CLI`: path to a `lich-cli` JS entry, run with `process.execPath`. Unset means `npx --yes lich-cli@<LICH_CLI_VERSION>`, and then `LICH_CLI_VERSION` is required.
    - `LICH_BASE_REF`: the branch to record against. Required.
    - `LICH_NEXT_NODE`: next Node binary, passed to `--next-node` when set.
    - `LICH_COMMENT_FILE`: when set, write the comment there, make no GitHub call and no push.
    - `LICH_TARBALL_CACHE`: when set, pass `--tarball-cache <value>` to `lich-cli check`.
    - `LICH_GITHUB_TOKEN`: read once into a variable, then build the child environment without it.
    - Standard `GITHUB_REPOSITORY`, `GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH` (pull request `number` and `head.ref`), `RUNNER_TEMP`.
  - Steps:
    1. List `.lich/proof/*.json`. Read only the `package` string from each. Sort by name.
    2. `git fetch --no-tags origin <LICH_BASE_REF>`, then `git show FETCH_HEAD:package.json` and `git show FETCH_HEAD:package-lock.json`. A missing base lockfile fails with `No package-lock.json on the base ref <LICH_BASE_REF>`.
    3. Copy the workspace to a new folder under `RUNNER_TEMP` (or `os.tmpdir()`), leaving out `.git`, `node_modules` and `.lich`. Write the base `package.json` and `package-lock.json` there. Run a normal `npm ci` there, with install scripts, because the user's tests need it. The copy has no `.git`, so it holds no push token.
    4. For each package run `lich-cli record <package>` in the copy. Non-zero exit fails with `lich-cli record failed for <package>`. Copy `.lich/souls/<Segment>.soul.json` from the copy to the same path in the workspace.
    5. Pins_File per package, written to the temp folder only: from the base lockfile's `packages`, every key containing `node_modules/` except `node_modules/<package>`, whose entry has a string `version` and `integrity`, named by the text after the last `node_modules/`, deduplicated by `name@version`, as `[{ name, version, integrity }]`. This is the rule in `packages/cli/src/lockfile.ts`.
    6. Save the bytes of the workspace `package-lock.json`, run `npm install --ignore-scripts --no-audit --no-fund`, compare. A difference marks the lockfile as changed. Scripts stay off because `actions/checkout` stores the write token in the workspace's `.git/config`; this install only updates `package-lock.json` and puts the revival in `node_modules`, and the checker's `no-new-deps` check keeps the revival free of install scripts anyway.
    7. For each package run `lich-cli check <package> --new node_modules/<package> --soul <soul> --pins <pins>`, plus `--next-node <LICH_NEXT_NODE>` only when that variable is set (never `--next-node undefined`), `--attack .lich/attacks/<Segment>.json` when that file exists and `--tarball-cache <LICH_TARBALL_CACHE>` when set. Ignore the exit code.
    8. Read `.lich/reports/<Segment>.json`. A missing or unreadable report gives the verdict `missing`.
    9. Build the comment (below). With `LICH_COMMENT_FILE` set, write it there and go to step 11.
    10. Only when `GITHUB_EVENT_NAME` is `pull_request`: list `/repos/<repo>/issues/<number>/comments`, `PATCH` the first comment whose body holds `<!-- lich-check -->`, or `POST` a new one. When the lockfile changed: `git add package-lock.json`, commit as `github-actions[bot]` (`41898282+github-actions[bot]@users.noreply.github.com`) with message `Update package-lock.json for the Lich revival`, `git push origin HEAD:<head ref>`, then `POST /repos/<repo>/statuses/<new sha>` with `context: "lich"`, `state` `success` when every verdict is `pass` and `failure` otherwise. A 403 on the comment call prints one line and does not change the result.
    11. Exit 1 with one line `<package>: verdict <verdict>` per failing package when any verdict is not `pass`. Otherwise exit 0.
  - Comment text: `<!-- lich-check -->` on the first line, then for each package in name order:
    ```
    ### url-regex
    Verdict: pass
    12 of 12 calls match
    Safety checks:
    - redos: pass
    Attack timings:
    - GHSA-v4rh-8p82-6h5w input 1: old 3000 ms, new 1 ms
    ```
    `Verdict:` from `verdict`. The calls line from `totals.recordedMatched` and `totals.recordedReplayed`. One `- <name>: <status>` per item of `safety`, in report order. One `- <advisoryId> input <i>: old <oldMs> ms, new <newMs> ms` per item of `advisories[].attackTimings`, `i` from 1, both times rounded with `Math.round`. With no Attack_File the only line under `Attack timings:` is `No attack file`. A missing report gives `Verdict: missing` and the single line `No report`.
  - `tsconfig.json`: extends `../../tsconfig.base.json` with `allowJs`, `checkJs`, `noEmit` and `composite` true, `include: ["run.mjs", "test/**/*.ts"]`. If the root typecheck rejects the test's import of `packages/cli/test/build-cli.ts`, add that file to `include`.
  - Root `tsconfig.json`: add `{ "path": "./actions/lich-check" }` to `references`. Tell the other team member this shared file changes.
  - Run `npm run typecheck`, `npm run lint` and `npm run build`.
  - _Requirements: 4.1, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.3, 8.4, 9.4_

- [ ] 4. Write the revive end-to-end test
  - File owned: `apps/web/test/revive.test.ts` (new). Copy the setup style of `apps/web/test/scan-backend.test.ts`: a generated RSA key, the same `env` object (`AFTERLIFE_REPO: "lich-test/afterlife"`, `GITHUB_APP_SLUG: "lich-test"`), a sealed session cookie, and a fake fetch that answers from a table keyed by `"<METHOD> <url>"` and records every POST and PATCH.
  - Fixtures, all inline: repo `octocat/app` with `default_branch: "main"`; installation `{ id: 42, permissions: { contents: "write", workflows: "write", pull_requests: "write" } }`; a valid catalogue entry for `url-regex` with revival `@lich-afterlife/url-regex` , one version `5.0.1` and `deadReasons: [{ kind: "advisory", advisories: [<one valid advisory, id "GHSA-v4rh-8p82-6h5w">] }]`; a proof report with `totals.recordedMatched` and `recordedReplayed` of 12 and a `diff.ref`; an attack file; a `package.json` with 2-space indent, a final newline and `dependencies: { "url-regex": "5.0.0" }`.
  - Expect fixed values:
    - a 200 answer `{ url, number, created: true }` and the exact list of written paths with their full texts, including the full `package.json` text with the Override and the rewritten `dependencies` entry, and the exact `lich.yml` text written out in the test
    - a pull request body holding the line `Why it is dead: GHSA-v4rh-8p82-6h5w`
    - 404 with error `No revival yet: revive it with the Lich Power in Kiro` for a package with no catalogue entry
    - 403 with its exact `nextStep` naming `workflows` for an installation where `workflows` is `"read"`
    - a second call, with the fake now listing the open pull request, giving the same `url` and `number`, `created: false` and no recorded write
  - Run `npx vitest run apps/web/test/revive.test.ts`, then `npm run typecheck` and `npm run lint`.
  - _Requirements: 9.1, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.8, 3.1_

- [ ] 5. Write the action end-to-end test
  - File owned: `actions/lich-check/test/run.test.ts` (new). Do not edit fixtures, the checker or its tests.
  - Build the CLI with `buildCli()` from `packages/cli/test/build-cli.ts` and set `LICH_CLI` to its `binPath`.
  - Setup per case: copy `fixtures/recorder/cjs node-test é` to a temp folder, and `fixtures/checker/revivals/url-regex-good` (or `url-regex-old`) to a second temp folder. Make a bare git repo as `origin`. In the project copy run `git init`, commit everything as the base on `main` and push. On a new branch commit a `package.json` whose `overrides["url-regex"]` and `dependencies["url-regex"]` are `file:<revival copy>`, and `.lich/proof/url-regex.json` holding `{ "package": "url-regex" }` plus any other fields. Set a local git user name and email for the commits.
  - Run `run.mjs` with `process.execPath`, `cwd` set to the project copy, and env `LICH_BASE_REF=main`, `LICH_COMMENT_FILE=<temp file>`, `LICH_TARBALL_CACHE` set to the checker's existing tarball cache `fixtures/checker/cache` (read only), `LICH_CLI`, and `LICH_NEXT_NODE` when set.
  - The test uses the npm registry: `npm ci` in the base copy and `npm install` in the workspace download packages, as `packages/cli/test/prepare.ts` and the recorder's global setup already do. `LICH_TARBALL_CACHE` covers only `lich-cli check`.
  - Expect fixed values:
    - `url-regex-good`: the comment file holds the line `Verdict: pass`, its first line is `<!-- lich-check -->`, and the exit code is 0. It needs `LICH_NEXT_NODE`: without it the node-versions check is `not run` and the verdict cannot be `pass`. Unset, it fails when `CI` is set and is otherwise skipped with a message.
    - `url-regex-old`: runs always, exit code 1
    - the fixture folders, `fixtures/checker/cache` included, are byte for byte unchanged afterwards (compare relative paths and bytes before and after)
  - Run `npx vitest run actions/lich-check/test/run.test.ts`, then `npm run typecheck` and `npm run lint`.
  - _Requirements: 9.2, 9.3, 9.4, 9.5, 6.1, 6.2, 7.2, 7.5, 7.6, 8.1, 8.4_

- [ ] 6. Final check
  - Files owned: `.kiro/specs/delivery/tasks.md` (ticks only). Fix any failure in the file that caused it.
  - Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` from the root. All pass.
  - Read the full diff against `main`. Remove anything the tasks did not ask for. Check it for tokens, secrets and local paths.
  - Tick tasks 1 to 6 in this file.
  - _Requirements: 4.1, 9.1, 9.2, 9.3, 9.4, 9.5_

## Notes

- While parallel tasks run, a typecheck failure in the other task's files is not yours to fix.
- The live demo pull request needs `lich-cli` on npm, the public `lich` repo and a published revival. These are outside this spec.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "3"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["4", "5"] },
    { "id": 3, "tasks": ["6"] }
  ]
}
```
