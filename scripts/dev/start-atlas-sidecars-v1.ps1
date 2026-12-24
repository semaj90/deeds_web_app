# Starts TRACE :8788, XGBoost :8765, TurboVec :8791 if their port is not already listening.
# Logs go to .tmp/atlas/. Starts nothing that is already up. Stop by port, not by process name.
# Env files are passed by path to node; no secret values are read or printed here.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$log = Join-Path $root '.tmp\atlas'
New-Item -ItemType Directory -Force $log | Out-Null
$env:PYTHONIOENCODING = 'utf-8'

function Test-Port([int]$p) { [bool](Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }

if (-not (Test-Port 8765)) {
  Start-Process py -WindowStyle Hidden -WorkingDirectory $root `
    -ArgumentList '-3.13','scripts/atlas/serve-xgboost-reranker.py','--port=8765' `
    -RedirectStandardOutput "$log\xgboost-8765.log" -RedirectStandardError "$log\xgboost-8765.err.log"
}
if (-not (Test-Port 8791)) {
  Start-Process py -WindowStyle Hidden -WorkingDirectory $root `
    -ArgumentList '-3.13','sveltekit-frontend/scripts/turbovec-sidecar.py','--port','8791','--dim','128','--bits','4' `
    -RedirectStandardOutput "$log\turbovec-8791.log" -RedirectStandardError "$log\turbovec-8791.err.log"
}
if (-not (Test-Port 8788)) {
  Start-Process node -WindowStyle Hidden -WorkingDirectory (Join-Path $root 'sveltekit-frontend') `
    -ArgumentList '--no-warnings','--env-file=../.env','--env-file=.env','--env-file=../.env.local','--env-file=.env.local','--experimental-loader','./scripts/node-ts-loader.mjs','src/mcp/trace-mcp-server.ts' `
    -RedirectStandardOutput "$log\trace-8788.log" -RedirectStandardError "$log\trace-8788.err.log"
}
foreach ($p in 8788,8765,8791) { "{0} listening={1}" -f $p, (Test-Port $p) }
