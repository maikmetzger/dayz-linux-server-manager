<#
DayZ Manager - launcher for Docker Desktop (Windows)

The host only needs Docker Desktop with Linux containers. This script pulls the
manager image, creates the instance volume and runs the manager container,
which controls the server containers through the Docker socket. Servers use
bridge networking with published ports here (host networking does not reach
Windows). Installed by install.ps1; release.env next to it names the image.

Works with Windows PowerShell 5.1 and PowerShell 7.
#>
param(
    [Parameter(Position = 0)][string]$Command = 'start',
    [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Rest = @()
)

$ErrorActionPreference = 'Stop'

# Owner of the instance files; the published server image is built for it
$Owner = '1000:1000'
$GamePortExtra = 3    # a server uses its game port and the 3 above it (DAYZ_PORT_RANGE_EXTRA)
$RestartExitCode = 75 # the UI pulled a new image (RESTART_EXIT_CODE in tui/src/domain/update.ts)

function Get-Setting([string]$Name, [string]$Default) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ($value) { return $value }
    $file = Join-Path $PSScriptRoot 'release.env'
    if (Test-Path $file) {
        foreach ($line in Get-Content $file) {
            if ($line -match "^$Name=(.*)$") { return $Matches[1] }
        }
    }
    return $Default
}

$Docker = Get-Setting 'DAYZ_DOCKER' 'docker'
$Image = Get-Setting 'DAYZ_MANAGER_IMAGE' 'ghcr.io/maikmetzger/dayz-manager:latest'
$Volume = Get-Setting 'DAYZ_VOLUME' 'dayz-servers'
$RemoteServerImage = Get-Setting 'DAYZ_REMOTE_SERVER_IMAGE' 'ghcr.io/maikmetzger/dayz-server:latest'

function Show-Usage {
    @'
DayZ Manager

USAGE:
  dayz-manager                    Open the server manager
  dayz-manager classic            Open the old Bash menu (being retired)
  dayz-manager update             Pull the new manager image and update this launcher
  dayz-manager install [OPTIONS]  Create an instance without the UI (see: install --help)
  dayz-manager export NAME DIR [--all]
                                  Copy instance files to DIR (--all adds the game files)
  dayz-manager import NAME DIR    Copy DIR into the instance (server stopped)
  dayz-manager firewall NAME      Allow the instance's UDP ports in Windows Firewall (as administrator)
  dayz-manager build              Rebuild the server image
  dayz-manager shell              Shell in the manager container
  dayz-manager help               This help
'@
}

function Invoke-Docker {
    & $Docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $($args -join ' ') failed (exit $LASTEXITCODE)." }
}

function Test-Docker {
    # Windows PowerShell 5.1 turns redirected stderr of a program into an error under 'Stop'
    $ErrorActionPreference = 'Continue'
    $os = & $Docker info --format '{{.OSType}}' 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and try again.' }
    if ("$os".Trim() -ne 'linux') { throw 'Docker Desktop runs Windows containers. Switch it to Linux containers.' }
}

function Initialize-ManagerImage {
    # Windows PowerShell 5.1 turns redirected stderr of a program into an error under 'Stop'
    $ErrorActionPreference = 'Continue'
    & $Docker image inspect $Image *> $null
    if ($LASTEXITCODE -eq 0) { return }
    Write-Host "Pulling $Image ..."
    Invoke-Docker pull $Image
}

function Initialize-Volume {
    # Windows PowerShell 5.1 turns redirected stderr of a program into an error under 'Stop'
    $ErrorActionPreference = 'Continue'
    & $Docker volume inspect $Volume *> $null
    if ($LASTEXITCODE -eq 0) { return }
    Invoke-Docker volume create $Volume | Out-Null
    Invoke-Docker run --rm --user 0 --entrypoint chown -v "${Volume}:/servers" $Image $Owner /servers
    Write-Host "Created volume $Volume."
}

# docker run arguments shared by every manager run
function Get-BaseArgs([bool]$Tty) {
    $list = @('run', '--rm', '-i')
    if ($Tty -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected) { $list += '-t' }
    $term = 'xterm-256color'
    if ($env:TERM) { $term = $env:TERM }
    $ids = $Owner.Split(':')
    $pull = '1'
    if ($env:DAYZ_PULL_IMAGES) { $pull = $env:DAYZ_PULL_IMAGES }
    $list += @('-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', "${Volume}:/servers",
        '-e', "TERM=$term", '-e', "PUID=$($ids[0])", '-e', "PGID=$($ids[1])", '-e', 'DAYZ_USER=dayz',
        '-e', "DAYZ_VOLUME=$Volume", '-e', 'DAYZ_SERVER_IMAGE=dayz-server:local',
        '-e', "DAYZ_REMOTE_SERVER_IMAGE=$RemoteServerImage", '-e', "DAYZ_PULL_IMAGES=$pull",
        '-e', 'DAYZ_NETWORK_DEFAULT=bridge', '-e', 'DAYZ_RELEASE=1', '-e', "DAYZ_MANAGER_IMAGE=$Image")
    return $list
}

# Exit code of the last manager run. The runs are statements, never assigned:
# PowerShell captures the output of a command whose result is assigned, and the
# UI needs the real terminal.
$script:ExitCode = 0

# A manager command as the owner: the container starts as root (the socket
# belongs to root on Docker Desktop) and the entrypoint drops to DAYZ_RUN_AS
function Invoke-Manager([bool]$Tty, [string[]]$Arguments, [string[]]$Extra = @()) {
    $list = (Get-BaseArgs $Tty) + @('--user', '0', '-e', "DAYZ_RUN_AS=$Owner") + $Extra + @($Image) + $Arguments
    & $Docker @list
    $script:ExitCode = $LASTEXITCODE
}

# A manager command as root with one host folder mounted (export, import)
function Invoke-ManagerRoot([string]$HostDir, [string]$ContainerDir, [string[]]$Arguments) {
    $list = (Get-BaseArgs $true) + @('--user', '0', '-v', "${HostDir}:${ContainerDir}") + @($Image) + $Arguments
    & $Docker @list
    $script:ExitCode = $LASTEXITCODE
}

function Initialize-Stack([bool]$Force = $false) {
    Test-Docker
    Initialize-ManagerImage
    Initialize-Volume
    $images = @('images')
    if ($Force) { $images += '--force' }
    Invoke-Manager $false $images
    if ($script:ExitCode -ne 0) {
        Write-Warning 'Could not prepare the server image; servers cannot start until it builds.'
    }
}

# This launcher replaced by the one in the (new) manager image
function Update-Launcher {
    $target = Join-Path $PSScriptRoot 'dayz-manager.ps1'
    $temp = "$target.new"
    & $Docker run --rm --entrypoint cat $Image /app/dayz-manager.ps1 | Set-Content -Path $temp -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { Remove-Item -Force $temp -ErrorAction SilentlyContinue; throw 'Could not copy the launcher out of the image.' }
    Move-Item -Force $temp $target
    Write-Host 'Launcher updated.'
}

function Update-Manager {
    Test-Docker
    Write-Host "Pulling $Image ..."
    Invoke-Docker pull $Image
    Update-Launcher
    Invoke-Manager $false @('images')
    if ($script:ExitCode -ne 0) { Write-Warning 'Could not update the server image.' }
    Write-Host 'Running servers switch to the new server image on their next restart in the manager.'
}

# Passwords travel as environment variables named on the command line (-e NAME)
function Get-PasswordArgs {
    $list = @()
    foreach ($name in 'DAYZ_STEAM_PASS', 'DAYZ_ADMIN_PASS', 'DAYZ_RCON_PASS') {
        if ([Environment]::GetEnvironmentVariable($name)) { $list += @('-e', $name) }
    }
    return $list
}

# Absolute path of a relative or absolute folder (Join-Path would glue both)
function Get-FullPath([string]$Path) {
    return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
}

function Export-Instance([string[]]$Arguments) {
    if ($Arguments.Count -lt 2) { throw 'Usage: dayz-manager export NAME DIR [--all]' }
    $dest = Get-FullPath $Arguments[1]
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    if (Get-ChildItem -Force $dest) { throw "$dest is not empty." }
    $list = @('export', $Arguments[0]) + @($Arguments | Select-Object -Skip 2)
    Invoke-ManagerRoot $dest '/transfer' $list
    if ($script:ExitCode -eq 0) { Write-Host "Files are in $dest" }
}

function Import-Instance([string[]]$Arguments) {
    if ($Arguments.Count -lt 2 -or -not (Test-Path -PathType Container $Arguments[1])) { throw 'Usage: dayz-manager import NAME DIR' }
    Invoke-ManagerRoot (Get-FullPath $Arguments[1]) '/transfer' @('import', $Arguments[0])
}

# UDP ports of an instance as Windows Firewall wants them: "2302-2305", "27016"
function Get-FirewallPorts([string]$Ports) {
    $parts = "$Ports".Trim() -split '\s+'
    if ($parts.Count -ne 2 -or $parts[0] -notmatch '^\d+$' -or $parts[1] -notmatch '^\d+$') { throw "Unexpected ports: '$Ports'" }
    $game = [int]$parts[0]
    return @("$game-$($game + $GamePortExtra)", $parts[1])
}

function Open-Firewall([string[]]$Arguments) {
    if ($Arguments.Count -lt 1) { throw 'Usage: dayz-manager firewall NAME' }
    $name = $Arguments[0]
    $ports = & $Docker @((Get-BaseArgs $false) + @($Image, 'ports', $name))
    if ($LASTEXITCODE -ne 0) { $script:ExitCode = $LASTEXITCODE; return }
    $local = Get-FirewallPorts $ports
    if ($env:OS -ne 'Windows_NT') { Write-Host "Allow UDP $($local -join ', ') in your firewall."; return }
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $admin) { throw 'Run this in a PowerShell opened as administrator.' }
    New-NetFirewallRule -DisplayName "DayZ $name" -Direction Inbound -Protocol UDP -LocalPort $local -Action Allow | Out-Null
    Write-Host "Windows Firewall allows UDP $($local -join ', ') for $name."
}

# The UI; after "Update manager" it starts again with the new image (the
# running launcher stays the old one until the next start)
function Start-App {
    Initialize-Stack
    Invoke-Manager $true @('app')
    while ($script:ExitCode -eq $RestartExitCode) {
        Write-Host 'Restarting with the new version ...'
        Update-Launcher
        Initialize-Stack
        Invoke-Manager $true @('app')
    }
}

function Invoke-Main {
    switch ($Command) {
        { $_ -in 'start', 'app', 'preview' } { Start-App }
        { $_ -in 'classic', 'tui' } { Initialize-Stack; Invoke-Manager $true @('classic') }
        'install' { Initialize-Stack; Invoke-Manager $true (@('install') + $Rest) (Get-PasswordArgs) }
        'update' { Update-Manager; $script:ExitCode = 0 }
        'build' { Initialize-Stack $true; $script:ExitCode = 0 }
        'shell' { Initialize-Stack; Invoke-Manager $true @('shell') }
        'export' { Initialize-Stack; Export-Instance $Rest }
        'import' { Initialize-Stack; Import-Instance $Rest }
        'firewall' { Test-Docker; Initialize-ManagerImage; Open-Firewall $Rest }
        { $_ -in 'help', '-h', '--help' } { Show-Usage }
        default { Show-Usage; $script:ExitCode = 1 }
    }
}

# Dot-sourced by the tests for its functions
if ($MyInvocation.InvocationName -ne '.') {
    try {
        Invoke-Main
        exit $script:ExitCode
    } catch {
        Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
        exit 1
    }
}
