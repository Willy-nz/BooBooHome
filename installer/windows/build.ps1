# Builds dist\windows\BooBooHomeSetup-<version>.exe. Runs on Windows (GitHub's windows-latest), with Node.js 24 and the .NET SDK.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WinSwUrl = 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe'
$WinSwSha256 = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da'
$InnoUrl = 'https://github.com/jrsoftware/issrc/releases/download/is-6_7_3/innosetup-6.7.3.exe'
$InnoSha256 = '9c73c3bae7ed48d44112a0f48e66742c00090bdb5bef71d9d3c056c66e97b732'

# Downloads (three tries) and stops the build unless the file is exactly the expected one.
function Get-Checked([string]$Uri, [string]$OutFile, [string]$Sha256) {
  foreach ($wait in @(5, 15, 0)) {
    try { Invoke-WebRequest $Uri -OutFile $OutFile; break } catch { if (-not $wait) { throw }; Start-Sleep -Seconds $wait }
  }
  $actual = (Get-FileHash $OutFile -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $Sha256) { throw "$Uri has SHA-256 $actual, expected $Sha256." }
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$server = Join-Path $root 'server'
$out = Join-Path $root 'dist\windows'
$stage = Join-Path $out 'stage'
$downloads = Join-Path $out 'downloads'
$version = (Get-Content (Join-Path $server 'package.json') -Raw | ConvertFrom-Json).version
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
foreach ($dir in @('app', 'node', 'service', 'scripts', 'tray')) { New-Item -ItemType Directory -Force -Path (Join-Path $stage $dir) | Out-Null }
New-Item -ItemType Directory -Force -Path $downloads | Out-Null

Write-Host "== BooBooHome $version"
Copy-Item (Join-Path (Split-Path $server) 'THIRD-PARTY.md') (Join-Path $stage 'app')
foreach ($item in @('package.json', 'package-lock.json', 'src', 'public')) { Copy-Item -Recurse (Join-Path $server $item) (Join-Path $stage 'app') }
& npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix (Join-Path $stage 'app')
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
Copy-Item (Join-Path $root 'LICENSE') (Join-Path $stage 'LICENSE.txt')

$node = (& node -v).Trim()
Write-Host "== Node.js $node"
$zipName = "node-$node-win-x64.zip"
$sums = (Invoke-WebRequest "https://nodejs.org/dist/$node/SHASUMS256.txt").Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
$sum = [regex]::Match($sums, "(?m)^([0-9a-f]{64})\s+$([regex]::Escape($zipName))\s*$").Groups[1].Value
if (-not $sum) { throw "nodejs.org lists no SHA-256 for $zipName." }
Get-Checked "https://nodejs.org/dist/$node/$zipName" (Join-Path $downloads $zipName) $sum
Expand-Archive (Join-Path $downloads $zipName) $downloads -Force
Copy-Item (Join-Path $downloads "node-$node-win-x64\node.exe") (Join-Path $stage 'node\node.exe')
Copy-Item (Join-Path $downloads "node-$node-win-x64\LICENSE") (Join-Path $stage 'node\LICENSE.txt')

Write-Host '== Service, scripts and tray icon'
Get-Checked $WinSwUrl (Join-Path $stage 'service\WinSW-x64.exe') $WinSwSha256
foreach ($script in @('configure.ps1', 'remove.ps1', 'tools.ps1', 'updater.ps1', 'links.ps1')) { Copy-Item (Join-Path $PSScriptRoot $script) (Join-Path $stage 'scripts') }
& dotnet build (Join-Path $PSScriptRoot 'tray\BooBooHomeTray.csproj') -c Release -o (Join-Path $stage 'tray') "-p:Version=$version" --nologo
if ($LASTEXITCODE -ne 0) { throw 'Building the tray icon failed.' }
Get-ChildItem (Join-Path $stage 'tray') -Include *.pdb, *.xml -Recurse | Remove-Item -Force
Copy-Item (Join-Path $PSScriptRoot 'tray\booboohome.ico') (Join-Path $stage 'tray')

Write-Host '== Installer'
$inno = Join-Path $downloads 'inno'
if (-not (Test-Path (Join-Path $inno 'ISCC.exe'))) {
  $innoSetup = Join-Path $downloads 'innosetup.exe'
  Get-Checked $InnoUrl $innoSetup $InnoSha256
  $p = Start-Process $innoSetup -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/CURRENTUSER', "/DIR=`"$inno`"") -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "Installing Inno Setup failed with exit code $($p.ExitCode)" }
}
& (Join-Path $inno 'ISCC.exe') /Qp "/DAppVersion=$version" "/DSourceDir=$stage" "/DOutputDir=$out" (Join-Path $PSScriptRoot 'BooBooHome.iss')
if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }
$setup = Join-Path $out "BooBooHomeSetup-$version.exe"
$hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$setup.sha256", "$hash  BooBooHomeSetup-$version.exe`n")
Write-Host ('Built {0} ({1:N0} MB)' -f $setup, ((Get-Item $setup).Length / 1MB))
