# Updates BooBooHome from its GitHub releases. A scheduled task (SYSTEM) runs this when someone presses "Update now".
#
# The note the server leaves only says "please": this script decides for itself what to fetch, always the newest release of
# Willy-nz/BooBooHome, only if it's newer, and only installs it if its SHA-256 matches the release's. It copies the database
# and keeps the old program first, and puts them back if the new version doesn't start.
#
# It runs as SYSTEM, so while the service is running it never writes or deletes anything in a folder the service can write to:
# the server takes its own note away. Those folders are only touched with the service stopped and any links taken out (links.ps1).
param(
  # Tests only (test-install.ps1, run by an administrator): pretend the new version didn't start.
  [switch]$TestFailure
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Releases = 'https://github.com/Willy-nz/BooBooHome/releases'
$Root = Join-Path $env:ProgramData 'BooBooHome'
$InstallDir = Join-Path $env:ProgramFiles 'BooBooHome'
$Data = Join-Path $Root 'data'
$Request = Join-Path $Root 'update-request\request.txt'
$StatusFile = Join-Path $Root 'update-status\status.json'
$Work = Join-Path $Root 'update-work'
$Previous = Join-Path $Work 'previous'
$Saved = Join-Path $Work 'data'
$SetupLogs = Join-Path $Root 'setup-logs'
$Log = Join-Path $SetupLogs 'update.log'
$Handled = Join-Path $Root 'update-status\handled.txt'
$DbFiles = @('booboohome.db', 'booboohome.db-wal', 'booboohome.db-shm')
. (Join-Path $PSScriptRoot 'links.ps1')

function Note([string]$Text) { Add-Content -Path $Log -Value "$(Get-Date -Format s) $Text" -Encoding UTF8; Write-Host $Text }
function Status([string]$State, [string]$Message) {
  Note "$($State): $Message"
  $json = @{ state = $State; message = $Message; at = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText($StatusFile, $json)
}
function Get-InstalledVersion {
  $v = (Get-Content (Join-Path $InstallDir 'app\package.json') -Raw | ConvertFrom-Json).version
  if ($v -notmatch '^\d+\.\d+\.\d+$') { throw 'Can''t tell which version is installed.' }
  return [version]$v
}
function Test-Running([string]$Version) {
  for ($i = 0; $i -lt 45; $i++) {
    try {
      $health = Invoke-RestMethod 'http://localhost:8099/api/health' -TimeoutSec 5
      if ($health.version -eq $Version) { return $true }
    } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}
function Invoke-Configure {
  & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDir 'scripts\configure.ps1') -InstallDir $InstallDir | Out-Null
  return $LASTEXITCODE -eq 0
}

$created = $false
$mutex = New-Object Threading.Mutex($true, 'Global\BooBooHomeUpdater', [ref]$created)
if (-not $created) { exit 0 }
$moved = $false
try {
  # Each note is dealt with once, even if the server isn't well enough to take it away.
  $asked = if (Test-Path -LiteralPath $Request) { (Get-Item -LiteralPath $Request -Force).LastWriteTimeUtc.Ticks } else { 0 }
  $done = if (Test-Path $Handled) { [long](Get-Content $Handled -TotalCount 1) } else { 0 }
  if (-not $TestFailure -and $asked -le $done) { exit 0 }
  [IO.File]::WriteAllText($Handled, "$asked")
  Status 'working' 'Looking for the new version.'
  $old = Get-InstalledVersion

  # The newest release's address ends with its version.
  $ask = [Net.HttpWebRequest]::Create("$Releases/latest")
  $ask.AllowAutoRedirect = $false
  $ask.UserAgent = 'BooBooHome-updater'
  $ask.Timeout = 30000
  $answer = $ask.GetResponse()
  $location = $answer.Headers['Location']
  $answer.Close()
  if ($location -notmatch '/releases/tag/v(\d{1,4}\.\d{1,4}\.\d{1,4})$') { throw 'GitHub didn''t say what the newest version is.' }
  $new = [version]$Matches[1]
  if ($new -le $old) { Status 'done' "You already have the newest version, $old."; exit 0 }

  Status 'working' "Downloading version $new."
  Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  $name = "BooBooHomeSetup-$new.exe"
  $setup = Join-Path $Work $name
  foreach ($file in @($name, "$name.sha256")) {
    foreach ($wait in @(5, 20, 0)) {
      try { Invoke-WebRequest "$Releases/download/v$new/$file" -OutFile (Join-Path $Work $file) -UseBasicParsing -TimeoutSec 900; break }
      catch { if (-not $wait) { throw 'The new version couldn''t be downloaded.' }; Start-Sleep -Seconds $wait }
    }
  }
  $expected = [regex]::Match((Get-Content "$setup.sha256" -Raw), '^([0-9a-f]{64})  ' + [regex]::Escape($name) + '\s*$').Groups[1].Value
  $actual = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
  if (-not $expected -or $actual -ne $expected) { throw 'The download wasn''t complete, so it wasn''t installed.' }

  Status 'working' "Backing up, then installing version $new."
  Copy-Item $InstallDir $Previous -Recurse -Force
  $moved = $true
  Stop-Service BooBooHome -Force
  Remove-Links $Data
  New-Item -ItemType Directory -Force -Path $Saved | Out-Null
  foreach ($file in $DbFiles) { if (Test-Path (Join-Path $Data $file)) { Copy-Item (Join-Path $Data $file) $Saved } }
  if (-not (Test-Path (Join-Path $Saved $DbFiles[0]))) { throw 'The backup didn''t work.' }
  $p = Start-Process $setup -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$(Join-Path $SetupLogs 'update-install.log')`"") -Wait -PassThru
  Note "The installer finished with exit code $($p.ExitCode)."
  if ($TestFailure) { throw 'Failing on purpose (test).' }
  if ($p.ExitCode -ne 0 -or -not (Test-Running "$new")) { throw "Version $new didn't start." }
  $moved = $false
  Status 'done' "Updated to version $new."
  Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
} catch {
  $why = $_.Exception.Message
  Note "FAILED: $why"
  if (-not $moved) {
    Status 'failed' "$why Nothing was changed."
  } else {
    try {
      Stop-Service BooBooHome -Force -ErrorAction SilentlyContinue
      Get-Process BooBooHomeTray -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      foreach ($part in @('app', 'node', 'service', 'scripts', 'tray')) {
        & robocopy.exe (Join-Path $Previous $part) (Join-Path $InstallDir $part) /MIR /R:5 /W:2 /NFL /NDL /NJH /NJS | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "couldn't copy back $part" }
      }
      $back = (Invoke-Configure) -and (Test-Running "$old")
      if (-not $back) {
        # The new version may have changed the database so the old one can't open it: go back to the copy made just before.
        Stop-Service BooBooHome -Force -ErrorAction SilentlyContinue
        Remove-Links $Data
        $aside = Join-Path $Root "setup-logs\after-failed-update-$(Get-Date -Format yyyyMMdd-HHmmss)"
        New-Item -ItemType Directory -Force -Path $aside | Out-Null
        foreach ($file in $DbFiles) { if (Test-Path (Join-Path $Data $file)) { Move-Item (Join-Path $Data $file) $aside -Force } }
        foreach ($file in $DbFiles) { if (Test-Path (Join-Path $Saved $file)) { Copy-Item (Join-Path $Saved $file) $Data } }
        $back = (Invoke-Configure) -and (Test-Running "$old")
      }
      if (-not $back) { throw 'the old version didn''t start' }
      Status 'failed' "The update didn't work, so version $old was put back. Everything you had is still there."
    } catch {
      Note "Going back failed: $($_.Exception.Message)"
      Status 'failed' "The update didn't work, and the old version couldn't be put back. Run the BooBooHome installer on the server again."
    }
  }
} finally {
  # The installer closes the icon by the clock; bring it back for whoever is signed in to Windows.
  Start-ScheduledTask -TaskPath '\BooBooHome\' -TaskName 'BooBooHome icon' -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex()
}
