# Requirements Document

## Introduction

The scanner reads a project's npm lockfile and finds its dead packages. It checks each package against four Data_Sources, decides the reasons each package is dead, gives a placeholder Pulse and a recommended fix, and returns one Scan_Result in the format that the core contracts define. The scanner runs in Node and in the browser, so the CLI, the web app and the Power can share it. It never reads files or environment variables: the caller passes the lockfile text and every option. The caller may also pass the text of the project's `package.json`, which the CLI and the web API can both read.

Out of scope: `node-incompatible` reasons, the CLI command, the web route, and a real cache.

## Glossary

- **Scanner**: the internal package `@lich/scanner` and its `scan` function.
- **Scan_Result**, **Dead_Entry**, **Dead_Reason**, **Not_Checked_Entry**, **Data_Source_Status**: the formats defined in the core contracts spec.
- **Format_Validator**: the core function that checks a Scan_Result, `validateScanResult`.
- **Data_Source**: one of `advisories` (OSV), `npm` (the npm registry), `repo-host` (GitHub) and `replacements` (the e18e module-replacements data).
- **Lockfile**: the text of a `package-lock.json` with `lockfileVersion` 1, 2 or 3.
- **Package_Json_Text**: the text of the root project's `package.json`, passed by the caller as the `packageJsonText` option.
- **Installed_Package**: one name and version that the Lockfile installs.
- **Direct_Dependency**: an Installed_Package named in the root project's dependencies, dev dependencies, optional dependencies or peer dependencies.
- **Malware_Advisory**: an OSV advisory whose id starts with `MAL-`.
- **Fetch**: the fetch function the caller passes, or the global `fetch` when the caller passes none.
- **Now**: the time the caller passes as the current time, or the real current time when the caller passes none.
- **Stale_Limit**: 2 years.
- **Replacement_Manifests**: copies, pinned inside the Scanner, of the e18e `native`, `micro-utilities` and `preferred` manifests.
- **Revival_Lookup**: a function the caller passes that says whether a revival exists for a package name.
- **Fake_Fetch**: a test Fetch that serves saved real responses and makes no network call.

## Requirements

### Requirement 1: Package and entry point

**User Story:** As a developer of the CLI, the web app or the Power, I want one scan function with no side effects, so that each entry point can run it in its own environment.

#### Acceptance Criteria

1. THE Scanner SHALL be an npm workspace package named `@lich/scanner` that depends only on `@lich/core` among the internal packages.
2. THE Scanner SHALL export a function `scan` that takes the Lockfile text and an options object and returns a promise of a Scan_Result.
3. THE Scanner source SHALL import no `node:` built-in module, so that a browser bundle can include the Scanner.
4. THE Scanner SHALL take all input from the `scan` arguments and SHALL read no file and no environment variable.
5. THE Scanner SHALL accept these options: Fetch, a GitHub token, Now, the project's Node version, a Revival_Lookup, the maximum number of concurrent npm requests, a per-request timeout in milliseconds, a cache interface with `getCached` and `putCached`, and a flag that asks the Scanner to validate the Scan_Result before returning.
6. THE Scanner SHALL define the cache interface types and SHALL call no cache method in this spec.
7. THE Scanner SHALL accept an optional Package_Json_Text as a string option named `packageJsonText`.

### Requirement 2: Lockfile parsing

**User Story:** As a scanner author, I want every installed package and how it got there, so that each Dead_Entry can say whether it is direct and how it is reached.

#### Acceptance Criteria

1. WHEN the Scanner receives a Lockfile with `lockfileVersion` 1, 2 or 3, THE Scanner SHALL list every Installed_Package once per distinct name and version.
2. THE Scanner SHALL give each package name the list of all its installed versions.
3. THE Scanner SHALL mark each package as direct when the package is a Direct_Dependency and as indirect otherwise.
4. WHERE a package is indirect, THE Scanner SHALL give one dependency path as an ordered list of package names from a Direct_Dependency to the package.
5. THE Scanner SHALL set the Scan_Result lockfile type to `package-lock`, the lockfile version to the `lockfileVersion` as a string, and the total package count to the number of distinct Installed_Packages.
6. IF the Lockfile text is not valid JSON or has a `lockfileVersion` other than 1, 2 or 3, THEN THE Scanner SHALL reject the `scan` promise with an error that names the problem.
7. WHEN the same project is given as a version 1 Lockfile and as a version 3 Lockfile, THE Scanner SHALL return the same dead package names, versions and direct flags for both.
8. WHERE the caller passes a Package_Json_Text, THE Scanner SHALL take the Direct_Dependency names from the `dependencies`, `devDependencies`, `optionalDependencies` and `peerDependencies` fields of the Package_Json_Text, for Lockfile versions 1, 2 and 3.
9. WHERE the caller passes no Package_Json_Text and the Lockfile has version 2 or 3, THE Scanner SHALL take the Direct_Dependency names from the four dependency fields of `packages[""]` in the Lockfile.
10. WHERE the caller passes no Package_Json_Text and the Lockfile has version 1, THE Scanner SHALL mark a top-level Lockfile entry as a Direct_Dependency when no other Lockfile entry requires the entry.
11. IF the Package_Json_Text is not valid JSON, THEN THE Scanner SHALL reject the `scan` promise with the error "package.json is not valid JSON".

### Requirement 3: Advisories

**User Story:** As a developer, I want security advisories found with few requests, so that a large lockfile scans fast and stays within OSV limits.

#### Acceptance Criteria

1. THE Scanner SHALL query OSV in batches of at most 1,000 Installed_Packages per request and SHALL match each batch answer to its query by position.
2. WHEN the batch answers list advisory ids, THE Scanner SHALL fetch each unique advisory id once.
3. IF an advisory record has a `withdrawn` time, THEN THE Scanner SHALL leave the advisory out.
4. THE Scanner SHALL add one `advisory` Dead_Reason per affected package, holding for each advisory the id, the aliases, the severity, the affected range and the fixed version.
5. THE Scanner SHALL set the fixed version to the lowest `fixed` event above the installed version, or to `none` when no such event exists.
6. WHEN an advisory is a Malware_Advisory, THE Scanner SHALL report the advisory as an `advisory` Dead_Reason with the severity from the advisory record.

### Requirement 4: npm registry

**User Story:** As a developer, I want deprecation and release data from npm with as few large downloads as possible, so that the scan stays light.

#### Acceptance Criteria

1. THE Scanner SHALL fetch the abbreviated npm document for every package name and SHALL add a `deprecated` Dead_Reason listing each installed version that npm marks deprecated, with its message.
2. THE Scanner SHALL fetch the full npm document only for Direct_Dependencies and for packages that already hold a Dead_Reason.
3. THE Scanner SHALL take the last release date from the `time` entry of the `latest` dist-tag and SHALL ignore `time.modified`.
4. THE Scanner SHALL read the repository from the full npm document whether the field is an object or a short string, SHALL strip a leading `git+` and a trailing `.git`, and SHALL keep the `directory` value when present.
5. WHEN a package name is scoped, THE Scanner SHALL encode the slash in the registry URL.
6. THE Scanner SHALL run at most 8 npm requests at once by default, and SHALL use the caller's limit when the caller passes one.

### Requirement 5: Repo host

**User Story:** As a developer, I want archive and commit data for source repos in few requests, so that the scan stays within GitHub limits.

#### Acceptance Criteria

1. WHERE the caller passes a GitHub token, THE Scanner SHALL query the GitHub GraphQL API with at most 100 repos per query, using one alias per repo.
2. THE Scanner SHALL read for each repo whether the repo is archived, the archive date, the last push date and the date of the last commit on the default branch.
3. WHEN a repo is archived, THE Scanner SHALL add an `archived` Dead_Reason with the repo URL and the archive date.
4. IF GitHub answers that a repo does not exist, THEN THE Scanner SHALL treat the repo as unknown and SHALL record no failure for that package.
5. IF the caller passes no GitHub token, THEN THE Scanner SHALL mark `repo-host` as not answered and SHALL make no GitHub request.
6. WHEN a repo is archived and GitHub gives no `archivedAt`, THE Scanner SHALL use the repo's `pushedAt` as the archive date.
7. IF a repo is archived and GitHub gives neither `archivedAt` nor `pushedAt`, THEN THE Scanner SHALL set the archive date to the empty string.

### Requirement 6: Replacements

**User Story:** As a developer, I want to know when a maintained replacement exists, so that Lich can suggest Remove or Replace.

#### Acceptance Criteria

1. THE Scanner SHALL read replacements from the Replacement_Manifests and SHALL make no network request for the `replacements` Data_Source.
2. WHEN a package with at least one other Dead_Reason appears in the Replacement_Manifests, THE Scanner SHALL add a `replaceable` Dead_Reason with the replacement names and the source `replacements`.
3. IF a package appears in the Replacement_Manifests and holds no other Dead_Reason, THEN THE Scanner SHALL add no Dead_Entry for that package.

### Requirement 7: Stale

**User Story:** As a developer, I want a package flagged as stale only when both its releases and its commits stopped long ago, so that quiet but maintained packages are not flagged.

#### Acceptance Criteria

1. WHEN the last release is more than the Stale_Limit before Now and the last commit is unknown or also more than the Stale_Limit before Now, THE Scanner SHALL add a `stale` Dead_Reason with the last release date.
2. WHERE the last commit date is known, THE Scanner SHALL include the last commit date in the `stale` Dead_Reason.

### Requirement 8: Recommended fix, Pulse and revival

**User Story:** As a developer, I want one recommended fix and a score per dead package, so that I know what to do first.

#### Acceptance Criteria

1. WHEN a Dead_Entry holds a Malware_Advisory, THE Scanner SHALL recommend `remove`.
2. WHEN a Dead_Entry holds no Malware_Advisory and every advisory has a fixed version above the installed version, THE Scanner SHALL recommend `replace` with the reason "upgrade to <version>", naming the highest such fixed version.
3. WHEN the first two criteria do not apply and the replacement is of type removal, native or simple and its engines suit the project's Node version, THE Scanner SHALL recommend `remove`.
4. WHEN the first three criteria do not apply and the replacement is of type documented, THE Scanner SHALL recommend `replace`.
5. WHEN none of the first four criteria apply, THE Scanner SHALL recommend `revive`.
6. THE Scanner SHALL give every recommended fix a one-line reason.
7. THE Scanner SHALL compute a placeholder Pulse in one function as a finite number: a weight per Dead_Reason kind plus a bonus for a Direct_Dependency.
8. WHERE the caller passes a Revival_Lookup, THE Scanner SHALL fill the Dead_Entry revival field from the Revival_Lookup answer, and SHALL mark that no revival exists when the caller passes none.

### Requirement 9: Failures

**User Story:** As a developer, I want a scan that finishes when a service is down and says what it could not check, so that a missing answer never looks like a healthy package.

#### Acceptance Criteria

1. THE Scanner SHALL make every network request through Fetch with the per-request timeout.
2. IF a Data_Source fails as a whole, THEN THE Scanner SHALL mark that Data_Source as not answered and SHALL add no Dead_Reason of the kinds that depend on that Data_Source.
3. IF a Data_Source fails for one package, THEN THE Scanner SHALL add a Not_Checked_Entry for that package and that Data_Source, and SHALL add no Dead_Reason of that Data_Source's kinds for that package.
4. IF a request fails, times out or returns a body the Scanner cannot read, THEN THE Scanner SHALL treat the failure as a Data_Source failure and SHALL resolve the `scan` promise with a Scan_Result.
5. THE Scanner SHALL mark each Data_Source that answered as answered.

### Requirement 10: Valid result

**User Story:** As a developer of any entry point, I want every Scan_Result to pass the core format check, so that every consumer can trust the shape.

#### Acceptance Criteria

1. THE Scanner SHALL return a Scan_Result with format version 1 and the scan time from Now in ISO 8601 UTC.
2. THE Scanner SHALL return a Scan_Result that the Format_Validator accepts.
3. WHERE the caller sets the validate flag, THE Scanner SHALL run the Format_Validator before returning and SHALL reject the `scan` promise with the validator messages when the Format_Validator rejects the Scan_Result.

### Requirement 11: End-to-end test

**User Story:** As a team member, I want one end-to-end test on a real-looking project with no network, so that the scanner is checked against real data on every CI run.

#### Acceptance Criteria

1. THE Scanner tests SHALL use one fixture project with a version 1 Lockfile and a version 3 Lockfile that both install `url-regex@5.0.0`, one deprecated package, one package whose repo is archived, one package listed in the Replacement_Manifests, and one healthy package.
2. THE Scanner tests SHALL run `scan` with a Fake_Fetch that serves trimmed copies of saved real responses.
3. THE Scanner tests SHALL include a script that saves the real responses once, and no test SHALL call the network.
4. WHEN the test scans each fixture Lockfile, THE test SHALL check that the Format_Validator accepts the Scan_Result and that `url-regex` is dead with an advisory whose fixed version is `none` and a recommended fix of `revive`.
5. THE test SHALL compare the results against plain fixed expected values written in the test.
6. WHEN the Fake_Fetch fails every npm request, THE test SHALL check that `npm` is marked not answered and that no Dead_Entry holds a `deprecated` or `stale` Dead_Reason.
7. WHEN the test scans the version 1 fixture Lockfile with the fixture project's `package.json` as the Package_Json_Text, THE test SHALL compare the direct flags against plain fixed expected values written in the test.
