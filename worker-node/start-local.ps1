param(
  [string]$AppUrl = "https://welingo.vercel.app",
  [int]$Port = 8765,
  [switch]$VerifyModels
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot ".env.local"

if (-not (Test-Path $envFile)) {
  throw "Missing $envFile. Configure the LiveKit and OpenAI variables there first."
}

Get-Content $envFile | ForEach-Object {
  $line = $_.Trim()
  if (-not $line -or $line.StartsWith("#") -or -not $line.Contains("=")) { return }
  $name, $value = $line.Split("=", 2)
  if ($name -and $value) { [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), "Process") }
}

$required = @("WORKER_AUTH_SECRET", "LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "OPENAI_API_KEY")
foreach ($name in $required) {
  if (-not [Environment]::GetEnvironmentVariable($name, "Process")) {
    throw "Missing $name in $envFile"
  }
}

[Environment]::SetEnvironmentVariable("NEXT_PUBLIC_APP_URL", $AppUrl.TrimEnd("/"), "Process")
[Environment]::SetEnvironmentVariable("PORT", "$Port", "Process")

Set-Location (Join-Path $repoRoot "worker-node")
if ($VerifyModels) {
  npm run verify-models
} else {
  npm start
}
