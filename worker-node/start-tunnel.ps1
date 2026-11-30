param(
  [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
npx --yes cloudflared tunnel --url "http://127.0.0.1:$Port"
