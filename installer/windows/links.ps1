# Shared by configure.ps1 and updater.ps1, which run as an administrator over folders the BooBooHome service can write to.
# If the service were ever broken into, it could swap one of those folders for a link to somewhere else on the computer, and an
# administrator's work on it would land there. So any link is taken out first, with the service stopped. Nothing here makes links.
function Remove-Links([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $link = [IO.FileAttributes]::ReparsePoint
  $folder = New-Object IO.DirectoryInfo $Path
  if ($folder.Attributes -band $link) {
    Write-Host "Taking out a link that shouldn't be there: $Path"
    [IO.Directory]::Delete($Path, $false) # the link only, never what it points to
    [IO.Directory]::CreateDirectory($Path) | Out-Null
    return
  }
  foreach ($item in $folder.GetFileSystemInfos()) {
    if ($item.Attributes -band $link) {
      Write-Host "Taking out a link that shouldn't be there: $($item.FullName)"
      if ($item -is [IO.DirectoryInfo]) { [IO.Directory]::Delete($item.FullName, $false) } else { [IO.File]::Delete($item.FullName) }
    } elseif ($item -is [IO.DirectoryInfo]) { Remove-Links $item.FullName }
  }
}
