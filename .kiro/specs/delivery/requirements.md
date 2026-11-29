# Requirements Document

## Introduction

This spec delivers a revival to the user. The route `POST /api/revive` opens one pull request in the user's repo. The pull request adds an `overrides` line that points the dead package at its revival, the `lich.yml` workflow, the proof report and, when the revival has one, its attack file. The `lich.yml` workflow calls a new composite action, `actions/lich-check`, which records the soul on the base branch, installs the revival, runs `lich-cli check` and posts one pull request comment with the result.

The spec adds no npm dependency. It changes nothing in `packages/core`, `packages/checker`, `packages/recorder`, `apps/web/src` or the existing routes, apart from small additions to `apps/web/api/_lib/github.ts` and `apps/web/api/_lib/afterlife.ts`. The `--pins`, `--attack` and `--next-node` options of `lich-cli check` come from the checker-extras spec, which must merge first. A project with no tests is out of scope.

## Glossary

- **Revive_API**: the route `POST /api/revive`.
- **Afterlife_Reader**: the helpers in `apps/web/api/_lib/afterlife.ts`.
- **GitHub_Client**: the helpers in `apps/web/api/_lib/github.ts`.
- **Lich_Yml_Template**: the module `apps/web/api/_lib/lich-yml.ts`. It builds the `lich.yml` text and holds the shared constants: the action reference, the pinned `lich-cli` version, the comment marker and the status context `lich`.
- **Check_Action**: the composite action in `actions/lich-check`, with its script `run.mjs`.
- **Catalogue_Entry**: the catalogue file for one package, read by the Afterlife_Reader.
- **Latest_Revival**: the last item in the Catalogue_Entry's `versions` list.
- **Segment**: the path segment of a package name, taken from core's `revivalDir`. For `url-regex` it is `url-regex`.
- **Attack_Path**: `revivals/<Segment>/attacks/<version>.json` in the afterlife repo, built by a new Afterlife_Reader helper from core's `revivalDir`.
- **Proof_File**: `.lich/proof/<Segment>.json` in the user's repo, a copy of the Latest_Revival's proof report.
- **Attack_File**: `.lich/attacks/<Segment>.json` in the user's repo, a copy of the file at the Attack_Path.
- **Revive_Branch**: the branch `lich/revive-<Segment>` in the user's repo.
- **Override**: the entry `"<name>": "npm:<revival name>@<Latest_Revival version>"` under `overrides` in `package.json`.
- **Installation_Token**: a GitHub App installation token for the user's repo.
- **Comment_Marker**: the hidden HTML comment `<!-- lich-check -->` that identifies the Check_Action's comment.
- **Pins_File**: a JSON list of dependency pins (name, version, integrity) passed to `lich-cli check --pins`.
- **Verdict**: the `verdict` field of `.lich/reports/<Segment>.json`, written by `lich-cli check`.
- **Error_Body**: the shared JSON body `{ error, nextStep }`.

## Requirements

### Requirement 1: Revive request

**User Story:** As a signed-in user, I want to ask for a revival pull request for one dead package, so that I can review the fix in my own repo.

#### Acceptance Criteria

1. THE Revive_API SHALL accept a JSON body with `owner`, `repo` and `package` strings and SHALL export a route factory and a default export wired to the real fetch, clock and environment, like the existing routes.
2. IF the request has no valid session, THEN THE Revive_API SHALL answer 401 with an Error_Body.
3. IF the body is not valid JSON, misses a field or names an invalid package, THEN THE Revive_API SHALL answer 400 with an Error_Body.
4. IF the Catalogue_Entry for the package is missing or has an empty `versions` list, THEN THE Revive_API SHALL answer 404 with the error "No revival yet: revive it with the Lich Power in Kiro".
5. IF the GitHub App installation for the repo lacks write access to any of `contents`, `workflows` or `pull_requests`, THEN THE Revive_API SHALL answer 403 with an Error_Body whose `nextStep` names the missing permissions.
6. WHEN the Revive_API opens or finds the pull request, THE Revive_API SHALL answer 200 with `{ url, number, created }`, where `created` is false when the pull request already existed.
7. THE Revive_API SHALL send every error as an Error_Body.

### Requirement 2: Files in the pull request

**User Story:** As a user, I want the pull request to hold everything the check needs, so that CI can prove the revival on my code.

#### Acceptance Criteria

1. THE Revive_API SHALL set the Override in `package.json` and SHALL keep the file's indentation, key order and final newline.
2. WHERE the package is a direct dependency, THE Revive_API SHALL also rewrite its entry in `dependencies`, `devDependencies` or `optionalDependencies` to the same `npm:` alias value as the Override.
3. THE Revive_API SHALL add `.github/workflows/lich.yml` with the text from the Lich_Yml_Template.
4. THE Revive_API SHALL add the Proof_File with the bytes of the proof report at the Latest_Revival's `proofReport` path.
5. WHERE a file exists at the Attack_Path for the Latest_Revival version, THE Revive_API SHALL add the Attack_File with its bytes.
6. THE Revive_API SHALL write all files in one commit on the Revive_Branch, which starts from the head of the repo's default branch.
7. THE pull request body SHALL state "`<recordedMatched>` of `<recordedReplayed>` recorded calls match" from the proof report's `totals`, and SHALL link to the revival's spec folder (core's `revivalSpecPath`) and to the diff at the proof report's `diff.ref`.
8. THE pull request body SHALL state why the package is dead with the line `Why it is dead: <reasons>`, one plain phrase per item of the catalogue entry's `deadReasons`, and SHALL state that the Override points the package at the revival everywhere in the dependency tree.

### Requirement 3: Idempotency

**User Story:** As a user, I want a second click on Revive to give me the same pull request, so that my repo does not fill with duplicates.

#### Acceptance Criteria

1. WHEN an open pull request from the Revive_Branch exists, THE Revive_API SHALL return that pull request with `created` false and SHALL make no write call to GitHub.
2. WHEN the Revive_Branch exists with no open pull request, THE Revive_API SHALL reuse the branch, write the files to the branch and open a pull request from the branch.

### Requirement 4: Token safety

**User Story:** As a user, I want my tokens kept secret, so that nobody can act on my repos.

#### Acceptance Criteria

1. THE Revive_API and the Check_Action SHALL keep every token out of URLs, log lines, response bodies, commit messages, commit contents and pull request comments.

### Requirement 5: lich.yml template

**User Story:** As a user, I want a workflow that runs the check on every change, so that the proof stays current.

#### Acceptance Criteria

1. THE Lich_Yml_Template SHALL take only the package name and SHALL produce a workflow that runs on `pull_request` only and calls the Check_Action with the package name and the pinned `lich-cli` version.
2. THE Lich_Yml_Template SHALL grant the job `contents: write`, `pull-requests: write` and `statuses: write` and no other write permission.
3. THE Lich_Yml_Template SHALL set up Node 22 and Node 24, run the check on the project's Node and pass the other Node's binary path as `LICH_NEXT_NODE`.
4. THE Lich_Yml_Template SHALL set the project's Node major to the larger of the `.nvmrc` major and 22, and SHALL use 22 when `.nvmrc` is missing or its major is not a number (such as `lts/*`), because `lich-cli` needs Node 22.12 or later.

### Requirement 6: Recording the old version

**User Story:** As a user, I want the soul recorded against the package I used before the fix, so that the check compares the revival with the real old behaviour.

#### Acceptance Criteria

1. THE Check_Action SHALL fetch the base ref named by `LICH_BASE_REF` with `git fetch` and read `package.json` and `package-lock.json` from `FETCH_HEAD`.
2. THE Check_Action SHALL record the soul with `lich-cli record` in a copy of the project that uses the base `package.json` and `package-lock.json`.
3. THE Check_Action SHALL build the Pins_File from the base `package-lock.json` with the same rule as `packages/cli/src/lockfile.ts`.
4. IF `lich-cli record` exits with a non-zero code, THEN THE Check_Action SHALL fail the step with a message that names the record step.

### Requirement 7: Checking the revival

**User Story:** As a user, I want CI to replay my soul against the revival, so that I know the revival behaves like the old package.

#### Acceptance Criteria

1. THE Check_Action SHALL select the packages to check from the Proof_Files under `.lich/proof/` and SHALL read nothing else from them.
2. THE Check_Action SHALL install the revival with `npm install --ignore-scripts --no-audit --no-fund` and run `lich-cli check` with `--new`, `--soul` and `--pins`, and with `--next-node` set to `LICH_NEXT_NODE` only when `LICH_NEXT_NODE` is set.
3. WHERE an Attack_File exists for the package, THE Check_Action SHALL pass it with `--attack`.
4. WHERE `LICH_TARBALL_CACHE` is set, THE Check_Action SHALL pass it to `lich-cli check` with `--tarball-cache`.
5. THE Check_Action SHALL take the result from the Verdict in `.lich/reports/<Segment>.json`.
6. IF any Verdict is not `pass`, or a report is missing, THEN THE Check_Action SHALL fail the step.

### Requirement 8: Reporting back

**User Story:** As a user, I want one clear comment and status on my pull request, so that I can see the result without reading CI logs.

#### Acceptance Criteria

1. WHEN the Check_Action runs on a pull request, THE Check_Action SHALL post one comment that starts with the Comment_Marker and holds, for each package, a heading with the package name, the line `Verdict: <Verdict>`, the line "`<recordedMatched>` of `<recordedReplayed>` calls match", one line per safety check with its name and result, and the old and new attack timings, or "No attack file" when the package has no Attack_File.
2. WHEN a comment with the Comment_Marker already exists on the pull request, THE Check_Action SHALL update that comment instead of posting a new one.
3. WHEN `npm install` changes `package-lock.json` on a pull request branch, THE Check_Action SHALL commit and push the changed `package-lock.json` and SHALL set a commit status with context `lich` on the new commit.
4. WHERE `LICH_COMMENT_FILE` is set, THE Check_Action SHALL write the comment text to that file and SHALL make no GitHub call.

### Requirement 9: End-to-end tests

**User Story:** As the maintainer, I want two end-to-end tests, so that delivery is proven on real flows.

#### Acceptance Criteria

1. THE test `apps/web/test/revive.test.ts` SHALL call the Revive_API with a fake fetch and fixed fixtures and SHALL expect fixed values for: the files written, the `package.json` text with the Override, the `Why it is dead:` line for an advisory reason, the 404 message, the 403 answer and a second call that returns the same pull request with `created` false.
2. THE test `actions/lich-check/test/run.test.ts` SHALL run `run.mjs` with `LICH_COMMENT_FILE` set and `LICH_TARBALL_CACHE` set to the checker's existing tarball cache `fixtures/checker/cache`, which covers only `lich-cli check`, on a copy of the url-regex recorder fixture whose pull request branch points the Override, through `file:`, at a copy of `fixtures/checker/revivals/url-regex-good`, and SHALL expect the comment line `Verdict: pass` and exit code 0. The same run with a copy of `url-regex-old` SHALL always run and SHALL expect exit code 1. The test uses the npm registry, because `npm ci` in the base copy and `npm install` in the workspace download packages.
3. THE `url-regex-good` case SHALL need `LICH_NEXT_NODE`, because without the next Node the node-versions check is `not run` and the Verdict cannot be `pass`. WHEN `LICH_NEXT_NODE` is unset, THE case SHALL fail when `CI` is set and SHALL be skipped with a message otherwise.
4. THE test folder `actions/lich-check/test` SHALL be covered by a `tsconfig` reference so the root typecheck includes the test.
5. THE tests SHALL work on copies of fixtures and SHALL leave the fixture files, `fixtures/checker/cache` included, unchanged.
