# Sets up (or updates) BooBooHome's Windows service. BooBooHomeSetup.exe runs this as Administrator after copying the program.
#   Program:  <InstallDir>                  (node, app, service, scripts, tray)
#   Data:     %ProgramData%\BooBooHome      (data, logs, service, tmp, setup-logs); kept through updates and uninstalls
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
$UpdateRequest = Join-Path $Root 'update-request'
$UpdateStatus = Join-Path $Root 'update-status'
$Choices = Join-Path $Root 'choices' # what an administrator chose in the window; the service can read it, not change it
$Port = 8099
$ScreenPort = 8098
$Account = 'NT SERVICE\BooBooHome'
# Not in $Logs: an administrator never writes where the service can.
$SetupLogs = Join-Path $Root 'setup-logs'
. (Join-Path $PSScriptRoot 'links.ps1')
New-Item -ItemType Directory -Force -Path $Root, $SetupLogs | Out-Null
Start-Transcript -Path (Join-Path $SetupLogs 'setup.log') -Append | Out-Null

function Invoke-Checked([string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($Exe)) $($Arguments -join ' ') failed with exit code $LASTEXITCODE" }
}
try {
  if (Get-Service -Name 'BooBooHome' -ErrorAction SilentlyContinue) { Stop-Service -Name 'BooBooHome' -Force }

  Remove-Links $Root

  # Only Administrators, SYSTEM and the service can open the data: calendar, photos, logins.
  # Anyone can make folders in ProgramData, so take it over first, in case someone else made this one.
  Invoke-Checked 'icacls.exe' @($Root, '/setowner', '*S-1-5-32-544', '/T', '/C', '/Q')
  Invoke-Checked 'icacls.exe' @($Root, '/inheritance:r', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', '/Q')
  New-Item -ItemType Directory -Force -Path $Data, $Logs, $ServiceDir, $Temp, $UpdateRequest, $UpdateStatus, $Choices | Out-Null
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
  <env name="BOOBOOHOME_UPDATE_REQUEST" value="$(X $UpdateRequest)"/>
  <env name="BOOBOOHOME_UPDATE_STATUS" value="$(X $UpdateStatus)"/>
  <env name="BOOBOOHOME_CHOICES" value="$(X $Choices)"/>
  <env name="TEMP" value="$(X $Temp)"/>
  <env name="TMP" value="$(X $Temp)"/>
</service>
"@)
  Invoke-Checked $exe @('install')
  $sc = Start-Process -FilePath 'sc.exe' -ArgumentList "config BooBooHome obj= ""$Account""" -Wait -PassThru -NoNewWindow
  if ($sc.ExitCode -ne 0) { throw "Couldn't give the service its own account (sc.exe exit code $($sc.ExitCode))." }
  Invoke-Checked 'icacls.exe' @($Root, '/grant', "$($Account):(RX)", '/Q')
  foreach ($dir in @($ServiceDir, $UpdateStatus, $Choices)) { Invoke-Checked 'icacls.exe' @($dir, '/grant', "$($Account):(OI)(CI)RX", '/T', '/Q') }
  foreach ($dir in @($Data, $Logs, $Temp, $UpdateRequest)) { Invoke-Checked 'icacls.exe' @($dir, '/grant', "$($Account):(OI)(CI)M", '/T', '/Q') }

  # The kitchen screen's address: this network only, this program only, and nobody can sign in through it.
  Remove-NetFirewallRule -Name 'BooBooHome-Screen' -ErrorAction SilentlyContinue
  New-NetFirewallRule -Name 'BooBooHome-Screen' -DisplayName 'BooBooHome kitchen screen' -Direction Inbound -Action Allow -Protocol TCP `
    -LocalPort $ScreenPort -RemoteAddress LocalSubnet -Program (Join-Path $InstallDir 'node\node.exe') -Profile Any | Out-Null

  # Update now: every minute, if the server has left a note, run the updater (updater.ps1 says what it trusts).
  # During an update this script runs inside that very task, so a task that's already right is left alone.
  $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arguments = "/d /c if exist ""$UpdateRequest\request.txt"" ""$powershell"" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ""$InstallDir\scripts\updater.ps1"""
  $task = Get-ScheduledTask -TaskPath '\BooBooHome\' -TaskName 'BooBooHome updater' -ErrorAction SilentlyContinue
  if (-not $task -or $task.Actions[0].Arguments -ne $arguments -or $task.State -eq 'Disabled') {
    Register-ScheduledTask -TaskPath '\BooBooHome\' -TaskName 'BooBooHome updater' -Force -Description 'Installs a BooBooHome update when someone presses Update now.' `
      -Action (New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\cmd.exe') -Argument $arguments) `
      -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)) `
      -Principal (New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest) `
      -Settings (New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -Hidden) | Out-Null
  }
  # Shows the icon by the clock again after an update, for whoever is signed in, with only their own rights.
  Register-ScheduledTask -TaskPath '\BooBooHome\' -TaskName 'BooBooHome icon' -Force -Description 'Shows the BooBooHome icon by the clock again after an update.' `
    -Action (New-ScheduledTaskAction -Execute (Join-Path $InstallDir 'tray\BooBooHomeTray.exe') -Argument '--start') `
    -Principal (New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545') `
    -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)) | Out-Null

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
