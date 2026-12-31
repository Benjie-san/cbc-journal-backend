# CBC Journal deployment & DevOps CLI

The backend source checkout is not the production runtime. Production runs an immutable exported release under `C:\ProgramData\CBCJournal\releases`, managed by Blue/Green slots (`blue` / `green`) with backward compatibility for the original `current-release.txt` pointer.

## One-time installation / upgrade

From an elevated PowerShell window:

```powershell
& .\scripts\deployment\Install-CBCJournalDeployment.ps1
```

The installer:

- copies all DevOps scripts and CLI wrappers (`cbc-dev`, `cbcjournal-deploy`, `cbcjournal-rollback`, `cbcjournal-status`, `cbcjournal-cleanup`) into `C:\ProgramData\CBCJournal\bin`;
- creates `C:\ProgramData\CBCJournal\slots` for Blue/Green slot pointers;
- creates ACL-restricted `config\repos.json` (backend, web, admin, mobile paths) without overwriting existing `backend.env` or `firebase-service-account.json`;
- puts `C:\ProgramData\CBCJournal\bin` on the machine `PATH`; and
- registers the `Journal Backend` scheduled task under `SYSTEM`.

Use `-UpdateCredentials` only when intentionally recopying `.env` and `firebase-service-account.json` from the repo checkout, and `-UpdateRepoConfig` only when refreshing `config\repos.json`.

## Interactive DevOps CLI (`cbc-dev start`)

Launch the unified interactive shell from any terminal:

```powershell
cbc-dev start
```

Inside the REPL prompt (`cbc-dev>`), use slash commands:

- `/help` -- list all commands
- `/apps` -- show ecosystem repo paths, branch, dirty state, and ahead/behind counts
- `/status` -- show backend slots/services, health endpoints, web/admin/mobile state, backup age, and storage usage
- `/ready` -- quick local + public `/health` and `/ready` check
- `/deploy <backend|web|admin> [--dry-run] [--skip-push] [--skip-public]`
- `/rollback <backend|web|admin> [--list] [--to <release>]`
- `/releases` -- list Blue/Green slots and retained backend releases
- `/logs [backend] [--tail N] [--follow]` -- tail today's backend log
- `/test <backend|mobile|deployment>` -- run test suites
- `/build <web|admin|mobile>` -- run production builds & checks
- `/cleanup [--apply]` -- preview (or apply) retention cleanup
- `/config` -- print non-secret config & slot file locations
- `/clear` -- clear screen and redraw banner
- `/exit` -- exit shell (running services keep going)

## Direct one-shot commands

### Deploy (`cbcjournal-deploy`)

```powershell
# Backend (Blue/Green: isolated test -> build -> staging on :4001 -> cutover to :4000)
cbcjournal-deploy -Backend -DryRun
cbcjournal-deploy -Backend

# Web & Admin (Cloudflare Pages Git-connected gated deploy)
cbcjournal-deploy -Web -DryRun
cbcjournal-deploy -Web
cbcjournal-deploy -Admin -DryRun
```

**Backend Blue/Green workflow:**
1. Requires `main` branch with zero dirty **tracked** files (untracked files such as `data/2027 Pages/` are safely ignored because tests and exports run strictly from committed `HEAD`).
2. Runs `npm ci --include=dev`, `npm run check:env`, and `npm test` inside an isolated temp export of `HEAD`.
3. Builds an immutable release into `C:\ProgramData\CBCJournal\releases\<timestamp>-<sha12>`.
4. Boots the **inactive** slot (`blue` or `green`) on staging port `127.0.0.1:4001` with `PUSH_SCHEDULER_ENABLED=false` (never sending duplicate reminders) and runs smoke checks (`/health`, `/ready`, `/content/config`, and `CORS_ORIGIN`). If pre-flight fails, live port `4000` is **never stopped**.
5. Stops `Journal Backend`, swaps `active-slot.txt` and `current-release.txt` (~2 s), starts the task, and re-verifies local `/health`, `/ready`, `/content/config`, CORS, and public `https://api.cbcjournal.cc/health`. Post-cutover failures roll back automatically to the previous slot.

**Web / Admin workflow:**
- Validates branch (`main`) and clean tracked tree, runs `typecheck`, `build` (with `VITE_API_BASE_URL`), and `check:dist`.
- Unless `-DryRun` or `-SkipPush`, pushes `main` to trigger Cloudflare Pages deployment, then verifies live HTTPS `200`, `Content-Security-Policy`, `Cross-Origin-Opener-Policy`, and `/sw.js` (web).

### Rollback (`cbcjournal-rollback`)

```powershell
cbcjournal-rollback -Backend -List                 # show slots & retained releases
cbcjournal-rollback -Backend                       # swap back to standby slot
cbcjournal-rollback -Backend -ToRelease <name>     # roll back to any retained release
cbcjournal-rollback -Web                           # Cloudflare Pages rollback instructions
cbcjournal-rollback -Admin                         # Cloudflare Pages rollback instructions
```

### Status (`cbcjournal-status`)

```powershell
cbcjournal-status
```

Read-only report covering Blue/Green slots, `Journal Backend` task, `MongoDB` and `Cloudflared` services, local + public health/readiness endpoints, Web/Admin/Mobile Git status, latest local MongoDB backup age & sidecar check, and disk usage for releases, logs, and backups.

### Retention Cleanup (`cbcjournal-cleanup`)

Default retention policy:
- **Releases**: keep newest **5** + active slot + standby slot + `current-release.txt`.
- **Logs**: keep last **60 days** + today's log.
- **Local backups**: keep last **30 days** of `*.archive.gz` (+ `.sha256`) + **earliest archive of every calendar month** permanently. Never deletes `.age` encrypted backups or history logs.

```powershell
cbcjournal-cleanup            # preview only (deletes nothing)
cbcjournal-cleanup -Apply     # execute pruning (requires elevated shell for releases/logs)
```

## Runtime Layout

```text
C:\ProgramData\CBCJournal\
  bin\                  CLI scripts & .cmd wrappers
  config\
    backend.env         ACL-restricted production env
    firebase-service-account.json
    repository-path.txt
    repos.json          Paths & URLs for backend, web, admin, mobile
  slots\
    blue-release.txt
    green-release.txt
  releases\
    YYYYMMDD-HHmmss-<commit>\
  logs\
  active-slot.txt
  current-release.txt   Mirrored for backward compatibility
```

## Verification

```powershell
cbcjournal-status
Get-ScheduledTask -TaskName "Journal Backend"
```
