# Next-session handoff: mobile 2027 BRP integration

Updated: 2026-12-28. Copy the prompt below into the new conversation.

```text
Continue CBC Journal from the completed 2027 production reading-plan import.
Keep the work practical and small. Do not restart the source inventory,
re-import 2027 into production, or recreate/clear the populated test database.

Workspace:
- Backend: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend
- Mobile: C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal
- Both existing checkouts remain on dev; do not create a worktree.
- Public API: https://api.cbcjournal.cc
- Android package: com.anonymous.Journal

Read applicable AGENTS.md instructions and these backend docs:
- docs/2027-reading-plan-import.md (authoritative sequence, commands, evidence)
- docs/next-phase-roadmap.md
- docs/practical-hardening-plan.md
- docs/backup-recovery.md
- docs/self-hosting-runbook.md
- docs/self-hosting-setup.md
- docs/deployment.md
- docs/local-git-workflow.md
- docs/streak-sync-investigation.md
Also read journal/docs/mobile-sync-draft-safety.md.

Verified implementation and data checkpoints:
- Backend implementation: f64cb15, including the safe importer, 20 focused
  offline importer checks, and the recorded real MongoDB rehearsal. Inspect
  current Git status/log; later documentation commits can be newer.
- Mobile implementation remains f90c3e7 (activity-day support in 846c71e).
  The compatible derived-streak backend work remains included from 6017703
  and 0bd07ff. No mobile code was changed during the BRP work.
- data/2027.json exists: 365 unique ordered dates, IDs 0-364, 313 scripture
  readings, and 52 Sunday Sermon Notes. The only reading revision from the
  first workbook is April 30: Ecclesiastes 3:1-15 -> Ephesians 5:15-21.
- Reviewed annual JSON SHA-256:
  7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4
- data/2027-monthly-themes.json contains the 12 month-to-theme strings.
  The annual title is PURER. Monthly themes were unchanged in the revision.
  Quarterly headings were revised but quarterly UI is deferred.
- The revised workbook is C:\Users\zerep\Downloads\16-19. CBC BRP 2027.xlsx.
  Its SHA-256 is:
  1C738CB1E924750E96A9AC23B2D2A5400A330ABFE1B6AB7BE005A356B7928CFD
  Monthly themes are B3/E3/H3, quarterly headings A2, daily rows start at 5.
- data/2027 Pages/ still contains 19 user-owned untracked originals; its BRP
  workbook is the older version. Do not regenerate from that stale copy.
  data/jsonEditor.js is an untracked historical reference, not the extractor.
  Do not delete, move, stage, publish, or ignore these raw files by default.

Completed checks and isolated database state (2026-12-28):
- All 87 backend tests passed: 67 existing checks plus 20 offline importer
  checks. A separate real MongoDB rehearsal also passed.
- Same local server, separate database: journal_brp_test_2027 at
  mongodb://127.0.0.1:27017.
- First import inserted 365 and modified 0; second inserted/modified 0 and
  skipped 365. A subsequent dry run planned 0 inserts and skipped 365.
- All 365 rows/52 Sunday markers matched the reviewed JSON. Existing IDs,
  timestamps, historical fixtures, versions, completion references, and
  synthetic current/longest streak values 2/99 were preserved.
- Test DB is NOW POPULATED: users 1, journalentries 1, journalversions 1,
  readingplandays 368 (365 actual 2027 rows + three historical fixtures),
  readingcompletions 2. User-related records are explicitly synthetic.
  Do not rerun empty-DB setup, clear this DB, or copy it into production.
- Production journal was unchanged during the rehearsal: 1,096 reading-plan
  rows (2024:366, 2025:365, 2026:365), zero 2027 rows. Before/after production
  counts and the reading-plan digest matched. Recheck before future operations.
- Evidence: C:\Users\zerep\AppData\Local\Temp\cbc-brp-rehearsal-OC2zEE
  contains rehearsal-report.json, first-import.jsonl, second-import.jsonl,
  and captured CLI reports. Temp evidence can expire; absence is not a reason
  to overwrite/recreate the populated test DB.
- Pre-import backup verification, production 2027 apply, Step 6 verification,
  and cleanup of the temporary restore-verification DB completed on 2026-12-28:
  - Pre-import docs commit: 104bb8b on backend dev (unpushed).
  - Archive: C:\Users\zerep\MongoBackups\Journal\journal-2026-12-28_21-20-07.archive.gz
    (273,933 bytes), sidecar verified, SHA-256:
    9BC4666F3EC31F12EDCFEA9C60535643FCFE4A306E39289BAFC6412F8BA1A5DE
  - Restored into journal_restore_verify_20261228_212007 (2,023 docs restored,
    0 failures; exact _id, canonical BSON, and 24-index parity), then dropped
    under separate explicit authorization after post-apply verification.
  - Production apply manifest:
    C:\Users\zerep\MongoBackups\Journal\manifests\2027-production-apply-2026-12-28_22-27-04.jsonl
    (32,919 bytes, runId f885aedd-0acf-4e39-a07f-4bb2a5c60208, SHA-256:
    8BCD048671423AC97360EFEE2603F8FF3B0B5FF72896A6C41ADF84CE5E66F563).
  - Production journal.readingplandays is now 1,461 rows (2024:366, 2025:365,
    2026:365, 2027:365; zero string "2027" rows). All 365 stored 2027 rows,
    52 Sunday markers, April 30 reading (Ephesians 5:15–21, U+2013 en-dash),
    and 365 manifest _id mappings matched with 0 mismatches. Prior-year
    (2024-2026) digests, all 24 indexes, and protected collections (users 21,
    journalentries 420, journalversions 486, readingcompletions 0) were unchanged.
    Follow-up dry run returned plannedInserts:0, skipped:365 with zero drift.
  - Populated test DB journal_brp_test_2027 remained completely unchanged.
  - Remaining databases: admin, config, journal, journal_brp_test_2027, local.
- Mobile 2027 integration and duplicate-verse BRP fix are completed on dev
  (52e0cb2 -> 45f4c56 full 2027 title -> 383da80 planDayKey fix; backend
  planDayKey support c443a4c, 91/91 backend tests passed):
  - Shared src/constants/readingPlan.ts (2024-2027, full 2027 theme title,
    12 monthly themes, and planDayKey/month-scoped matching helpers).
  - Home/BRP aligned defaults, stale year-switch guards, ordered SQLite cache,
    planStore hydrate race guard, and 2024-2026 preservation.
  - src/utils/biblePassage.ts fixes comma-separated/mixed-range passages
    (Sept 29 Proverbs 17:15, 23 and Dec 16 Proverbs 15:8, 29) across ASV, KJV,
    and Tagalog.
  - Optional immutable planDayKey (YYYY-MM-DD) scopes BRP/Home entries to one
    exact reading day (offline-first, preserved across older-backend sync ACKs;
    legacy entries fall back to same year/month + normalized scriptureRef).
  - Verified 2026-12-28/29: 90/90 mobile tests, 95/95 backend tests, 939/939
    2027 passage checks, lint 0 errors/12 existing warnings, tsc 0 new
    diagnostics (11 existing), Android Expo bundle export passed (3.78 MB).
  - Sermon Notes passageRef cloud sync completed on backend dev ee4431a (default
    "", validated string, POST/PUT/version snapshot/restore/409 conflictBody)
    and mobile dev (create/edit pending_update/conflict sync + automatic
    one-time local-to-cloud backfill when server returns "" at equal version).

Importer behavior:
- scripts/seedReadingPlan.js delegates to scripts/readingPlanImport.js.
  No .env/model loading, implicit year list, or execution on require.
- Explicit year, matching input filename, reviewed SHA-256, local URI and
  database are required. Default is read-only dry run.
- Apply additionally requires --apply, matching --confirm-database,
  --expect-inserts, and a new external --manifest JSONL file. Production
  journal (including case variants) also requires --allow-production.
  That flag does not replace human approval or backup verification.
- Only missing readingplandays are written via $setOnInsert. Identical rows
  are skipped without timestamp changes; conflicting/extra/duplicate dates
  stop the import. The unique date index must already exist.
- A durable prepared manifest records proposed IDs before writes. There is
  no multi-document transaction/automatic rollback; failures can leave partial
  inserts. Reconcile candidate IDs, records, and completion references before
  authorizing any scoped rollback. Never delete pre-existing rows.
- The dry run checks the target year, not the whole production baseline.

Next remaining sequence:
1. Run user-led phone/emulator smoke testing for the 2027 BRP dropdown,
   themes, offline cache, comma-separated passages (Sept 29 & Dec 16), and
   sync/streak flows when ready.
2. Keep quarterly UI, Windows Update restart testing, push, branch promotion,
   and production backend deployment separate until explicitly requested.
   Do not re-run the 2027 production apply; if checked again, only a read-only
   dry run (expected plannedInserts:0, skipped:365) is needed.

Limits and preservation:
- Full product phone/emulator smoke testing and Windows Update restart
  testing stay deferred; do not mark them passed or resume automatically.
- No production import, deployment, task restart, destructive migration,
  push, branch promotion, or bulk replacement without explicit approval.
- Preserve 2024-2026, user journals, versions, completion references, immutable
  activity days, read-only/prefill behavior, and historical longest streaks.
  Opening a passage or changing timestamps alone is never journal activity.
- Follow current AGENTS.md model-selection/review rules. Sol (gpt-6.1-sol),
  high reasoning, is the selected lane for migration/production-impacting work.
  Parent owns approvals and deterministic verification.
- Production runs an exported release outside the source checkout. The runtime
  pointer was LAST observed on 2026-12-22 as 20261206-185359-25651a7fd0bd.
  It was not rechecked or activated during the BRP work; this is not live health.
- Keep MongoDB/Express unforwarded, daily local backups/manual encrypted MEGA
  workflow unchanged, and OneDrive backup automation deferred.
- No credential reads/dumps, private document/contact publication, or raw
  journal logging. Use apply_patch and preserve unrelated edits.
- Keep reviewed local dev commits; no automatic push or deployment.
- About/tutorial/directory publication, quarterly UI, web/iOS/notifications,
  privacy/security release gates, and latest-device acceptance remain separate.

Start with the import plan and current Git status. Continue the next authorized
step from the remaining sequence; do not repeat completed extraction/rehearsal.
```
