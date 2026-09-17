# Authentication and ownership audit

Date: 2026-09-18

## Scope and result

All current API route groups were inspected. `/me`, `/journals`,
`/reading-plan`, and `/auth/revoke` require a backend JWT. Journal item queries
include the authenticated `userId`; version history and version restoration are
reached only through an owned journal; reading completion verifies that the
linked journal belongs to the authenticated user.

No direct cross-user access path was found in this slice. Regression tests now
cover missing, malformed, expired, and token-version-revoked JWTs; ownership
filters on journal read/update/delete/restore/history operations; reading-plan
journal ownership; and rejection of a client-supplied user ID on streak writes.
The tests replace model calls in memory and do not connect to production
MongoDB or Firebase.

## Findings

### Resolved with a documented legacy cleanup: account deletion

The authenticated account-deletion route now removes current journals,
versions, reading completions, Firebase identity, and MongoDB user in a
retry-safe order. See [account-deletion.md](./account-deletion.md). Historical
orphan version snapshots require a separately approved production cleanup.

### Resolved: request schemas were mostly implicit

Most route bodies are accepted directly and rely on Mongoose casting. This can
produce inconsistent status codes and permits unexpected shapes or values.
Dependency-free validation now rejects malformed authentication, journal,
streak, reading-completion, version, year/month, and MongoDB identifier inputs
with safe `400` responses before resource queries. Mobile sync payload shapes
remain supported.

### Low: JWT policy remains intentionally simple

Backend JWTs expire after seven days and token-version revocation is checked on
every protected request. There is no backend refresh-token flow, issuer or
audience restriction, or key identifier for overlapping secret rotation. This
is acceptable for the current small deployment if the mobile app can re-run
Firebase authentication after expiry, but rotation and session-lifetime policy
should be documented before expanding platforms.

### Low: unused Firebase bearer middleware remains

`src/middleware/auth.js` is not mounted by the current application. Keeping two
authentication middleware implementations increases review surface. Remove it
after confirming no external script imports it.

## Recommended order

1. Review and explicitly approve the historical orphan-version cleanup.
2. Document JWT expiry, reauthentication, logout/revocation, and secret
   rotation behavior.
3. Remove the unused Firebase middleware.
