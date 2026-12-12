# Baut die Release-ZIPs fuer Kairos (nur die Dateien, die die Extension braucht).
# Ausfuehren im Ordner pulsar-v6:  Rechtsklick -> "Mit PowerShell ausfuehren"
#   Kairos-v<version>.zip               -> Ordner Kairos/ drin (Google Drive / manuelle Installation)
#   Kairos-v<version>-chrome-store.zip  -> manifest.json direkt im Hauptverzeichnis (Chrome Web Store)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$version = (Get-Content manifest.json -Raw | ConvertFrom-Json).version
$out = "Kairos-v$version.zip"
$outStore = "Kairos-v$version-chrome-store.zip"
$files = @("manifest.json","site-terminal.js","background.js","license.js","trial.js","popup-trial.js","rpc.js","content.js","content.css","paper.js","candles.js","chart-lines.js",
           "pnl.js","themes.js","popup.html","popup.js","popup-license.js","icons","README.md","INSTALL.md","PRIVACY.md","LICENSE")
$tmp = Join-Path $env:TEMP "kairos-build"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Path "$tmp\Kairos" | Out-Null
foreach ($f in $files) { Copy-Item $f -Destination "$tmp\Kairos" -Recurse }
foreach ($o in @($out, $outStore)) { if (Test-Path $o) { Remove-Item $o } }
# .NET ZipFile statt Compress-Archive: schreibt Pfade mit "/" (Compress-Archive in PowerShell 5.1 nutzt "\",
# das moegen der Chrome Web Store und Mac/Linux nicht)
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
function New-Zip($zipPath, $prefix) {
  $src = (Resolve-Path "$tmp\Kairos").Path
  $zip = [System.IO.Compression.ZipFile]::Open((Join-Path $PSScriptRoot $zipPath), [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($f in Get-ChildItem $src -Recurse -File) {
      $name = $prefix + $f.FullName.Substring($src.Length + 1).Replace("\", "/")
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name, [System.IO.Compression.CompressionLevel]::Optimal)
    }
  } finally { $zip.Dispose() }
}
New-Zip $out "Kairos/"
New-Zip $outStore ""
Remove-Item $tmp -Recurse -Force
Write-Host "Fertig: $out und $outStore"
