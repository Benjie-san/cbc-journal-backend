# 2027 reading plan import: review and execution sequence

Verified implementation checkpoint: `f64cb15` on `dev`, 2026-12-28. Later
handoff/documentation commits do not imply another import or runtime deployment.

## Scope and current status

This plan covers the updated 2027 reading-plan JSON and the isolated import rehearsal. The production database must remain unchanged until the production write has its own explicit approval.

Reference checksums:

- Annual JSON: [data/2027.json](../data/2027.json), SHA256 `7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4`
- Source workbook: SHA256 `1C738CB1E924750E96A9AC23B2D2A5400A330ABFE1B6AB7BE005A356B7928CFD`
- The separate [monthly-theme JSON](../data/2027-monthly-themes.json) does not match the annual-seed filename pattern and is not an import input.

The [seed entry point](../scripts/seedReadingPlan.js) is now hardened and delegates to [readingPlanImport.js](../scripts/readingPlanImport.js). It never loads `.env` or application models, requires explicit year/file/checksum/URI/database arguments, defaults to a read-only dry run, and does nothing when required as a module. The previous implicit all-year write behavior has been removed.

Preflight production counts reported for `journal.readingplandays` are 2024: 366, 2025: 365, 2026: 365, 2027: 0 (1,096 total). Recheck these before any approved production write. Expected total after a correct 2027 import is 1,461, assuming the baseline is still unchanged.

## Agreed six-step plan

1. **Completed: harden the existing importer entry point.** Make target year, database, and input file explicit. Default to dry-run, prevent execution on require, require an explicit apply action, show the selected target and counts, and stop if any 2027 date conflicts with a non-identical existing record. Skip identical records without rewriting timestamps. Never process other years implicitly. Separate pure validation/operation planning from database execution so tests never load production configuration.
2. **Completed: prove behavior in isolation.** Use a dedicated local test database only. Run the import twice and verify the second run makes no changes. Confirm existing document IDs remain stable and existing ReadingCompletion references, journals, versions, and streak data remain untouched. Exercise conflict handling and failure cases with disposable test data.
3. **Completed (2026-12-28): prove backup recovery.** Create a fresh production backup with a checksum and restore it into a separately named, isolated verification database. Verify document counts, identities, canonical document digests, and indexes against the captured backup baseline. Do not restore into production or into the empty import-rehearsal database. Keep the manual encrypted MEGA workflow unchanged. Backup verification handles private data; do not place archive contents or credentials in Git or chat.
4. **Completed (2026-12-28): review the exact production dry run.** Reconfirm `127.0.0.1:27017`, database `journal`, collection `readingplandays`, 2024-2027 counts, source checksum, proposed inserts/skips/conflicts, and expected before/after totals. The input checksum must match the reviewed annual JSON above. The current expected change is 365 inserts, zero updates/deletions, and a total of 1,461 reading-plan rows. Recheck immediately before applying; any unexpected database or file change stops the operation. Record the run's proposed new IDs and rollback information before writes.
5. **Completed (2026-12-28): get separate approval and apply the reviewed production import.** Approval must name the production database and authorize a 2027-only write. Only then apply the reviewed missing-row inserts to `journal.readingplandays`. No approval for this plan, test setup, or dry run authorizes a production mutation.
6. **Completed (2026-12-28): verify and scope rollback.** Check all 365 date/reading pairs against the reviewed JSON, 52 Sunday sermon-note markers, unique year/month/date keys, and stable previous-year IDs and completion references. Verify a subsequent production dry run reports zero changes. The importer must never write user journals, versions, users/streaks, or completions; test this with synthetic fixtures. Account for legitimate concurrent app activity when comparing protected collection counts. Roll back only IDs actually inserted by that specific run, and only after confirming no completion references them and the records still match this run. Do not delete or rewrite pre-existing rows or restore a whole production database for this additive import.

## Separate work and deferred checks

- Runtime deployment and mobile 2027 year selection/UI are separate workstreams.
- Quarterly themes are deferred. Monthly themes are maintained in a separate JSON file and are not added to the annual JSON or imported as reading-plan rows.
- Full product smoke testing and the Windows Update restart test remain deferred.
- Importer implementation, isolated rehearsal, fresh production backup/restore verification, read-only dry run, explicitly approved production 2027 import, Step 6 verification, and authorized cleanup of `journal_restore_verify_20261228_212007` are complete.

## Test database setup

The test database target is `mongodb://127.0.0.1:27017/journal_brp_test_2027`, on the same connection as production but with a separate database name. The one-time setup must refuse if that database already exists. It creates five empty collections: `users`, `journalentries`, `journalversions`, `readingplandays`, and `readingcompletions`. It inserts no documents, copies no production data, and performs no 2027 import. This is logical database separation on one MongoDB server; it is not a separate server or credential boundary.

The plan includes only the relevant indexes from the ReadingPlanDay and ReadingCompletion schemas:

- `readingplandays`: `year_1`, `month_1`, `date_1`, `order_1`, unique `{year:1, month:1, date:1}`, and `{year:1, month:1, order:1}`.
- `readingcompletions`: `userId_1`, `dayId_1`, and unique `{userId:1, dayId:1}`.
- The other three collections initially have only MongoDB’s default `_id` index. This is not full application index parity.

Test database status: **created; isolated import rehearsal completed on 2026-12-28**. Refresh the `127.0.0.1:27017` connection in Compass to discover `journal_brp_test_2027`.

Initial empty-database setup verification (historical snapshot):

- All five test collections contain zero documents; no 2027 rows or user fixtures have been imported.
- `readingplandays` has seven indexes including `_id_`; `readingcompletions` has four including `_id_`. All index keys and uniqueness options match the setup scope above.
- Production counts before/after setup match: 21 users, 420 journal entries, 486 journal versions, 1,096 reading-plan days, and zero reading completions. Production still has zero 2027 reading-plan rows.
- The digest of all production reading-plan records, including IDs, is unchanged. Setup made no production writes.
- Five independent mocked helper checks passed: inert module import, refusal of an existing database, refusal of the production database identity, exact test-only empty setup, and connection closure on failure.

These are setup-time observations, not the current populated test state or production-import approval. The completed rehearsal and current test contents are recorded below.

Keep production application configuration, the running API, and scheduled tasks unchanged. A future test backend must explicitly target this database and use a different port from production. Use synthetic user/journal/version/completion fixtures for importer preservation tests; do not copy production user data. No database was dropped and no pre-existing data was cleared during this rehearsal. Never copy the entire test database into production.

Operational references: [backup and recovery](backup-recovery.md), [deployment](deployment.md), and [local Git workflow](local-git-workflow.md).

## Importer usage and safeguards

From the backend checkout, this command is read-only and can be rerun against the
current populated test database:

```powershell
node scripts/seedReadingPlan.js --year 2027 --file data/2027.json --sha256 7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4 --uri mongodb://127.0.0.1:27017 --database journal_brp_test_2027
```

The expected current result is zero planned inserts and 365 skips. Offline
focused checks are `node --test reading-plan-import.test.js`; the full
`npm test` suite does not run the live-database rehearsal.

- The CLI intentionally accepts only the verified local endpoint above, with
  database specified separately; there is no environment/configuration fallback.
- Any apply requires `--apply`, a matching `--confirm-database`,
  `--expect-inserts` matching a fresh dry run, and a new `--manifest` JSONL
  file outside the repository. Its parent directory must already exist.
- Applying to `journal` additionally requires `--allow-production` and the
  separate approval/backup procedure in this plan. That flag was never used
  during the rehearsal.
- The importer requires the existing nonpartial unique date index and does not
  create indexes. It only writes missing `readingplandays` through
  `$setOnInsert`, using the raw driver so Mongoose cannot refresh timestamps on
  existing rows. Other collections are never written by the importer.
- Conflicts, duplicate/extra dates, and exact string-valued target years cause
  refusal. A dry run validates only the target-year import; it does not replace
  whole-production baseline, backup, or protected-collection checks.
- The exclusive manifest is fsynced with proposed new IDs before any write.
  Completion/failure events record acknowledged IDs afterward. There is no
  multi-document transaction or automatic rollback: a failure can leave partial
  inserts. Reconcile proposed IDs against the database before retrying or
  authorizing a scoped rollback, especially after a lost acknowledgement.

## Completed isolated rehearsal: 2026-12-28

All runs below targeted `journal_brp_test_2027` on `127.0.0.1:27017`.

| Run | Planned inserts | Inserted | Modified | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Default dry run | 365 | 0 | 0 | 0 |
| First explicit apply | 365 | 365 | 0 | 0 |
| Second explicit apply | 0 | 0 | 0 | 365 |
| Final explicit dry run | 0 | 0 | 0 | 365 |

The first apply used `--expect-inserts 365`; the second used
`--expect-inserts 0`. Each used its own new external manifest. The current
database is populated, so do not repeat the original first-apply assumptions.

Verified outcomes:

- All 365 stored 2027 date/reading pairs match the reviewed JSON; all 52 Sunday
  sermon markers are correct.
- Dry-run and apply attempts against a synthetic conflicting 2027 date were
  rejected before any write or manifest creation. Full before/after test
  snapshots matched. The two temporary conflict records were then removed by
  their exact newly created IDs and this run's synthetic marker.
- One clearly labelled synthetic user, journal, version, prior-year completion,
  and one prior-year reading per year (2024-2026) were used. No production user
  data was copied.
- A second synthetic completion was added for an imported 2027 day before the
  second apply. Both completion references still resolve to their original
  reading-day and journal IDs.
- Prior-year fixture IDs/records and protected collection digests were unchanged
  by the importer. The complete second-run snapshot matched the first-run state
  after adding that completion, including every 2027 ID and timestamp.
- The synthetic user's current streak of 2 and historical longest streak of 99
  were preserved; the importer did not invoke journal/streak business logic.
- All 87 backend tests passed (67 existing tests plus 20 focused offline importer
  checks with explicitly labelled failure/race doubles). The real MongoDB
  rehearsal above was a separate run.
- Production collection counts and the digest of all production reading-plan
  records matched before/after the rehearsal. Production remains at 1,096
  reading-plan rows and zero 2027 rows. No production writes, runtime changes,
  deployment, or push were performed.

Current test database contents:

| Collection | Documents | Contents |
| --- | ---: | --- |
| `users` | 1 | Synthetic preservation fixture |
| `journalentries` | 1 | Synthetic preservation fixture |
| `journalversions` | 1 | Synthetic preservation fixture |
| `readingplandays` | 368 | 365 actual 2027 rows plus three historical fixtures |
| `readingcompletions` | 2 | Synthetic references to historical and 2027 days |

Evidence remains outside Git at
`C:\Users\zerep\AppData\Local\Temp\cbc-brp-rehearsal-OC2zEE`:
`rehearsal-report.json`, `first-import.jsonl`, `second-import.jsonl`, and the
captured CLI reports. An independent post-run read verified that all 365 stored
2027 IDs match the first manifest, completion references resolve, and production
reading-plan records remain unchanged.

## Completed pre-import backup verification and production dry run: 2026-12-28

Fresh production backup, isolated restore verification, and a read-only
production importer dry run completed without modifying `journal` or
`journal_brp_test_2027`.

### Fresh backup and isolated restore

- Backup script: `scripts/backupMongo.ps1` (unchanged)
- Archive: `C:\Users\zerep\MongoBackups\Journal\journal-2026-12-28_21-20-07.archive.gz` (`273,933` bytes)
- Sidecar: `C:\Users\zerep\MongoBackups\Journal\journal-2026-12-28_21-20-07.archive.gz.sha256`
- Verified SHA-256 (hash and filename match sidecar): `9BC4666F3EC31F12EDCFEA9C60535643FCFE4A306E39289BAFC6412F8BA1A5DE`
- Verification database: `journal_restore_verify_20261228_212007` (confirmed absent via `listDatabases` prior to restore; restored with `--nsFrom=journal.*` `--nsTo=journal_restore_verify_20261228_212007.*` and without `--drop`)
- `mongorestore` result: `2023 document(s) restored successfully. 0 document(s) failed to restore.`
- Snapshot window: `2026-12-28T13:20:07.022Z` (pre-backup) to `2026-12-28T13:20:25.222Z` (post-restore). Zero concurrent app activity occurred during this window.

| Collection | Pre-backup `journal` | Restored verify DB | Post-restore `journal` | `_id` digest match | Canonical BSON digest match | Indexes (count / match) |
| --- | ---: | ---: | ---: | :---: | :---: | :---: |
| `journalentries` | 420 | 420 | 420 | Yes | Yes | 7 / Yes |
| `journalversions` | 486 | 486 | 486 | Yes | Yes | 4 / Yes |
| `readingcompletions` | 0 | 0 | 0 | Yes | Yes | 4 / Yes |
| `readingplandays` | 1,096 | 1,096 | 1,096 | Yes | Yes | 7 / Yes |
| `users` | 21 | 21 | 21 | Yes | Yes | 2 / Yes |
| **Total** | **2,023** | **2,023** | **2,023** | **Yes** | **Yes** | **24 / Yes** |

All normalized index metadata (`name`, `key`, `unique`, `sparse`,
`partialFilterExpression`, `expireAfterSeconds`, `collation`) matched between
`journal` and `journal_restore_verify_20261228_212007`. The populated test
database `journal_brp_test_2027` remained unchanged (`users: 1`,
`journalentries: 1`, `journalversions: 1`, `readingplandays: 368`,
`readingcompletions: 2`).

`journal_restore_verify_20261228_212007` was intentionally **retained (not
dropped)** pending separate reviewed cleanup authorization. Do not reuse it as
a future restore target or copy it into production. See
[backup and recovery](backup-recovery.md) for the full record.

### Read-only production dry run

Command run from `C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend`:

```powershell
node scripts/seedReadingPlan.js --year 2027 --file data/2027.json --sha256 7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4 --uri mongodb://127.0.0.1:27017 --database journal --dry-run
```

Reported JSON output (exit code `0`):

```json
{
  "mode": "dry-run",
  "target": {
    "uri": "mongodb://127.0.0.1:27017",
    "database": "journal",
    "collection": "readingplandays"
  },
  "year": 2027,
  "sourceSha256": "7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4",
  "rows": 365,
  "plannedInserts": 365,
  "skipped": 0,
  "inserted": 0,
  "modified": 0
}
```

Verified production baseline and proposed effect:

- Pre-dry-run and post-dry-run `journal.readingplandays`: `1,096` rows (`2024: 366`, `2025: 365`, `2026: 365`, `2027: 0`), `_id` digest `E42C3707C1E281A73564B3F3884A0E854FE7C81D6A428C9ABA2088A380318CE3`, canonical BSON digest `DF8B24EA8AE7C770718F6AD287B823A410C77BBAEA8AA0234A1DEDD84B6EB234`.
- Proposed change: `365` inserts, `0` updates, `0` deletions. Resulting total if approved on an unchanged baseline: `1,461`.
- Post-dry-run read-only verification (`2026-12-28T13:20:32.638Z`) confirmed all collections in `journal` and `journal_brp_test_2027` were completely unchanged.

### Status after production apply (2026-12-28)

The pre-import section above records the verified baseline committed at
`104bb8b`. Explicit approval for both the 2027-only additive write to `journal`
and the cleanup drop of `journal_restore_verify_20261228_212007` was then
granted; completed results are recorded immediately below.

## Completed production 2027 import and verification: 2026-12-28

Following separate explicit user approval naming production database `journal`
(365-row 2027-only additive write) and separately authorizing cleanup of only
`journal_restore_verify_20261228_212007`, the import and Step 6 verification
completed cleanly.

### Immediate pre-apply recheck and apply run

- Pre-apply input SHA-256 re-verified: `7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4`
- Pre-apply snapshot (`2026-12-28T14:27:03.934Z`): `journal.readingplandays` at `1,096` rows (`2024: 366`, `2025: 365`, `2026: 365`, zero 2027 rows), `_id` digest `E42C3707C1E281A73564B3F3884A0E854FE7C81D6A428C9ABA2088A380318CE3`, canonical BSON digest `DF8B24EA8AE7C770718F6AD287B823A410C77BBAEA8AA0234A1DEDD84B6EB234`.
- Immediate pre-apply dry run: exit `0`, `plannedInserts: 365`, `skipped: 0`, `inserted: 0`, `modified: 0`.
- External manifest: `C:\Users\zerep\MongoBackups\Journal\manifests\2027-production-apply-2026-12-28_22-27-04.jsonl` (`32,919` bytes, SHA-256 `8BCD048671423AC97360EFEE2603F8FF3B0B5FF72896A6C41ADF84CE5E66F563`, run ID `f885aedd-0acf-4e39-a07f-4bb2a5c60208`). Contains `prepared` (`365` candidates at `2026-12-28T14:27:05.365Z`) and `complete` (`365` `insertedIds` at `2026-12-28T14:27:05.582Z`).

Apply command run from `C:\Users\zerep\OneDrive\Desktop\PROJECTS\journal-backend`:

```powershell
node scripts/seedReadingPlan.js --year 2027 --file data/2027.json --sha256 7BC6E9674EF9BAFCF3CC5ED7133BC9AB70E86B239FCFE0FF69483A7A7F34ACE4 --uri mongodb://127.0.0.1:27017 --database journal --apply --confirm-database journal --allow-production --expect-inserts 365 --manifest C:\Users\zerep\MongoBackups\Journal\manifests\2027-production-apply-2026-12-28_22-27-04.jsonl
```

Reported JSON output (exit code `0`): `mode: "apply"`, `rows: 365`, `plannedInserts: 365`, `skipped: 0`, `inserted: 365`, `modified: 0`.

### Step 6 verification and zero-change rerun

Post-apply snapshot (`2026-12-28T14:27:19.234Z`):

- `journal.readingplandays` total: **`1,461`** (`2024: 366`, `2025: 365`, `2026: 365`, `2027: 365`; zero string-typed `"2027"` rows).
- Post-apply `readingplandays` digests: `_id` SHA-256 `0C79BB32ABD117576F60CDF66EA834167847DA14BD5815E7FA5B3897ECCA15BD`, canonical BSON SHA-256 `8EAED7C918FACE5F20D7AA92EF14974F5089D740E1DD7419653FB2CC49070AC8`.
- Source fidelity: all `365` stored 2027 rows matched `validatePlan(data/2027.json, 2027)` with `0` mismatches, `365` unique `(year, month, date)` keys, `52` Sunday `Sermon Notes` markers (`isSermonNotes: true`), `313` scripture readings, and April 30 verified as `Ephesians 5:15–21` (matching `U+2013` en-dash in `data/2027.json`).
- Manifest `_id` parity: sorted `365` prepared candidate IDs == sorted `365` completed `insertedIds` == sorted `365` stored 2027 `_id`s.
- Prior-year preservation: `{ year: { $ne: 2027 } }` (`1,096` rows) matched the pre-apply `readingplandays` `_id`-set and canonical BSON digests identically.
- Indexes: all `24` normalized indexes across all five `journal` collections matched pre-apply.
- Protected collections (zero concurrent app activity occurred): `users` (`21`), `journalentries` (`420`), `journalversions` (`486`), and `readingcompletions` (`0`, `0` broken references) matched pre-apply counts, `_id` digests, canonical BSON digests, and indexes identically.
- Rehearsal DB `journal_brp_test_2027` remained completely unchanged (`users: 1`, `journalentries: 1`, `journalversions: 1`, `readingplandays: 368`, `readingcompletions: 2`).
- Follow-up read-only dry run (`--dry-run`): exit `0`, `plannedInserts: 0`, `skipped: 365`, `inserted: 0`, `modified: 0`. Post-rerun snapshot (`2026-12-28T14:27:28.277Z`) confirmed zero digest or document drift across `journal` and `journal_brp_test_2027`.

### Authorized cleanup of verification database

At `2026-12-28T14:27:39.435Z`, only `journal_restore_verify_20261228_212007`
was dropped (`dropped: true`). `listDatabases` confirmed remaining databases are
`["admin", "config", "journal", "journal_brp_test_2027", "local"]`, with
`journal.readingplandays` still at `1,461` (`2024: 366`, `2025: 365`, `2026: 365`,
`2027: 365`) and `journal_brp_test_2027` unchanged (`1, 1, 1, 368, 2`).

### Remaining separate work

No push, branch promotion, deployment, service/task restart, or mobile code
change was performed. Mobile 2027 integration (Home/BRP year dropdown, annual
title/monthly themes, hydration/defaults, offline caching, and the
comma-separated passage fix for September 29 and December 16), quarterly UI,
full product smoke testing, and Windows Update restart testing remain
separate/deferred.
