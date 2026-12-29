# Next-session handoff: Commit ESV/About updates & `v1.2.0` release verification

Updated: 2026-12-30. Copy the prompt below into the new conversation.

```text
Continue CBC Journal v1.2.0 preparation after completing UI Overhaul Phases 1-4,
dynamic content endpoints, local daily reminders, and the ESV Bible proxy +
auto-open reader. Keep mobile main (v1.1.0, Play Store Open Testing) stable and
untouched until v1.2.0 verification passes.

Workspace & branches:
- Mobile: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal (branch: dev, no worktree)
- Backend: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend (currently on
  main with uncommitted about.json & content.test.js — move/commit on dev first,
  then ff-merge to main before deploying)
- Public API: https://api.cbcjournal.cc
- Android package: com.anonymous.Journal

Read first:
- Applicable AGENTS.md instructions
- journal/docs/mobile-sync-draft-safety.md
- journal-backend/docs/next-phase-roadmap.md
- journal-backend/docs/local-git-workflow.md
- journal-backend/docs/deployment.md

Verified checkpoints (inspect git status/log first):
- Mobile dev HEAD: 011796b (daily reminders); uncommitted working-tree changes
  add ESV default + ASV fallback, auto-open Bible panel, "Enter Scripture"
  Sermon Notes placeholder, Crossway attribution link in BibleReaderPanel, and
  About copyright credit fallback in src/constants/defaultContent.ts.
  - Verified: npm test 105/105 passed; tsc --noEmit 0 new errors (2 pre-existing).
- Mobile main: 40534cf (v1.1.0 / versionCode 12, Play Store Open Testing).
- Backend dev & main HEAD: ac1c9e1 (GET /bible/esv proxy, 106/106 tests passed);
  uncommitted working-tree changes update src/content/about.json (2026-12-30.2)
  and content.test.js (106/106 tests passed).
- Live production backend release: 20261230-021438-ac1c9e1cf84a
  - ESV_API_KEY provisioned in C:\ProgramData\CBCJournal\config\backend.env
  - https://api.cbcjournal.cc/bible/esv?q=John+1:1 returns 401 Missing token
    (unauthenticated) and live ESV fetches succeeded in app smoke test.
- MongoDB journal: 1,461 readingplandays (2024:366, 2025:365, 2026:365, 2027:365).
  journal_brp_test_2027 remains untouched.

Completed since 2026-12-29:
- UI Overhaul & Modularization Phases 1-4 + dark mode polish:
  - 9ebd73e (Phase 1: theme tokens & shared ui primitives)
  - c403cb4 (Phase 2: Home & BRP modularization)
  - eb26ae5 (Phase 3: Journal Editor modularization)
  - a6d3d4c (Phase 4: Settings, Trash, Profile & Auth polish)
  - e7b1dbe (dark mode palette, cards, tab bar & contrast refinement)
- Backend dynamic content & 2027 edition pages:
  - Backend: d087aa6, 52b9ff2 (/content/config, /content/pages/{about,tutorial})
  - Mobile: 9165479, 40e3353, af94bca (backend fetch, pull-to-refresh, offline cache)
- Private local daily reminders (mobile dev 011796b, expo-notifications)
- ESV Bible integration & editor UX:
  - Backend proxy GET /bible/esv (JWT auth, rate limit, no-store, clean verse
    lines, LRU cache <= 250 verses, safe 429/503 mapping, no secret logging).
  - Mobile editor auto-opens Bible panel on create/edit/blank/Sermon Notes,
    fixes "Entry Scripture" -> "Enter Scripture", defaults to ESV (450 ms
    debounce + AbortController on edits, <= 150-verse memory cache), falls back
    to ASV on 429/503/offline, and displays Crossway attribution + esv.org link.
  - About copyright credit added (backend about.json 2026-12-30.2, mobile
    defaultContent.ts, backend content.test.js).

Ordered next steps:
1. Backend About update:
   - Move uncommitted src/content/about.json and content.test.js to dev, commit,
     fast-forward main, and deploy via cbcjournal-deploy (elevated PowerShell)
     so live installs receive the updated About section.
2. Mobile commit:
   - Review and commit the uncommitted ESV, auto-open, and About fallback
     changes on dev.
3. v1.2.0 release verification (on mobile dev):
   - npm test
   - npm run lint
   - npx tsc --noEmit
   - npx expo export --platform android
   - npx --yes npm@10 ci --include=dev --dry-run (expo-notifications added;
     EAS uses npm 10 while local PC uses npm 11).
4. Real-device QA pass (update journal/QA_CHECKLIST.md):
   - ESV offline / unreachable automatic fallback to ASV + notice
   - About screen pull-to-refresh, ESV Bible link (esv.org), copyright text
   - Daily reminders permission flow, delivery, and timezone handling
   - Dark/light mode visual check across all refactored screens
5. Optional security hygiene:
   - Rotate ESV_API_KEY on api.esv.org (it was shared in chat during setup)
     and update C:\ProgramData\CBCJournal\config\backend.env + local .env.

Guardrails & user preferences:
- Keep reports concise: Done and Next to do.
- No push, no branch promotion to main, no backend deploy, no database changes,
  no quarterly UI, and no Windows Update restart testing unless explicitly
  requested.
- Preserve untracked data/2027 Pages/ and data/jsonEditor.js in journal-backend;
  keep ESV_API_KEY and all credentials/backups out of Git and chat.
```
