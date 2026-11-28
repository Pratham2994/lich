# Implementation Plan

## Overview
Fix url-regex inside `revivals/url-regex/`, proved by `lich-cli check`.

## Tasks

- [ ] 1. Show the bug on the unfixed code
  - Run `lich-cli check` on the unfixed package and confirm the Current Behavior inputs fail.
  - _Requirements: 1.1_

- [ ] 2. Confirm the souls pass on the unfixed code
  - Run `lich-cli check` on the unfixed package and confirm every recorded call matches.
  - _Requirements: 3.1, 3.2, 3.3_

- [ ] 3. Fix the package
  - [ ] 3.1 Make the smallest change inside `revivals/url-regex/` that gives the Expected Behavior
    - _Requirements: 2.1_
  - [ ] 3.2 Re-run step 1 with `lich-cli check` and confirm the bug is gone
  - [ ] 3.3 Re-run step 2 with `lich-cli check` and confirm every recorded call still matches

- [ ] 4. Checkpoint: `lich-cli check` passes with zero failures

## Notes
- Do not edit the souls, the recorded fixtures or the check.
- The change stays inside `revivals/url-regex/`.
