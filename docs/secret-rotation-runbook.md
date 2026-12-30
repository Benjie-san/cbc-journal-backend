# Secret Rotation Runbook

Production credentials live outside Git in the ACL-restricted directory:

- `C:\ProgramData\CBCJournal\config\backend.env`
- `C:\ProgramData\CBCJournal\config\firebase-service-account.json`

Never commit, paste into chat, or log the values of these files. After updating
any credential in `backend.env` or replacing `firebase-service-account.json`,
restart the `Journal Backend` scheduled task from an elevated PowerShell window
and verify `http://127.0.0.1:4000/health`, `http://127.0.0.1:4000/ready`, and
`https://api.cbcjournal.cc/health` all return `200 OK`.

## 1. `ESV_API_KEY`

- **Status note:** Recommended rotation on `api.esv.org` (previously shared
  during initial setup).
- **Downtime / client impact:** Brief restart (< 10 s). No user logout. If the
  key is temporarily invalid, clients automatically fall back to ASV.
- **Steps:**
  1. Generate a new API key on `api.esv.org` (keep the old key briefly if you
     want instant fallback while testing).
  2. Update `ESV_API_KEY` in `C:\ProgramData\CBCJournal\config\backend.env` and
     your local untracked `.env`.
  3. Restart `Journal Backend`:
     ```powershell
     Restart-ScheduledTask -TaskName "Journal Backend" # or Stop/Start
     ```
     (Or run `Stop-ScheduledTask -TaskName "Journal Backend"; Start-ScheduledTask -TaskName "Journal Backend"`.)
  4. Verify an authenticated ESV lookup in `https://app.cbcjournal.cc` succeeds.
  5. Revoke/delete the old key on `api.esv.org`.

## 2. `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`

- **Downtime / client impact:** Brief restart (< 10 s). Existing browser Web
  Push subscriptions signed with the old key become invalid — users must toggle
  reminders off and back on (re-subscribe) at `/settings/reminders`.
- **Steps:**
  1. Generate a fresh key pair locally:
     ```powershell
     npm run push:vapid
     ```
  2. Update `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (and confirm
     `VAPID_SUBJECT` and `PUSH_SCHEDULER_ENABLED=true`) in
     `C:\ProgramData\CBCJournal\config\backend.env`.
  3. Stop and start the `Journal Backend` scheduled task.
  4. Re-subscribe on `https://app.cbcjournal.cc/settings/reminders` and click
     **Send test notification**.
  5. Clear stale push subscriptions only if needed; the push service already
     auto-prunes `404`/`410` responses on send.

## 3. `JWT_SECRET`

- **Downtime / client impact:** Brief restart (< 10 s). Active backend JWTs
  signed with the previous secret immediately become invalid; web and mobile
  clients silently re-exchange a fresh backend JWT using their Firebase session
  on the next reload or sign-in refresh.
- **Steps:**
  1. Generate a 64-byte random hex secret:
     ```powershell
     node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))"
     ```
  2. Update `JWT_SECRET` in `C:\ProgramData\CBCJournal\config\backend.env`
     (and local `.env` if rotating dev too).
  3. Stop and start the `Journal Backend` scheduled task.
  4. Reload `https://app.cbcjournal.cc` and smoke-test sign-in/session restore
     and one mobile sync.

## 4. `firebase-service-account.json`

- **Downtime / client impact:** Zero downtime if rotated overlap-first; brief
  restart (< 10 s). No user data or passwords change.
- **Steps:**
  1. In **Firebase Console -> Project Settings -> Service accounts**, generate a
     new private key JSON file.
  2. Copy it to `C:\ProgramData\CBCJournal\config\firebase-service-account.json`
     (preserving ACL restrictions) and remove any downloaded copy from
     `Downloads`.
  3. Stop and start the `Journal Backend` scheduled task.
  4. Verify `POST /auth` works from web or mobile (checks Firebase Admin token
     verification).
  5. Revoke/delete the old key ID in Google Cloud IAM / Firebase Console.

## 5. Cloudflare Tunnel Credentials & Local MongoDB Auth

- **Cloudflare Tunnel (`cert.pem` / tunnel JSON):** Managed under
  `C:\Windows\System32\config\systemprofile\.cloudflared\`. Rotate via
  `cloudflared tunnel token` or by provisioning a replacement tunnel, updating
  `config.yml`, restarting the `Cloudflared` service, and confirming
  `https://api.cbcjournal.cc/health` returns `200 OK` before deleting the old
  tunnel credentials.
- **MongoDB local authentication (planned hardening):** When enabling `--auth`
  on localhost-bound MongoDB, create least-privilege database user(s) for
  `journal` first, update `MONGODB_URI` in `backend.env`, restart
  `Journal Backend`, verify `/ready` returns `200 OK`, and update backup script
  credentials in tandem. Keep backups tested with an isolated restore drill
  after the switch.
