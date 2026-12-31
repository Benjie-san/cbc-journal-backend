#Requires -RunAsAdministrator

param(
    [string]$RepositoryPath = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [string]$WebRepositoryPath = "",
    [string]$AdminRepositoryPath = "",
    [string]$MobileRepositoryPath = "",
    [switch]$UpdateCredentials,
    [switch]$UpdateRepoConfig
)

$ErrorActionPreference = "Stop"
$RepositoryPath = (Resolve-Path -LiteralPath $RepositoryPath).Path
$parentProjects = Split-Path -Parent $RepositoryPath

if ([string]::IsNullOrWhiteSpace($WebRepositoryPath) -and $parentProjects) {
    $candidateWeb = Join-Path $parentProjects "journal-web"
    if (Test-Path -LiteralPath $candidateWeb -PathType Container) {
        $WebRepositoryPath = $candidateWeb
    }
}
if ([string]::IsNullOrWhiteSpace($MobileRepositoryPath) -and $parentProjects) {
    $candidateMobile = Join-Path $parentProjects "journal"
    if (Test-Path -LiteralPath $candidateMobile -PathType Container) {
        $MobileRepositoryPath = $candidateMobile
    }
}

$baseDirectory = "C:\ProgramData\CBCJournal"
$binDirectory = Join-Path $baseDirectory "bin"
$configDirectory = Join-Path $baseDirectory "config"
$releaseDirectory = Join-Path $baseDirectory "releases"
$slotsDirectory = Join-Path $baseDirectory "slots"
$logDirectory = Join-Path $baseDirectory "logs"
$sourceDirectory = $PSScriptRoot
$environmentSource = Join-Path $RepositoryPath ".env"
$serviceAccountSource = Join-Path $RepositoryPath "firebase-service-account.json"
$environmentTarget = Join-Path $configDirectory "backend.env"
$serviceAccountTarget = Join-Path $configDirectory "firebase-service-account.json"
$repositoryPathTarget = Join-Path $configDirectory "repository-path.txt"
$reposConfigTarget = Join-Path $configDirectory "repos.json"
$taskName = "Journal Backend"

$binFiles = @(
    "CBCJournal-Common.ps1",
    "Deploy-CBCJournal.ps1",
    "Rollback-CBCJournal.ps1",
    "Get-CBCJournalStatus.ps1",
    "Invoke-CBCJournalCleanup.ps1",
    "Run-CBCJournal.ps1",
    "Start-CBCDevCli.ps1",
    "Test-DeploymentScripts.ps1",
    "cbc-dev.cmd",
    "cbcjournal-deploy.cmd",
    "cbcjournal-rollback.cmd",
    "cbcjournal-status.cmd",
    "cbcjournal-cleanup.cmd"
)

foreach ($requiredFile in @($environmentSource, $serviceAccountSource)) {
    if (-not (Test-Path -LiteralPath $requiredFile -PathType Leaf)) {
        throw "Required installation credential file is missing: $requiredFile"
    }
}
foreach ($binFile in $binFiles) {
    $srcPath = Join-Path $sourceDirectory $binFile
    if (-not (Test-Path -LiteralPath $srcPath -PathType Leaf)) {
        throw "Required deployment script is missing: $srcPath"
    }
}

foreach ($directory in @($baseDirectory, $binDirectory, $configDirectory, $releaseDirectory, $slotsDirectory, $logDirectory)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$acl = New-Object Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
$inheritance = [Security.AccessControl.InheritanceFlags]"ContainerInherit, ObjectInherit"
$propagation = [Security.AccessControl.PropagationFlags]::None
$fullControl = [Security.AccessControl.FileSystemRights]::FullControl
foreach ($sidValue in @("S-1-5-18", "S-1-5-32-544", [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) {
    $sid = [Security.Principal.SecurityIdentifier]::new($sidValue)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        $sid, $fullControl, $inheritance, $propagation, "Allow"
    )
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $configDirectory -AclObject $acl

foreach ($binFile in $binFiles) {
    Copy-Item -LiteralPath (Join-Path $sourceDirectory $binFile) -Destination $binDirectory -Force
}

if ($UpdateCredentials -or -not (Test-Path -LiteralPath $environmentTarget)) {
    Copy-Item -LiteralPath $environmentSource -Destination $environmentTarget -Force
}
if ($UpdateCredentials -or -not (Test-Path -LiteralPath $serviceAccountTarget)) {
    Copy-Item -LiteralPath $serviceAccountSource -Destination $serviceAccountTarget -Force
}
[IO.File]::WriteAllText($repositoryPathTarget, "$RepositoryPath`r`n", [Text.UTF8Encoding]::new($false))

if ($UpdateRepoConfig -or -not (Test-Path -LiteralPath $reposConfigTarget)) {
    $reposObject = [ordered]@{
        backend = [ordered]@{
            path      = $RepositoryPath
            branch    = "main"
            healthUrl = "https://api.cbcjournal.cc/health"
            readyUrl  = "https://api.cbcjournal.cc/ready"
        }
        web = [ordered]@{
            path               = $WebRepositoryPath
            branch             = "main"
            publicUrl          = "https://app.cbcjournal.cc"
            apiBaseUrl         = "https://api.cbcjournal.cc"
            checkServiceWorker = $true
        }
        admin = [ordered]@{
            path               = $AdminRepositoryPath
            branch             = "main"
            publicUrl          = "https://admin.cbcjournal.cc"
            apiBaseUrl         = "https://api.cbcjournal.cc"
            checkServiceWorker = $false
        }
        mobile = [ordered]@{
            path          = $MobileRepositoryPath
            branch        = "dev"
            releaseBranch = "main"
        }
    }
    $reposJson = $reposObject | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText($reposConfigTarget, "$reposJson`r`n", [Text.UTF8Encoding]::new($false))
}

$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$pathEntries = @($machinePath -split ';' | Where-Object { $_ })
if (-not ($pathEntries | Where-Object { $_.TrimEnd('\') -ieq $binDirectory.TrimEnd('\') })) {
    [Environment]::SetEnvironmentVariable("Path", (($pathEntries + $binDirectory) -join ';'), "Machine")
}

$powerShellExe = "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
$runner = Join-Path $binDirectory "Run-CBCJournal.ps1"
$action = New-ScheduledTaskAction `
    -Execute $powerShellExe `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runner`"" `
    -WorkingDirectory $baseDirectory
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -RestartCount 10 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -MultipleInstances IgnoreNew
Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description "Runs the active CBC Journal backend Blue/Green slot release at Windows startup." `
    -Force | Out-Null

Write-Host "Installed CBC Journal DevOps CLI tooling in $baseDirectory"
Write-Host "Credentials were preserved/copied without displaying their contents."
Write-Host ""
Write-Host "Available commands (open a new terminal if PATH was just updated):"
Write-Host "  cbc-dev start                        Interactive DevOps REPL shell"
Write-Host "  cbcjournal-deploy -Backend | -Web | -Admin [-DryRun]"
Write-Host "  cbcjournal-rollback -Backend [-List | -ToRelease <name>]"
Write-Host "  cbcjournal-status"
Write-Host "  cbcjournal-cleanup [-Apply]"
