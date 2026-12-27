# Installs BooBooHome on this (throwaway) Windows machine and uses it as a family would: first login, a kitchen screen, an update,
# being locked out, the update button, and uninstalling. Fails on the first thing that's wrong. Not covered: a real Tailscale, a real photo frame.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$setup = (Get-ChildItem (Join-Path $root 'dist\windows\BooBooHomeSetup-*.exe') | Select-Object -First 1).FullName
$app = Join-Path $env:ProgramFiles 'BooBooHome'
$data = Join-Path $env:ProgramData 'BooBooHome\data'
$logs = Join-Path $env:ProgramData 'BooBooHome\logs'
$check = Join-Path $root 'server\test\live-check.js'
$state = Join-Path $env:RUNNER_TEMP 'booboohome-check.json'

function Assert([bool]$Right, [string]$What) { if (-not $Right) { throw "FAILED: $What" }; Write-Host "ok  $What" }
function Install([string]$Label) {
  $log = Join-Path $root "dist\windows\install-$Label.log"
  $p = Start-Process $setup -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"") -Wait -PassThru
  if ($p.ExitCode -ne 0) { Get-Content (Join-Path $logs 'setup.log') -Tail 40 -ErrorAction SilentlyContinue | Out-Host; Get-Content $log -Tail 30 | Out-Host }
  Assert ($p.ExitCode -eq 0) "$Label finishes (exit code $($p.ExitCode))"
}
function Check([string[]]$Arguments) { & node --disable-warning=ExperimentalWarning $check @Arguments; Assert ($LASTEXITCODE -eq 0) "live check: $($Arguments[0])" }
function Tool([string[]]$Arguments) {
  $file = Join-Path $env:RUNNER_TEMP "tool-$([guid]::NewGuid()).txt"
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $app 'scripts\tools.ps1') @Arguments -ResultFile $file | Out-Host
  return @([IO.File]::ReadAllLines($file))
}
try {
  Install 'first-install'
  $service = Get-CimInstance Win32_Service -Filter "Name='BooBooHome'"
  Assert ($service.State -eq 'Running' -and $service.StartMode -eq 'Auto') 'the service is running and starts by itself'
  Assert ($service.StartName -eq 'NT SERVICE\BooBooHome') "it runs as its own limited account ($($service.StartName))"
  $listen = Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 8098, 8099 }
  Assert (@($listen | Where-Object { $_.LocalPort -eq 8099 -and $_.LocalAddress -ne '127.0.0.1' }).Count -eq 0) 'the sign-in door only answers on the server itself'
  Assert (@($listen | Where-Object { $_.LocalPort -eq 8098 }).Count -gt 0) 'the kitchen screen door is open to the home network'
  $acl = (& icacls.exe $data) -join "`n"
  Assert ($acl -notmatch 'BUILTIN\\Users|Everyone|Authenticated Users') 'other Windows users can''t open the data'
  $rule = Get-NetFirewallRule -Name 'BooBooHome-Screen'
  Assert (($rule | Get-NetFirewallAddressFilter).RemoteAddress -eq 'LocalSubnet') 'the firewall only lets the home network in'
  $lan = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(10|192\.168|172)\.' } | Select-Object -First 1).IPAddress
  if ($lan) { Assert ((Invoke-WebRequest "http://$($lan):8098/api/health" -UseBasicParsing).StatusCode -eq 200) "the screen's address answers (http://$($lan):8098)" }

  $setupLink = Tool @('-Action', 'setup')
  Assert ($setupLink[0] -eq 'ok' -and $setupLink[2] -match '#join=') 'Set up BooBooHome opens the first-login link'
  Check @('first', $setupLink[2], $state)
  Assert (-not (Test-Path (Join-Path $data 'setup-link.txt'))) 'the first-login link is gone once it''s used'
  $phones = Tool @('-Action', 'phones-on')
  Assert ($phones[0] -eq 'error' -and $phones[1] -match 'Tailscale') "phone access explains itself without Tailscale: $($phones[1])"
  $tray = Start-Process (Join-Path $app 'tray\BooBooHomeTray.exe') -ArgumentList '--check' -Wait -PassThru
  Assert ($tray.ExitCode -eq 0) 'the tray icon program starts and finds the server'

  $icon = Start-Process (Join-Path $app 'tray\BooBooHomeTray.exe') -ArgumentList '--start' -PassThru
  Start-Sleep -Seconds 8
  Assert (-not $icon.HasExited) 'the icon by the clock starts quietly and stays'
  $run = (Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run').BooBooHome
  Assert ($run -eq "`"$app\tray\BooBooHomeTray.exe`" --start") 'it comes back whenever someone signs in to Windows'

  Install 'update'
  Assert ($icon.WaitForExit(1000)) 'an update closes the old icon'
  Check @('again', $state)
  $r = Tool @('-Action', 'restart')
  Assert ($r[0] -eq 'ok') 'Restart BooBooHome works'
  Start-Sleep -Seconds 5
  $r = Tool @('-Action', 'unlock', '-Username', 'nobody')
  Assert ($r[0] -eq 'error') 'an unknown username can''t be unlocked'
  $r = Tool @('-Action', 'unlock', '-Username', 'tester')
  Assert ($r[0] -eq 'ok' -and $r[2] -match '#join=') 'Locked out gives a reset link'
  Check @('reset', $r[2], $state)
  Assert ((Get-ChildItem (Join-Path $data 'backups\booboohome-*.db')).Count -gt 0) 'a backup has been made'

  # The real button, the real scheduled task and a real download from GitHub: the installed copy is told it's an old version,
  # so GitHub's newest release counts as an update.
  $newest = ([Net.WebRequest]::CreateHttp('https://github.com/Willy-nz/BooBooHome/releases/latest') | ForEach-Object { $_.AllowAutoRedirect = $false; $_.UserAgent = 'BooBooHome-test'; $r = $_.GetResponse(); $r.Headers['Location']; $r.Close() }) -replace '.*/v', ''
  $package = Join-Path $app 'app\package.json'
  function Set-OldVersion { [IO.File]::WriteAllText($package, ((Get-Content $package -Raw) -replace '"version": "[\d.]+"', '"version": "0.0.1"')); Restart-Service BooBooHome -Force; Start-Sleep -Seconds 5 }
  $mine = (Get-Content $package -Raw | ConvertFrom-Json).version
  $acl = (& icacls.exe (Join-Path $env:ProgramData 'BooBooHome\update-status')) -join "`n"
  Assert ($acl -match 'NT SERVICE\\BooBooHome:\(OI\)\(CI\)\(RX\)' -and $acl -notmatch 'BooBooHome:.*\((M|F)\)') 'the server can read how an update is going but not fake it'
  Check @('nothing-new', $state)

  Set-OldVersion
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $app 'scripts\updater.ps1') -TestFailure | Out-Host
  $status = Get-Content (Join-Path $env:ProgramData 'BooBooHome\update-status\status.json') -Raw | ConvertFrom-Json
  Assert ($status.state -eq 'failed' -and $status.message -match 'version 0\.0\.1 was put back') "a failed update goes back: $($status.message)"
  Assert ((Invoke-RestMethod 'http://localhost:8099/api/health').version -eq '0.0.1') 'and the old version is running'
  Check @('again', $state)

  Check @('update', $state, $newest)
  Assert ((Get-Service BooBooHome).Status -eq 'Running') 'the service is running after the update'
  Check @('again', $state)
  for ($i = 0; $i -lt 60 -and (Get-Process 'BooBooHomeSetup*' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
  Install 'back-to-this-build'
  Assert ((Invoke-RestMethod 'http://localhost:8099/api/health').version -eq $mine) "this build ($mine) is back for the rest"

  $p = Start-Process (Join-Path $app 'unins000.exe') -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') -Wait -PassThru
  for ($i = 0; $i -lt 30 -and (Get-Service BooBooHome -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
  Assert (-not (Get-Service BooBooHome -ErrorAction SilentlyContinue)) 'uninstalling takes the service out'
  Assert (-not (Get-NetFirewallRule -Name 'BooBooHome-Screen' -ErrorAction SilentlyContinue)) 'and the firewall rule'
  Assert (-not (Get-ScheduledTask -TaskPath '\BooBooHome\' -ErrorAction SilentlyContinue)) 'and the scheduled tasks'
  Assert (Test-Path (Join-Path $data 'booboohome.db')) 'and keeps the family''s data'
  Install 'install-again'
  Check @('again', $state)
  Write-Host 'All of it works.'
} catch {
  $keep = Join-Path $root 'dist\windows\logs'
  Copy-Item -Recurse $logs $keep -Force -ErrorAction SilentlyContinue
  Get-ChildItem $logs -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "--- $($_.Name)"; Get-Content $_.FullName -Tail 30 | Out-Host }
  throw
}
