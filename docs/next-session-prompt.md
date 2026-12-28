# Next-session handoff: 2027 production-import approval

Updated: 2026-12-28. Copy the prompt below into the new conversation.

```text
Continue CBC Journal from the completed fresh backup/restore verification and
read-only production dry run. Keep the work practical and small. Do not restart
the source inventory, recreate the populated test database, or drop the
retained verification database without separate authorization.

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
- Fresh production backup, isolated restore verification, and read-only
  production dry run completed on 2026-12-28:
  - Archive: C:\Users\zerep\MongoBackups\Journal\journal-2026-12-28_21-20-07.archive.gz
    (273,933 bytes), sidecar verified, SHA-256:
    9BC4666F3EC31F12EDCFEA9C60535643FCFE4A306E39289BAFC6412F8BA1A5DE
  - Restored into new isolated DB journal_restore_verify_20261228_212007
    (2,023 docs restored, 0 failures). Counts, _id-set digests, canonical BSON
    digests, and all 24 indexes matched exactly across pre-backup journal,
    restored DB, and post-restore journal. Zero concurrent app activity during
    the snapshot window. This verification DB is RETAINED (not dropped) pending
    separate reviewed cleanup authorization; do not reuse or drop it unapproved.
  - Read-only production dry run against journal.readingplandays returned
    rows:365, plannedInserts:365, skipped:0, inserted:0, modified:0.
    Production counts remained unchanged: users 21, journalentries 420,
    journalversions 486, readingplandays 1,096 (2024:366, 2025:365, 2026:365,
    2027:0), readingcompletions 0. Expected post-apply reading-plan total is
    1,461 only if baseline remains unchanged.
  - Populated test DB journal_brp_test_2027 remained completely unchanged.
- Mobile's last recorded verification is still 2026-12-15: 79 mobile tests,
  six independent checks, Android bundling, lint with zero errors/12 existing
  warnings, and 11 unrelated TypeScript diagnostics. These were not rerun for
  the BRP/backend work or this documentation update.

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
1. Obtain separate explicit approval naming production database journal and
   authorizing the 2027-only additive write (365 inserts, zero updates/deletions,
   expected total 1,461). Fresh backup/restore verification and the read-only
   production dry run are already completed (see docs/2027-reading-plan-import.md
   and docs/backup-recovery.md).
2. Immediately before applying, reconfirm the baseline (1,096 reading-plan rows,
   zero 2027 rows), source SHA-256, and fresh dry-run count. Then apply with
   --apply --confirm-database journal --allow-production --expect-inserts 365
   --manifest <new-external-path.jsonl> and verify every date/reading, 52 Sunday
   markers, IDs/references, and a zero-change rerun.
3. Separately authorize cleanup of the retained verification DB
   journal_restore_verify_20261228_212007 when ready. Do not drop databases
   without separate reviewed authorization.
4. Separately enable 2027 in mobile Home/BRP, title/monthly markers,
   hydration/defaults and offline caching while keeping previous years usable.
   The two comma-separated passages (September 29 and December 16) still
   need the reader fix. Existing passage-based completion matching is unchanged.
   Adding server data alone will not add 2027 to the current dropdown.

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
