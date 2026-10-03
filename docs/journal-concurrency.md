# Journal update concurrency

Journal edits and historical restores first persist the current revision snapshot, then conditionally update the owned entry by its observed version and deleted state. A successful write advances to one greater than both the row version and greatest stored history version. A failed compare returns the latest owned entry as VERSION_CONFLICT, or 404 when it is no longer available. This prevents overlapping edits and historical restore from silently overwriting each other.

The snapshot and journal write are separate MongoDB operations, so a process failure between them can leave an extra snapshot; this slice does not require transactions or a replica set. Concurrent permanent deletion or account deletion can leave orphan snapshots. Duplicate POST idempotency races and streak ordering are outside this change.

On 2026-10-04, an isolated smoke run against a uniquely named synthetic MongoDB database reproduced the pre-change race: both overlapping updates returned 200. With the change applied locally, eight overlapping pairs each returned one 200 and one 409; restore advanced history version 91 to 92, and a stale edit returned 409. The temporary database was removed afterward, and the check made no production writes.

This addresses a high-severity same-owner data-integrity race. MongoDB's single-document atomic write behavior supports the version-predicate compare-and-set approach; see https://www.mongodb.com/docs/manual/core/write-operations-atomicity/.

The change is local and has not been deployed. The two-device real UI check and Windows-update restart scenario remain pending. Site24x7 outage alerts were confirmed by the user; recovery has not been independently verified.
