$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

$passed = 0
$failed = 0

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if ($Condition) {
        $script:passed++
        Write-Host "  [PASS] $Message" -ForegroundColor Green
    } else {
        $script:failed++
        Write-Host "  [FAIL] $Message" -ForegroundColor Red
    }
}

function Assert-Throws {
    param([scriptblock]$Action, [string]$Message)
    $threw = $false
    try {
        & $Action
    } catch {
        $threw = $true
    }
    Assert-True -Condition $threw -Message $Message
}

Write-Host "=== 1. PowerShell AST Syntax Check ===" -ForegroundColor Cyan
$psFiles = Get-ChildItem -LiteralPath $PSScriptRoot -Filter "*.ps1" -File | Sort-Object Name
foreach ($file in $psFiles) {
    $tokens = $null
    $errors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
    $errMsg = if ($errors -and $errors.Count -gt 0) { $errors[0].Message } else { "" }
    Assert-True -Condition ($errors.Count -eq 0) -Message "AST parse $($file.Name) $errMsg"
}

$tempRoot = Join-Path $env:TEMP ("cbc-deploy-test-{0}" -f [Guid]::NewGuid().ToString("N"))
try {
    New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

    Write-Host ""
    Write-Host "=== 2. Slot & Path Safety Helpers ===" -ForegroundColor Cyan
    Assert-True ((Get-OppositeSlot "blue") -eq "green") "Get-OppositeSlot blue -> green"
    Assert-True ((Get-OppositeSlot "green") -eq "blue") "Get-OppositeSlot green -> blue"
    Assert-Throws { Get-OppositeSlot "red" } "Get-OppositeSlot rejects invalid slot"

    Assert-ValidReleaseName "20261230-060348-8c62ea39a9b7"
    $passed++
    Write-Host "  [PASS] Assert-ValidReleaseName accepts valid release" -ForegroundColor Green
    Assert-Throws { Assert-ValidReleaseName "../evil" } "Assert-ValidReleaseName rejects traversal"

    $relRoot = Join-Path $tempRoot "releases"
    Assert-ReleaseChildPath -CandidatePath (Join-Path $relRoot "20261230-060348-8c62ea39a9b7") -ReleaseRoot $relRoot
    $passed++
    Write-Host "  [PASS] Assert-ReleaseChildPath accepts valid child" -ForegroundColor Green
    Assert-Throws { Assert-ReleaseChildPath -CandidatePath (Join-Path $tempRoot "outside") -ReleaseRoot $relRoot } "Assert-ReleaseChildPath rejects escape"

    Write-Host ""
    Write-Host "=== 3. Get-SlotState (Legacy & Blue/Green) ===" -ForegroundColor Cyan
    $legacyDir = Join-Path $tempRoot "legacy"
    New-Item -ItemType Directory -Path $legacyDir -Force | Out-Null
    Write-VerifiedTextFile -Path (Join-Path $legacyDir "current-release.txt") -Content "20261230-060348-8c62ea39a9b7"
    $legacyState = Get-SlotState -BaseDirectory $legacyDir
    Assert-True (-not $legacyState.Initialized) "Legacy host reports Initialized=false"
    Assert-True ($legacyState.ActiveSlot -eq "blue") "Legacy host treats blue as active"
    Assert-True ($legacyState.ActiveRelease -eq "20261230-060348-8c62ea39a9b7") "Legacy host reads current-release.txt"
    Assert-True ($legacyState.StandbySlot -eq "green") "Legacy host sets green as standby"

    $bgDir = Join-Path $tempRoot "bluegreen"
    New-Item -ItemType Directory -Path (Join-Path $bgDir "slots") -Force | Out-Null
    Write-VerifiedTextFile -Path (Join-Path $bgDir "active-slot.txt") -Content "green"
    Write-VerifiedTextFile -Path (Join-Path $bgDir "slots\blue-release.txt") -Content "20261229-000000-aaaaaaaaaaaa"
    Write-VerifiedTextFile -Path (Join-Path $bgDir "slots\green-release.txt") -Content "20261230-060348-bbbbbbbbbbbb"
    $bgState = Get-SlotState -BaseDirectory $bgDir
    Assert-True ($bgState.Initialized) "Blue/Green host reports Initialized=true"
    Assert-True ($bgState.ActiveSlot -eq "green") "Blue/Green active slot is green"
    Assert-True ($bgState.ActiveRelease -eq "20261230-060348-bbbbbbbbbbbb") "Blue/Green active release matches green"
    Assert-True ($bgState.StandbySlot -eq "blue") "Blue/Green standby slot is blue"
    Assert-True ($bgState.StandbyRelease -eq "20261229-000000-aaaaaaaaaaaa") "Blue/Green standby release matches blue"

    Write-Host ""
    Write-Host "=== 4. Retention Policy Helpers ===" -ForegroundColor Cyan
    $releases = @(
        "20261201-010000-111111111111",
        "20261202-010000-222222222222",
        "20261203-010000-333333333333",
        "20261204-010000-444444444444",
        "20261205-010000-555555555555",
        "20261206-010000-666666666666",
        "20261207-010000-777777777777",
        "20261208-010000-888888888888"
    )
    $prunedRel = Select-PrunableReleases -Releases $releases -KeepCount 5 -ProtectedReleases @("20261201-010000-111111111111")
    Assert-True ($prunedRel.Count -eq 2) "Releases: keeps newest 5 + protected oldest (prunes 2 of 8)"
    Assert-True ($prunedRel -notcontains "20261201-010000-111111111111") "Releases: never prunes protected standby release"
    Assert-True ($prunedRel -contains "20261202-010000-222222222222") "Releases: prunes unprotected old release"

    $now = [DateTime]::new(2027, 1, 1, 12, 0, 0)
    $logsDir = Join-Path $tempRoot "logs"
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
    foreach ($n in @("backend-2026-10-01.log", "backend-2026-11-15.log", "backend-2027-01-01.log", "notes.txt")) {
        [IO.File]::WriteAllText((Join-Path $logsDir $n), "log", [Text.UTF8Encoding]::new($false))
    }
    $logObjs = Get-ChildItem -LiteralPath $logsDir -File
    $prunedLogs = Select-PrunableLogs -Files $logObjs -KeepDays 60 -Now $now
    Assert-True ($prunedLogs.Count -eq 1 -and $prunedLogs[0].Name -eq "backend-2026-10-01.log") "Logs: prunes only logs > 60d old, preserves today & non-matching files"

    $bakDir = Join-Path $tempRoot "backups"
    New-Item -ItemType Directory -Path $bakDir -Force | Out-Null
    $bakNames = @(
        "journal-2026-10-01_02-00-00.archive.gz",
        "journal-2026-10-01_02-00-00.archive.gz.sha256",
        "journal-2026-10-02_02-00-00.archive.gz",
        "journal-2026-10-02_02-00-00.archive.gz.sha256",
        "journal-2026-10-02_02-00-00.archive.gz.age",
        "journal-2026-12-20_02-00-00.archive.gz",
        "journal-2026-12-20_02-00-00.archive.gz.sha256",
        "backup-history.log",
        "encrypted-backup-history.log"
    )
    foreach ($n in $bakNames) {
        [IO.File]::WriteAllText((Join-Path $bakDir $n), "data", [Text.UTF8Encoding]::new($false))
    }
    $bakObjs = Get-ChildItem -LiteralPath $bakDir -File
    $prunedBaks = @(Select-PrunableBackups -Files $bakObjs -KeepDays 30 -Now $now | ForEach-Object { $_.Name })
    Assert-True ($prunedBaks.Count -eq 2) "Backups: prunes old non-monthly archive + paired .sha256"
    Assert-True ($prunedBaks -contains "journal-2026-10-02_02-00-00.archive.gz") "Backups: prunes Oct 2 archive"
    Assert-True ($prunedBaks -contains "journal-2026-10-02_02-00-00.archive.gz.sha256") "Backups: prunes paired Oct 2 .sha256"
    Assert-True ($prunedBaks -notcontains "journal-2026-10-01_02-00-00.archive.gz") "Backups: keeps earliest-of-month Oct 1"
    Assert-True ($prunedBaks -notcontains "journal-2026-10-02_02-00-00.archive.gz.age") "Backups: never touches .age files"
    Assert-True ($prunedBaks -notcontains "backup-history.log") "Backups: never touches backup-history.log"
    Assert-True ($prunedBaks -notcontains "encrypted-backup-history.log") "Backups: never touches encrypted-backup-history.log"

    Write-Host ""
    Write-Host "=== 5. cbc-dev Non-Interactive Smoke Checks ===" -ForegroundColor Cyan
    $cliPath = Join-Path $PSScriptRoot "Start-CBCDevCli.ps1"
    $psExe = "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
    $helpOut = (& $psExe -NoProfile -ExecutionPolicy Bypass -File $cliPath -Command "/help" | Out-String)
    Assert-True ($LASTEXITCODE -eq 0 -and $helpOut -match "/deploy" -and $helpOut -match "/rollback") "cbc-dev /help succeeds and lists core commands"
    $cfgOut = (& $psExe -NoProfile -ExecutionPolicy Bypass -File $cliPath -Command "/config" | Out-String)
    Assert-True ($LASTEXITCODE -eq 0 -and $cfgOut -match "repos.json" -and $cfgOut -notmatch "JWT_SECRET=") "cbc-dev /config succeeds without exposing secrets"
} finally {
    if (Test-Path -LiteralPath $tempRoot -PathType Container) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ""
Write-Host "Summary: $passed passed, $failed failed." -ForegroundColor $(if ($failed -eq 0) { "Green" } else { "Red" })
if ($failed -gt 0) {
    exit 1
}
