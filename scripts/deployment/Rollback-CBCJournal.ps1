[CmdletBinding(DefaultParameterSetName = "Usage")]
param(
    [Parameter(ParameterSetName = "Backend", Mandatory = $true)]
    [switch]$Backend,

    [Parameter(ParameterSetName = "Web", Mandatory = $true)]
    [switch]$Web,

    [Parameter(ParameterSetName = "Admin", Mandatory = $true)]
    [switch]$Admin,

    [Parameter(ParameterSetName = "Backend")]
    [switch]$List,

    [Parameter(ParameterSetName = "Backend")]
    [string]$ToRelease,

    [switch]$SkipPublicHealthCheck,
    [string]$BaseDirectory = "C:\ProgramData\CBCJournal"
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

function Show-Usage {
    Write-Host "CBC Journal Rollback CLI" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Usage:"
    Write-Host "  cbcjournal-rollback -Backend -List                List slots and retained releases"
    Write-Host "  cbcjournal-rollback -Backend [-ToRelease <name>]  Swap back to standby slot or specific release"
    Write-Host "  cbcjournal-rollback -Web                          Show Cloudflare Pages rollback instructions"
    Write-Host "  cbcjournal-rollback -Admin                        Show Cloudflare Pages rollback instructions"
}

function Stop-BackendTask {
    param([Parameter(Mandatory = $true)][string]$TaskName)
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    if ($task.State -eq "Running") {
        Stop-ScheduledTask -TaskName $TaskName
        for ($attempt = 1; $attempt -le 20; $attempt++) {
            if ((Get-ScheduledTask -TaskName $TaskName).State -ne "Running") { return }
            Start-Sleep -Milliseconds 500
        }
        throw "The backend task '$TaskName' did not stop in time."
    }
}

function Show-BackendReleases {
    $slotState = Get-SlotState -BaseDirectory $BaseDirectory
    $releases = Get-RetainedReleases -BaseDirectory $BaseDirectory

    Write-Host "=== Backend Slots ===" -ForegroundColor Cyan
    $modeLabel = if ($slotState.Initialized) { "Blue/Green initialized" } else { "Legacy single-pointer (first Blue/Green deploy initializes slots)" }
    Write-Host "  Mode         : $modeLabel"
    Write-Host ("  Active slot  : {0} -> {1}" -f $slotState.ActiveSlot, $(if ($slotState.ActiveRelease) { $slotState.ActiveRelease } else { "(none)" })) -ForegroundColor Green
    Write-Host ("  Standby slot : {0} -> {1}" -f $slotState.StandbySlot, $(if ($slotState.StandbyRelease) { $slotState.StandbyRelease } else { "(none)" }))
    Write-Host ""
    Write-Host "=== Retained Releases ($($releases.Count)) ===" -ForegroundColor Cyan
    if ($releases.Count -eq 0) {
        Write-Host "  (none found in $BaseDirectory\releases)"
        return
    }
    foreach ($rel in $releases) {
        $tags = New-Object System.Collections.Generic.List[string]
        if ($rel -eq $slotState.ActiveRelease) { $tags.Add("ACTIVE:$($slotState.ActiveSlot)") }
        if ($rel -eq $slotState.StandbyRelease) { $tags.Add("STANDBY:$($slotState.StandbySlot)") }
        $tagStr = if ($tags.Count -gt 0) { "  [" + ($tags -join ", ") + "]" } else { "" }
        $color = if ($rel -eq $slotState.ActiveRelease) { "Green" } elseif ($rel -eq $slotState.StandbyRelease) { "Yellow" } else { "Gray" }
        Write-Host "  $rel$tagStr" -ForegroundColor $color
    }
}

function Invoke-BackendRollback {
    if ($List) {
        Show-BackendReleases
        return
    }

    Assert-Administrator

    $releaseRoot = Join-Path $BaseDirectory "releases"
    $slotsDir = Join-Path $BaseDirectory "slots"
    $activeSlotFile = Join-Path $BaseDirectory "active-slot.txt"
    $pointerFile = Join-Path $BaseDirectory "current-release.txt"
    $taskName = "Journal Backend"

    $slotState = Get-SlotState -BaseDirectory $BaseDirectory
    $previousSlot = $slotState.ActiveSlot
    $previousRelease = $slotState.ActiveRelease
    $targetSlot = $slotState.StandbySlot

    $targetRelease = if ($ToRelease) { $ToRelease.Trim() } else { $slotState.StandbyRelease }
    if (-not $targetRelease) {
        throw "No standby release is recorded. Run 'cbcjournal-rollback -Backend -List' and pass -ToRelease <name>."
    }
    Assert-ValidReleaseName -ReleaseName $targetRelease
    if ($targetRelease -eq $previousRelease) {
        throw "Target release '$targetRelease' is already the active release."
    }

    $targetPath = Join-Path $releaseRoot $targetRelease
    Assert-ReleaseChildPath -CandidatePath $targetPath -ReleaseRoot $releaseRoot
    if (-not (Test-Path -LiteralPath (Join-Path $targetPath "src\index.js") -PathType Leaf)) {
        throw "Target release is missing or incomplete: $targetRelease"
    }

    Write-Host "Rolling back backend: slot '$previousSlot' ($previousRelease) -> slot '$targetSlot' ($targetRelease)..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Path $slotsDir -Force | Out-Null

    $pointerChanged = $false
    $taskStopped = $false
    try {
        Stop-BackendTask -TaskName $taskName
        $taskStopped = $true

        if ($previousRelease) {
            Write-VerifiedTextFile -Path (Join-Path $slotsDir "$previousSlot-release.txt") -Content $previousRelease
        }
        Write-VerifiedTextFile -Path (Join-Path $slotsDir "$targetSlot-release.txt") -Content $targetRelease
        Write-VerifiedTextFile -Path $activeSlotFile -Content $targetSlot
        Write-VerifiedTextFile -Path $pointerFile -Content $targetRelease
        $pointerChanged = $true

        Start-ScheduledTask -TaskName $taskName
        $taskStopped = $false

        if (-not (Wait-ForHttp200 -Uri "http://127.0.0.1:4000/health" -Attempts 12 -DelaySeconds 3 -TimeoutSec 10)) {
            throw "Rollback target failed local /health check."
        }
        if (-not (Wait-ForHttp200 -Uri "http://127.0.0.1:4000/ready" -Attempts 12 -DelaySeconds 3 -TimeoutSec 10)) {
            throw "Rollback target failed local /ready check."
        }

        if (-not $SkipPublicHealthCheck) {
            $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
            $publicUrl = if ($repos.backend.healthUrl) { $repos.backend.healthUrl } else { "https://api.cbcjournal.cc/health" }
            if (-not (Wait-ForHttp200 -Uri $publicUrl -Attempts 6 -DelaySeconds 5 -TimeoutSec 10)) {
                Write-Warning "Local checks passed, but public check failed ($publicUrl). Inspect Cloudflared."
            } else {
                Write-Host "  [PASS] Public $publicUrl - HTTP 200" -ForegroundColor Green
            }
        }

        Write-Host ""
        Write-Host "Rollback SUCCEEDED!" -ForegroundColor Green
        Write-Host "  Active slot  : $targetSlot -> $targetRelease"
        Write-Host "  Standby slot : $previousSlot -> $(if ($previousRelease) { $previousRelease } else { '(none)' })"
    } catch {
        $rollbackError = $_
        if ($pointerChanged -and $previousRelease) {
            Write-Warning "Rollback target failed health checks; restoring previous slot '$previousSlot' ($previousRelease)."
            try {
                if (-not $taskStopped) { Stop-BackendTask -TaskName $taskName }
                Write-VerifiedTextFile -Path $activeSlotFile -Content $previousSlot
                Write-VerifiedTextFile -Path $pointerFile -Content $previousRelease
                Start-ScheduledTask -TaskName $taskName
                $taskStopped = $false
            } catch {
                Write-Warning "Failed to restore previous slot; inspect '$taskName' and slot pointers immediately."
            }
        } elseif ($taskStopped) {
            try { Start-ScheduledTask -TaskName $taskName } catch {}
        }
        throw $rollbackError
    }
}

function Show-CloudflareRollbackInstructions {
    param([Parameter(Mandatory = $true)][string]$Label, [Parameter(Mandatory = $true)][string]$ProjectHint)
    Write-Host "=== $Label Rollback (Cloudflare Pages) ===" -ForegroundColor Cyan
    Write-Host "Cloudflare Pages keeps immutable deployment snapshots for instant rollback:"
    Write-Host "  1. Open Cloudflare Dashboard -> Workers & Pages -> $ProjectHint -> Deployments."
    Write-Host "  2. Find the last known-good Production deployment."
    Write-Host "  3. Click '...' -> Rollback to this deployment."
    Write-Host "  4. Keep Git history aligned afterwards with:  git revert <bad-commit>  &&  git push origin main"
}

switch ($PSCmdlet.ParameterSetName) {
    "Backend" { Invoke-BackendRollback }
    "Web"     { Show-CloudflareRollbackInstructions -Label "Web (app.cbcjournal.cc)" -ProjectHint "cbc-journal-web" }
    "Admin"   { Show-CloudflareRollbackInstructions -Label "Admin (admin.cbcjournal.cc)" -ProjectHint "cbc-journal-admin" }
    default   { Show-Usage }
}
