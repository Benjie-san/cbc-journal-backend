[CmdletBinding()]
param(
    [string]$BaseDirectory = "C:\ProgramData\CBCJournal",
    [string]$BackupDirectory = ""
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

if ([string]::IsNullOrWhiteSpace($BackupDirectory)) {
    $BackupDirectory = Join-Path $env:USERPROFILE "MongoBackups\Journal"
}

function Get-HttpStatusSummary {
    param([Parameter(Mandatory = $true)][string]$Uri, [switch]$CheckSecurityHeaders)
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri $Uri -TimeoutSec 8 -ErrorAction Stop
        $extra = ""
        if ($CheckSecurityHeaders) {
            $csp = if ($resp.Headers["Content-Security-Policy"]) { "CSP:ok" } else { "CSP:missing" }
            $coop = if ($resp.Headers["Cross-Origin-Opener-Policy"]) { "COOP:ok" } else { "COOP:missing" }
            $extra = " ($csp, $coop)"
        }
        return [PSCustomObject]@{ Ok = ($resp.StatusCode -eq 200); Text = "HTTP $($resp.StatusCode)$extra" }
    } catch {
        return [PSCustomObject]@{ Ok = $false; Text = $_.Exception.Message }
    }
}

function Get-RepoSummary {
    param([string]$RepoPath)
    if ([string]::IsNullOrWhiteSpace($RepoPath)) {
        return "Not configured yet"
    }
    if (-not (Test-Path -LiteralPath $RepoPath -PathType Container)) {
        return "Path not found: $RepoPath"
    }
    try {
        $branch = (& git -C $RepoPath branch --show-current 2>$null).Trim()
        $sha = (& git -C $RepoPath rev-parse --short HEAD 2>$null).Trim()
        $dirty = @(& git -C $RepoPath status --porcelain --untracked-files=no 2>$null).Count
        $dirtyText = if ($dirty -gt 0) { "$dirty tracked modified" } else { "clean" }
        $ahead = (& git -C $RepoPath rev-list --count "origin/$branch..HEAD" 2>$null)
        $behind = (& git -C $RepoPath rev-list --count "HEAD..origin/$branch" 2>$null)
        $syncText = if ($ahead -or $behind) { "ahead $(($ahead | Select-Object -First 1).Trim()) / behind $(($behind | Select-Object -First 1).Trim())" } else { "no upstream" }
        return "$branch @ $sha ($dirtyText, $syncText)"
    } catch {
        return "Unable to inspect git repo at $RepoPath"
    }
}

function Get-FolderStats {
    param([string]$Path, [switch]$Recurse)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return [PSCustomObject]@{ Count = 0; Bytes = 0L }
    }
    if ($Recurse) {
        $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue)
    } else {
        $files = @(Get-ChildItem -LiteralPath $Path -File -ErrorAction SilentlyContinue)
    }
    $sum = 0L
    if ($files.Count -gt 0) {
        $measured = $files | Measure-Object -Property Length -Sum
        if ($null -ne $measured.Sum) { $sum = [long]$measured.Sum }
    }
    return [PSCustomObject]@{ Count = $files.Count; Bytes = $sum }
}

$slotState = Get-SlotState -BaseDirectory $BaseDirectory
$repos = Get-ReposConfig -BaseDirectory $BaseDirectory

Write-Host "=== Backend Runtime & Blue/Green Slots ===" -ForegroundColor Cyan
$slotMode = if ($slotState.Initialized) { "Blue/Green" } else { "Legacy single-pointer (Blue/Green initializes on next deploy)" }
Write-Host "  Slot mode     : $slotMode"
Write-Host ("  Active slot   : {0} -> {1}" -f $slotState.ActiveSlot, $(if ($slotState.ActiveRelease) { $slotState.ActiveRelease } else { "(none)" }))
Write-Host ("  Standby slot  : {0} -> {1}" -f $slotState.StandbySlot, $(if ($slotState.StandbyRelease) { $slotState.StandbyRelease } else { "(none)" }))

try {
    $task = Get-ScheduledTask -TaskName "Journal Backend" -ErrorAction Stop
    Write-Host "  Backend task  : $($task.State)" -ForegroundColor $(if ($task.State -eq "Running") { "Green" } else { "Yellow" })
} catch {
    Write-Host "  Backend task  : Elevated shell required to inspect task state" -ForegroundColor DarkGray
}

foreach ($svcName in @("MongoDB", "Cloudflared")) {
    $svc = Get-Service -Name $svcName -ErrorAction SilentlyContinue
    if ($svc) {
        Write-Host ("  Service {0,-11}: {1}" -f $svcName, $svc.Status) -ForegroundColor $(if ($svc.Status -eq "Running") { "Green" } else { "Red" })
    } else {
        Write-Host ("  Service {0,-11}: Not found" -f $svcName) -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "=== Backend Health Endpoints ===" -ForegroundColor Cyan
$endpoints = @(
    "http://127.0.0.1:4000/health",
    "http://127.0.0.1:4000/ready",
    $(if ($repos.backend.healthUrl) { $repos.backend.healthUrl } else { "https://api.cbcjournal.cc/health" }),
    $(if ($repos.backend.readyUrl) { $repos.backend.readyUrl } else { "https://api.cbcjournal.cc/ready" })
)
foreach ($ep in $endpoints) {
    $res = Get-HttpStatusSummary -Uri $ep
    Write-Host ("  {0,-36}: {1}" -f $ep, $res.Text) -ForegroundColor $(if ($res.Ok) { "Green" } else { "Red" })
}

Write-Host ""
Write-Host "=== Web, Admin & Mobile ===" -ForegroundColor Cyan
foreach ($key in @("web", "admin")) {
    $cfg = $repos.$key
    $label = if ($key -eq "web") { "Web" } else { "Admin" }
    $repoSummary = Get-RepoSummary -RepoPath $cfg.path
    if ([string]::IsNullOrWhiteSpace($cfg.path)) {
        Write-Host ("  {0,-6} repo  : {1}" -f $label, $repoSummary) -ForegroundColor DarkGray
    } else {
        Write-Host ("  {0,-6} repo  : {1}" -f $label, $repoSummary)
        if ($cfg.publicUrl) {
            $siteStatus = Get-HttpStatusSummary -Uri $cfg.publicUrl -CheckSecurityHeaders
            Write-Host ("  {0,-6} live  : {1} - {2}" -f $label, $cfg.publicUrl, $siteStatus.Text) -ForegroundColor $(if ($siteStatus.Ok) { "Green" } else { "Yellow" })
        }
    }
}
$mobilePath = if ($repos.PSObject.Properties.Name -contains "mobile") { $repos.mobile.path } else { "" }
Write-Host ("  Mobile repo  : {0}" -f (Get-RepoSummary -RepoPath $mobilePath))

Write-Host ""
Write-Host "=== Backups & Storage Hygiene ===" -ForegroundColor Cyan
$releasesDir = Join-Path $BaseDirectory "releases"
$logsDir = Join-Path $BaseDirectory "logs"
$releaseList = Get-RetainedReleases -BaseDirectory $BaseDirectory
$logStats = Get-FolderStats -Path $logsDir
$backupStats = Get-FolderStats -Path $BackupDirectory

$releasesBytes = 0L
foreach ($relName in $releaseList) {
    $relStats = Get-FolderStats -Path (Join-Path $releasesDir $relName) -Recurse
    $releasesBytes += $relStats.Bytes
}

if (Test-Path -LiteralPath $BackupDirectory -PathType Container) {
    $newestArchive = Get-ChildItem -LiteralPath $BackupDirectory -Filter "*.archive.gz" -File -ErrorAction SilentlyContinue |
        Sort-Object -Property LastWriteTime -Descending |
        Select-Object -First 1
    if ($newestArchive) {
        $ageHours = [math]::Round(((Get-Date) - $newestArchive.LastWriteTime).TotalHours, 1)
        $hasSha = Test-Path -LiteralPath "$($newestArchive.FullName).sha256" -PathType Leaf
        $shaLabel = if ($hasSha) { "sha256 sidecar present" } else { "MISSING sha256 sidecar" }
        Write-Host "  Latest backup: $($newestArchive.Name) (${ageHours}h ago, $shaLabel)" -ForegroundColor $(if ($ageHours -le 36 -and $hasSha) { "Green" } else { "Yellow" })
    } else {
        Write-Host "  Latest backup: No *.archive.gz found in $BackupDirectory" -ForegroundColor Yellow
    }
} else {
    Write-Host "  Latest backup: Directory not found ($BackupDirectory)" -ForegroundColor Yellow
}

Write-Host ("  Releases     : {0} release(s), {1}" -f $releaseList.Count, (Format-ByteSize -Bytes $releasesBytes))
Write-Host ("  Logs         : {0} file(s), {1}" -f $logStats.Count, (Format-ByteSize -Bytes $logStats.Bytes))
Write-Host ("  MongoBackups : {0} file(s), {1}" -f $backupStats.Count, (Format-ByteSize -Bytes $backupStats.Bytes))
