# Next-session handoff: UI overhaul & modularization (Phase 2+)

Updated: 2026-12-29. Copy the prompt below into the new conversation.

```text
Continue CBC Journal UI Overhaul & Modularization (Phase 2+) on the mobile dev
branch, targeting v1.2.0. Keep mobile main (v1.1.0, Play Store Open Testing)
stable and untouched. Keep the work practical and incremental.

Workspace & branches:
- Mobile: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal (existing dev branch, no worktree)
- Backend: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend (existing dev branch, no worktree)
- Public API: https://api.cbcjournal.cc
- Android package: com.anonymous.Journal

Read first:
- Applicable AGENTS.md instructions
- journal/docs/mobile-sync-draft-safety.md
- journal-backend/docs/next-phase-roadmap.md
- journal-backend/docs/local-git-workflow.md

Verified checkpoints (inspect git status/log first; later doc commits may be newer):
- Mobile dev implementation: 9ebd73e (UI Overhaul Phase 1; includes a6d18d5 card overlap fix).
- Mobile main: 40534cf (v1.1.0 / versionCode 12, Play Store Open Testing Submission #7
  Published 2026-12-29; confirmed live on phone update).
- Backend dev & main implementation: d62f8f8 (95/95 backend tests passed; includes
  planDayKey c443a4c and Sermon Notes passageRef cloud sync ee4431a).
- Live production backend release: 20261229-005615-d62f8f80d92c (/health, /ready,
  and https://api.cbcjournal.cc/health returned 200 OK on 2026-12-29).
- MongoDB journal: 1,461 readingplandays (2024:366, 2025:365, 2026:365, 2027:365).
  journal_brp_test_2027 remains untouched; temporary restore DB was dropped.

Completed Phase 1 (a6d18d5, 9ebd73e):
- src/theme.ts: BRAND_BLUE, spacing, radius, typography, getAppPalette, useAppTheme.
- src/components/ui/: Card, Chip, AppModal, ScreenHeader, EntryCard, index.ts.
- Adopted in ConfirmModal.tsx, NoticeModal.tsx, app/(tabs)/index.tsx (~777 lines),
  and app/(tabs)/search.tsx; added tests/uiTheme.test.cjs.
- Verified baseline on 9ebd73e:
  - npm test: 91/91 passed
  - npm run lint: 0 errors, 12 pre-existing warnings
  - npx tsc --noEmit: 0 new diagnostics (11 pre-existing)
  - npx expo export --platform android: passed (1,181 modules, 3.8 MB)

Visual & UX direction:
- Clean modern devotional UI preserving CBC royal blue (#0C3591 / #2f6fed).
- Refined cards, spacing, and typography with full light and dark mode support.

Ordered next phases:
1. Phase 2 — Home & BRP modularization:
   - app/(tabs)/index.tsx (~777 lines): extract TodayPassageCard, StatusBanner,
     and SortFilterModal (e.g., under src/components/home/).
   - app/(tabs)/brp.tsx (~518 lines): adopt useAppTheme(), ScreenHeader, Card,
     Chip; extract YearSelector and MonthSection (e.g., under src/components/brp/).
     Preserve 2024-2027 config, planDayKey + legacy month-scoped matching, and
     stale year-switch guards.
2. Phase 3 — Editor modularization:
   - app/journal/editor.tsx (~1,448 lines): split into focused subcomponents
     (e.g., under src/components/editor/: Bible reader panel, version history
     modal, conflict resolution modal, overflow/share menu, form sections).
     Preserve all draft-safety, autosave, conflict, passageRef, and planDayKey
     invariants. Register any extracted module loaded by editor.tsx in
     tests/journalEditor.behavior.test.cjs (vm sandbox) so behavior tests pass.
3. Phase 4 — Settings, Trash, Profile & Auth polish:
   - Adopt useAppTheme() and shared src/components/ui/ primitives across
     app/(tabs)/settings/{index,profile,trash,about,tutorial}.tsx and
     app/(auth)/{index,signup,email,verify-email}.tsx.

Guardrails & user preferences:
- Keep reports concise: Done and Next to do.
- Verify each phase with npm test, npm run lint, npx tsc --noEmit, and
  npx expo export --platform android without regressing the Phase 1 baseline.
- If any mobile package.json dependency changes, validate
  npx --yes npm@10 ci --include=dev --dry-run (EAS uses npm 10; local PC uses npm 11).
- No push, no branch promotion to main, no backend deployment/restart, no
  database changes, no quarterly UI, and no Windows Update restart testing
  unless explicitly requested.
- Preserve untracked data/2027 Pages/ and data/jsonEditor.js in journal-backend;
  keep credentials and private backup/journal contents out of Git and chat.
```
