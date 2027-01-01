# The jobs on the tray icon's menu that need an administrator. BooBooHomeTray.exe runs this after Windows asks for permission,
# then shows what ResultFile says: "ok" or "error", a message, and maybe an address to open.
param(
  [Parameter(Mandatory = $true)][ValidateSet('setup', 'phones-on', 'phones-off', 'unlock', 'logins', 'restart', 'photos-place', 'photos-copy')][string]$Action,
  [Parameter(Mandatory = $true)][string]$ResultFile,
  [string]$Username = '',
  # For the Logins page: what to do, as JSON in base64. The answer is JSON too, in place of a message.
  [ValidatePattern('^[A-Za-z0-9+/=]*$')][string]$Job = '',
  # For the photo jobs: the chosen folder as base64 (any name can be in it), and who may open the photos in Windows.
  [string]$Folder = '',
  [ValidatePattern('^(S-1-[0-9-]+)?$')][string]$User = ''
)
$ErrorActionPreference = 'Stop'
$InstallDir = Split-Path $PSScriptRoot -Parent
$Data = Join-Path $env:ProgramData 'BooBooHome\data'
$PublicUrl = Join-Path $Data 'public-url.txt'
$Choices = Join-Path $env:ProgramData 'BooBooHome\choices' # an administrator writes here; the service can only read it
$Port = 8099
$FunnelPort = 8443

function Say([string]$State, [string]$Message, [string]$Url = '') { [IO.File]::WriteAllLines($ResultFile, [string[]]@($State, $Message, $Url)) }

# Runs tailscale.exe with a time limit; it can wait for ever when it wants something approved on its website.
function Invoke-Tailscale([string]$Arguments, [int]$Seconds = 30) {
  $exe = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
  if (-not (Test-Path $exe)) { throw 'Tailscale isn''t installed on this computer. Tohyee''s phone access uses it too: turn that on in Tohyee first, then try this again.' }
  $info = New-Object Diagnostics.ProcessStartInfo $exe, $Arguments
  $info.UseShellExecute = $false; $info.CreateNoWindow = $true; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $p = [Diagnostics.Process]::Start($info)
  $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
  $done = $p.WaitForExit($Seconds * 1000)
  if (-not $done) { $p.Kill(); $p.WaitForExit() }
  return @{ Done = $done; Code = $(if ($done) { $p.ExitCode } else { -1 }); Out = $out.Result; All = $out.Result + "`n" + $err.Result }
}

function Get-Choices {
  $c = @{ main = $null; copy = $null }
  $file = Join-Path $Choices 'photos.json'
  if (Test-Path -LiteralPath $file) { $was = [IO.File]::ReadAllText($file) | ConvertFrom-Json; $c.main = $was.main; $c.copy = $was.copy }
  return $c
}
# Makes the photos folder inside the place that was picked, and lets only BooBooHome, administrators and the person who picked it
# open it. Other programs' own accounts (Tohyee's too) can't.
function Set-PhotoFolder([string]$Picked, [string]$Name, [bool]$NeedsPermissions) {
  if (-not [IO.Path]::IsPathRooted($Picked) -or $Picked.StartsWith('\\')) { throw 'Pick a folder on a drive in this computer, or plugged in to it. Folders on another computer won''t work.' }
  $Picked = [IO.Path]::GetFullPath($Picked)
  if (-not (Test-Path -LiteralPath $Picked -PathType Container)) { throw "That folder isn't there: $Picked" }
  $drive = New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($Picked))
  if ($drive.DriveType -notin 'Fixed', 'Removable') { throw 'Pick a folder on a drive in this computer, or plugged in to it. A network drive won''t work.' }
  foreach ($no in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData)) {
    if ($no -and "$($Picked.TrimEnd('\'))\".StartsWith("$no\", [StringComparison]::OrdinalIgnoreCase)) { throw 'That folder belongs to Windows or a program. Pick another one.' }
  }
  $folder = if ((Split-Path $Picked -Leaf) -eq $Name) { $Picked } else { Join-Path $Picked $Name }
  $mark = Join-Path $folder '.booboohome-photos'
  if (Test-Path -LiteralPath $folder) {
    if ([IO.File]::GetAttributes($folder) -band [IO.FileAttributes]::ReparsePoint) { throw 'That folder is a link to somewhere else. Pick the real one.' }
    if (-not (Test-Path -LiteralPath $mark) -and @(Get-ChildItem -LiteralPath $folder -Force).Count) { throw "There's already a folder called $Name there with other things in it. Pick another place." }
  } else { New-Item -ItemType Directory -Path $folder | Out-Null }
  if ($drive.DriveFormat -in 'NTFS', 'ReFS') {
    $grants = @('*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', 'NT SERVICE\BooBooHome:(OI)(CI)M')
    if ($User) { $grants += "*$($User):(OI)(CI)M" }
    $said = & icacls.exe $folder '/inheritance:r' '/grant:r' @grants '/Q' 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Windows couldn't give BooBooHome that folder. It said: $said" }
  } elseif ($NeedsPermissions) { throw "That drive is set up as $($drive.DriveFormat), which can't keep photos private on this computer. Pick a drive that's NTFS." }
  if (-not (Test-Path -LiteralPath $mark)) { [IO.File]::WriteAllText($mark, "BooBooHome keeps photos here.`r`n") }
  return $folder
}
function Save-Choices($Choice) {
  $file = Join-Path $Choices 'photos.json'
  [IO.File]::WriteAllText("$file.new", (ConvertTo-Json @{ main = $Choice.main; copy = $Choice.copy }))
  if (Test-Path -LiteralPath $file) { [IO.File]::Delete($file) }
  [IO.File]::Move("$file.new", $file)
}
function Test-Inside([string]$A, [string]$B) { return "$A\".StartsWith("$B\", [StringComparison]::OrdinalIgnoreCase) }

try {
  switch ($Action) {
    'photos-place' {
      $choice = Get-Choices
      $folder = Set-PhotoFolder ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Folder))) 'BooBooHome Photos' $true
      if ($choice.copy -and ((Test-Inside $folder $choice.copy) -or (Test-Inside $choice.copy $folder))) { throw 'That''s where the second copy goes. Pick somewhere else.' }
      $had = $choice.main
      $choice.main = $folder
      Save-Choices $choice
      if ($had -and $had -ne $folder) { Say 'ok' "Photos will go in $folder`r`n`r`nThe ones you have are being copied there now. The Photos page says when it's done." }
      else { Say 'ok' "Photos go in $folder`r`n`r`nIt has a Work, a Personal and a Frame folder inside." }
    }
    'photos-copy' {
      $choice = Get-Choices
      if (-not $choice.main) { throw 'Choose where photos go first.' }
      $picked = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Folder))
      if ([IO.Path]::GetPathRoot($picked) -eq [IO.Path]::GetPathRoot($choice.main)) { throw 'That''s on the same drive as your photos, so if it broke you''d lose both. Pick a different drive.' }
      $folder = Set-PhotoFolder $picked 'BooBooHome Photos copy' $false
      $choice.copy = $folder
      Save-Choices $choice
      Say 'ok' "The second copy goes in $folder`r`n`r`nThe first one starts now, then new photos are copied every night."
    }
    'setup' {
      $file = Join-Path $Data 'setup-link.txt'
      if (Test-Path $file) { Say 'ok' '' ((Get-Content $file -TotalCount 1).Trim()) }
      else { Say 'ok' 'BooBooHome is already set up. Sign in on the page that opens.' "http://localhost:$Port" }
    }
    'restart' {
      Restart-Service -Name 'BooBooHome' -Force
      Say 'ok' 'BooBooHome has been restarted.'
    }
    'logins' {
      $env:BOOBOOHOME_DATA = $Data
      $env:BOOBOOHOME_PORT = "$Port"
      $lines = & (Join-Path $InstallDir 'node\node.exe') '--disable-warning=ExperimentalWarning' (Join-Path $InstallDir 'app\src\main.js') 'logins' $Job
      if ($LASTEXITCODE -ne 0) { throw 'BooBooHome couldn''t open its logins. Try again.' }
      Say 'ok' ("$($lines | Select-Object -Last 1)".Trim())
    }
    'unlock' {
      $env:BOOBOOHOME_DATA = $Data
      $env:BOOBOOHOME_PORT = "$Port"
      $lines = & (Join-Path $InstallDir 'node\node.exe') '--disable-warning=ExperimentalWarning' (Join-Path $InstallDir 'app\src\main.js') 'reset-login' $Username
      $last = "$($lines | Select-Object -Last 1)".Trim()
      if ($LASTEXITCODE -eq 0) { Say 'ok' 'A page will open to pick a new password and link your authenticator app again.' $last }
      else { Say 'error' "No login has that username. $last" }
    }
    'phones-off' {
      $r = Invoke-Tailscale "funnel --https=$FunnelPort off"
      Remove-Item $PublicUrl -Force -ErrorAction SilentlyContinue
      if ($r.Code -ne 0 -and $r.All -notmatch 'does not exist|not exist|no serve config|not found') { throw "Tailscale said: $($r.All.Trim())" }
      Say 'ok' 'Phone access is off. Phones can''t reach BooBooHome until you turn it on again.'
    }
    'phones-on' {
      $status = (Invoke-Tailscale 'status --json').Out | ConvertFrom-Json
      if ($status.BackendState -ne 'Running') { throw 'Tailscale isn''t signed in or isn''t running on this computer. Open Tailscale, sign in, then try this again.' }
      $name = "$($status.Self.DNSName)".TrimEnd('.')
      if (-not $name) { throw 'Tailscale hasn''t given this computer a name yet. Open Tailscale and check it''s connected, then try again.' }
      # A port of its own, beside Tohyee's (443), which this doesn't touch.
      $before = (Invoke-Tailscale 'serve status --json').Out | ConvertFrom-Json
      $target = "http://127.0.0.1:$Port"
      $web = if ($before -and $before.PSObject.Properties['Web']) { $before.Web.PSObject.Properties["$($name):$FunnelPort"] } else { $null }
      if ($web) {
        $other = @($web.Value.Handlers.PSObject.Properties | Where-Object { $_.Value.Proxy -ne $target })
        if ($other.Count) { throw "Something else on this computer already uses Tailscale's port $FunnelPort, so nothing was changed." }
      }
      $r = Invoke-Tailscale "funnel --bg --yes --https=$FunnelPort $target" 60
      $after = (Invoke-Tailscale 'funnel status --json').Out | ConvertFrom-Json
      $on = $after -and $after.PSObject.Properties['AllowFunnel'] -and $after.AllowFunnel.PSObject.Properties["$($name):$FunnelPort"]
      if (-not $on) {
        $ask = [regex]::Match($r.All, 'https://login\.tailscale\.com/\S+').Value
        if ($ask) { Say 'error' 'Tailscale needs you to allow this once on its website, which will open now. Then choose Turn on phone access again.' $ask; exit 0 }
        throw "Tailscale couldn't turn it on. It said: $($r.All.Trim())"
      }
      $address = "https://$($name):$FunnelPort"
      [IO.File]::WriteAllText($PublicUrl, "$address`r`n")
      Say 'ok' "Phone access is on.`r`n`r`nYour address is $address`r`n`r`nIt can take a few minutes to start working the first time. Open it on your phone and sign in. To add someone else, open BooBooHome, then More, then Logins."
    }
  }
} catch {
  Say 'error' $_.Exception.Message
}
exit 0
