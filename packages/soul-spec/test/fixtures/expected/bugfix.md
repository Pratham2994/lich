# Bugfix Requirements Document

## Introduction

url-regex@5.0.0 is dead for this reason: advisory. This spec asks for the smallest change that removes the defect below and keeps every recorded call the same. The souls are souls/url-regex.soul.json, with 6 recorded calls.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the package receives the attack input for GHSA-v4rh-8p82-6h5w, also CVE-2020-7661 (Regular Expression Denial of Service in url-regex) THEN the system takes time that grows faster than linear in the input length

### Expected Behavior (Correct)

2.1 WHEN the package receives the attack input for GHSA-v4rh-8p82-6h5w, also CVE-2020-7661 (Regular Expression Denial of Service in url-regex) THEN the system SHALL return within the check's time limit, and nothing else may change

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the project calls urlRegex() (3 recorded calls like this) THEN the system SHALL CONTINUE TO return /(?:(?:(?:[a-z]+:)?\/\/)|www\.)(?:\S+(?::\S*)?@)?(?:localhost|(?:25[0-5]|2[0-4]\d.../gi (325 chars)

3.2 WHEN the project calls .test("https://example.com") on the object returned by urlRegex() (2 recorded calls like this) THEN the system SHALL CONTINUE TO return true

3.3 WHEN the project calls .match("see https://example.com now") on the object returned by urlRegex() (1 recorded call like this) THEN the system SHALL CONTINUE TO return array(1 item)
