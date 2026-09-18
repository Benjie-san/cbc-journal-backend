# CBC Journal session lifecycle

Last updated: 2026-09-18

## Backend and client sessions

- The backend issues a JWT that expires after seven days. The mobile client
  stores that backend token in Expo SecureStore, not ordinary application
  storage.
- The client does not use a backend refresh token. When the backend JWT is
  absent or expired, it obtains a fresh Firebase ID token from the current
  Firebase session and exchanges it at `POST /auth`. The backend verifies the
  Firebase token with `checkRevoked=true` and issues a new seven-day backend
  JWT. If the Firebase session is no longer valid, the user must authenticate
  again.

## Logout and revocation

The Settings screen offers two intentionally different actions:

- **Log out on this device** signs out of Firebase locally, deletes the
  SecureStore backend token, and clears local session data. It does not revoke
  sessions on other devices.
- **Log out everywhere** first makes a best-effort `POST /auth/revoke` request,
  then performs the same local cleanup. A network outage does not prevent local
  sign-out, but it can prevent the global revocation; the user must retry while
  online if revoking every device is required.

`POST /auth/revoke` is the server-side operation: it revokes the user's
Firebase refresh tokens, increments the MongoDB `tokenVersion`, and saves it.
Every protected request compares the JWT's version with the stored version, so
existing backend JWTs for that user are rejected. Calling this endpoint alone
does not sign the client out of Firebase or remove its SecureStore value; the
client must do those actions separately. When another active client receives
the resulting `Session revoked` response, the current mobile API client removes
its backend token and signs out of Firebase.

## JWT secret rotation

The backend currently accepts one active JWT secret and does not use overlapping
keys, issuer/audience changes, or a key identifier. Keep code releases
immutable and rotate the runtime secret separately as follows:

1. Make a protected recovery copy/value of the current secret.
2. Update only `JWT_SECRET` in the ACL-restricted
   `C:\ProgramData\CBCJournal\config\backend.env`; never copy a secret into
   the repository or OneDrive, and never print it.
3. Restart the scheduled backend task, then verify health/readiness and a
   client session exchange through `/auth`.

Changing the active secret invalidates **all** backend JWTs signed with the
previous secret, including unexpired tokens. Clients recover through `/auth` if
their Firebase session remains valid; otherwise they may see temporary
reauthentication or offline errors until network access and a fresh Firebase
login are available.

Restoring the previous secret is an emergency credential rollback, not an
ordinary code-release rollback. While it is active, old unexpired backend JWTs
temporarily validate again. Treat that as an explicit security decision and
rotate to a new secret afterward. Do not record secret values in documentation,
source control, or logs.
