# Sets up (or updates) BooBooHome's Windows service. BooBooHomeSetup.exe runs this as Administrator after copying the program.
#   Program:  <InstallDir>                  (node, app, service, scripts, tray)
#   Data:     %ProgramData%\BooBooHome      (data, logs, service, tmp); kept through updates and uninstalls
# The service runs as NT SERVICE\BooBooHome, its own limited account. Safe to run again.
param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$ResultFile = ''
)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:ProgramData 'BooBooHome'
$Data = Join-Path $Root 'data'
$Logs = Join-Path $Root 'logs'
$ServiceDir = Join-Path $Root 'service'
$Temp = Join-Path $Root 'tmp'
$Port = 8099
$ScreenPort = 8098
$Account = 'NT SERVICE\BooBooHome'
New-Item -ItemType Directory -Force -Path $Root, $Logs | Out-Null
Start-Transcript -Path (Join-Path $Logs 'setup.log') -Append | Out-Null

function Invoke-Checked([string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($Exe)) $($Arguments -join ' ') failed with exit code $LASTEXITCODE" }
}
try {
  if (Get-Service -Name 'BooBooHome' -ErrorAction SilentlyContinue) { Stop-Service -Name 'BooBooHome' -Force }

  # Only Administrators, SYSTEM and the service can open the data: calendar, photos, logins.
  # Anyone can make folders in ProgramData, so take it over first, in case someone else made this one.
  Invoke-Checked 'icacls.exe' @($Root, '/setowner', '*S-1-5-32-544', '/T', '/C', '/Q')
  Invoke-Checked 'icacls.exe' @($Root, '/inheritance:r', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', '/Q')
  New-Item -ItemType Directory -Force -Path $Data, $ServiceDir, $Temp | Out-Null
  foreach ($child in Get-ChildItem -LiteralPath $Root -Force) {
    $reset = @($child.FullName, '/reset')
    if ($child.PSIsContainer) { $reset += '/T' }
    Invoke-Checked 'icacls.exe' ($reset + @('/C', '/Q'))
  }

  $firstInstall = -not (Test-Path (Join-Path $Data 'booboohome.db'))
  foreach ($p in @($Port, $ScreenPort)) {
    $busy = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($busy) { throw "Another program ($((Get-Process -Id $busy.OwningProcess -ErrorAction SilentlyContinue).ProcessName)) is already using port $p, which BooBooHome needs." }
  }

  $exe = Join-Path $ServiceDir 'BooBooHomeServer.exe'
  if ((Test-Path $exe) -and (Get-Service -Name 'BooBooHome' -ErrorAction SilentlyContinue)) {
    & $exe uninstall | Out-Host
    for ($i = 0; $i -lt 20 -and (Get-Service -Name 'BooBooHome' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
  }
  Copy-Item -Force (Join-Path $InstallDir 'service\WinSW-x64.exe') $exe
  function X([string]$Value) { return [Security.SecurityElement]::Escape($Value) }
  [IO.File]::WriteAllText((Join-Path $ServiceDir 'BooBooHomeServer.xml'), @"
<service>
  <id>BooBooHome</id>
  <name>BooBooHome</name>
  <description>BooBooHome: the family's kitchen screen and phone app (http://localhost:$Port)</description>
  <executable>$(X (Join-Path $InstallDir 'node\node.exe'))</executable>
  <arguments>--disable-warning=ExperimentalWarning src\main.js</arguments>
  <workingdirectory>$(X (Join-Path $InstallDir 'app'))</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="60 sec"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>15 sec</stoptimeout>
  <logpath>$(X $Logs)</logpath>
  <log mode="roll-by-size"><sizeThreshold>5120</sizeThreshold><keepFiles>4</keepFiles></log>
  <env name="NODE_ENV" value="production"/>
  <env name="BOOBOOHOME_DATA" value="$(X $Data)"/>
  <env name="BOOBOOHOME_PORT" value="$Port"/>
  <env name="BOOBOOHOME_SCREEN_PORT" value="$ScreenPort"/>
  <env name="TEMP" value="$(X $Temp)"/>
  <env name="TMP" value="$(X $Temp)"/>
</service>
"@)
  Invoke-Checked $exe @('install')
  $sc = Start-Process -FilePath 'sc.exe' -ArgumentList "config BooBooHome obj= ""$Account""" -Wait -PassThru -NoNewWindow
  if ($sc.ExitCode -ne 0) { throw "Couldn't give the service its own account (sc.exe exit code $($sc.ExitCode))." }
  Invoke-Checked 'icacls.exe' @($Root, '/grant', "$($Account):(RX)", '/Q')
  Invoke-Checked 'icacls.exe' @($ServiceDir, '/grant', "$($Account):(OI)(CI)RX", '/T', '/Q')
  foreach ($dir in @($Data, $Logs, $Temp)) { Invoke-Checked 'icacls.exe' @($dir, '/grant', "$($Account):(OI)(CI)M", '/T', '/Q') }

  # The kitchen screen's address: this network only, this program only, and nobody can sign in through it.
  Remove-NetFirewallRule -Name 'BooBooHome-Screen' -ErrorAction SilentlyContinue
  New-NetFirewallRule -Name 'BooBooHome-Screen' -DisplayName 'BooBooHome kitchen screen' -Direction Inbound -Action Allow -Protocol TCP `
    -LocalPort $ScreenPort -RemoteAddress LocalSubnet -Program (Join-Path $InstallDir 'node\node.exe') -Profile Any | Out-Null

  Start-Service -Name 'BooBooHome'
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
    try { $ready = (Invoke-WebRequest "http://localhost:$Port/api/health" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep -Seconds 1 }
  }
  if (-not $ready) { throw "BooBooHome was installed but didn't start. Its log is in $Logs." }
  Write-Host "BooBooHome is running at http://localhost:$Port"
  $link = Join-Path $Data 'setup-link.txt'
  $open = if (Test-Path $link) { (Get-Content $link -TotalCount 1).Trim() } else { "http://localhost:$Port" }
  if ($ResultFile) { [IO.File]::WriteAllLines($ResultFile, [string[]]@($(if ($firstInstall) { 'first' } else { 'update' }), $open)) }
  exit 0
} catch {
  Write-Host "SETUP FAILED: $($_.Exception.Message)"
  if ($ResultFile) { [IO.File]::WriteAllLines($ResultFile, [string[]]@('failed', $_.Exception.Message)) }
  exit 1
} finally {
  Stop-Transcript | Out-Null
}
