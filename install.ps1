<#
DayZ Manager - installer (Windows)

    irm https://raw.githubusercontent.com/maikmetzger/dayz-linux-server-manager/main/install.ps1 | iex

Checks Docker Desktop (Linux containers), pulls the manager image, copies the
dayz-manager launcher out of it and puts a dayz-manager command into the user's
PATH. Servers run in bridge mode with published ports; open them in Windows
Firewall with `dayz-manager firewall NAME` from an administrator PowerShell.
This file must stay self-contained: it runs before anything else is on disk.

Works with Windows PowerShell 5.1 and PowerShell 7.
#>
param(
    [string]$Prefix = '',
    [string]$Image = 'ghcr.io/maikmetzger/dayz-manager:latest',
    [switch]$NoPath
)

$ErrorActionPreference = 'Stop'

$Docker = 'docker'
if ($env:DAYZ_DOCKER) { $Docker = $env:DAYZ_DOCKER }

function Write-Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" }

function Get-DefaultPrefix {
    if ($env:LOCALAPPDATA) { return Join-Path $env:LOCALAPPDATA 'DayZManager' }
    return Join-Path $HOME '.local/share/dayz-manager'
}

function Test-Docker {
    # Windows PowerShell 5.1 turns redirected stderr of a program into an error under 'Stop'
    $ErrorActionPreference = 'Continue'
    Write-Step 'Docker Desktop'
    if (-not (Get-Command $Docker -ErrorAction SilentlyContinue)) {
        throw ('Docker Desktop is not installed. Get it from https://www.docker.com/products/docker-desktop/ ' +
            '(or: winget install Docker.DockerDesktop), start it once, then run this again.')
    }
    $os = & $Docker info --format '{{.OSType}}' 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and run this again.' }
    if ("$os".Trim() -ne 'linux') { throw 'Docker Desktop runs Windows containers. Switch it to Linux containers and run this again.' }
    & $Docker compose version *> $null
    if ($LASTEXITCODE -ne 0) { throw 'The Docker compose plugin is missing. Update Docker Desktop.' }
    Write-Host (& $Docker --version)
}

# Launcher and release.env next to each other; the .cmd shim runs the launcher
# with Windows PowerShell, which every Windows has
function Install-Launcher([string]$Dir) {
    Write-Step "Installing the launcher into $Dir"
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $launcher = Join-Path $Dir 'dayz-manager.ps1'
    $temp = "$launcher.new"
    & $Docker run --rm --entrypoint cat $Image /app/dayz-manager.ps1 | Set-Content -Path $temp -Encoding UTF8
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -Force $temp -ErrorAction SilentlyContinue
        throw "Could not copy the launcher out of $Image."
    }
    Move-Item -Force $temp $launcher
    Set-Content -Path (Join-Path $Dir 'release.env') -Encoding ASCII -Value @('DAYZ_RELEASE=1', "DAYZ_MANAGER_IMAGE=$Image")
    $shim = '@powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0dayz-manager.ps1" %*'
    Set-Content -Path (Join-Path $Dir 'dayz-manager.cmd') -Encoding ASCII -Value $shim
}

# The install folder into the user's PATH (new terminals see it)
function Add-ToUserPath([string]$Dir) {
    $current = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @()
    if ($current) { $parts = $current.Split(';') | Where-Object { $_ } }
    if ($parts -contains $Dir) { return $false }
    [Environment]::SetEnvironmentVariable('Path', (($parts + $Dir) -join ';'), 'User')
    return $true
}

function Invoke-Install {
    if (-not $Prefix) { $Prefix = Get-DefaultPrefix }
    Test-Docker
    Write-Step "Pulling $Image"
    & $Docker pull $Image
    if ($LASTEXITCODE -ne 0) { throw "Could not pull $Image. Is the image public, is the network up?" }
    Install-Launcher $Prefix
    $onPath = $false
    if (-not $NoPath -and $env:OS -eq 'Windows_NT') { $onPath = Add-ToUserPath $Prefix }
    Write-Step 'Done'
    if ($onPath) { Write-Host 'Open a new terminal and start the manager with: dayz-manager' }
    else { Write-Host "Start the manager with: $(Join-Path $Prefix 'dayz-manager.cmd')" }
    Write-Host 'The first start creates the volume and the server image; press n there for a new server.'
    Write-Host 'Players reach a server once its UDP ports are open: dayz-manager firewall NAME (as administrator).'
    Write-Host 'Later updates: dayz-manager update'
}

# Dot-sourced by the tests for its functions
if ($MyInvocation.InvocationName -ne '.') {
    try {
        Invoke-Install
    } catch {
        Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
        if ($MyInvocation.MyCommand.Path) { exit 1 }
    }
}
