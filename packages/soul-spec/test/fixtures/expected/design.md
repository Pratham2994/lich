# url-regex Bugfix Design

## Overview
url-regex is dead for this reason: advisory. The fix is the smallest change to the package that gives the Expected Behavior and keeps every recorded call the same. The Lich `check` tool proves it by replaying the souls against the old and new versions.

## Glossary
- Soul: the recorded calls listed in souls/url-regex.soul.json.
- Bug Condition: the inputs named in Current Behavior (1.x).
- Revival folder: `revivals/url-regex/`, the only place the fix may change.
- The Lich `check` tool: the plain-code check that replays the souls against the old and new versions.

## Bug Details
- GHSA-v4rh-8p82-6h5w, also CVE-2020-7661, severity HIGH, range >=0, fixed none
  - CWE: CWE-400, CWE-1333
  - Summary: Regular Expression Denial of Service in url-regex
- 1.1 the package receives the attack input for GHSA-v4rh-8p82-6h5w, also CVE-2020-7661 (Regular Expression Denial of Service in url-regex)

## Expected Behavior
- 2.1 return within the check's time limit, and nothing else may change

## Hypothesized Root Cause
- The package uses a regular expression whose matching time grows faster than linear in the input length.

## Fix Implementation
- Handle the attack input safely, and change nothing else.
Make the smallest change, and only inside `revivals/url-regex/`.

## Correctness Properties

### Property 1: Bug Condition
For every input in Current Behavior, the fixed package gives the Expected Behavior.
Checked by the Lich `check` tool.
**Validates: Requirements 2.1**

### Property 2: Preservation
For every recorded call in the souls, the fixed package gives the recorded result.
Checked by the Lich `check` tool.
**Validates: Requirements 3.1, 3.2, 3.3**

## Testing Strategy
Run the Lich `check` tool. It replays the souls and generated variants against the old and new versions and allows only the difference this spec states.
