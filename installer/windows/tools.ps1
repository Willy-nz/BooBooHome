# The jobs on the tray icon's menu that need an administrator. BooBooHomeTray.exe runs this after Windows asks for permission,
# then shows what ResultFile says: "ok" or "error", a message, and maybe an address to open.
param(
  [Parameter(Mandatory = $true)][ValidateSet('setup', 'phones-on', 'phones-off', 'unlock', 'restart')][string]$Action,
  [Parameter(Mandatory = $true)][string]$ResultFile,
  [string]$Username = ''
)
$ErrorActionPreference = 'Stop'
$InstallDir = Split-Path $PSScriptRoot -Parent
$Data = Join-Path $env:ProgramData 'BooBooHome\data'
$PublicUrl = Join-Path $Data 'public-url.txt'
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

try {
  switch ($Action) {
    'setup' {
      $file = Join-Path $Data 'setup-link.txt'
      if (Test-Path $file) { Say 'ok' '' ((Get-Content $file -TotalCount 1).Trim()) }
      else { Say 'ok' 'BooBooHome is already set up. Sign in on the page that opens.' "http://localhost:$Port" }
    }
    'restart' {
      Restart-Service -Name 'BooBooHome' -Force
      Say 'ok' 'BooBooHome has been restarted.'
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
