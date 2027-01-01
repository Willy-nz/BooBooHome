# Installs BooBooHome on this (throwaway) Windows machine and uses it as a family would: first login, a kitchen screen, an update,
# being locked out, the update button, and uninstalling. Fails on the first thing that's wrong. Not covered: a real Tailscale, a real photo frame.
param(
  # Start from this released version and press its real Update button, to check that people who have it can get the newest one.
  [string]$From = ''
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$setup = (Get-ChildItem (Join-Path $root 'dist\windows\BooBooHomeSetup-*.exe') | Select-Object -First 1).FullName
$app = Join-Path $env:ProgramFiles 'BooBooHome'
$data = Join-Path $env:ProgramData 'BooBooHome\data'
$logs = Join-Path $env:ProgramData 'BooBooHome\logs'
$check = Join-Path $root 'server\test\live-check.js'
$state = Join-Path $env:RUNNER_TEMP 'booboohome-check.json'

function Assert([bool]$Right, [string]$What) { if (-not $Right) { throw "FAILED: $What" }; Write-Host "ok  $What" }
function Install([string]$Label, [string]$Exe = '') {
  $log = Join-Path $root "dist\windows\install-$Label.log"
  if ($Exe) { $run = $Exe } else { $run = $setup }
  $p = Start-Process $run -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"") -Wait -PassThru
  if ($p.ExitCode -ne 0) { Get-Content (Join-Path $env:ProgramData 'BooBooHome\setup-logs\setup.log') -Tail 40 -ErrorAction SilentlyContinue | Out-Host; Get-Content $log -Tail 30 | Out-Host }
  Assert ($p.ExitCode -eq 0) "$Label finishes (exit code $($p.ExitCode))"
}
function Check([string[]]$Arguments) { & node --disable-warning=ExperimentalWarning $check @Arguments; Assert ($LASTEXITCODE -eq 0) "live check: $($Arguments[0])" }
function Tool([string[]]$Arguments) {
  $file = Join-Path $env:RUNNER_TEMP "tool-$([guid]::NewGuid()).txt"
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $app 'scripts\tools.ps1') @Arguments -ResultFile $file | Out-Host
  return @([IO.File]::ReadAllLines($file))
}
function Get-Release([string]$Version) {
  $exe = Join-Path $env:RUNNER_TEMP "BooBooHomeSetup-$Version.exe"
  Invoke-WebRequest "https://github.com/Willy-nz/BooBooHome/releases/download/v$Version/BooBooHomeSetup-$Version.exe" -OutFile $exe
  return $exe
}
function Get-Newest { $q = [Net.WebRequest]::CreateHttp('https://github.com/Willy-nz/BooBooHome/releases/latest'); $q.AllowAutoRedirect = $false; $q.UserAgent = 'BooBooHome-test'; $r = $q.GetResponse(); $to = $r.Headers['Location']; $r.Close(); return $to -replace '.*/v', '' }
function Get-Running { return (Invoke-RestMethod 'http://localhost:8099/api/health').version }
try {
  if ($From) {
    Install "released-$From" (Get-Release $From)
    Check @('first', (Tool @('-Action', 'setup'))[2], $state)
    $newest = Get-Newest
    Check @('update', $state, $newest)
    for ($i = 0; $i -lt 60 -and (Get-Process 'BooBooHomeSetup*' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
    Assert ((Get-Running) -eq $newest) "pressing the button in $From gets $newest"
    Check @('again', $state)
    Write-Host 'All of it works.'
    exit 0
  }

  # People already have the newest release: this build has to take over its data.
  $newest = Get-Newest
  Install "released-$newest" (Get-Release $newest)
  Check @('first', (Tool @('-Action', 'setup'))[2], $state)
  Install 'over-the-release'
  Check @('again', $state)
  $p = Start-Process (Join-Path $app 'unins000.exe') -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') -Wait -PassThru
  for ($i = 0; $i -lt 60 -and ((Get-Service BooBooHome -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $app 'unins000.exe'))); $i++) { Start-Sleep -Seconds 1 }
  Remove-Item (Join-Path $env:ProgramData 'BooBooHome') -Recurse -Force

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

  # Photos: choose a place, send some, copy one in with Windows, move somewhere else, and a second copy on another drive.
  function Encode([string]$Text) { return [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text)) }
  function Wait-For([string]$What, [scriptblock]$Test) { for ($i = 0; $i -lt 90; $i++) { if (& $Test) { Write-Host "ok  $What"; return }; Start-Sleep -Seconds 1 }; Get-Photos | ConvertTo-Json -Depth 5 | Out-Host; throw "FAILED: $What" }
  function Get-Photos { return (Invoke-RestMethod 'http://localhost:8099/api/window' -Headers @{ 'X-BooBooHome-Window' = '1' }).photos }
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $spot = "C:\Our stuff & things (it's 1)"
  New-Item -ItemType Directory -Force -Path $spot | Out-Null
  foreach ($no in @('C:\Windows', $env:ProgramFiles, '\\localhost\c$', 'C:\not-there')) { Assert ((Tool @('-Action', 'photos-place', '-Folder', (Encode $no)))[0] -eq 'error') "photos can't go in $no" }
  $r = Tool @('-Action', 'photos-place', '-Folder', (Encode $spot), '-User', $me)
  Assert ($r[0] -eq 'ok') "a place for photos can be chosen: $($r -join ' ')"
  $place = Join-Path $spot 'BooBooHome Photos'
  $acl = (& icacls.exe $place) -join "`n"
  Assert ($acl -match 'NT SERVICE\\BooBooHome' -and $acl -notmatch 'BUILTIN\\Users|Everyone|Authenticated Users') 'other programs'' accounts can''t open the photos'
  Check @('photos', $state, $place)
  Assert ((Get-ChildItem (Join-Path $place 'Personal') -Recurse -File).Name -contains 'beach.jpg') 'a photo from a phone is an ordinary file in Personal'
  $works = (Get-Photos).counts.work
  Copy-Item (Join-Path $root 'server\test\pictures\beach.jpg') (Join-Path $place 'Work\copied in.jpg')
  Invoke-RestMethod 'http://localhost:8099/api/window/photos-look' -Method Post -Body '{}' -ContentType 'application/json' -Headers @{ 'X-BooBooHome-Window' = '1'; Origin = 'http://localhost:8099' } | Out-Null
  Assert ((Get-Photos).counts.work -eq $works + 1) 'a photo copied in with Windows shows up'
  Assert ((Tool @('-Action', 'photos-copy', '-Folder', (Encode 'C:\Users\Public')))[1] -match 'same drive') 'the second copy has to be on another drive'
  function Count-Pictures([string]$In) { return @(Get-ChildItem -LiteralPath $In -Recurse -File | Where-Object { $_.Extension -in '.jpg', '.heic' }).Count }
  $all = Count-Pictures $place
  $r = Tool @('-Action', 'photos-place', '-Folder', (Encode 'C:\Users\Public'), '-User', $me)
  Wait-For 'moving takes the photos to the new place' { $p = Get-Photos; $p.root -eq 'C:\Users\Public\BooBooHome Photos' -and -not $p.moving }
  Assert ((Count-Pictures 'C:\Users\Public\BooBooHome Photos') -eq $all) "all $all of them"
  Assert ((Count-Pictures $place) -eq $all) 'and leaves the old folder alone'
  # Another drive: a small one, made in a file.
  $vhd = Join-Path $env:RUNNER_TEMP 'second.vhd'
  $steps = Join-Path $env:RUNNER_TEMP 'disk.txt'
  Set-Content $steps "create vdisk file=""$vhd"" maximum=3000 type=expandable`r`nselect vdisk file=""$vhd""`r`nattach vdisk`r`ncreate partition primary`r`nformat fs=ntfs quick label=Second`r`nassign letter=S"
  & diskpart.exe /s $steps | Out-Host
  $r = Tool @('-Action', 'photos-copy', '-Folder', (Encode 'S:\'), '-User', $me)
  Assert ($r[0] -eq 'ok') "a second place can be chosen: $($r -join ' ')"
  Wait-For 'the second copy is made' { $c = (Get-Photos).copy; $c -and $c.at -gt 0 -and -not $c.running }
  Assert ((Count-Pictures 'S:\BooBooHome Photos copy') -eq $all) 'with everything in it'
  Install 'update-with-photos'
  Wait-For 'the chosen places are kept through an update' { $p = Get-Photos; $p.root -eq 'C:\Users\Public\BooBooHome Photos' -and $p.copy.root -eq 'S:\BooBooHome Photos copy' -and -not $p.problem }

  $r = Tool @('-Action', 'restart')
  Assert ($r[0] -eq 'ok') 'Restart BooBooHome works'
  Start-Sleep -Seconds 5
  $r = Tool @('-Action', 'unlock', '-Username', 'nobody')
  Assert ($r[0] -eq 'error') 'an unknown username can''t be unlocked'
  $r = Tool @('-Action', 'unlock', '-Username', 'tester')
  Assert ($r[0] -eq 'ok' -and $r[2] -match '#join=') 'Locked out gives a reset link'
  Check @('reset', $r[2], $state)

  # The Logins page in the server's window.
  function Logins($Job) { $r = Tool @('-Action', 'logins', '-Job', (Encode (ConvertTo-Json $Job -Compress))); Assert ($r[0] -eq 'ok') "logins: $($Job.do)"; return $r[1] | ConvertFrom-Json }
  $l = Logins @{ do = 'list' }
  Assert (@($l.users).Count -eq 1 -and $l.users[0].username -eq 'tester' -and -not $l.link) 'the window lists the logins'
  $l = Logins @{ do = 'add'; name = "Zo$([char]0xEB) O'Neil"; role = 'member' }
  Assert ($l.link.link -match '#join=' -and $l.link.for -eq "Zo$([char]0xEB) O'Neil") 'it makes a link for someone new, whatever their name has in it'
  $l = Logins @{ do = 'remove'; id = $l.users[0].id }
  Assert ($l.error -match 'only admin' -and @($l.users).Count -eq 1) 'it keeps the only admin'
  Check @('again', $state)
  Assert ((Get-ChildItem (Join-Path $data 'backups\booboohome-*.db')).Count -gt 0) 'a backup has been made'

  # The real button, the real scheduled task and a real download from GitHub: the installed copy is told it's an old version,
  # so GitHub's newest release counts as an update.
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
  Assert ((Get-Running) -eq '0.0.1') 'and the old version is running'
  Check @('again', $state)

  # Links left where the service can write, as someone who had broken into it might: an update mustn't follow them.
  $target = Join-Path $env:RUNNER_TEMP 'not-ours'
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  Set-Content (Join-Path $target 'keep.txt') 'keep'
  $before = (& icacls.exe $target) -join "`n"
  foreach ($place in @('data\photos\link', 'logs\link', 'tmp\link')) { & cmd.exe /c mklink /J (Join-Path $env:ProgramData "BooBooHome\$place") $target | Out-Null }
  Install 'with-links'
  Assert (((& icacls.exe $target) -join "`n") -eq $before -and (Test-Path (Join-Path $target 'keep.txt'))) 'an update leaves alone what a planted link points to'
  Assert (-not (Test-Path (Join-Path $env:ProgramData 'BooBooHome\data\photos\link'))) 'and takes the link out'
  Check @('again', $state)
  Set-OldVersion

  # When the newest release is older than this build it may not open this build's data; then it has to go back, with nothing lost.
  $how = if ($mine -eq $newest) { 'update' } else { 'update-or-back' }
  Check @($how, $state, $newest)
  Assert ((Get-Service BooBooHome).Status -eq 'Running') 'the service is running after the update'
  Check @('again', $state)
  for ($i = 0; $i -lt 60 -and (Get-Process 'BooBooHomeSetup*' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
  Install 'back-to-this-build'
  Assert ((Get-Running) -eq $mine) "this build ($mine) is back for the rest"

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
  Get-ChildItem $logs, (Join-Path $env:ProgramData 'BooBooHome\setup-logs') -File -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "--- $($_.Name)"; Get-Content $_.FullName -Tail 30 | Out-Host }
  throw
}
