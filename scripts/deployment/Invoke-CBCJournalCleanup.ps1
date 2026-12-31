[CmdletBinding()]
param(
    [switch]$Apply,
    [int]$KeepReleases = 5,
    [int]$KeepLogDays = 60,
    [int]$KeepBackupDays = 30,
    [string]$BaseDirectory = "C:\ProgramData\CBCJournal",
    [string]$BackupDirectory = ""
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

if ([string]::IsNullOrWhiteSpace($BackupDirectory)) {
    $BackupDirectory = Join-Path $env:USERPROFILE "MongoBackups\Journal"
}

function Get-DirectorySizeBytes {
    param([Parameter(Mandatory = $true)][string]$Path)
    $sum = 0L
    $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -ErrorAction SilentlyContinue)
    if ($files.Count -gt 0) {
        $measured = $files | Measure-Object -Property Length -Sum
        if ($null -ne $measured.Sum) { $sum = [long]$measured.Sum }
    }
    return $sum
}

$slotState = Get-SlotState -BaseDirectory $BaseDirectory
$releaseRoot = Join-Path $BaseDirectory "releases"
$logsDir = Join-Path $BaseDirectory "logs"

$allReleases = Get-RetainedReleases -BaseDirectory $BaseDirectory
$protectedReleases = @($slotState.ActiveRelease, $slotState.StandbyRelease, $slotState.CurrentRelease)
$prunableReleases = Select-PrunableReleases -Releases $allReleases -KeepCount $KeepReleases -ProtectedReleases $protectedReleases

$logFiles = if (Test-Path -LiteralPath $logsDir -PathType Container) {
    @(Get-ChildItem -LiteralPath $logsDir -File -ErrorAction SilentlyContinue)
} else { @() }
$prunableLogs = Select-PrunableLogs -Files $logFiles -KeepDays $KeepLogDays

$backupFiles = if (Test-Path -LiteralPath $BackupDirectory -PathType Container) {
    @(Get-ChildItem -LiteralPath $BackupDirectory -File -ErrorAction SilentlyContinue)
} else { @() }
$prunableBackups = Select-PrunableBackups -Files $backupFiles -KeepDays $KeepBackupDays

$releaseBytes = 0L
foreach ($rel in $prunableReleases) {
    $relPath = Join-Path $releaseRoot $rel
    $releaseBytes += Get-DirectorySizeBytes -Path $relPath
}
$logBytes = 0L
foreach ($lf in $prunableLogs) { $logBytes += [long]$lf.Length }
$backupBytes = 0L
foreach ($bf in $prunableBackups) { $backupBytes += [long]$bf.Length }
$totalBytes = $releaseBytes + $logBytes + $backupBytes

Write-Host "=== CBC Journal Retention Cleanup ===" -ForegroundColor Cyan
Write-Host "  Policy: keep $KeepReleases releases (+active/standby), $KeepLogDays days of logs (+today), $KeepBackupDays days of local backups (+earliest per month; .age & history logs untouched)"
Write-Host ""

Write-Host ("Releases to prune: {0} / {1} ({2})" -f $prunableReleases.Count, $allReleases.Count, (Format-ByteSize -Bytes $releaseBytes)) -ForegroundColor Yellow
foreach ($rel in $prunableReleases) {
    Write-Host "  - releases\$rel"
}

Write-Host ("Logs to prune    : {0} / {1} ({2})" -f $prunableLogs.Count, $logFiles.Count, (Format-ByteSize -Bytes $logBytes)) -ForegroundColor Yellow
if ($prunableLogs.Count -le 10) {
    foreach ($lf in $prunableLogs) { Write-Host "  - logs\$($lf.Name)" }
} else {
    Write-Host "  - $($prunableLogs[0].Name) ... $($prunableLogs[$prunableLogs.Count - 1].Name)"
}

Write-Host ("Backups to prune : {0} file(s) ({1})" -f $prunableBackups.Count, (Format-ByteSize -Bytes $backupBytes)) -ForegroundColor Yellow
if ($prunableBackups.Count -le 10) {
    foreach ($bf in $prunableBackups) { Write-Host "  - $($bf.Name)" }
} else {
    Write-Host "  - $($prunableBackups[0].Name) ... $($prunableBackups[$prunableBackups.Count - 1].Name)"
}

Write-Host ""
Write-Host ("Total reclaimable: {0}" -f (Format-ByteSize -Bytes $totalBytes)) -ForegroundColor Cyan

if (-not $Apply) {
    Write-Host "Preview only -- no files deleted. Re-run with -Apply to prune." -ForegroundColor Green
    return
}

if ($prunableReleases.Count -gt 0 -or $prunableLogs.Count -gt 0) {
    Assert-Administrator
}

$reclaimed = 0L
foreach ($rel in $prunableReleases) {
    $relPath = Join-Path $releaseRoot $rel
    Assert-ReleaseChildPath -CandidatePath $relPath -ReleaseRoot $releaseRoot
    if ($rel -in $protectedReleases) {
        throw "Safety abort: refusing to delete protected release $rel"
    }
    $size = Get-DirectorySizeBytes -Path $relPath
    Remove-Item -LiteralPath $relPath -Recurse -Force
    $reclaimed += $size
}

foreach ($lf in $prunableLogs) {
    Assert-ChildPath -CandidatePath $lf.FullName -ParentDirectory $logsDir
    $size = [long]$lf.Length
    Remove-Item -LiteralPath $lf.FullName -Force
    $reclaimed += $size
}

foreach ($bf in $prunableBackups) {
    Assert-ChildPath -CandidatePath $bf.FullName -ParentDirectory $BackupDirectory
    if ($bf.Name -like "*.age" -or $bf.Name -like "*history*.log") {
        throw "Safety abort: refusing to delete protected backup file $($bf.Name)"
    }
    $size = [long]$bf.Length
    Remove-Item -LiteralPath $bf.FullName -Force
    $reclaimed += $size
}

Write-Host ("Cleanup complete -- reclaimed {0}." -f (Format-ByteSize -Bytes $reclaimed)) -ForegroundColor Green
