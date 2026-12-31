$ErrorActionPreference = "Stop"

$baseDirectory = "C:\ProgramData\CBCJournal"
$releaseRoot = Join-Path $baseDirectory "releases"
$slotsDirectory = Join-Path $baseDirectory "slots"
$activeSlotFile = Join-Path $baseDirectory "active-slot.txt"
$pointerFile = Join-Path $baseDirectory "current-release.txt"
$environmentFile = Join-Path $baseDirectory "config\backend.env"
$serviceAccountFile = Join-Path $baseDirectory "config\firebase-service-account.json"
$logDirectory = Join-Path $baseDirectory "logs"
$nodeExe = "C:\Program Files\nodejs\node.exe"

function Get-BackendLogFile {
    Join-Path $logDirectory ("backend-{0}.log" -f (Get-Date -Format "yyyy-MM-dd"))
}

function Write-BackendLogLine {
    param(
        [Parameter(ValueFromPipeline = $true)]
        [AllowNull()]
        [object] $Line
    )
    process {
        # Native stderr arrives as ErrorRecord; stringify it without writing it
        # back to the supervisor's error stream.
        $text = if ($Line -is [System.Management.Automation.ErrorRecord]) {
            $Line.ToString()
        } else {
            [string] $Line
        }
        $text | Out-File -LiteralPath (Get-BackendLogFile) -Append -Encoding utf8 -ErrorAction Stop
    }
}

function Get-CurrentReleaseSelection {
    $slotName = $null
    $releaseName = $null

    if (Test-Path -LiteralPath $activeSlotFile -PathType Leaf) {
        $candidateSlot = (Get-Content -LiteralPath $activeSlotFile -Raw).Trim().ToLowerInvariant()
        if ($candidateSlot -ne "blue" -and $candidateSlot -ne "green") {
            throw "The active slot file contains an invalid slot name."
        }
        $slotPointerFile = Join-Path $slotsDirectory ("{0}-release.txt" -f $candidateSlot)
        if (Test-Path -LiteralPath $slotPointerFile -PathType Leaf) {
            $releaseName = (Get-Content -LiteralPath $slotPointerFile -Raw).Trim()
            $slotName = $candidateSlot
        }
    }

    if (-not $releaseName) {
        if (-not (Test-Path -LiteralPath $pointerFile -PathType Leaf)) {
            throw "No deployed release is selected. Run cbcjournal-deploy -Backend from an elevated terminal."
        }
        $releaseName = (Get-Content -LiteralPath $pointerFile -Raw).Trim()
    }

    if ($releaseName -notmatch '^[0-9]{8}-[0-9]{6}-[0-9a-f]{7,40}$') {
        throw "The deployment pointer contains an invalid release name."
    }

    $rootPath = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
    $releasePath = [IO.Path]::GetFullPath((Join-Path $releaseRoot $releaseName))
    if (-not $releasePath.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase)) {
        throw "The deployment pointer resolves outside the release directory."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $releasePath "src\index.js") -PathType Leaf)) {
        throw "The selected release is incomplete: $releaseName"
    }

    return [PSCustomObject]@{
        Slot = $slotName
        Path = $releasePath
        Name = (Split-Path $releasePath -Leaf)
    }
}

foreach ($requiredFile in @($nodeExe, $environmentFile, $serviceAccountFile)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Required production file is missing: $requiredFile"
    }
}

New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$env:NODE_ENV = "production"
$env:NO_COLOR = "1"
$env:DOTENV_CONFIG_PATH = $environmentFile
$env:FIREBASE_SERVICE_ACCOUNT_PATH = $serviceAccountFile
Remove-Item Env:FORCE_COLOR -ErrorAction SilentlyContinue

while ($true) {
    $selection = Get-CurrentReleaseSelection
    $releasePath = $selection.Path
    $entryPoint = Join-Path $releasePath "src\index.js"
    Set-Location -LiteralPath $releasePath

    $slotLabel = if ($selection.Slot) { "[slot=$($selection.Slot)] " } else { "" }
    "[{0}] Starting journal backend {1}release {2}" -f `
        (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $slotLabel, $selection.Name |
        Out-File -LiteralPath (Get-BackendLogFile) -Append -Encoding utf8

    # ErrorActionPreference=Stop is retained for setup checks, but native Node
    # stderr must be consumed as log data so one error cannot kill the runner.
    $supervisorErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        & $nodeExe $entryPoint 2>&1 | Write-BackendLogLine
        $nodeExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $supervisorErrorActionPreference
    }

    "[{0}] Journal backend exited with code {1}; restarting in 10 seconds" -f `
        (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $nodeExitCode |
        Out-File -LiteralPath (Get-BackendLogFile) -Append -Encoding utf8
    Start-Sleep -Seconds 10
}
