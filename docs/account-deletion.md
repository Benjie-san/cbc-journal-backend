# Account deletion

Date: 2026-09-18

`POST /auth/delete` is protected by the normal backend JWT. The request body
cannot choose a user; deletion identity comes only from the verified token.

The deletion sequence is intentionally retry-safe and privacy-first:

1. Load the authenticated MongoDB user.
2. Resolve that user's current journal IDs.
3. Delete version snapshots for those IDs.
4. Delete the user's reading completions and journals.
5. Delete the Firebase identity, treating an already-missing identity as
   success.
6. Delete the MongoDB user last.

If a step fails, later steps do not run and the MongoDB user remains available
to authenticate a retry. Repeating completed `deleteMany` operations is safe.
Responses and logs do not include journal content, tokens, email addresses, or
provider error messages.

Permanent journal deletion now removes its version snapshots before removing
the ownership-bearing journal record. This prevents new inaccessible snapshots.

## Historical orphan snapshots

A read-only production count on 2026-09-18 found 379 journal-version records,
including 63 historical records whose parent journal had already been
permanently deleted. Those records no longer contain enough ownership metadata
to associate them with a specific account. They were not deleted as part of
this implementation.

Deleting all orphan snapshots is logically consistent with permanent deletion,
but it is a separate production-data cleanup. Take and verify a fresh backup,
recount the candidates, obtain explicit approval, delete only snapshots with no
matching journal, and verify the resulting count.

Encrypted backups can still retain previously deleted data until their normal
retention or manual disposal. Account deletion does not rewrite historical
backup archives.
