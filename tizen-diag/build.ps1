$ErrorActionPreference = 'Stop'
# Builds an unsigned WGT (a zip with the files at the archive root).
# Apps2Samsung signs it during installation.
$dir = $PSScriptRoot
$zip = Join-Path $dir 'ottplay-diag-unsigned.zip'
$wgt = Join-Path $dir 'ottplay-diag-unsigned.wgt'
Remove-Item -LiteralPath $zip, $wgt -ErrorAction SilentlyContinue
Copy-Item -LiteralPath (Join-Path $dir '..\tizen\icon.png') -Destination (Join-Path $dir 'icon.png') -Force
$files = 'config.xml', 'index.html', 'probe.js', 'icon.png' | ForEach-Object { Join-Path $dir $_ }
Compress-Archive -LiteralPath $files -DestinationPath $zip
Move-Item -LiteralPath $zip -Destination $wgt
Write-Host "Built $wgt"
