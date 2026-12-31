# Shared helper functions for CBC Journal Windows DevOps CLI scripts.
# PowerShell 5.1 compatible.

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Assert-Administrator {
    if (-not (Test-IsAdministrator)) {
        throw "This operation requires an elevated (Run as Administrator) PowerShell terminal."
    }
}

function Invoke-CheckedCommand {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$ArgumentList = @()
    )
    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$FilePath failed with exit code $LASTEXITCODE"
    }
}

function Assert-ValidReleaseName {
    param([Parameter(Mandatory = $true)][string]$ReleaseName)
    if ($ReleaseName -notmatch '^[0-9]{8}-[0-9]{6}-[0-9a-f]{7,40}$') {
        throw "Invalid release name: $ReleaseName"
    }
}

function Assert-ReleaseChildPath {
    param(
        [Parameter(Mandatory = $true)][string]$CandidatePath,
        [Parameter(Mandatory = $true)][string]$ReleaseRoot
    )
    $rootPath = [IO.Path]::GetFullPath($ReleaseRoot).TrimEnd('\') + '\'
    $fullPath = [IO.Path]::GetFullPath($CandidatePath)
    if (-not $fullPath.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unsafe release path outside ${rootPath}: $fullPath"
    }
}

function Assert-ChildPath {
    param(
        [Parameter(Mandatory = $true)][string]$CandidatePath,
        [Parameter(Mandatory = $true)][string]$ParentDirectory
    )
    $rootPath = [IO.Path]::GetFullPath($ParentDirectory).TrimEnd('\') + '\'
    $fullPath = [IO.Path]::GetFullPath($CandidatePath)
    if (-not $fullPath.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unsafe path outside ${rootPath}: $fullPath"
    }
}

function Write-VerifiedTextFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    $parent = Split-Path -Parent $Path
    if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $tempPath = Join-Path $parent (".{0}.{1}.tmp" -f (Split-Path -Leaf $Path), [Guid]::NewGuid().ToString("N"))
    $normalized = $Content.TrimEnd("`r", "`n")
    try {
        [IO.File]::WriteAllText($tempPath, "$normalized`r`n", [Text.UTF8Encoding]::new($false))
        # File.Replace is not reliable on all Windows/volume combinations;
        # copy + read-back verification is consistent across local volumes.
        Copy-Item -LiteralPath $tempPath -Destination $Path -Force
        $written = (Get-Content -LiteralPath $Path -Raw).TrimEnd("`r", "`n")
        if ($written -ne $normalized) {
            throw "Verified file write mismatch for $Path"
        }
    } finally {
        if (Test-Path -LiteralPath $tempPath -PathType Leaf) {
            Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Get-OppositeSlot {
    param([Parameter(Mandatory = $true)][string]$Slot)
    $lower = $Slot.Trim().ToLowerInvariant()
    if ($lower -eq "blue") { return "green" }
    if ($lower -eq "green") { return "blue" }
    throw "Invalid slot name '$Slot'. Expected 'blue' or 'green'."
}

function Read-TrimmedFileOrNull {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return $null
    }
    $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return $null
    }
    return $raw.Trim()
}

function Get-SlotState {
    param([string]$BaseDirectory = "C:\ProgramData\CBCJournal")

    $slotsDir = Join-Path $BaseDirectory "slots"
    $activeSlotFile = Join-Path $BaseDirectory "active-slot.txt"
    $currentReleaseFile = Join-Path $BaseDirectory "current-release.txt"
    $blueFile = Join-Path $slotsDir "blue-release.txt"
    $greenFile = Join-Path $slotsDir "green-release.txt"

    $currentRelease = Read-TrimmedFileOrNull -Path $currentReleaseFile
    $activeSlotRaw = Read-TrimmedFileOrNull -Path $activeSlotFile
    $blueRelease = Read-TrimmedFileOrNull -Path $blueFile
    $greenRelease = Read-TrimmedFileOrNull -Path $greenFile

    if ($activeSlotRaw) {
        $activeSlot = $activeSlotRaw.ToLowerInvariant()
        if ($activeSlot -ne "blue" -and $activeSlot -ne "green") {
            throw "Invalid active slot value in ${activeSlotFile}: $activeSlotRaw"
        }
        $standbySlot = Get-OppositeSlot -Slot $activeSlot
        $activeRelease = if ($activeSlot -eq "blue") { $blueRelease } else { $greenRelease }
        $standbyRelease = if ($standbySlot -eq "blue") { $blueRelease } else { $greenRelease }
        if (-not $activeRelease -and $currentRelease) {
            $activeRelease = $currentRelease
        }
        return [PSCustomObject]@{
            ActiveSlot     = $activeSlot
            StandbySlot    = $standbySlot
            ActiveRelease  = $activeRelease
            StandbyRelease = $standbyRelease
            CurrentRelease = $currentRelease
            BlueRelease    = $blueRelease
            GreenRelease   = $greenRelease
            Initialized    = $true
        }
    }

    # Backward-compatible pre-Blue/Green host view: treat current-release.txt as blue.
    return [PSCustomObject]@{
        ActiveSlot     = "blue"
        StandbySlot    = "green"
        ActiveRelease  = $currentRelease
        StandbyRelease = $null
        CurrentRelease = $currentRelease
        BlueRelease    = $currentRelease
        GreenRelease   = $null
        Initialized    = $false
    }
}

function Get-RetainedReleases {
    param([string]$BaseDirectory = "C:\ProgramData\CBCJournal")
    $releaseRoot = Join-Path $BaseDirectory "releases"
    if (-not (Test-Path -LiteralPath $releaseRoot -PathType Container)) {
        return @()
    }
    $dirs = Get-ChildItem -LiteralPath $releaseRoot -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^[0-9]{8}-[0-9]{6}-[0-9a-f]{7,40}$' } |
        Sort-Object -Property Name -Descending
    return @($dirs | ForEach-Object { $_.Name })
}

function Get-ReposConfig {
    param([string]$BaseDirectory = "C:\ProgramData\CBCJournal")

    $configPath = Join-Path $BaseDirectory "config\repos.json"
    if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        try {
            $parsed = Get-Content -LiteralPath $configPath -Raw -ErrorAction Stop | ConvertFrom-Json
            if ($null -ne $parsed) {
                return $parsed
            }
        } catch {
            Write-Warning "Failed to parse ${configPath}: $($_.Exception.Message). Falling back to defaults."
        }
    }

    $repoPathFile = Join-Path $BaseDirectory "config\repository-path.txt"
    $backendPath = Read-TrimmedFileOrNull -Path $repoPathFile
    if (-not $backendPath) {
        # Fallback to repo checkout relative to scripts\deployment
        $candidate = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
        if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate "package.json") -PathType Leaf)) {
            $backendPath = $candidate
        }
    }

    $webPath = ""
    $mobilePath = ""
    if ($backendPath) {
        $parentProjects = Split-Path -Parent $backendPath
        if ($parentProjects) {
            $candidateWeb = Join-Path $parentProjects "journal-web"
            if (Test-Path -LiteralPath $candidateWeb -PathType Container) {
                $webPath = $candidateWeb
            }
            $candidateMobile = Join-Path $parentProjects "journal"
            if (Test-Path -LiteralPath $candidateMobile -PathType Container) {
                $mobilePath = $candidateMobile
            }
        }
    }

    return [PSCustomObject]@{
        backend = [PSCustomObject]@{
            path      = $(if ($backendPath) { $backendPath } else { "" })
            branch    = "main"
            healthUrl = "https://api.cbcjournal.cc/health"
            readyUrl  = "https://api.cbcjournal.cc/ready"
        }
        web = [PSCustomObject]@{
            path               = $webPath
            branch             = "main"
            publicUrl          = "https://app.cbcjournal.cc"
            apiBaseUrl         = "https://api.cbcjournal.cc"
            checkServiceWorker = $true
        }
        admin = [PSCustomObject]@{
            path               = ""
            branch             = "main"
            publicUrl          = "https://admin.cbcjournal.cc"
            apiBaseUrl         = "https://api.cbcjournal.cc"
            checkServiceWorker = $false
        }
        mobile = [PSCustomObject]@{
            path          = $mobilePath
            branch        = "dev"
            releaseBranch = "main"
        }
    }
}

function Wait-ForHttp200 {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [int]$Attempts = 12,
        [int]$DelaySeconds = 5,
        [int]$TimeoutSec = 10
    )
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri $Uri -TimeoutSec $TimeoutSec -ErrorAction Stop
            if ($response.StatusCode -eq 200) {
                return $true
            }
        } catch {
            if ($attempt -eq $Attempts) {
                return $false
            }
        }
        Start-Sleep -Seconds $DelaySeconds
    }
    return $false
}

function Get-FirstConfiguredCorsOrigin {
    param([string]$EnvFilePath = "C:\ProgramData\CBCJournal\config\backend.env")
    if (-not (Test-Path -LiteralPath $EnvFilePath -PathType Leaf)) {
        return $null
    }
    try {
        $lines = Get-Content -LiteralPath $EnvFilePath -ErrorAction Stop
        foreach ($line in $lines) {
            if ($line -match '^\s*CORS_ORIGIN\s*=(.*)$') {
                $value = $Matches[1].Trim().Trim('"').Trim("'")
                if ([string]::IsNullOrWhiteSpace($value)) {
                    return $null
                }
                $origins = @($value.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                if ($origins.Count -gt 0) {
                    return $origins[0]
                }
                return $null
            }
        }
    } catch {
        # Non-elevated shells cannot read ACL-protected backend.env; degrade gracefully.
        return $null
    }
    return $null
}

function Invoke-BackendSmokeChecks {
    param(
        [Parameter(Mandatory = $true)][string]$BaseUrl,
        [string]$CorsOrigin = ""
    )

    $trimmedBase = $BaseUrl.TrimEnd('/')
    $checks = New-Object System.Collections.Generic.List[object]
    $allPassed = $true

    # 1. /health
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri "$trimmedBase/health" -TimeoutSec 10 -ErrorAction Stop
        $body = $resp.Content | ConvertFrom-Json
        $ok = ($resp.StatusCode -eq 200 -and $body.status -eq "ok")
        $checks.Add([PSCustomObject]@{ Name = "GET /health"; Passed = $ok; Detail = "HTTP $($resp.StatusCode)" })
        if (-not $ok) { $allPassed = $false }
    } catch {
        $checks.Add([PSCustomObject]@{ Name = "GET /health"; Passed = $false; Detail = $_.Exception.Message })
        $allPassed = $false
    }

    # 2. /ready
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri "$trimmedBase/ready" -TimeoutSec 10 -ErrorAction Stop
        $body = $resp.Content | ConvertFrom-Json
        $ok = ($resp.StatusCode -eq 200 -and $body.status -eq "ok")
        $checks.Add([PSCustomObject]@{ Name = "GET /ready"; Passed = $ok; Detail = "HTTP $($resp.StatusCode)" })
        if (-not $ok) { $allPassed = $false }
    } catch {
        $checks.Add([PSCustomObject]@{ Name = "GET /ready"; Passed = $false; Detail = $_.Exception.Message })
        $allPassed = $false
    }

    # 3. /content/config
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri "$trimmedBase/content/config" -TimeoutSec 10 -ErrorAction Stop
        $ok = ($resp.StatusCode -eq 200)
        $checks.Add([PSCustomObject]@{ Name = "GET /content/config"; Passed = $ok; Detail = "HTTP $($resp.StatusCode)" })
        if (-not $ok) { $allPassed = $false }
    } catch {
        $checks.Add([PSCustomObject]@{ Name = "GET /content/config"; Passed = $false; Detail = $_.Exception.Message })
        $allPassed = $false
    }

    # 4. Optional CORS check against first configured origin
    if (-not [string]::IsNullOrWhiteSpace($CorsOrigin)) {
        try {
            $resp = Invoke-WebRequest -UseBasicParsing -Uri "$trimmedBase/health" -Headers @{ Origin = $CorsOrigin } -TimeoutSec 10 -ErrorAction Stop
            $acao = $resp.Headers["Access-Control-Allow-Origin"]
            if ($acao -is [array]) { $acao = $acao[0] }
            $ok = ($resp.StatusCode -eq 200 -and $acao -eq $CorsOrigin)
            $detail = if ($ok) { "ACAO matched $CorsOrigin" } else { "Expected '$CorsOrigin', got '$acao'" }
            $checks.Add([PSCustomObject]@{ Name = "CORS ($CorsOrigin)"; Passed = $ok; Detail = $detail })
            if (-not $ok) { $allPassed = $false }
        } catch {
            $checks.Add([PSCustomObject]@{ Name = "CORS ($CorsOrigin)"; Passed = $false; Detail = $_.Exception.Message })
            $allPassed = $false
        }
    }

    return [PSCustomObject]@{
        Passed = $allPassed
        Checks = @($checks)
    }
}

function Select-PrunableReleases {
    param(
        [string[]]$Releases = @(),
        [int]$KeepCount = 5,
        [string[]]$ProtectedReleases = @()
    )
    if ($KeepCount -lt 1) {
        throw "KeepCount must be at least 1."
    }
    $sorted = @($Releases | Sort-Object -Descending)
    $protectedSet = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
    foreach ($p in $ProtectedReleases) {
        if (-not [string]::IsNullOrWhiteSpace($p)) {
            [void]$protectedSet.Add($p.Trim())
        }
    }
    for ($i = 0; $i -lt [Math]::Min($KeepCount, $sorted.Count); $i++) {
        [void]$protectedSet.Add($sorted[$i])
    }
    $prunable = @($sorted | Where-Object { -not $protectedSet.Contains($_) })
    return $prunable
}

function Get-LogFileDate {
    param([System.IO.FileInfo]$File)
    if ($File.Name -match '^backend-([0-9]{4}-[0-9]{2}-[0-9]{2})\.log$') {
        try {
            return [DateTime]::ParseExact($Matches[1], "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)
        } catch {
            return $File.LastWriteTime.Date
        }
    }
    return $null
}

function Select-PrunableLogs {
    param(
        [System.IO.FileInfo[]]$Files = @(),
        [int]$KeepDays = 60,
        [DateTime]$Now = (Get-Date)
    )
    if ($KeepDays -lt 1) {
        throw "KeepDays must be at least 1."
    }
    $today = $Now.Date
    $cutoff = $today.AddDays(-$KeepDays)
    $prunable = New-Object System.Collections.Generic.List[System.IO.FileInfo]

    foreach ($file in $Files) {
        if ($null -eq $file) { continue }
        $logDate = Get-LogFileDate -File $file
        if ($null -eq $logDate) { continue }
        if ($logDate -ge $today) { continue }
        if ($logDate -lt $cutoff) {
            $prunable.Add($file)
        }
    }

    return @($prunable | Sort-Object -Property Name)
}

function Get-BackupArchiveDate {
    param([System.IO.FileInfo]$File)
    if ($File.Name -match '([0-9]{4}-[0-9]{2}-[0-9]{2})') {
        try {
            return [DateTime]::ParseExact($Matches[1], "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)
        } catch {
            return $File.LastWriteTime.Date
        }
    }
    return $File.LastWriteTime.Date
}

function Select-PrunableBackups {
    param(
        [System.IO.FileInfo[]]$Files = @(),
        [int]$KeepDays = 30,
        [DateTime]$Now = (Get-Date)
    )
    if ($KeepDays -lt 1) {
        throw "KeepDays must be at least 1."
    }
    $cutoff = $Now.Date.AddDays(-$KeepDays)

    # Strictly target plaintext *.archive.gz only; never touch .age or history logs.
    $archives = @($Files | Where-Object {
        $null -ne $_ -and
        $_.Name -like "*.archive.gz" -and
        $_.Name -notlike "*.age"
    })

    $byName = @{}
    foreach ($f in $Files) {
        if ($null -ne $f) {
            $byName[$f.Name] = $f
        }
    }

    # Determine the earliest archive of every calendar month (YYYY-MM) to keep permanently.
    $monthlyKeep = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
    $groups = $archives | Group-Object -Property {
        (Get-BackupArchiveDate -File $_).ToString("yyyy-MM")
    }
    foreach ($group in $groups) {
        $earliest = $group.Group | Sort-Object -Property Name | Select-Object -First 1
        if ($null -ne $earliest) {
            [void]$monthlyKeep.Add($earliest.Name)
        }
    }

    $prunable = New-Object System.Collections.Generic.List[System.IO.FileInfo]
    foreach ($archive in ($archives | Sort-Object -Property Name)) {
        $archiveDate = Get-BackupArchiveDate -File $archive
        if ($archiveDate -ge $cutoff) { continue }
        if ($monthlyKeep.Contains($archive.Name)) { continue }
        $prunable.Add($archive)
        $sidecarName = "$($archive.Name).sha256"
        if ($byName.ContainsKey($sidecarName)) {
            $prunable.Add($byName[$sidecarName])
        }
    }

    return @($prunable)
}

function Format-ByteSize {
    param([long]$Bytes)
    if ($Bytes -ge 1GB) { return ("{0:N2} GB" -f ($Bytes / 1GB)) }
    if ($Bytes -ge 1MB) { return ("{0:N2} MB" -f ($Bytes / 1MB)) }
    if ($Bytes -ge 1KB) { return ("{0:N2} KB" -f ($Bytes / 1KB)) }
    return "$Bytes B"
}
