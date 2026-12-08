param(
  [ValidateSet("", "en", "zh", "auto")]
  [string]$Lang = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetDir = Join-Path $HOME ".gemini\config\plugins\agy-cache-guard"
$DataDir = Join-Path $HOME ".gemini\antigravity\plugin_data\agy-cache-guard"

New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "scripts"), (Join-Path $TargetDir "assets") | Out-Null

Copy-Item (Join-Path $ScriptDir "plugin.json") (Join-Path $TargetDir "plugin.json") -Force
Copy-Item (Join-Path $ScriptDir "hooks.json") (Join-Path $TargetDir "hooks.json") -Force
Copy-Item (Join-Path $ScriptDir "config.json") (Join-Path $TargetDir "config.json") -Force
Copy-Item (Join-Path $ScriptDir "README.md") (Join-Path $TargetDir "README.md") -Force
Copy-Item (Join-Path $ScriptDir "README_ZH.md") (Join-Path $TargetDir "README_ZH.md") -Force
Copy-Item (Join-Path $ScriptDir "LICENSE") (Join-Path $TargetDir "LICENSE") -Force
Copy-Item (Join-Path $ScriptDir "assets\logo.png") (Join-Path $TargetDir "assets\logo.png") -Force
Copy-Item (Join-Path $ScriptDir "assets\logo.svg") (Join-Path $TargetDir "assets\logo.svg") -Force
Copy-Item (Join-Path $ScriptDir "scripts\cache-guard.mjs") (Join-Path $TargetDir "scripts\cache-guard.mjs") -Force

if ($Lang -ne "") {
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  $OverridePath = Join-Path $DataDir "config.json"
  if (-not (Test-Path $OverridePath)) {
    @{ language = $Lang } | ConvertTo-Json | Set-Content -Path $OverridePath -Encoding UTF8
  }
}

Write-Host "Installed agy-cache-guard to: $TargetDir"
Write-Host "Default thresholds: context >= 180K tokens and idle >= 10 minutes."
Write-Host "Custom overrides (preserved across updates): $DataDir\config.json"
