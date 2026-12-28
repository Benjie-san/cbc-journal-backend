# 2027 reading plan import: review and execution sequence

## Scope and current status

This plan covers the updated 2027 reading-plan JSON and the isolated import rehearsal. The production database must remain unchanged until the production write has its own explicit approval.

Reference checksums:

- Annual JSON: [data/2027.json](../data/2027.json), SHA256 `7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4`
- Source workbook: SHA256 `1C738CB1E924750E96A9AC23B2D2A5400A330ABFE1B6AB7BE005A356B7928CFD`
- The separate [monthly-theme JSON](../data/2027-monthly-themes.json) does not match the annual-seed filename pattern and is not an import input.

The existing seed script is unsafe for this task: it loads environment configuration and connects/writes immediately; without a year argument it can process all annual JSON files. Do not execute or require it.

Preflight production counts reported for `journal.readingplandays` are 2024: 366, 2025: 365, 2026: 365, 2027: 0 (1,096 total). Recheck these before any approved production write. Expected total after a correct 2027 import is 1,461, assuming the baseline is still unchanged.

## Agreed six-step plan

1. **Harden the existing importer entry point.** Make target year, database, and input file explicit. Default to dry-run, prevent execution on require, require an explicit apply action, show the selected target and counts, and stop if any 2027 date conflicts with a non-identical existing record. Skip identical records without rewriting timestamps. Never process other years implicitly. Separate pure validation/operation planning from database execution so tests never load production configuration.
2. **Prove behavior in isolation.** Use a dedicated local test database only. Run the import twice and verify the second run makes no changes. Confirm existing document IDs remain stable and existing ReadingCompletion references, journals, versions, and streak data remain untouched. Exercise conflict handling and failure cases with disposable test data.
3. **Prove backup recovery.** Create a fresh production backup with a checksum and restore it into a separately named, isolated verification database. Verify document counts, identities, canonical document digests, and indexes against the captured backup baseline. Do not restore into production or into the empty import-rehearsal database. Keep the manual encrypted MEGA workflow unchanged. Backup verification handles private data; do not place archive contents or credentials in Git or chat.
4. **Review the exact production dry run.** Reconfirm `127.0.0.1:27017`, database `journal`, collection `readingplandays`, 2024-2027 counts, source checksum, proposed inserts/skips/conflicts, and expected before/after totals. The input checksum must match the reviewed annual JSON above. The current expected change is 365 inserts, zero updates/deletions, and a total of 1,461 reading-plan rows. Recheck immediately before applying; any unexpected database or file change stops the operation. Record the run's proposed new IDs and rollback information before writes.
5. **Get separate approval and apply the reviewed production import.** Approval must name the production database and authorize a 2027-only write. Only then apply the reviewed missing-row inserts to `journal.readingplandays`. No approval for this plan, test setup, or dry run authorizes a production mutation.
6. **Verify and scope rollback.** Check all 365 date/reading pairs against the reviewed JSON, 52 Sunday sermon-note markers, unique year/month/date keys, and stable previous-year IDs and completion references. Verify a subsequent production dry run reports zero changes. The importer must never write user journals, versions, users/streaks, or completions; test this with synthetic fixtures. Account for legitimate concurrent app activity when comparing protected collection counts. Roll back only IDs actually inserted by that specific run, and only after confirming no completion references them and the records still match this run. Do not delete or rewrite pre-existing rows or restore a whole production database for this additive import.

## Separate work and deferred checks

- Runtime deployment and mobile 2027 year selection/UI are separate workstreams.
- Quarterly themes are deferred. Monthly themes are maintained in a separate JSON file and are not added to the annual JSON or imported as reading-plan rows.
- Full product smoke testing and the Windows Update restart test remain deferred.
- Importer implementation, focused importer tests, production backup/restore rehearsal, production dry run, and production import remain pending.

## Test database setup

The test database target is `mongodb://127.0.0.1:27017/journal_brp_test_2027`, on the same connection as production but with a separate database name. The one-time setup must refuse if that database already exists. It creates five empty collections: `users`, `journalentries`, `journalversions`, `readingplandays`, and `readingcompletions`. It inserts no documents, copies no production data, and performs no 2027 import. This is logical database separation on one MongoDB server; it is not a separate server or credential boundary.

The plan includes only the relevant indexes from the ReadingPlanDay and ReadingCompletion schemas:

- `readingplandays`: `year_1`, `month_1`, `date_1`, `order_1`, unique `{year:1, month:1, date:1}`, and `{year:1, month:1, order:1}`.
- `readingcompletions`: `userId_1`, `dayId_1`, and unique `{userId:1, dayId:1}`.
- The other three collections initially have only MongoDB’s default `_id` index. This is not full application index parity.

Test database status: **created and independently verified on 2026-12-28**. Refresh the `127.0.0.1:27017` connection in Compass to discover `journal_brp_test_2027`.

Setup verification:

- All five test collections contain zero documents; no 2027 rows or user fixtures have been imported.
- `readingplandays` has seven indexes including `_id_`; `readingcompletions` has four including `_id_`. All index keys and uniqueness options match the setup scope above.
- Production counts before/after setup match: 21 users, 420 journal entries, 486 journal versions, 1,096 reading-plan days, and zero reading completions. Production still has zero 2027 reading-plan rows.
- The digest of all production reading-plan records, including IDs, is unchanged. Setup made no production writes.
- Five independent mocked helper checks passed: inert module import, refusal of an existing database, refusal of the production database identity, exact test-only empty setup, and connection closure on failure.

These are setup-time observations, not a permanent baseline or production-import approval. Importer implementation and the import rehearsal are still pending.

Keep production application configuration, the running API, and scheduled tasks unchanged. A future test backend must explicitly target this database and use a different port from production. Use synthetic user/journal/version/completion fixtures for importer preservation tests; do not copy production user data. No database drop or automatic cleanup is authorized by this setup.

Operational references: [backup and recovery](backup-recovery.md), [deployment](deployment.md), and [local Git workflow](local-git-workflow.md).
