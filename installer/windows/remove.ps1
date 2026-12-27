# Takes out BooBooHome's service, firewall rule and phone address. Run by the uninstaller. The data is kept.
$Root = Join-Path $env:ProgramData 'BooBooHome'
$exe = Join-Path $Root 'service\BooBooHomeServer.exe'
if (Get-Service -Name 'BooBooHome' -ErrorAction SilentlyContinue) {
  Stop-Service -Name 'BooBooHome' -Force -ErrorAction SilentlyContinue
  if (Test-Path $exe) { & $exe uninstall | Out-Null } else { & sc.exe delete BooBooHome | Out-Null }
}
foreach ($task in @('BooBooHome updater', 'BooBooHome icon')) { Unregister-ScheduledTask -TaskPath '\BooBooHome\' -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue }
Remove-NetFirewallRule -Name 'BooBooHome-Screen' -ErrorAction SilentlyContinue
$publicUrl = Join-Path $Root 'data\public-url.txt'
$tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if ((Test-Path $publicUrl) -and (Test-Path $tailscale)) {
  # Only BooBooHome's own port: Tohyee's address on the same computer is left alone.
  & $tailscale funnel --https=8443 off 2>&1 | Out-Null
  Remove-Item $publicUrl -Force -ErrorAction SilentlyContinue
}
exit 0
