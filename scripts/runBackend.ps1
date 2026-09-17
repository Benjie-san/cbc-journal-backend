$ErrorActionPreference = "Stop"

$backendRoot = Split-Path -Parent $PSScriptRoot
$nodeExe = "C:\Program Files\nodejs\node.exe"
$entryPoint = Join-Path $backendRoot "src\index.js"
$logDirectory = "C:\ProgramData\CBCJournal\logs"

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

if (-not (Test-Path -LiteralPath $nodeExe -PathType Leaf)) {
    throw "Node.js was not found at $nodeExe"
}

New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
Set-Location -LiteralPath $backendRoot
$env:NO_COLOR = "1"
Remove-Item Env:FORCE_COLOR -ErrorAction SilentlyContinue

while ($true) {
    "[{0}] Starting journal backend" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss") |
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
