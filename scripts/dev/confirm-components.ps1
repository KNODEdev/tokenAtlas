param(
  [string]$StateDirectory = (Join-Path $PSScriptRoot "..\..\.dev-cache"),
  [ValidateSet("prompt", "accept", "decline")][string]$Decision = "prompt"
)
$ErrorActionPreference = "Stop"
$record = Join-Path ([IO.Path]::GetFullPath($StateDirectory)) "component-access.json"
try {
  if (Test-Path -LiteralPath $record) {
    try {
      $saved = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
      $accepted = [DateTimeOffset]::MinValue
      $validDate = $saved.acceptedAt -is [string] -and [DateTimeOffset]::TryParse($saved.acceptedAt, [ref]$accepted)
      if ($saved -is [pscustomobject] -and ($saved.version -is [int] -or $saved.version -is [long]) -and $saved.version -eq 1 -and
          ($saved.componentsVersion -is [int] -or $saved.componentsVersion -is [long]) -and $saved.componentsVersion -eq 1 -and $validDate) { exit 0 }
    } catch { }
  }
  Write-Host "tokenAtlas: prepare the application"
  Write-Host "This launcher may download/update Bun from bun.sh and GitHub, packages from the package registry,"
  Write-Host "and the native parser from GitHub Releases. Local builds may invoke Rust/Cargo and MSVC and download crates from crates.io."
  Write-Host "It builds the interface and prepares a local SQLite database."
  Write-Host "Account history, account limits, cloud sessions and prices need a SEPARATE choice in the application."
  Write-Host "Before that choice the application can discover local folder names only."
  Write-Host "Nothing starts if you cancel or close this window."
  if ($Decision -eq "prompt") {
    $answer = Read-Host "Type PREPARE to allow these components, or press Enter to cancel"
    if ($answer -cne "PREPARE") { exit 1 }
  } elseif ($Decision -ne "accept") { exit 1 }
  $directory = Split-Path -Parent $record
  [IO.Directory]::CreateDirectory($directory) | Out-Null
  $temporary = "$record.$([Guid]::NewGuid().ToString('N')).tmp"
  try {
    [IO.File]::WriteAllText($temporary, (@{version=1;componentsVersion=1;acceptedAt=[DateTime]::UtcNow.ToString("o")} | ConvertTo-Json))
    Move-Item -LiteralPath $temporary -Destination $record -Force
  } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
  exit 0
} catch {
  Write-Host "[X] Component permission could not be saved. Nothing will be downloaded."
  exit 1
}
