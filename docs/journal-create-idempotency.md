# Journal create retries

`POST /journals` treats a non-empty `clientId` as an owner-scoped retry key.
The route first returns an existing owned entry. If concurrent requests both
miss and the unique `{ userId, clientId }` index rejects one create, that request
rereads the owned entry and returns the winner. Both responses remain HTTP 200.
The retry body never overwrites the stored entry.

Clients should keep the same `clientId` for every retry of one pending create.
Requests without a key, or with an empty key, retain ordinary create behavior.
Soft-deleted entries keep their key and are returned as-is by a retry; replay
does not restore them. Permanent deletion removes the entry and its key, so this
is not a permanent deduplication tombstone.

This slice recovers duplicate create responses on the server. It does not prove
lossless end-to-end mobile sync: the mobile pending-create path already sends a
stable local ID, but currently applies the returned server content
unconditionally. Edits made after an uncertain create response or while sync is
in flight still need client reconciliation work.

The existing unique partial index supports this behavior; no index migration is
needed. Duplicate-key errors for any other index, or errors that do not identify
the exact owner and client key, remain safe HTTP 500 responses.

## Automated verification

On 2026-10-04, the complete backend suite passed all 52 tests, including 15
focused create-retry tests and subtests. Loading the previous committed route
only in memory reproduced one HTTP 200 and one HTTP 500 for concurrent creates;
the patched route returned two HTTP 200 responses identifying the same row.
These tests use mocked storage, not a live MongoDB acceptance run. A read-only
production index-metadata check confirmed the required unique partial index.
No production documents, indexes, configuration, or services were changed.

## Combined acceptance check (deferred)

Run these together during the approved release smoke, after the required backup
is confirmed. This checklist is documentation only; no device, live database,
or public HTTP smoke was run for this slice.

- A same-owner fixture posts one stable key concurrently and after a simulated
  lost response; all responses identify one persisted entry.
- Offline create and reconnect preserve both server and local edits, including
  edits made while the create response is uncertain.
- A competing edit returns `VERSION_CONFLICT`, and the UI presents its existing
  Use Server / Keep Mine choices.
- History restore advances monotonically; replaying a trashed entry does not
  revive it.
- The configured readiness endpoint succeeds.
- Account deletion uses a disposable account explicitly selected for the check.
