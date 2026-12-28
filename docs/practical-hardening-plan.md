# CBC Journal Practical Hardening Plan

Last updated: 2026-12-28

This plan is intentionally sized for a home-hosted journal service with fewer
than 100 expected users. The goal is to protect private journal data and keep
operations recoverable without introducing enterprise infrastructure.

## Current status and priority

The phases below remain the small-service plan, not a claim that every release
gate is complete. HTTP safeguards, ownership/validation tests, session lifecycle,
account deletion, atomic journal writes, create-retry idempotency, and sync/draft
protection have been implemented in bounded slices. The latest activity-day and
derived-streak changes are on `dev`; deployment and device acceptance are separate.
See [the roadmap](./next-phase-roadmap.md) for dated checkpoints and verification.

2027 extraction, the guarded importer, and the real isolated MongoDB rehearsal
are complete through backend `f64cb15`. All 87 backend tests passed on
2026-12-28 (67 existing plus 20 focused offline importer checks). The rehearsal
inserted 365 rows first and made zero changes on rerun, preserving IDs,
timestamps, synthetic completion references and stored historical bests.

The next priority is a fresh verified production backup/isolated restore and
reviewed production dry run before separate production-write approval.
Production still had zero 2027 rows at rehearsal verification. Mobile 2027
availability and quarterly UI are not implemented. Full phone/emulator
acceptance and Windows Update restart testing remain explicitly deferred.
Use the [current handoff](./next-session-prompt.md) and
[import plan/evidence](./2027-reading-plan-import.md); do not restart the
completed inventory/rehearsal or treat these tests as production activation.

## Constraints

- Keep MongoDB and Express off router-forwarded ports.
- Keep the manual passphrase-encrypted MEGA workflow unchanged.
- Preserve the Android package `com.anonymous.Journal`.
- Do not add Redis, containers, centralized logging, automated secret rotation,
  or a custom OAuth/RBAC platform unless scale or product requirements change.
- Keep web, iOS, and notification expansion behind the security and privacy
  gates in the roadmap.

## Phase 0: Restore availability

Historical outcome: backend recovery and an ordinary Windows restart drill
passed. Site24x7 `/ready` monitoring was configured, with a user-confirmed down
email during an internet outage. Current live health, subscription limits, and
recovery-email delivery were not rechecked on 2026-12-22.

1. Diagnose why the backend process and runner stopped while MongoDB and
   Cloudflared remained running.
2. Restore the backend through the documented task only after its action,
   principal, working directory, and last result are verified.
3. Verify local `/health`, local `/ready`, public `/health`, authentication, and
   one phone synchronization.
4. Add a simple external uptime check and alert path.

Do not mix recovery with dependency or database-authentication changes.

## Phase 1: Small HTTP safety slice

Status: implemented and committed. The latest selected production release is
older than backend `dev`; use the roadmap/deployment records to identify which
candidate is running rather than treating all source changes as deployed.

- Return JSON for unknown routes and malformed, oversized, and unexpected
  errors without exposing stack traces or filesystem paths.
- Apply an explicit 100 KB JSON request limit, matching the prior Express
  default rather than increasing accepted payload size.
- Apply `Cache-Control: no-store` to private, authentication, and health
  responses.
- Keep `/` for compatibility, add `/health` for liveness, and add a rate-limited
  `/ready` MongoDB ping.
- Validate required startup configuration without logging values.
- Handle SIGINT/SIGTERM with bounded HTTP and MongoDB shutdown.
- Cover the boundary with focused tests that use no live Firebase or MongoDB.

Exit check: automated tests pass, syntax and diff checks pass, and the local and
public smoke checks pass after an authorized restart.

## Phase 2: Host and credential boundary

Runtime releases and protected configuration now live outside the OneDrive
checkout under `C:\ProgramData\CBCJournal`. The backend task still uses `SYSTEM`;
the least-privilege service identity remains open. Original credential cleanup,
ACLs, and rotation are not considered verified by this documentation update.

1. Copy the deployed application to a non-OneDrive directory.
2. Run it as a non-administrator identity instead of executing editable project
   files as `SYSTEM`.
3. Store `.env` and Firebase Admin credentials outside OneDrive with restricted
   ACLs.
4. Update the startup task, test rollback, then rotate the JWT secret and
   Firebase Admin key once.

No secrets-management platform or automated rotation service is required.

## Phase 3: Focused validation and authorization tests

Status: route validation, ownership checks, session lifecycle, and deletion
coverage have been added. Tests use mocked external services and do not replace
the remaining end-to-end device acceptance or a live MongoDB privilege audit.

Add small schemas for authentication exchange, journal create/update, streak
writes, object IDs, and reading-plan completion. Add integration tests proving
that one user cannot read or mutate another user's data, including version
history, deletion, restoration, and reading completion.

## Phase 4: Data correctness

Status: atomic journal updates/history restores, owner-scoped retry idempotency,
and journal-derived streaks are implemented. The latest candidate preserves the
historical longest streak and treats opening/prefilling an entry as read-only.
Verification for that sync slice (2026-12-15): 79 mobile tests, 67 mocked backend tests,
six independent checks, and Android bundle export passed. Full latest-candidate
device acceptance is deferred; see [the investigation](./streak-sync-investigation.md).

Make journal version checks atomic, handle concurrent duplicate `clientId`
creates idempotently, and replace last-write-wins streak updates with a
versioned or server-derived design. Test interruptions and multiple devices.

## Phase 5: Conservative maintenance

1. Apply compatible Mongoose, Morgan, and transitive security patches.
2. Test Firebase Admin upgrades separately; do not force a major upgrade.
3. Keep Expo dependencies aligned with the installed Expo SDK and plan SDK
   upgrades independently.
4. Enable MongoDB authentication with one application identity and an
   appropriate backup identity while retaining localhost-only binding.

## Phase 6: Privacy release gate

Account deletion and retry-safe cleanup have been implemented; see
[account-deletion.md](./account-deletion.md) for scope and remaining cleanup.
Historical orphan cleanup is a separate production operation. Export, public
policy/retention commitments, ownership, youth review, and store disclosures
remain release gates.

Before public release, implement account export/deletion across Firebase,
users, journals, versions, completions, logs, and documented backup retention.
Complete the privacy notice, terms, youth/privacy review, and store disclosures
from actual behavior.
