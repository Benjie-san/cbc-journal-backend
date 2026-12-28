# Streak synchronization investigation

## Current status - 2026-12-28

The investigation below is historical. The derived-streak implementation in
backend `6017703` and mobile `f90c3e7` is unchanged by the 2027 data work.
Its recorded 2026-12-15 automated checks and deferred device acceptance remain
unchanged. The runtime pointer
was last observed on 2026-12-22 at the older `25651a7` release; neither that
pointer nor live API health was rechecked for this documentation update.

Backend `f64cb15` adds the guarded reading-plan importer and 20 offline checks;
all 87 backend tests passed on 2026-12-28. A separate real MongoDB rehearsal
preserved synthetic journals, versions, completion references and stored
current/longest streak values 2/99, while inserting 365 reading-plan rows first
and making zero changes on rerun. This checks importer preservation, not
latest-device acceptance or a new test of the streak business logic.

Production remained unchanged and has not received 2027 rows. Fresh production
backup/restore verification, a reviewed production dry run and explicit write
approval are next; see [the import plan](./2027-reading-plan-import.md).
Full latest-candidate device acceptance and the Windows Update restart test
remain deferred. Preserve historical longest streaks, immutable activity days
and read-only entry views; annual imports never create user journals or rewrite
streaks. Continue from [the handoff](./next-session-prompt.md) and
[roadmap](./next-phase-roadmap.md).

## Reproduction evidence

Originally, the streak was calculated and persisted by the Expo client, not by
the journal API. In `journal/src/store/streakStore.ts`, `bootstrapFromServer`
used this sequence:

```ts
const state = get();
if (!state.hydrated) {
  await get().hydrate();
}
```

The `state` object is captured before the asynchronous hydration completes. If
AsyncStorage contains a valid local streak of 16 days, the captured state can
still contain the initial values (`currentStreak: 0`, `longestStreak: 0`, and
`lastJournalDate: null`). When `/me` returns the older server value (for
example, current streak 2), the comparison sees no local date and selects the
server value. The local 16-day streak is therefore overwritten and then
persisted as 2.

This reproduces deterministically with the observed ordering:

1. Initial Zustand state: `0 / 0 / null`, `hydrated: false`.
2. AsyncStorage hydration completes: `16 / 16 / 2026-09-16`.
3. The in-flight bootstrap continues using the pre-hydration snapshot.
4. Server returns `2 / 16 / 2026-09-16`.
5. The stale comparison chooses the server state and persists current streak 2.

The initial investigation was performed from the backend workspace. During the
parent audit, the narrowly scoped client correction was applied directly to
`journal/src/store/streakStore.ts` without changing the backend or live data.

## Applied client correction

After awaiting `hydrate`, re-read the store before comparing values:

```ts
if (!get().hydrated) {
  await get().hydrate();
}
const state = get();
```

The stale `const state = get()` was moved below the await. No backend streak
workaround was added: at that time the API stored client-derived stats, and
changing that contract without the app would risk discarding offline entries.

## Verification

- `node scripts/reproduceStreakBootstrapRace.js` reproduced the old `16 -> 2`
  path and verified that reading state after hydration preserves 16.
- `npx eslint src/store/streakStore.ts` passed with no findings.
- `git diff --check` passed for the focused change.
- The project-wide `npx tsc --noEmit` remains red because of pre-existing
  errors in unrelated authentication, routing, editor, Firebase, database, and
  journal-store code. It reported no error in `streakStore.ts`.
- Real-device verification passed on 2026-09-17. The development build retained
  a streak of 3 through repeated refreshes, a full app close/reopen, offline
  launch, reconnection, synchronization, and another online restart.

## Historical regression coverage proposed for the Expo project

- A hydrated local 16-consecutive-day streak survives bootstrap against an
  older server current streak of 2.
- Multiple entries on one local calendar day count once.
- Deleted entries do not count; restoring one makes that day count again.
- ISO timestamps around local midnight use the device's local calendar day.
- Merging server entries in either order and repeating the merge is
  idempotent, with no duplicate local rows or streak changes.

The proposed client test suite was also intended to assert that the corrected
bootstrap sets `source` to `local` when the local state is newer/better and attempts the
normal deferred server sync only after backend readiness. At that time the client
had no automated test runner. It now has automated regression coverage, and the
derived-streak contract below supersedes the old client-counter expectations.

## Historical additional audit observations

- `POST /me/streak` accepts client-derived counters and uses last-write-wins.
  This is not the cause of the 16-to-2 hydration race, but two devices can
  still overwrite one another if deferred `syncToServer` calls complete out of
  order. The client fix should be followed by serialized/versioned streak
  writes or server-side derivation from journal dates.
- `computeStreaks` correctly de-duplicates entries by local `YYYY-MM-DD` key
  and ignores soft-deleted entries. The Philippines has no daylight-saving
  transition, but the date-key and `diffDays` behavior should still be covered
  with a fixed timezone in tests.
- The journal API returns all active and deleted entries during sync, and the
  local database upsert preserves `passageRef`; no live database changes were
  made during this investigation.

## Derived-streak implementation (2026-12-15)

The observations above describe the previous implementation. The new local
release candidate replaces client-counter writes with journal-derived stats:

- A qualifying entry has a nonblank title or journal-body text. Opening an
  entry, prefilled scripture, tags, and empty placeholder drafts do not qualify.
- Days use immutable `activityDay`, with a Manila conversion of available
  `createdAt` as the legacy fallback. `updatedAt` is never activity evidence.
  Future/invalid days and trashed entries do not count toward current streak.
- Longest streak remains a historical personal best. Existing stored bests are
  retained, and new observed peaks use MongoDB `$max`, never client counters.
- `/me` and compatibility `POST /me/streak` return derived stats marked
  `streakSource: "journals-v1"`. The POST still validates legacy bodies but
  ignores their counters. Database failures return safe errors, not false 401s.
- `GET /journals/sync` returns all owner entries, including trash, plus a streak
  summary from that same query result. Existing active/trash routes remain.
- Mobile reconciles missing clean rows only after a validated complete snapshot;
  pending writes/conflicts are retained. Failed, malformed, or separate legacy
  pulls never authorize absence cleanup. Streak cache keys are UID-scoped.
- Editor view/prefill paths are read-only. Actual draft edits still save;
  per-entry debounce timers prevent one entry from cancelling another's save.

Before destructive journal changes, best-preservation failure stops the change.
After a successful journal write, failed best maintenance does not turn that
committed write into a false failure; a later derived read retries maintenance.
This uses no transactions and does not promise capture of every instantaneous
peak across overlapping multi-document operations or never-uploaded drafts.

Verification: 79 mobile tests, 67 mocked backend tests, independent real-SQLite
two-client checks, and Android bundle export passed. Lint has no errors; unrelated
pre-existing TypeScript diagnostics remain. No production data was changed.

Production activation remains a separate authorized operation using
[deployment.md](./deployment.md). Deploy the compatible backend before testing
the full canonical sync flow. Phone and emulator must run the same candidate
mobile code. Device acceptance is still required: read without editing, leave a
prefilled passage without writing, make a genuine offline entry, sync both
devices, and delete/restore while confirming the historical best never decreases.
