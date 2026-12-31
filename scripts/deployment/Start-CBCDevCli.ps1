[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Action = "",

    [string]$Command = "",

    [string]$BaseDirectory = "C:\ProgramData\CBCJournal",

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$RestArgs = @()
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "CBCJournal-Common.ps1")

function Show-Banner {
    Write-Host ""
    Write-Host "         _                   _            " -ForegroundColor Cyan
    Write-Host "   ___  | |__    ___      __| |  ___ __   __" -ForegroundColor Cyan
    Write-Host "  / __| | '_ \  / __| __ / _' | / _ \\ \ / /" -ForegroundColor Blue
    Write-Host " | (__  | |_) || (__ |__||(_| ||  __/ \ V / " -ForegroundColor Blue
    Write-Host "  \___| |_.__/  \___|    \__,_| \___|  \_/  " -ForegroundColor DarkCyan
    Write-Host "        CBC Journal DevOps CLI  *  /help to begin" -ForegroundColor Gray
    Write-Host ""
}

function Show-TopLevelHelp {
    Write-Host "CBC Journal DevOps CLI (cbc-dev)" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Interactive mode:"
    Write-Host "  cbc-dev start                        Launch the interactive REPL shell"
    Write-Host ""
    Write-Host "Direct one-shot shortcuts:"
    Write-Host "  cbc-dev status                       Ecosystem health, slots, backups & storage"
    Write-Host "  cbc-dev ready                        Check local & public /health and /ready"
    Write-Host "  cbc-dev apps                         List configured ecosystem repos"
    Write-Host "  cbc-dev deploy -Backend|-Web|-Admin  Run gated deploy (supports -DryRun)"
    Write-Host "  cbc-dev rollback -Backend [-List]    Rollback or list retained releases"
    Write-Host "  cbc-dev releases                     List backend Blue/Green slots & releases"
    Write-Host "  cbc-dev cleanup [-Apply]             Preview (or apply) retention cleanup"
    Write-Host "  cbc-dev config                       Show non-secret config & slot paths"
}

function Show-ReplHelp {
    Write-Host "Commands:" -ForegroundColor White
    Write-Host "  /help"
    Write-Host "  /apps"
    Write-Host "  /status"
    Write-Host "  /ready"
    Write-Host "  /deploy <backend|web|admin> [--dry-run] [--skip-push] [--skip-public]"
    Write-Host "  /rollback <backend|web|admin> [--list] [--to <release>]"
    Write-Host "  /releases"
    Write-Host "  /logs [backend] [--tail N] [--follow]"
    Write-Host "  /test <backend|mobile|deployment>"
    Write-Host "  /build <web|admin|mobile>"
    Write-Host "  /cleanup [--apply]"
    Write-Host "  /config"
    Write-Host "  /clear"
    Write-Host "  /exit"
    Write-Host ""
    Write-Host "Examples: /deploy backend --dry-run, /logs backend --tail 50, /test backend, /cleanup" -ForegroundColor DarkGray
}

function Show-Apps {
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    Write-Host "=== Ecosystem Apps ===" -ForegroundColor Cyan
    foreach ($key in @("backend", "web", "admin", "mobile")) {
        if (-not ($repos.PSObject.Properties.Name -contains $key)) { continue }
        $cfg = $repos.$key
        $p = $cfg.path
        if ([string]::IsNullOrWhiteSpace($p)) {
            Write-Host ("  {0,-8} : (not configured yet)" -f $key) -ForegroundColor DarkGray
            continue
        }
        if (-not (Test-Path -LiteralPath $p -PathType Container)) {
            Write-Host ("  {0,-8} : MISSING -> {1}" -f $key, $p) -ForegroundColor Red
            continue
        }
        $branch = (& git -C $p branch --show-current 2>$null).Trim()
        $sha = (& git -C $p rev-parse --short HEAD 2>$null).Trim()
        $dirtyCount = @(& git -C $p status --porcelain --untracked-files=no 2>$null).Count
        $dirtyLabel = if ($dirtyCount -gt 0) { "$dirtyCount tracked modified" } else { "clean" }
        $ahead = (& git -C $p rev-list --count "origin/$branch..HEAD" 2>$null)
        $behind = (& git -C $p rev-list --count "HEAD..origin/$branch" 2>$null)
        $syncLabel = if ($ahead -or $behind) {
            "ahead $(($ahead | Select-Object -First 1).Trim()) / behind $(($behind | Select-Object -First 1).Trim())"
        } else { "no upstream" }
        Write-Host ("  {0,-8} : {1} @ {2} ({3}, {4})" -f $key, $branch, $sha, $dirtyLabel, $syncLabel) -ForegroundColor Green
        Write-Host ("             {0}" -f $p) -ForegroundColor DarkGray
    }
}

function Show-ReadyChecks {
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    $publicHealth = if ($repos.backend.healthUrl) { $repos.backend.healthUrl } else { "https://api.cbcjournal.cc/health" }
    $publicReady = if ($repos.backend.readyUrl) { $repos.backend.readyUrl } else { "https://api.cbcjournal.cc/ready" }
    $targets = @(
        "http://127.0.0.1:4000/health",
        "http://127.0.0.1:4000/ready",
        $publicHealth,
        $publicReady
    )
    Write-Host "=== Readiness Checks ===" -ForegroundColor Cyan
    foreach ($url in $targets) {
        try {
            $resp = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 8 -ErrorAction Stop
            $ok = ($resp.StatusCode -eq 200)
            Write-Host ("  [{0}] {1} - HTTP {2}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $url, $resp.StatusCode) -ForegroundColor $(if ($ok) { "Green" } else { "Red" })
        } catch {
            Write-Host ("  [FAIL] {0} - {1}" -f $url, $_.Exception.Message) -ForegroundColor Red
        }
    }
}

function Show-ConfigLocations {
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    Write-Host "=== CBC Journal Config Locations (no secret values) ===" -ForegroundColor Cyan
    Write-Host "  Base dir       : $BaseDirectory"
    Write-Host "  Scripts bin    : $BaseDirectory\bin"
    Write-Host "  Repos config   : $BaseDirectory\config\repos.json"
    Write-Host "  Backend env    : $BaseDirectory\config\backend.env (contents never shown)"
    Write-Host "  Firebase SA    : $BaseDirectory\config\firebase-service-account.json (contents never shown)"
    Write-Host "  Active slot    : $BaseDirectory\active-slot.txt"
    Write-Host "  Blue pointer   : $BaseDirectory\slots\blue-release.txt"
    Write-Host "  Green pointer  : $BaseDirectory\slots\green-release.txt"
    Write-Host "  Legacy pointer : $BaseDirectory\current-release.txt"
    Write-Host "  Releases dir   : $BaseDirectory\releases"
    Write-Host "  Logs dir       : $BaseDirectory\logs"
    Write-Host ""
    Write-Host "=== Configured Repo Paths ===" -ForegroundColor Cyan
    foreach ($key in @("backend", "web", "admin", "mobile")) {
        if (-not ($repos.PSObject.Properties.Name -contains $key)) { continue }
        $val = if ([string]::IsNullOrWhiteSpace($repos.$key.path)) { "(not configured)" } else { $repos.$key.path }
        Write-Host ("  {0,-8} : {1}" -f $key, $val)
    }
}

function Show-Logs {
    param([string[]]$Tokens)
    $tail = 40
    $follow = $false
    for ($i = 0; $i -lt $Tokens.Count; $i++) {
        $tok = $Tokens[$i]
        if ($tok -eq "--follow" -or $tok -eq "-f") {
            $follow = $true
        } elseif (($tok -eq "--tail" -or $tok -eq "-n") -and ($i + 1) -lt $Tokens.Count) {
            $parsed = 0
            if ([int]::TryParse($Tokens[$i + 1], [ref]$parsed) -and $parsed -gt 0) {
                $tail = $parsed
            } else {
                throw "Invalid --tail value: $($Tokens[$i + 1])"
            }
            $i++
        } elseif ($tok -eq "backend") {
            # default target
        } else {
            throw "Unsupported /logs argument: $tok (usage: /logs [backend] [--tail N] [--follow])"
        }
    }

    $logFile = Join-Path $BaseDirectory ("logs\backend-{0}.log" -f (Get-Date -Format "yyyy-MM-dd"))
    if (-not (Test-Path -LiteralPath $logFile -PathType Leaf)) {
        Write-Host "No log file found for today at $logFile" -ForegroundColor Yellow
        return
    }
    if ($follow) {
        Write-Host "Following $logFile (last $tail lines) -- press Ctrl+C to stop." -ForegroundColor Cyan
        Get-Content -LiteralPath $logFile -Tail $tail -Wait
    } else {
        Write-Host "=== Tail ${tail}: $logFile ===" -ForegroundColor Cyan
        Get-Content -LiteralPath $logFile -Tail $tail
    }
}

function Invoke-RepoTest {
    param([string]$Target)
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    switch ($Target.ToLowerInvariant()) {
        "backend" {
            $p = $repos.backend.path
            if (-not $p -or -not (Test-Path -LiteralPath $p)) { throw "Backend repo path not found." }
            Push-Location $p
            try {
                Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "check:env")
                Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("test")
            } finally { Pop-Location }
        }
        "mobile" {
            $p = if ($repos.PSObject.Properties.Name -contains "mobile") { $repos.mobile.path } else { "" }
            if (-not $p -or -not (Test-Path -LiteralPath $p)) { throw "Mobile repo path not found." }
            Push-Location $p
            try {
                Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("test")
            } finally { Pop-Location }
        }
        "deployment" {
            & (Join-Path $PSScriptRoot "Test-DeploymentScripts.ps1")
        }
        default {
            throw "Usage: /test <backend|mobile|deployment>"
        }
    }
}

function Invoke-RepoBuild {
    param([string]$Target)
    $repos = Get-ReposConfig -BaseDirectory $BaseDirectory
    switch ($Target.ToLowerInvariant()) {
        { $_ -eq "web" -or $_ -eq "admin" } {
            $cfg = $repos.$Target
            if (-not $cfg.path -or -not (Test-Path -LiteralPath $cfg.path)) {
                throw "$Target repo is not configured or does not exist."
            }
            $savedApi = $env:VITE_API_BASE_URL
            Push-Location $cfg.path
            try {
                if ($cfg.apiBaseUrl) { $env:VITE_API_BASE_URL = $cfg.apiBaseUrl }
                $pkg = Get-Content -LiteralPath (Join-Path $cfg.path "package.json") -Raw | ConvertFrom-Json
                $scripts = if ($pkg.scripts) { @($pkg.scripts.PSObject.Properties.Name) } else { @() }
                if ($scripts -contains "typecheck") { Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "typecheck") }
                if ($scripts -contains "build") { Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "build") }
                if ($scripts -contains "check:dist") { Invoke-CheckedCommand -FilePath "npm.cmd" -ArgumentList @("run", "check:dist") }
            } finally {
                if ($null -eq $savedApi) { Remove-Item -Path "Env:VITE_API_BASE_URL" -ErrorAction SilentlyContinue }
                else { $env:VITE_API_BASE_URL = $savedApi }
                Pop-Location
            }
        }
        "mobile" {
            $p = if ($repos.PSObject.Properties.Name -contains "mobile") { $repos.mobile.path } else { "" }
            if (-not $p -or -not (Test-Path -LiteralPath $p)) { throw "Mobile repo path not found." }
            $savedApi = $env:EXPO_PUBLIC_API_BASE_URL
            Push-Location $p
            try {
                $env:EXPO_PUBLIC_API_BASE_URL = "https://api.cbcjournal.cc"
                Invoke-CheckedCommand -FilePath "npx.cmd" -ArgumentList @("expo", "export", "--platform", "android")
            } finally {
                if ($null -eq $savedApi) { Remove-Item -Path "Env:EXPO_PUBLIC_API_BASE_URL" -ErrorAction SilentlyContinue }
                else { $env:EXPO_PUBLIC_API_BASE_URL = $savedApi }
                Pop-Location
            }
        }
        default {
            throw "Usage: /build <web|admin|mobile>"
        }
    }
}

function Invoke-CBCDevCommand {
    param([string]$Line)
    $trimmed = if ($null -eq $Line) { "" } else { $Line.Trim() }
    if (-not $trimmed) { return $true }

    $parts = @($trimmed -split '\s+')
    $cmd = $parts[0].ToLowerInvariant()
    $argsList = if ($parts.Count -gt 1) { @($parts[1..($parts.Count - 1)]) } else { @() }

    switch ($cmd) {
        "/help"     { Show-ReplHelp }
        "/apps"     { Show-Apps }
        "/status"   { & (Join-Path $PSScriptRoot "Get-CBCJournalStatus.ps1") -BaseDirectory $BaseDirectory }
        "/ready"    { Show-ReadyChecks }
        "/releases" { & (Join-Path $PSScriptRoot "Rollback-CBCJournal.ps1") -Backend -List -BaseDirectory $BaseDirectory }
        "/config"   { Show-ConfigLocations }
        "/clear"    { Clear-Host; Show-Banner }
        { $_ -eq "/exit" -or $_ -eq "/quit" } {
            Write-Host "bye -- running services keep going" -ForegroundColor Gray
            return $false
        }
        "/deploy" {
            if ($argsList.Count -eq 0) {
                throw "Usage: /deploy <backend|web|admin> [--dry-run] [--skip-push] [--skip-public]"
            }
            $target = $argsList[0].ToLowerInvariant()
            $deployParams = @{ BaseDirectory = $BaseDirectory }
            if ($target -eq "backend") { $deployParams.Backend = $true }
            elseif ($target -eq "web") { $deployParams.Web = $true }
            elseif ($target -eq "admin") { $deployParams.Admin = $true }
            else { throw "Unknown deploy target '$target'. Expected backend, web, or admin." }

            for ($i = 1; $i -lt $argsList.Count; $i++) {
                $flag = $argsList[$i]
                if ($flag -eq "--dry-run" -or $flag -eq "-DryRun") { $deployParams.DryRun = $true }
                elseif ($flag -eq "--skip-push" -or $flag -eq "-SkipPush") { $deployParams.SkipPush = $true }
                elseif ($flag -eq "--skip-public" -or $flag -eq "-SkipPublicHealthCheck") { $deployParams.SkipPublicHealthCheck = $true }
                else { throw "Unknown /deploy flag: $flag" }
            }
            & (Join-Path $PSScriptRoot "Deploy-CBCJournal.ps1") @deployParams
        }
        "/rollback" {
            if ($argsList.Count -eq 0) {
                throw "Usage: /rollback <backend|web|admin> [--list] [--to <release>]"
            }
            $target = $argsList[0].ToLowerInvariant()
            $rbParams = @{ BaseDirectory = $BaseDirectory }
            if ($target -eq "backend") { $rbParams.Backend = $true }
            elseif ($target -eq "web") { $rbParams.Web = $true }
            elseif ($target -eq "admin") { $rbParams.Admin = $true }
            else { throw "Unknown rollback target '$target'. Expected backend, web, or admin." }

            for ($i = 1; $i -lt $argsList.Count; $i++) {
                $flag = $argsList[$i]
                if ($flag -eq "--list" -or $flag -eq "-List") { $rbParams.List = $true }
                elseif (($flag -eq "--to" -or $flag -eq "-ToRelease") -and ($i + 1) -lt $argsList.Count) {
                    $rbParams.ToRelease = $argsList[$i + 1]
                    $i++
                } else {
                    throw "Unknown /rollback flag: $flag"
                }
            }
            & (Join-Path $PSScriptRoot "Rollback-CBCJournal.ps1") @rbParams
        }
        "/logs" { Show-Logs -Tokens $argsList }
        "/test" {
            if ($argsList.Count -eq 0) { throw "Usage: /test <backend|mobile|deployment>" }
            Invoke-RepoTest -Target $argsList[0]
        }
        "/build" {
            if ($argsList.Count -eq 0) { throw "Usage: /build <web|admin|mobile>" }
            Invoke-RepoBuild -Target $argsList[0]
        }
        "/cleanup" {
            $cleanParams = @{ BaseDirectory = $BaseDirectory }
            if ($argsList -contains "--apply" -or $argsList -contains "-Apply") {
                $cleanParams.Apply = $true
            }
            & (Join-Path $PSScriptRoot "Invoke-CBCJournalCleanup.ps1") @cleanParams
        }
        default {
            Write-Host "Unknown command '$cmd'. Type /help for available commands." -ForegroundColor Yellow
        }
    }
    return $true
}

# Non-interactive single command mode (-Command "/help")
if ($Command) {
    $null = Invoke-CBCDevCommand -Line $Command
    exit 0
}

$act = if ($Action) { $Action.ToLowerInvariant() } else { "" }

switch ($act) {
    ""         { Show-TopLevelHelp }
    "help"     { Show-TopLevelHelp }
    "--help"   { Show-TopLevelHelp }
    "-h"       { Show-TopLevelHelp }
    "status"   { & (Join-Path $PSScriptRoot "Get-CBCJournalStatus.ps1") -BaseDirectory $BaseDirectory }
    "ready"    { Show-ReadyChecks }
    "apps"     { Show-Apps }
    "releases" { & (Join-Path $PSScriptRoot "Rollback-CBCJournal.ps1") -Backend -List -BaseDirectory $BaseDirectory }
    "config"   { Show-ConfigLocations }
    "deploy"   { & (Join-Path $PSScriptRoot "Deploy-CBCJournal.ps1") @RestArgs }
    "rollback" { & (Join-Path $PSScriptRoot "Rollback-CBCJournal.ps1") @RestArgs }
    "cleanup"  { & (Join-Path $PSScriptRoot "Invoke-CBCJournalCleanup.ps1") @RestArgs }
    "start" {
        Show-Banner
        $keepGoing = $true
        while ($keepGoing) {
            Write-Host "cbc-dev> " -ForegroundColor Green -NoNewline
            $userInput = Read-Host
            if ($null -eq $userInput) {
                Write-Host "bye -- running services keep going" -ForegroundColor Gray
                break
            }
            $trimmed = $userInput.Trim()
            if (-not $trimmed) { continue }
            $stamp = Get-Date -Format "h:mm:ss tt"
            Write-Host "[$stamp] $trimmed" -ForegroundColor DarkGray
            try {
                $keepGoing = Invoke-CBCDevCommand -Line $trimmed
            } catch {
                Write-Host "[error] $($_.Exception.Message)" -ForegroundColor Red
            }
        }
    }
    default {
        Write-Host "Unknown action '$Action'." -ForegroundColor Yellow
        Show-TopLevelHelp
        exit 1
    }
}
