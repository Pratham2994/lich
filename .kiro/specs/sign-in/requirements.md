# Requirements Document

## Introduction

Sign-in with GitHub for the web app, built as backend routes only. A user signs in through the GitHub App's user authorisation flow, the server keeps the user token in an encrypted cookie, and the app lists the repositories the user has installed the GitHub App on. A webhook route checks GitHub's signature and stores nothing. There is no page and no change to the front end. Sign-in works only on the address set by PUBLIC_BASE_URL. Read-only install is left to F5.

## Glossary

- **Auth_API**: the routes under /api/auth (login, callback, me, logout).
- **Repos_API**: the route GET /api/repos.
- **Webhook_API**: the route POST /api/webhooks/github.
- **Session_Cookie**: the cookie `__Host-lich_session`, encrypted with AES-256-GCM, holding the user token, its expiry, the refresh token, the login and the avatar URL.
- **State_Cookie**: the cookie `__Host-lich_state`, holding the random state value for one sign-in attempt.
- **Cookie_Key**: the key made by HKDF-SHA256 from COOKIE_SECRET with a fixed label.
- **GitHub_Client**: the shared helper that calls the GitHub REST API.
- **App_Auth**: the shared helper that makes the GitHub App JWT and installation tokens.
- **Env_Reader**: the shared helper that reads environment variables.
- **Error_Body**: the JSON body `{ error, nextStep }`.
- **Base_Origin**: the origin of PUBLIC_BASE_URL.
- **Route_Factory**: a function `createX({ fetch, now, env })` that builds one route.

## Requirements

### Requirement 1: Routes, configuration and errors

**User Story:** As the maintainer, I want every route built the same way with checked configuration, so that routes can be tested end to end against a fake GitHub.

#### Acceptance Criteria

1. THE Auth_API, Repos_API and Webhook_API SHALL each export a Route_Factory, with the default export built from the real fetch, clock and environment.
2. THE Env_Reader SHALL read GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET, COOKIE_SECRET and PUBLIC_BASE_URL on each request.
3. IF a required variable is missing, THEN THE Env_Reader SHALL throw an error naming the variable without its value, and the route SHALL answer 500 with a generic Error_Body.
4. IF COOKIE_SECRET is shorter than 32 characters, THEN THE Env_Reader SHALL treat the configuration as invalid.
5. IF PUBLIC_BASE_URL is not an https origin with no path, THEN THE Env_Reader SHALL treat the configuration as invalid, except that http is accepted for localhost.
6. IF a request uses a method the route does not serve, THEN THE route SHALL answer 405 with an Allow header listing the served method.
7. THE routes SHALL redirect only to fixed paths and SHALL ignore any redirect target supplied in the request.
8. THE routes SHALL keep tokens and secrets out of URLs, logs and response bodies.
9. THE project SHALL include an example environment file at apps/web/.env.example listing the variable names without values.
10. THE routes SHALL use node:crypto for all cryptography and add no new dependencies.

### Requirement 2: Login and callback

**User Story:** As a user, I want to sign in with GitHub, so that the app can act with my GitHub identity.

#### Acceptance Criteria

1. WHEN GET /api/auth/login is received, THE Auth_API SHALL set a State_Cookie with a random state, a Max-Age of 600 seconds and the flags HttpOnly, Secure, SameSite=Lax and Path=/, and redirect to the GitHub authorise address with client_id set to GITHUB_CLIENT_ID, redirect_uri set to PUBLIC_BASE_URL followed by /api/auth/callback, and state set to that state.
2. WHEN GET /api/auth/callback is received with a code and a state equal to the State_Cookie value, THE Auth_API SHALL exchange the code by POST to https://github.com/login/oauth/access_token with Accept: application/json.
3. WHEN the code exchange succeeds, THE Auth_API SHALL read the user's login and avatar URL from GitHub, set the Session_Cookie, clear the State_Cookie and redirect to /repos.
4. IF the callback has a missing or mismatched state, a missing code or a GitHub error parameter, THEN THE Auth_API SHALL answer 400 with an Error_Body, set no Session_Cookie and clear the State_Cookie.
5. IF the code exchange or the user lookup fails, THEN THE Auth_API SHALL answer 502 with an Error_Body, set no Session_Cookie and clear the State_Cookie.

### Requirement 3: Session cookie and refresh

**User Story:** As a user, I want to stay signed in safely, so that I do not sign in on every visit.

#### Acceptance Criteria

1. THE Session_Cookie SHALL be encrypted and authenticated with AES-256-GCM under the Cookie_Key and carry the flags HttpOnly, Secure, SameSite=Lax and Path=/.
2. WHEN GitHub returns refresh_token_expires_in, THE Auth_API SHALL set the Session_Cookie Max-Age to that value.
3. IF the Session_Cookie is missing, cannot be decrypted or fails authentication, THEN THE route SHALL treat the request as signed out.
4. WHEN a signed-in request arrives within 60 seconds of the user token's expiry, THE route SHALL refresh the token with the refresh token at most once in that request and set a new Session_Cookie.
5. IF the refresh fails, THEN THE route SHALL clear the Session_Cookie and answer 401 with an Error_Body whose next step tells the user to sign in again.
6. WHERE GitHub returns no expires_in or no refresh token, THE Session_Cookie SHALL hold no expiry and THE route SHALL skip refresh.

### Requirement 4: Current user and logout

**User Story:** As a user, I want to see who is signed in and to sign out, so that I control my session.

#### Acceptance Criteria

1. WHILE a valid Session_Cookie is present, THE Auth_API SHALL answer GET /api/auth/me with 200 and JSON holding the login and avatar URL, without calling GitHub.
2. IF GET /api/auth/me has no valid Session_Cookie, THEN THE Auth_API SHALL answer 401 with an Error_Body.
3. WHEN POST /api/auth/logout is received with an Origin header exactly equal to Base_Origin, THE Auth_API SHALL clear the Session_Cookie and answer 204.
4. IF POST /api/auth/logout has a missing Origin header or one that differs from Base_Origin, THEN THE Auth_API SHALL answer 403 with an Error_Body and keep the Session_Cookie.

### Requirement 5: Repository list

**User Story:** As a signed-in user, I want to see the repositories where the app is installed, so that I can pick one.

#### Acceptance Criteria

1. WHILE a valid Session_Cookie is present, WHEN GET /api/repos is received, THE Repos_API SHALL list the user's installations with GET /user/installations and each installation's repositories with GET /user/installations/{id}/repositories, using the user token.
2. THE Repos_API SHALL answer 200 with `{ repos, installUrl }`, where each repo has owner, name, fullName, private, defaultBranch and installationId, and installUrl is https://github.com/apps/{GITHUB_APP_SLUG}/installations/new.
3. IF GET /api/repos has no valid Session_Cookie, THEN THE Repos_API SHALL answer 401 with an Error_Body.
4. THE GitHub_Client SHALL send Accept: application/vnd.github+json, an X-GitHub-Api-Version header and a User-Agent header on each call.
5. THE GitHub_Client SHALL request per_page=100 and follow the Link rel=next address only when the address is on https://api.github.com, up to 10 pages.
6. IF a GitHub call fails, THEN THE Repos_API SHALL answer 502 with an Error_Body, except that a 401 from GitHub on the user token SHALL follow Requirement 3.5 (clear the Session_Cookie and answer 401 with a sign-in-again next step).

### Requirement 6: Webhook

**User Story:** As the maintainer, I want GitHub webhooks checked, so that only GitHub can call the webhook route.

#### Acceptance Criteria

1. WHEN POST /api/webhooks/github is received, THE Webhook_API SHALL compute the HMAC SHA-256 of the raw body with GITHUB_WEBHOOK_SECRET and compare the result with X-Hub-Signature-256 in constant time.
2. IF X-Hub-Signature-256 is missing or does not match, THEN THE Webhook_API SHALL answer 401 with an Error_Body.
3. WHEN the signature matches, THE Webhook_API SHALL answer 204 for the events installation, installation_repositories and ping, and answer 204 and ignore any other event.
4. THE Webhook_API SHALL store nothing.

### Requirement 7: GitHub App authentication

**User Story:** As the maintainer, I want the app to authenticate as the GitHub App, so that later features (F4 and F5) can get installation tokens.

#### Acceptance Criteria

1. THE App_Auth SHALL sign a JWT with RS256 from the PKCS#1 key in GITHUB_APP_PRIVATE_KEY, with the issuer set to GITHUB_APP_ID, iat 60 seconds in the past and expiry 10 minutes after iat.
2. THE App_Auth SHALL turn each literal `\n` in GITHUB_APP_PRIVATE_KEY into a newline before reading the key.
3. WHEN an installation token is requested, THE App_Auth SHALL POST to /app/installations/{id}/access_tokens with the JWT and return the token.

### Requirement 8: End-to-end tests

**User Story:** As the maintainer, I want one end-to-end test file, so that the whole flow is checked against a fake GitHub.

#### Acceptance Criteria

1. THE test file apps/web/test/sign-in.test.ts SHALL run the flow login, callback, me, repos, logout and then me answering 401.
2. THE test file SHALL check that a callback with a wrong state answers 400 and sets no Session_Cookie.
3. THE test file SHALL check that an expired user token is refreshed once.
4. THE test file SHALL check that the Webhook_API answers 401 for a bad signature and 204 for a good one.
5. THE test file SHALL check the App_Auth JWT and installation-token call with a PKCS#1 key pair made by the test.
