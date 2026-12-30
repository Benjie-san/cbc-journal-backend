# CBC Journal Next-Phase Roadmap

Last updated: 2026-12-30

The database recovery, self-hosted backend, Cloudflare Tunnel, Google Play closed-testing release, login, and synchronization milestone is complete. The next phase should prioritize data safety and correctness before adding more clients and features.

## Current milestone status

These are recorded operational milestones. This documentation update did not
rerun live service, monitoring, backup, or device checks.

- The backend is self-hosted on the Windows PC and published through the permanent Cloudflare Tunnel at `https://api.cbcjournal.cc`.
- MongoDB daily local backups are scheduled and tested.
- The passphrase-encrypted MEGA archive was downloaded, checksum-verified, decrypted, and restored into an isolated database. All 1,853 documents, collection digests, and indexes matched; the temporary restore data was removed afterward.
- Windows restart recovery, Android closed testing, Google sign-in, offline CRUD, synchronization, and the streak-hydration correction have been smoke-tested successfully.
- **CBC Journal Web** (`Benjie-san/cbc-journal-web`) is deployed live on Cloudflare Pages at `https://app.cbcjournal.cc`, backend `CORS_ORIGIN=https://app.cbcjournal.cc` is active and verified, and Web Push daily devotion reminders are live and verified end-to-end.
- The Android package remains `com.anonymous.Journal`; iOS is deferred until CBC has Apple Developer access and Mac-based testing.

Backend/security and synchronization work has since been implemented in reviewed
slices. Source completion, production deployment, and device acceptance are
separate milestones; the security/privacy release gates below are not waived.

## Current handoff - 2026-12-30

The 2027 reading plan import, Play Store Open Testing `v1.1.0` (`versionCode 12`),
UI Overhaul & Modularization Phases 1–4, backend dynamic content endpoints,
private local daily reminders, the **ESV Bible proxy & auto-open reader**,
**CBC Journal Web (Phases 0–7)**, and **Web Push daily devotion reminders**
are now implemented and live on production.

- **CBC Journal Web** (`journal-web` / `Benjie-san/cbc-journal-web`) is a standalone React 19 + TypeScript + Tailwind CSS v4 + Vite 6 + Zustand web companion live on Cloudflare Pages at `https://app.cbcjournal.cc` (Firebase Auth, Option A memory-only JWT, 13+ signup consent checkboxes, split-view editor with auto-grow textareas, ESV + static lazy ASV/KJV/Tagalog Bible Reader, version history & `409` conflict resolution, 2024–2027 BRP with vertical column ordering, Trash, Profile/account deletion, remote Tutorial/About, Feedback, strict CSP `_headers`, and Web Push daily reminders; `d9a49ab` UI cleanup ready to push).
- **Backend `8c62ea3`** (`dev` & `main`, **110/110** backend tests passed) committed and deployed Web Push (`web-push`, `PushSubscription`, `pushService`, `/push/*`, `accountDeletion` cleanup) and the `about.json` `2026-12-30.2` ESV copyright update. `CORS_ORIGIN=https://app.cbcjournal.cc`, `VAPID_*`, and `PUSH_SCHEDULER_ENABLED=true` are active in production and live-verified.
- **Mobile `v1.1.0`** (`40534cf`, `versionCode 12`) remains live on Play Store Open Testing; mobile `v1.2.0` (`dev` `011796b`) remains pending release verification and real-device QA.
- **Next ecosystem priorities**: **Admin Control Panel** (separate website) and **DevOps setups**, with additional ecosystem items to be added later.

Start with the updated
[next-session prompt](./next-session-prompt.md) and
[mobile-sync-draft-safety.md](../../journal/docs/mobile-sync-draft-safety.md).

| Work | Recorded status |
| --- | --- |
| Daily readings & themes | `data/2027.json` (365 dates, 52 Sunday markers) + 12 monthly themes |
| Production 2027 import | Completed 2026-12-28 (`1,461` total: `2024:366`, `2025:365`, `2026:365`, `2027:365`) |
| Fresh backup & restore verify | Passed 2026-12-28 (2,023 docs verified; temp verify DB dropped under auth) |
| Backend `planDayKey` & `passageRef` | `d62f8f8` on `dev` & `main` (`c443a4c`, `ee4431a`; **95/95** backend tests passed) |
| Backend content endpoints & 2027 pages | `d087aa6`, `52b9ff2` (`/content/config`, `/content/pages/{about,tutorial}`) |
| Backend ESV proxy (`GET /bible/esv`) | `ac1c9e1` on `dev` & `main` (**106/106** tests passed; LRU cache ≤ 250 verses, safe `429`/`503` mapping) |
| Backend live production deploy (ESV baseline) | **`20261230-021438-ac1c9e1cf84a`** (2026-12-30; `ESV_API_KEY` provisioned in `C:\ProgramData\CBCJournal\config\backend.env`; `/bible/esv` returned `401 Missing token` unauthenticated and fetched live ESV passages in app smoke test) |
| Backend Web Push & About ESV attribution | `8c62ea3` on `dev` & `main` (**110/110** backend tests passed; `web-push`, `PushSubscription`, `pushService`, `/push/*`, `accountDeletion` cleanup, `about.json` `2026-12-30.2`; deployed live with `VAPID_*` & `PUSH_SCHEDULER_ENABLED=true`; test notification & scheduled delivery verified) |
| Backend `CORS_ORIGIN` lockdown | `CORS_ORIGIN=https://app.cbcjournal.cc` configured in production `backend.env`, `Journal Backend` restarted, and verified (`Access-Control-Allow-Origin: https://app.cbcjournal.cc`) |
| CBC Journal Web (Phases 0–7) | `journal-web` (`Benjie-san/cbc-journal-web`, `main` `d9a49ab`; live at `https://app.cbcjournal.cc` on Cloudflare Pages via `23a6feb`, with `d9a49ab` UI cleanup 1 commit ahead of `origin/main`) |
| Play Store `v1.1.0` (`12`) | Published 2026-12-29 (Open testing, mobile `main` `40534cf`); verified on real phone |
| UI Overhaul Phases 1–4 (`v1.2.0`) | Mobile `dev`: `9ebd73e` (Phase 1), `c403cb4` (Phase 2), `eb26ae5` (Phase 3), `a6d3d4c` (Phase 4), `e7b1dbe` (dark mode polish) |
| Dynamic content & offline fallback | Mobile `dev`: `9165479`, `40e3353`, `af94bca` |
| Private local daily reminders | Mobile `dev`: `011796b` (`tests/reminderStore.test.cjs`, `expo-notifications`) |
| Mobile ESV reader, auto-open & About credit | Pending on mobile `dev` (**105/105** tests recorded prior to release QA; verify working tree before `v1.2.0` promotion) |
| Quarterly UI / Windows Update tests | Explicitly deferred |

The test database `journal_brp_test_2027` remains populated and untouched;
do not recreate or clear it. The original 19 files in `data/2027 Pages/` and
historical `data/jsonEditor.js` remain user-owned/untracked; do not stage, move,
publish, or hide them.

## Immediate priority: Admin Control Panel, DevOps & pending release housekeeping

1. **Completed (`v1.1.0` live baseline)**:
   - Production 2027 import verified and complete (`1,461` rows in `journal`).
   - Mobile `v1.1.0` (`versionCode 12`, `main` `40534cf`) published to Play Store
     Open Testing and confirmed live on a real phone update (including Sermon
     Notes `passageRef` cloud save).
2. **Completed on `dev` / live backend & web (`2026-12-30`)**:
   - UI Overhaul & Modularization Phases 1–4 + dark mode refinement (`9ebd73e`–`e7b1dbe`).
   - Backend dynamic content endpoints & 2027 About/Tutorial pages (`d087aa6`, `52b9ff2`; mobile `9165479`–`af94bca`).
   - Private local daily reminders on mobile `dev` (`011796b`).
   - Backend ESV proxy `GET /bible/esv` (`ac1c9e1`) deployed live with `ESV_API_KEY` provisioned in production config; live ESV fetch smoke-tested successfully.
   - Backend `8c62ea3` (`dev` & `main`, **110/110** backend tests passed) committed and deployed Web Push (`web-push`, `PushSubscription`, `pushService`, `/push/*`, `scripts/generateVapidKeys.js`, `accountDeletion` cleanup) and `about.json` `2026-12-30.2` ESV copyright credit.
   - **CBC Journal Web (Phases 0–7)** built and deployed live to Cloudflare Pages at `https://app.cbcjournal.cc` (`Benjie-san/cbc-journal-web`, `23a6feb` live; `d9a49ab` UI cleanup 1 commit ahead of `origin/main`).
   - Production `CORS_ORIGIN=https://app.cbcjournal.cc`, `VAPID_*`, and `PUSH_SCHEDULER_ENABLED=true` configured, restarted, and live-verified (Web Push test notification + scheduled time delivery confirmed working).
3. **Next ecosystem priorities**:
   - **Admin Control Panel (separate website)** — brainstorm, phase, and smoke-test a dedicated admin web application (see Priority 6).
   - **DevOps setups** — CI/CD pipelines, automated checks, deployment/rollback hardening, monitoring, and backup verification across the ecosystem (see Priority 7).
   - **Additional ecosystem features** — placeholder noted; more items will be scoped and added later (for now, focus is on Admin Control Panel and DevOps).
4. **Pending housekeeping**:
   - Push `journal-web` commit `d9a49ab` (`git push origin main`) to publish the UI cleanup (removed `API Connected` pill and endpoint URL footer).
   - Complete mobile `v1.2.0` release checks (`npm test`, `npm run lint`, `npx tsc --noEmit`, `npx expo export --platform android`, and `npx --yes npm@10 ci --include=dev --dry-run`) and real-device QA pass (ESV/ASV offline & error fallback, About ESV copyright & link, daily reminders delivery/timezone handling, dark/light contrast) before promoting mobile `dev` → `main` / Play Store `v1.2.0`.
   - Security hygiene: consider rotating `ESV_API_KEY` on `api.esv.org` (since it was shared in chat during setup) and updating `C:\ProgramData\CBCJournal\config\backend.env` + local `.env`.
5. Separate/deferred: quarterly UI, Windows Update restart testing, push, and
   branch promotion.

## Confirmed product direction

- Distribution: publicly available in the Philippines initially, with fewer than 100 users expected. Other countries may be added later after a policy and operational review.
- Ownership: City Bible Church should probably own the production system; this still needs a formal decision and account-transfer plan.
- Web: an authenticated journal web app, not a replacement for the existing public church website.
- Notifications: both private daily reminders and church announcements.
- Audience: primarily youth, with a minimum registration age of 13.
- iOS: deferred for now because there is no Mac or Apple Developer account.

The small initial audience makes the current architecture reasonable for testing and an early staged release, but it does not remove the need for monitoring, backups, privacy protections, or capacity limits.

## Priority 0: Stabilize the current system

These are release blockers because journal data is sensitive and the backend currently depends on one Windows PC.

1. Completed 2026-09-17: run the controlled Windows restart test. MongoDB, Cloudflared, and the backend recovered automatically; local/public health checks and phone synchronization passed after the expected temporary outage. See [self-hosting-setup.md](./self-hosting-setup.md).
2. Completed 2026-09-17: verify a fresh backup by restoring it into an isolated temporary database and comparing counts, IDs, canonical BSON digests, and indexes. See [backup-recovery.md](./backup-recovery.md).
3. Completed 2026-09-17: installed `age` 1.3.1, uploaded a passphrase-encrypted archive and checksum to MEGA, verified the checksum after download, decrypted it, restored it into an isolated database, and matched all collection digests and indexes. The passphrase remains outside MEGA and the host. The OneDrive public-key automation is deferred. See [backup-recovery.md](./backup-recovery.md).
4. External monitoring was configured in Site24x7 for `/ready`; the user received a down alert during an internet outage and confirmed Down/Trouble/Up email selections. Current subscription and live alert delivery were not reverified on 2026-12-22.
5. Keep Windows sleep/power behavior under review. The ordinary restart recovery drill passed; the Windows Update-specific restart test is on hold at the user's request. Do not treat an always-on PC as proof of update recovery.
6. The hydration defect passed its earlier device test. The journal-derived multi-device streak design is now implemented on `dev`, with automated coverage; production activation and full device acceptance remain pending. See [streak-sync-investigation.md](./streak-sync-investigation.md).
7. Automated sync coverage now includes idempotency, duplicate prevention, delayed responses, conflicts, deletions/restores, and snapshot reconciliation. Combined phone/emulator acceptance remains deferred while 2027 data preparation is prioritized.

Exit gate: restart recovery is proven, a backup can be restored, monitoring works, and synchronization no longer changes correct user data.

## Priority 1: Backend and security hardening

1. Document the data model, trust boundaries, sensitive fields, and likely threats.
2. Audit authentication and per-user authorization on every protected route.
3. Add consistent schema validation, request-size limits, safe error responses, and rate limits.
4. Restrict CORS to the approved web origins once the web client exists.
5. Review backend JWT lifetime, storage, logout/revocation behavior, and secret rotation.
6. Replace broad credentials with least-privilege access where supported. Protect Firebase, Cloudflare, environment, and database credentials with strict file permissions.
7. Enable MongoDB authentication while retaining localhost-only binding.
8. Redact tokens and journal content from logs; add structured operational logging and useful metrics.
9. Audit dependencies and upgrades carefully, without using forced upgrades blindly.
10. Add automated API, authorization, synchronization, and database migration tests.
11. Add graceful shutdown, readiness checks, and a documented recovery/incident procedure.
12. Implement account export and deletion services needed by the clients and store policies.

Exit gate: security review findings are resolved or accepted explicitly, critical routes have automated tests, and account lifecycle operations work end to end.

## Priority 2: Privacy, policy, and ownership foundations

This work belongs before a broad launch rather than near the end.

1. Publish a Privacy Policy, Terms of Use, support contact, and account-deletion request page on `cbcjournal.cc`.
2. Add in-app account deletion, and define what happens to journals, backups, logs, and Firebase identities.
3. Define data retention, export, backup retention, and deletion timelines.
4. Complete Google Play Data safety declarations from the actual implementation, not assumptions.
5. Configure the initial store availability for the Philippines and a minimum registration age of 13. Users aged 13-17 are still minors, so child/youth privacy and platform requirements remain in scope.
6. Formally assign the production system to either the developer or City Bible Church. The current preference is CBC ownership. If approved, migrate or share control of the developer, Firebase, Cloudflare, domain, Apple, and recovery accounts and give at least two trusted administrators secure recovery access.
7. Record an incident-response and user-contact procedure.
8. Because the intended audience includes users aged 13-17, create age-appropriate privacy information and review every SDK, authentication method, analytics tool, and notification workflow for child-audience restrictions. Add a neutral date-of-birth or age screen if required by the final SDK and policy design; do not encourage users to misstate their age.
9. Define how consent and guardian involvement will work for minor users, with Philippine privacy/legal review before public production release.

### Signup and privacy experience

Before account creation, the app and web client will:

1. Show a short, age-appropriate summary explaining that CBC Journal stores account details, journal entries, reading progress, and synchronization data on CBC-operated systems and protected backups.
2. Link to the complete Privacy Notice and Terms of Use.
3. Require separate unchecked confirmations that the user is at least 13 and agrees to the Terms while acknowledging the Privacy Notice.
4. Treat Google or email sign-in only as authentication, not as privacy consent.
5. Keep optional consent separate from core-service acceptance. Daily reminders and CBC announcements will have independent controls and contextual permission requests.
6. Keep the Privacy Notice and Terms accessible later from Settings.
7. Record the accepted Privacy Notice and Terms versions, timestamp, user ID, and acceptance method in the backend.
8. Never pre-check acceptance, infer it from navigation, or use a single blanket statement to authorize unrelated processing.

The exact guardian-consent design for users aged 13-17 remains subject to CBC policy and Philippine privacy/legal review.

Cloudflare manages the TLS certificate for the public hostname. Google Play and Apple manage app-signing certificates through their respective release systems. There is normally no separate generic certificate document to publish.

Exit gate: policies match real data handling, account deletion works, store declarations are accurate, and ownership/recovery responsibilities are clear.

## Priority 3: Android reliability and UI/UX

1. Fix correctness and reliability issues before visual polish, starting with streak reconciliation and misleading generic login errors.
2. Review navigation, empty/loading/error/offline states, typography, touch targets, dark mode, and accessibility.
3. Test fresh install, upgrade, sign-in methods, session restoration, offline use, reconnection, background/foreground transitions, and multiple Android versions.
4. Add privacy-conscious crash reporting and release health monitoring.
5. Use closed testing for regression testing, then a staged production rollout with a rollback plan.

Keep the existing Android package name `com.anonymous.Journal` for upgrade continuity. A more polished identifier can be used for a new iOS bundle ID, but changing the published Android ID would create a different Play app.

Exit gate: the closed-test build is stable, accessible, sync-correct, and has acceptable crash-free usage.

## Priority 4: Web application (Shipped & live)

CBC Journal Web (`Benjie-san/cbc-journal-web`, `journal-web`) is implemented as a
standalone authenticated web companion and deployed live on **Cloudflare Pages**
at **`https://app.cbcjournal.cc`**. The existing church website remains the
public church site.

1. **Completed architecture**: Standalone React 19 + TypeScript + Tailwind CSS v4 + Vite 6 + Zustand + React Router v7 application (replacing the earlier static Expo web plan) for responsive desktop/mobile UX, split-view journal editor with auto-grow textareas, and code-split lazy routes.
2. **Completed authentication & privacy**: Firebase Web Auth (Email/Password + Google Sign-In) with Option A memory-only backend JWT and silent re-exchange on reload, two separate unchecked signup consent checkboxes (13+ age confirmation + Terms/Privacy Policy) with RA 10173 notice, and **no Firebase Analytics** (`getAnalytics`) tracking.
3. **Completed security hardening**: Backend `CORS_ORIGIN=https://app.cbcjournal.cc` locked down and verified, Cloudflare Pages `public/_headers` with strict CSP and `COOP: same-origin-allow-popups`, externalized `public/theme-init.js`, and no `'unsafe-inline'` script allowance.
4. **Completed features (Phases 0–7)**: Home/filters/search/Manila streaks, split-view Editor with `clientId` idempotency, serialized debounced autosave, `localStorage` draft recovery, `409` conflict modal & Version History, ESV proxy reader (auto fallback to ASV) + static lazy ASV/KJV/Tagalog JSONs, 2024–2027 BRP with vertical column layout, Trash, Profile/account deletion, remote Tutorial/About, Feedback, and Web Push daily devotion reminders (`23a6feb` live; `d9a49ab` UI cleanup ready to push).
5. **Remaining exit-gate polish**: Full cross-browser and screen-reader/accessibility audit across desktop and mobile viewports.

Exit gate: the web threat model is reviewed, authentication and account deletion work, and the site passes accessibility and cross-browser checks.

## Priority 5: Notifications

1. **Implemented on mobile `dev`** (`011796b`, `tests/reminderStore.test.cjs`; real-device QA pending): private daily reminders as local on-device notifications so they continue during backend outages.
2. **Upcoming (connects to Admin Control Panel — Priority 6)**: implement church announcements as remote push notifications, with authorization restricted to approved CBC administrators.
3. For native apps, evaluate Expo Push Notifications as the initial abstraction over FCM and APNs.
4. Store device tokens separately from user accounts, and support token rotation, invalid-token cleanup, delivery receipts, preferences, time zones, and quiet hours.
5. Ask permission in context and make every nonessential notification opt-in and configurable.
6. **Implemented and live (Web Push private daily reminders)**: backend `8c62ea3` (`web-push`, `PushSubscription`, `pushService`, `/push/*`, `accountDeletion` cleanup; **110/110** backend tests passed) + web `23a6feb` (`public/sw.js`, `RemindersPage`). VAPID keys and `PUSH_SCHEDULER_ENABLED=true` are provisioned in production `backend.env`; privacy-safe static payloads (never exposing journal text), `404`/`410` stale subscription cleanup, logout unsubscribe, live test notification, and scheduled time delivery are all verified on `https://app.cbcjournal.cc`.

A custom domain is not required for Android or iOS push notifications. HTTPS is required for normal production web-push service workers, and the existing domain satisfies that foundation.

Exit gate: notification consent, preferences, delivery, invalid-token cleanup, and opt-out behavior are tested without exposing private journal content.

## Priority 6: Admin Control Panel (separate web application — Next ecosystem phase)

Build a dedicated, standalone authenticated admin website (separate repository and
subdomain, e.g. `admin.cbcjournal.cc` on Cloudflare Pages), isolated from
`app.cbcjournal.cc`. Exact scope will be brainstormed and delivered phase by
phase with smoke testing at each step.

- **Access & security boundaries**: Strict backend RBAC (`role === "admin"`) with fail-closed middleware, audit logging for every admin mutation, optional Cloudflare Access / Zero Trust protection in front of the admin site, and a multi-origin `CORS_ORIGIN` allowlist supporting both `app.cbcjournal.cc` and the admin origin.
- **Privacy invariant**: Admin tooling and endpoints must **never** view, query, export, or expose users' private journal entry contents. No Firebase Analytics tracking.
- **Initial planned capabilities** (additional items will be added later):
  1. Dynamic content management (`appConfig`, `about`, `tutorial` editing, versioning, and rollback).
  2. Yearly Bible Reading Plan upload, validation, dry-run preview, and publishing (2028+).
  3. Church announcements & remote push broadcasting (connecting to Priority 5) with delivery/audit history.
  4. Privacy-safe operational & user oversight (aggregate stats, admin role management, feedback triage — no private journal text).
  5. Read-only system health dashboard (`/ready`, push scheduler status, operational health).

Exit gate: admin RBAC and audit logging are verified by automated tests, private journal content is strictly unreachable from admin routes, and every admin workflow passes smoke testing on the isolated admin origin.

## Priority 7: DevOps and operational automation (Next ecosystem phase)

Standardize CI/CD, automation, observability, and operational safety across the
ecosystem (`journal-backend`, `journal-web`, `journal`, and the upcoming
`journal-admin`). Additional DevOps items will be added later as needed.

1. **CI pipelines (GitHub Actions)**: Automated tests, typechecks, builds, lint, and npm 10 lockfile validation on pushes and PRs across repositories.
2. **Safer deployment & release automation**: Pre-deploy verification checks, repeatable versioned backend release & rollback flow, Cloudflare Pages preview/production workflows, and standardized EAS mobile release checklists.
3. **Environment & secret management hygiene**: `.env.example` parity checks, multi-origin `CORS_ORIGIN` configuration support, and documented rotation runbooks for `ESV_API_KEY`, `VAPID_*`, `JWT_SECRET`, Firebase, and MongoDB credentials.
4. **Observability, alerting & backup cadence**: Re-verify external `/ready` uptime alerts (Site24x7), Windows host log rotation/retention, scheduled backup & isolated restore verification drills, and careful dependency security auditing.
5. **Hosting portability prep**: Optional containerization (Docker/Compose) or infrastructure templates so migrating off the home PC remains straightforward if traffic or reliability needs grow.

Exit gate: automated CI checks gate changes across active repos, deployment and rollback steps are repeatable and tested, secret rotation and backup verification cadences are documented, and uptime alerting is reverified.

## Priority 8: iOS application

This phase is intentionally deferred until CBC has an Apple Developer account and a path to Mac-based testing. Android and web work can proceed independently.

1. Use an iOS `.ipa`/App Store build, not an APK.
2. Create an Apple bundle identifier, Firebase iOS app, and `GoogleService-Info.plist`.
3. Audit platform-specific UI, permissions, authentication, secure storage, notifications, and privacy declarations.
4. Plan for Apple's login-service rules because the app offers Google sign-in.
5. Use EAS Build for cloud builds. An iOS Simulator build still needs a Mac with Xcode to run; use TestFlight on real iPhones for broader testing.
6. Enroll in the Apple Developer Program or determine whether the church qualifies for a nonprofit fee waiver.

Exit gate: real-device TestFlight testing, Apple review requirements, authentication, deletion, sync, and notifications all pass.

## Priority 9: Launch and ongoing operations

Android may launch before iOS; simultaneous release is not required unless it is a product decision.

Before production:

- Meet every earlier exit gate.
- Freeze and verify the release candidate.
- Verify store listings, screenshots, privacy URLs, support contact, and reviewer access/instructions.
- Complete a final backup and restore check.
- Load-test realistic traffic and define capacity limits for the home PC and internet connection.
- Use a staged rollout, monitor errors and sync behavior, and keep a rollback path.
- Establish an update cadence, support workflow, incident owner, and future migration trigger for managed hosting.

## Remaining decisions

1. Will CBC formally own the production accounts and data, and which two people will hold administrative and recovery access?
2. What consent or guardian process will CBC use for registered users aged 13-17?
3. Who may send church announcements, and will they be global or targetable to specific groups?
4. When iOS becomes a priority, will CBC pursue an Apple nonprofit fee waiver and acquire access to a Mac for simulator and release testing?
5. What subdomain and extra protection layer (e.g., `admin.cbcjournal.cc` + optional Cloudflare Access / Zero Trust) will front the separate Admin Control Panel, and which features ship in Phase 1?
6. Which DevOps workflows (CI checks, release/deploy automation, alerting, backup cadence, or portability prep) should be prioritized first across the repos?

## Next-session handoff

Start with [next-session-prompt.md](./next-session-prompt.md) to brainstorm and
scope the **Admin Control Panel** (separate web app) and **DevOps setups**,
alongside pending housekeeping (`journal-web` `d9a49ab` push and mobile `v1.2.0`
release verification/QA when ready). Do not repeat the 2027 import, recreate
the populated test DB, push, or resume deferred quarterly/Windows Update work
automatically.
