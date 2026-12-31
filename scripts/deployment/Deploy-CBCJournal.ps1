[CmdletBinding(DefaultParameterSetName = "Usage")]
param(
    [Parameter(ParameterSetName = "Backend", Mandatory = $true)]
    [switch]$Backend,

    [Parameter(ParameterSetName = "Web", Mandatory = $true)]
    [switch]$Web,

    [Parameter(ParameterSetName = "Admin", Mandatory = $true)]
    [switch]$Admin,

    [string]$RepositoryPath,
    [switch]$DryRun,
    [switch]$SkipPublicHealthCheck,
    [switch]$SkipPush,
    [int]$StagingPort = 4001,
    [string]$BaseDirectory = "C:\ProgramData\CBCJournal"
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

function Show-Usage {
    Write-Host "CBC Journal Unified Deployment CLI" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Usage:"
    Write-Host "  cbcjournal-deploy -Backend [-DryRun] [-RepositoryPath <path>] [-StagingPort 4001] [-SkipPublicHealthCheck]"
    Write-Host "  cbcjournal-deploy -Web     [-DryRun] [-SkipPush] [-RepositoryPath <path>] [-SkipPublicHealthCheck]"
    Write-Host "  cbcjournal-deploy -Admin   [-DryRun] [-SkipPush] [-RepositoryPath <path>] [-SkipPublicHealthCheck]"
    Write-Host ""
    Write-Host "Tip: Launch the interactive CLI with:  cbc-dev start"
}

function Test-LocalPortInUse {
    param([int]$Port)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        $connected = $async.AsyncWaitHandle.WaitOne(500, $false)
        if ($connected -and $client.Connected) {
            $client.EndConnect($async)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-PackageScripts {
    param([Parameter(Mandatory = $true)][string]$RepoPath)
    $pkgPath = Join-Path $RepoPath "package.json"
    if (-not (Test-Path -LiteralPath $pkgPath -PathType Leaf)) {
        return @()
    }
    $pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
    if ($null -eq $pkg.scripts) {
        return @()
    }
    return @($pkg.scripts.PSObject.Properties.Name)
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

function Write-SmokeCheckResults {
    param([Parameter(Mandatory = $true)]$Result)
    foreach ($check in $Result.Checks) {
        $badge = if ($check.Passed) { "PASS" } else { "FAIL" }
        $color = if ($check.Passed) { "Green" } else { "Red" }
        Write-Host ("  [{0}] {1} - {2}" -f $badge, $check.Name, $check.Detail) -ForegroundColor $color
    }
}

function Invoke-BackendDeploy {
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    $repoPath = if ($RepositoryPath) { $RepositoryPath } else { $repos.backend.path }
    if ([string]::IsNullOrWhiteSpace($repoPath) -or -not (Test-Path -LiteralPath $repoPath -PathType Container)) {
        throw "Backend repository path is missing or invalid: '$repoPath'. Pass -RepositoryPath or update $BaseDirectory\config\repos.json."
    }
    $repoPath = (Resolve-Path -LiteralPath $repoPath).Path

    $expectedBranch = if ($repos.backend.branch) { $repos.backend.branch } else { "main" }
    $branch = (& git -C $repoPath branch --show-current).Trim()
    if ($LASTEXITCODE -ne 0 -or $branch -ne $expectedBranch) {
        throw "Backend deployment requires the repository to be on '$expectedBranch'. Current branch: '$branch'"
    }

    $trackedDirty = (& git -C $repoPath status --porcelain --untracked-files=no)
    if ($LASTEXITCODE -ne 0) {
        throw "Unable to inspect git status in $repoPath"
    }
    if ($trackedDirty) {
        throw "Backend deployment requires zero uncommitted tracked changes. Commit or stash tracked edits first."
    }

    $untracked = (& git -C $repoPath ls-files --others --exclude-standard)
    if ($LASTEXITCODE -eq 0 -and $untracked) {
        $untrackedCount = @($untracked).Count
        Write-Host "[info] Ignoring $untrackedCount untracked path(s) -- testing & exporting strictly from committed HEAD." -ForegroundColor DarkGray
    }

    $commit = (& git -C $repoPath rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[0-9a-f]{40}$') {
        throw "Unable to resolve HEAD commit SHA."
    }
    $shortSha = $commit.Substring(0, 12)
    Write-Host "Deploying backend commit $shortSha ($expectedBranch)..." -ForegroundColor Cyan

    # Step 1: Isolated test run strictly from committed HEAD
    $testWorkDir = Join-Path $env:TEMP ("cbc-backend-test-{0}" -f [Guid]::NewGuid().ToString("N"))
    $testArchive = "$testWorkDir.zip"
    try {
        New-Item -ItemType Directory -Path $testWorkDir -Force | Out-Null
        Invoke-CheckedCommand -FilePath "git.exe" -ArgumentList @(
            "-C", $repoPath, "archive", "--format=zip", "--output=$testArchive", $commit
        )
        Expand-Archive -LiteralPath $testArchive -DestinationPath $testWorkDir -Force
        Remove-Item -LiteralPath $testArchive -Force
        $testArchive = $null

        Write-Host "Running isolated npm ci & tests on exact commit $shortSha..."
        Push-Location $testWorkDir
        try {
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("ci", "--include=dev", "--no-audit", "--no-fund")
            $scripts = Get-PackageScripts -RepoPath $testWorkDir
            if ($scripts -contains "check:env") {
                Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "check:env")
            }
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("test")
        } finally {
            Pop-Location
        }
    } finally {
        if ($testArchive -and (Test-Path -LiteralPath $testArchive -PathType Leaf)) {
            Remove-Item -LiteralPath $testArchive -Force -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $testWorkDir -PathType Container) {
            Remove-Item -LiteralPath $testWorkDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    $slotState = Get-SlotState -BaseDirectory $BaseDirectory
    $activeSlot = $slotState.ActiveSlot
    $standbySlot = $slotState.StandbySlot
    $previousRelease = $slotState.ActiveRelease

    if ($DryRun) {
        Write-Host ""
        Write-Host "Dry-run PASSED for backend commit $shortSha." -ForegroundColor Green
        Write-Host "  Active slot : $activeSlot ($previousRelease)"
        Write-Host "  Target slot : $standbySlot (pre-flight staging on 127.0.0.1:$StagingPort, then cutover to :4000)"
        Write-Host "No production slots, releases, or tasks were modified."
        return
    }

    Assert-Administrator

    $releaseRoot = Join-Path $BaseDirectory "releases"
    $slotsDir = Join-Path $BaseDirectory "slots"
    $activeSlotFile = Join-Path $BaseDirectory "active-slot.txt"
    $pointerFile = Join-Path $BaseDirectory "current-release.txt"
    $envFile = Join-Path $BaseDirectory "config\backend.env"
    $serviceAccountFile = Join-Path $BaseDirectory "config\firebase-service-account.json"
    $nodeExe = "C:\Program Files\nodejs\node.exe"
    $taskName = "Journal Backend"

    foreach ($reqFile in @($nodeExe, $envFile, $serviceAccountFile)) {
        if (-not (Test-Path -LiteralPath $reqFile -PathType Leaf)) {
            throw "Required production file is missing: $reqFile"
        }
    }

    $releaseName = "{0}-{1}" -f (Get-Date -Format "yyyyMMdd-HHmmss"), $shortSha
    $stagingPath = Join-Path $releaseRoot (".staging-" + $releaseName)
    $releasePath = Join-Path $releaseRoot $releaseName
    Assert-ReleaseChildPath -CandidatePath $stagingPath -ReleaseRoot $releaseRoot
    Assert-ReleaseChildPath -CandidatePath $releasePath -ReleaseRoot $releaseRoot
    if ((Test-Path -LiteralPath $stagingPath) -or (Test-Path -LiteralPath $releasePath)) {
        throw "Release path already exists: $releaseName"
    }

    $archivePath = $null
    $stagingProc = $null
    $stagingOutLog = $null
    $stagingErrLog = $null
    $pointerChanged = $false
    $taskStopped = $false

    try {
        # Step 2: Build immutable release
        New-Item -ItemType Directory -Path $releaseRoot -Force | Out-Null
        New-Item -ItemType Directory -Path $slotsDir -Force | Out-Null
        New-Item -ItemType Directory -Path $stagingPath | Out-Null

        $archivePath = Join-Path $BaseDirectory ("deploy-{0}.zip" -f [Guid]::NewGuid().ToString("N"))
        Invoke-CheckedCommand -FilePath "git.exe" -ArgumentList @(
            "-C", $repoPath, "archive", "--format=zip", "--output=$archivePath",
            $commit, "--", "package.json", "package-lock.json", "src"
        )
        Expand-Archive -LiteralPath $archivePath -DestinationPath $stagingPath -Force
        Remove-Item -LiteralPath $archivePath -Force
        $archivePath = $null

        Write-Host "Installing production dependencies into release $releaseName (target slot: $standbySlot)..."
        Push-Location $stagingPath
        try {
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("ci", "--omit=dev", "--no-audit", "--no-fund")
        } finally {
            Pop-Location
        }
        Move-Item -LiteralPath $stagingPath -Destination $releasePath
        $stagingPath = $null

        # Step 3: Blue/Green pre-flight staging on $StagingPort while live :4000 stays up
        if (Test-LocalPortInUse -Port $StagingPort) {
            throw "Staging port $StagingPort is already in use. Free it or pass -StagingPort <port>."
        }

        Write-Host "Running Blue/Green pre-flight on slot '$standbySlot' (http://127.0.0.1:$StagingPort, PUSH_SCHEDULER_ENABLED=false)..." -ForegroundColor Cyan
        $stagingOutLog = Join-Path $env:TEMP ("cbc-stage-out-{0}.log" -f [Guid]::NewGuid().ToString("N"))
        $stagingErrLog = Join-Path $env:TEMP ("cbc-stage-err-{0}.log" -f [Guid]::NewGuid().ToString("N"))

        $savedEnv = @{
            NODE_ENV                      = $env:NODE_ENV
            DOTENV_CONFIG_PATH            = $env:DOTENV_CONFIG_PATH
            FIREBASE_SERVICE_ACCOUNT_PATH = $env:FIREBASE_SERVICE_ACCOUNT_PATH
            PORT                          = $env:PORT
            PUSH_SCHEDULER_ENABLED        = $env:PUSH_SCHEDULER_ENABLED
            NO_COLOR                      = $env:NO_COLOR
        }
        try {
            $env:NODE_ENV = "production"
            $env:DOTENV_CONFIG_PATH = $envFile
            $env:FIREBASE_SERVICE_ACCOUNT_PATH = $serviceAccountFile
            $env:PORT = "$StagingPort"
            $env:PUSH_SCHEDULER_ENABLED = "false"
            $env:NO_COLOR = "1"

            $stagingEntry = Join-Path $releasePath "src\index.js"
            $stagingProc = Start-Process -FilePath $nodeExe `
                -ArgumentList @("`"$stagingEntry`"") `
                -WorkingDirectory $releasePath `
                -RedirectStandardOutput $stagingOutLog `
                -RedirectStandardError $stagingErrLog `
                -NoNewWindow -PassThru
        } finally {
            foreach ($key in $savedEnv.Keys) {
                if ($null -eq $savedEnv[$key]) {
                    Remove-Item -Path "Env:$key" -ErrorAction SilentlyContinue
                } else {
                    Set-Item -Path "Env:$key" -Value $savedEnv[$key]
                }
            }
        }

        if (-not (Wait-ForHttp200 -Uri "http://127.0.0.1:$StagingPort/health" -Attempts 12 -DelaySeconds 2 -TimeoutSec 5)) {
            $errTail = if (Test-Path -LiteralPath $stagingErrLog) { (Get-Content -LiteralPath $stagingErrLog -Tail 20) -join "`n" } else { "" }
            throw "Staging slot '$standbySlot' failed /health on port $StagingPort. Live port 4000 was NOT touched.`n$errTail"
        }

        $corsOrigin = Get-FirstConfiguredCorsOrigin -EnvFilePath $envFile
        $preflightResult = Invoke-BackendSmokeChecks -BaseUrl "http://127.0.0.1:$StagingPort" -CorsOrigin $corsOrigin
        Write-SmokeCheckResults -Result $preflightResult
        if (-not $preflightResult.Passed) {
            throw "Pre-flight smoke checks failed on staging slot '$standbySlot'. Live port 4000 was NOT touched (zero downtime)."
        }

        # Stop staging instance cleanly before cutover
        if ($stagingProc -and -not $stagingProc.HasExited) {
            $stagingProc.Kill()
            [void]$stagingProc.WaitForExit(5000)
        }
        $stagingProc = $null

        # Step 4: Fast cutover (activeSlot <-> standbySlot) on port 4000
        Write-Host "Pre-flight passed! Switching live slot '$activeSlot' -> '$standbySlot' on port 4000..." -ForegroundColor Cyan
        Stop-BackendTask -TaskName $taskName
        $taskStopped = $true

        if ($previousRelease) {
            Write-VerifiedTextFile -Path (Join-Path $slotsDir "$activeSlot-release.txt") -Content $previousRelease
        }
        Write-VerifiedTextFile -Path (Join-Path $slotsDir "$standbySlot-release.txt") -Content $releaseName
        Write-VerifiedTextFile -Path $activeSlotFile -Content $standbySlot
        Write-VerifiedTextFile -Path $pointerFile -Content $releaseName
        $pointerChanged = $true

        Start-ScheduledTask -TaskName $taskName
        $taskStopped = $false

        if (-not (Wait-ForHttp200 -Uri "http://127.0.0.1:4000/health" -Attempts 12 -DelaySeconds 3 -TimeoutSec 10)) {
            throw "New live release failed local /health on port 4000."
        }
        if (-not (Wait-ForHttp200 -Uri "http://127.0.0.1:4000/ready" -Attempts 12 -DelaySeconds 3 -TimeoutSec 10)) {
            throw "New live release failed local /ready on port 4000."
        }

        $liveResult = Invoke-BackendSmokeChecks -BaseUrl "http://127.0.0.1:4000" -CorsOrigin $corsOrigin
        Write-SmokeCheckResults -Result $liveResult
        if (-not $liveResult.Passed) {
            throw "Post-cutover smoke checks failed on port 4000."
        }

        if (-not $SkipPublicHealthCheck) {
            $publicUrl = if ($repos.backend.healthUrl) { $repos.backend.healthUrl } else { "https://api.cbcjournal.cc/health" }
            if (-not (Wait-ForHttp200 -Uri $publicUrl -Attempts 6 -DelaySeconds 5 -TimeoutSec 10)) {
                Write-Warning "Local checks passed, but public check failed ($publicUrl). Release remains active; inspect Cloudflared."
            } else {
                Write-Host "  [PASS] Public $publicUrl - HTTP 200" -ForegroundColor Green
            }
        }

        Write-Host ""
        Write-Host "Backend deployment SUCCEEDED!" -ForegroundColor Green
        Write-Host "  Active slot  : $standbySlot -> $releaseName"
        Write-Host "  Standby slot : $activeSlot -> $(if ($previousRelease) { $previousRelease } else { '(none)' })"
        Write-Host "  Rollback cmd : cbcjournal-rollback -Backend"
    } catch {
        $deployError = $_
        if ($pointerChanged) {
            Write-Warning "Cutover failed after slot switch; rolling back automatically to slot '$activeSlot'..."
            try {
                if (-not $taskStopped) {
                    Stop-BackendTask -TaskName $taskName
                }
                if ($previousRelease) {
                    Write-VerifiedTextFile -Path $activeSlotFile -Content $activeSlot
                    Write-VerifiedTextFile -Path $pointerFile -Content $previousRelease
                } elseif (Test-Path -LiteralPath $pointerFile) {
                    Remove-Item -LiteralPath $pointerFile -Force -ErrorAction SilentlyContinue
                }
                Start-ScheduledTask -TaskName $taskName
                $taskStopped = $false
                Write-Warning "Rollback complete: restored slot '$activeSlot' ($previousRelease)."
            } catch {
                Write-Warning "Automatic rollback also failed; inspect scheduled task '$taskName' and slot files immediately."
            }
        } elseif ($taskStopped) {
            Write-Warning "Deployment failed before slot switch; restarting unchanged slot '$activeSlot'."
            try {
                Start-ScheduledTask -TaskName $taskName
                $taskStopped = $false
            } catch {
                Write-Warning "Unable to restart task '$taskName'."
            }
        }
        throw $deployError
    } finally {
        if ($stagingProc -and -not $stagingProc.HasExited) {
            try {
                $stagingProc.Kill()
                [void]$stagingProc.WaitForExit(5000)
            } catch {}
        }
        foreach ($tmp in @($archivePath, $stagingOutLog, $stagingErrLog)) {
            if ($tmp -and (Test-Path -LiteralPath $tmp -PathType Leaf)) {
                Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
            }
        }
        if ($stagingPath -and (Test-Path -LiteralPath $stagingPath -PathType Container)) {
            Assert-ReleaseChildPath -CandidatePath $stagingPath -ReleaseRoot $releaseRoot
            if ((Split-Path -Leaf $stagingPath) -like ".staging-*") {
                Remove-Item -LiteralPath $stagingPath -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

function Invoke-StaticSiteDeploy {
    param([Parameter(Mandatory = $true)][ValidateSet("web", "admin")][string]$TargetKey)

    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    $targetConfig = $repos.$TargetKey
    $label = if ($TargetKey -eq "web") { "Web" } else { "Admin" }
    $repoPath = if ($RepositoryPath) { $RepositoryPath } else { $targetConfig.path }

    if ([string]::IsNullOrWhiteSpace($repoPath) -or -not (Test-Path -LiteralPath $repoPath -PathType Container)) {
        throw "$label repository is not configured or does not exist ('$repoPath'). Configure '$TargetKey.path' in $BaseDirectory\config\repos.json or pass -RepositoryPath."
    }
    $repoPath = (Resolve-Path -LiteralPath $repoPath).Path

    $expectedBranch = if ($targetConfig.branch) { $targetConfig.branch } else { "main" }
    $branch = (& git -C $repoPath branch --show-current).Trim()
    if ($LASTEXITCODE -ne 0 -or $branch -ne $expectedBranch) {
        throw "$label deployment requires branch '$expectedBranch'. Current branch: '$branch'"
    }

    $trackedDirty = (& git -C $repoPath status --porcelain --untracked-files=no)
    if ($LASTEXITCODE -ne 0) {
        throw "Unable to inspect git status in $repoPath"
    }
    if ($trackedDirty) {
        throw "$label deployment requires zero uncommitted tracked changes. Commit or stash tracked edits first."
    }

    $commit = (& git -C $repoPath rev-parse HEAD).Trim()
    $shortSha = $commit.Substring(0, 12)
    $aheadRaw = (& git -C $repoPath rev-list --count "origin/$expectedBranch..HEAD" 2>$null)
    $aheadCount = if ($LASTEXITCODE -eq 0 -and $aheadRaw) { [int]$aheadRaw.Trim() } else { 0 }

    Write-Host "Validating $label build at $shortSha ($expectedBranch, ahead of origin/$expectedBranch by $aheadCount commit(s))..." -ForegroundColor Cyan

    $scripts = Get-PackageScripts -RepoPath $repoPath
    $savedApiBase = $env:VITE_API_BASE_URL
    Push-Location $repoPath
    try {
        if ($targetConfig.apiBaseUrl) {
            $env:VITE_API_BASE_URL = $targetConfig.apiBaseUrl
        }
        if ($scripts -contains "typecheck") {
            Write-Host "Running npm run typecheck..."
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "typecheck")
        }
        if ($scripts -contains "build") {
            Write-Host "Running npm run build..."
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "build")
        }
        if ($scripts -contains "check:dist") {
            Write-Host "Running npm run check:dist..."
            Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "check:dist")
        }
    } finally {
        if ($null -eq $savedApiBase) {
            Remove-Item -Path "Env:VITE_API_BASE_URL" -ErrorAction SilentlyContinue
        } else {
            $env:VITE_API_BASE_URL = $savedApiBase
        }
        Pop-Location
    }

    if ($DryRun) {
        Write-Host ""
        Write-Host "Dry-run passed -- no git push performed." -ForegroundColor Green
        Write-Host "  Target  : $label ($($targetConfig.publicUrl))"
        Write-Host "  Commit  : $shortSha ($aheadCount commit(s) ahead of origin/$expectedBranch)"
        return
    }

    if (-not $SkipPush) {
        if ($aheadCount -gt 0) {
            Write-Host "Pushing $expectedBranch to origin to trigger Cloudflare Pages deployment..." -ForegroundColor Cyan
            Invoke-CheckedCommand -FilePath "git.exe" -ArgumentList @("-C", $repoPath, "push", "origin", $expectedBranch)
        } else {
            Write-Host "[info] Local $expectedBranch is already up to date with origin/$expectedBranch; skipping git push." -ForegroundColor DarkGray
        }
    } else {
        Write-Host "[info] -SkipPush specified; skipping git push." -ForegroundColor DarkGray
    }

    if (-not $SkipPublicHealthCheck -and $targetConfig.publicUrl) {
        $publicUrl = $targetConfig.publicUrl.TrimEnd('/')
        Write-Host "Checking live $label site ($publicUrl)..." -ForegroundColor Cyan
        $ok = Wait-ForHttp200 -Uri $publicUrl -Attempts 6 -DelaySeconds 5 -TimeoutSec 10
        if (-not $ok) {
            Write-Warning "$label live check failed for $publicUrl (Cloudflare Pages deploy may still be building)."
            return
        }
        $resp = Invoke-WebRequest -UseBasicParsing -Uri $publicUrl -TimeoutSec 10 -ErrorAction Stop
        $hasCsp = [bool]$resp.Headers["Content-Security-Policy"]
        $hasCoop = [bool]$resp.Headers["Cross-Origin-Opener-Policy"]
        Write-Host "  [PASS] GET $publicUrl - HTTP $($resp.StatusCode)" -ForegroundColor Green
        Write-Host ("  [{0}] Content-Security-Policy header" -f $(if ($hasCsp) { "PASS" } else { "WARN" })) -ForegroundColor $(if ($hasCsp) { "Green" } else { "Yellow" })
        Write-Host ("  [{0}] Cross-Origin-Opener-Policy header" -f $(if ($hasCoop) { "PASS" } else { "WARN" })) -ForegroundColor $(if ($hasCoop) { "Green" } else { "Yellow" })

        if ($targetConfig.checkServiceWorker) {
            $swOk = Wait-ForHttp200 -Uri "$publicUrl/sw.js" -Attempts 3 -DelaySeconds 3 -TimeoutSec 10
            Write-Host ("  [{0}] GET $publicUrl/sw.js" -f $(if ($swOk) { "PASS" } else { "WARN" })) -ForegroundColor $(if ($swOk) { "Green" } else { "Yellow" })
        }
    }

    Write-Host ""
    Write-Host "$label deployment flow completed ($shortSha)." -ForegroundColor Green
}

switch ($PSCmdlet.ParameterSetName) {
    "Backend" { Invoke-BackendDeploy }
    "Web"     { Invoke-StaticSiteDeploy -TargetKey "web" }
    "Admin"   { Invoke-StaticSiteDeploy -TargetKey "admin" }
    default   { Show-Usage }
}
