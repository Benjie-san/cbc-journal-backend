# Next-session handoff: Admin Control Panel, DevOps & ecosystem next steps

Updated: 2026-12-30. Copy the prompt below into the new conversation.

```text
Continue CBC Journal ecosystem development after shipping CBC Journal Web
(Phases 0-7), backend CORS_ORIGIN lockdown, and live Web Push daily devotion
reminders. Next ecosystem priorities are the Admin Control Panel (a separate
website) and DevOps setups, with additional items to be added later.

Workspace, repos & live URLs:
- Backend: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend
  (GitHub: Benjie-san/cbc-journal-backend; dev & main at 8c62ea3)
- Web: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-web
  (GitHub: Benjie-san/cbc-journal-web; main at d9a49ab, 1 commit ahead of origin/main)
- Mobile: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal
  (GitHub: Benjie-san/cbc-journal-mobile; dev at 011796b, main at 40534cf)
- Live Web App: https://app.cbcjournal.cc (Cloudflare Pages, cbc-journal-web)
- Live Backend API: https://api.cbcjournal.cc (Windows PC + Cloudflare Tunnel)
- Android package: com.anonymous.Journal

Read first:
- Applicable AGENTS.md instructions
- journal-backend/docs/next-phase-roadmap.md
- journal-backend/docs/local-git-workflow.md
- journal-backend/docs/deployment.md
- journal-web/docs/deployment.md
- journal/docs/mobile-sync-draft-safety.md

Verified checkpoints (inspect git status/log first):
- Backend dev & main HEAD: 8c62ea3 (Web Push + VAPID script + about.json
  2026-12-30.2 ESV copyright update; 110/110 backend tests passed).
  - Live production backend has ESV_API_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
    VAPID_SUBJECT, PUSH_SCHEDULER_ENABLED=true, and
    CORS_ORIGIN=https://app.cbcjournal.cc configured and verified.
  - Web Push test notification and scheduled delivery are verified live on
    https://app.cbcjournal.cc/settings/reminders.
- Web main HEAD: d9a49ab (UI cleanup removing "API Connected" pill and endpoint
  URL footer; 1 commit ahead of origin/main). Live deployment on Cloudflare
  Pages runs Phases 0-7 (23a6feb).
- Mobile main: 40534cf (v1.1.0 / versionCode 12, Play Store Open Testing).
- Mobile dev: 011796b (UI Overhaul Phases 1-4, dynamic content, local daily
  reminders; v1.2.0 verification & real-device QA still pending).
- MongoDB journal: 1,461 readingplandays (2024:366, 2025:365, 2026:365, 2027:365).
  journal_brp_test_2027 remains untouched.

Completed since 2026-12-29:
- CBC Journal Web (standalone React 19 + TypeScript + Tailwind CSS v4 + Vite 6 +
  Zustand) Phases 0-7 shipped and live on Cloudflare Pages at https://app.cbcjournal.cc:
  - Firebase Auth (Email/Password + Google), Option A memory-only JWT, 13+ signup
    consent checkboxes + RA 10173 notice (no Firebase Analytics).
  - Home, filters, search, canonical Manila streaks, split-view Editor with
    auto-grow textareas, clientId idempotency, serialized autosave, draft
    recovery, 409 conflict modal, and Version History.
  - ESV API reader (auto fallback to ASV) + static lazy ASV/KJV/Tagalog JSONs.
  - 2024-2027 BRP with vertical column layout, Trash, Profile/account deletion,
    remote Tutorial/About, and Feedback modal.
  - Strict CSP _headers, COOP header, externalized theme-init.js, ErrorBoundary,
    code splitting, and Web Push daily reminders (public/sw.js + RemindersPage).
- Backend Web Push & About ESV attribution (8c62ea3) deployed live; CORS_ORIGIN
  locked down to https://app.cbcjournal.cc and verified.
- Mobile UI Overhaul Phases 1-4 + dark mode polish (9ebd73e-e7b1dbe), dynamic
  content (9165479-af94bca), and private local daily reminders (011796b).

Ordered next steps:
1. Admin Control Panel (separate web application):
   - Brainstorm & clarify scope, subdomain (e.g., admin.cbcjournal.cc), repo,
     backend RBAC (role === "admin" + audit log), optional Cloudflare Access,
     and multi-origin CORS_ORIGIN allowlist.
   - Deliver phase by phase with smoke testing (dynamic content management,
     2028+ reading plan import/preview, church announcements/remote push,
     privacy-safe stats/role/feedback tools, read-only health dashboard).
   - Hard invariant: NEVER expose users' private journal entry contents.
2. DevOps setups (ecosystem-wide):
   - Brainstorm & phase GitHub Actions CI (tests/typecheck/build/lint/npm 10
     lockfile checks), safer deployment/rollback automation, secret/env hygiene
     and rotation runbooks, /ready uptime monitoring & backup verification drills,
     dependency auditing, and optional containerization for future portability.
3. Pending housekeeping (when ready):
   - Push journal-web d9a49ab (git push origin main) to publish UI cleanup.
   - Run mobile v1.2.0 checks (npm test, lint, tsc, expo export, npm@10 ci
     dry-run) and real-device QA before promoting dev -> main / Play Store.
   - Optional security hygiene: rotate ESV_API_KEY on api.esv.org and update
     C:\ProgramData\CBCJournal\config\backend.env + local .env.
4. Note: user plans to add more ecosystem items later; for now focus is Admin
   Control Panel and DevOps setups.

Guardrails & user preferences:
- Keep reports concise: Done and Next to do.
- No push, no branch promotion to main, no backend deploy, no database changes,
  no quarterly UI, and no Windows Update restart testing unless explicitly
  requested.
- Preserve untracked data/2027 Pages/ and data/jsonEditor.js in journal-backend;
  keep ESV_API_KEY, VAPID_PRIVATE_KEY, and all credentials/backups out of Git
  and chat.
- Keep Firebase Analytics omitted across web apps for youth privacy (RA 10173).
- Never expose private journal entry contents in notifications or admin tooling.
```
