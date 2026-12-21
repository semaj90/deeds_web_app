# start-trace-stack.ps1
#
# Full TRACE inference + indexing stack — detached background processes:
#
#   Tier 0 (pre-flight):   Langfuse :3030 health, Bifrost :3040 health
#                          Bifrost custom plugin/runtime work is WSL2 + Docker
#                          not Windows-native PowerShell
#   Tier 1 (parallel):     llama-server.exe :8090  (canonical Ornith 1.5 profile)
#                          topology-search  :8101  (4D manifold search engine)
#   Tier 2 (after Tier 1): TRACE MCP cluster :8788  (TypeScript agentic tools)
#                          atlas-tools HTTP bridge    :8794 (Bifrost MCP client)
#   Tier 3:                SvelteKit dev :5173
#   Background (non-block):graphify:som — SOM centroid clustering refresh
#                          Redis 8 eval lane (opt-in, eval-only)
#
# Artifacts written to memory/runs/<run_id>/:
#   startup_health.json    — service reachability per tier
#   trace_stack_pids.json  — PIDs of launched background processes
#   background_jobs.json   — async jobs kicked off (synthesis, SOM, etc.)
#   .tmp/ace-startup-status.json — compact orchestration rollup
#
# Env overrides:
#   LLAMA_SERVER_PATH   path to llama-server.exe
#   TURBO_PORT          default 8090
#   TRACE_UNLOAD_OLLAMA_FOR_ORNITH=true to explicitly evict Ollama before loading Ornith
#   TRACE_MCP_PORT      default 8788
#   TRACE_MCP_WORKERS   default min(cpuCount, 4)
#   LANGFUSE_URL        default http://127.0.0.1:3030
#   BIFROST_URL         default http://127.0.0.1:3040
#   ENABLE_REDIS8_EVAL   set to "true" to opt into the Redis 8 eval lane
#   STRICT_TRACE_HEALTH set to "true" to fail if Langfuse is down
#
# Usage:
#   npm run trace:start
#   powershell -ExecutionPolicy Bypass -File scripts/start-trace-stack.ps1

$ErrorActionPreference = 'Continue'

$Frontend = Split-Path -Parent $PSScriptRoot
$Root     = Split-Path -Parent $Frontend

# ── Run identity + artifact directory ───────────────────────────────────────

$RunId  = (Get-Date -Format "yyyy-MM-ddTHH-mm-ss")
$RunDir = Join-Path $Frontend "memory\runs\$RunId"
$TmpDir = Join-Path $Frontend ".tmp"
$Redis8EvalScript = Join-Path $Frontend "scripts\startup\run-redis8-eval-startup.mjs"
$Redis8EvalEnabled = $env:ENABLE_REDIS8_EVAL -eq "true"
New-Item -ItemType Directory -Path $RunDir -Force | Out-Null
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

# Mutable state accumulated during startup
$health  = [ordered]@{}
$pids    = [ordered]@{}
$bgJobs  = [System.Collections.Generic.List[object]]::new()
$redis8EvalRequested = $false
$redis8EvalUp = $false
$redis8EvalPid = $null

function Write-RunArtifacts {
  $health  | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $RunDir "startup_health.json")   -Encoding UTF8
  $pids    | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $RunDir "trace_stack_pids.json") -Encoding UTF8
  $bgJobs  | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $RunDir "background_jobs.json")  -Encoding UTF8
}

function Write-AceStartupStatus {
  $graphifySom = if ($bgJobs | Where-Object { $_.job -eq 'graphify:som' -and $_.pid }) { 'started' } else { 'failed' }
  $graphSynthesize = if ($bgJobs | Where-Object { $_.job -eq 'graph:synthesize' -and $_.pid }) {
    'started'
  } elseif (Test-Path (Join-Path $Frontend "scripts\graph\synthesize-next-actions.mjs")) {
    'failed'
  } else {
    'skipped'
  }

  $status = [ordered]@{
    bifrost = if ($bifrostHealthy) { 'green' } else { 'yellow' }
    retrievalGo = if ($retrievalUp) { 'green' } elseif ($retrievalPid) { 'yellow' } else { 'yellow' }
    turboquant = if ($turboUp) { 'green' } else { 'red' }
    topologySearch = if ($topoUp) { 'green' } elseif ($topoPid) { 'yellow' } else { 'red' }
    traceMcp = if ($mcpUp) { 'green' } elseif ($mcpPid) { 'yellow' } else { 'red' }
    redis8Eval = if ($redis8EvalRequested) { if ($redis8EvalUp) { 'green' } else { 'yellow' } } else { 'skipped' }
    sveltekit = if ($skProc?.Id) { 'yellow' } else { 'red' }
    backgroundJobs = [ordered]@{
      graphifySom = $graphifySom
      graphSynthesize = $graphSynthesize
      redis8Eval = if ($redis8EvalRequested) { if ($redis8EvalUp) { 'started' } else { 'warming' } } else { 'skipped' }
    }
    timestamp = (Get-Date -Format o)
    runId = $RunId
  }

  $status | ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $TmpDir "ace-startup-status.json") -Encoding UTF8
}

# ── Helpers ─────────────────────────────────────────────────────────────────

function Test-Service {
  param([string]$Url, [string]$Label)
  try {
    Invoke-RestMethod $Url -TimeoutSec 2 -ErrorAction Stop | Out-Null
    Write-Host "  v $Label ($Url)" -ForegroundColor Green
    return $true
  } catch {
    Write-Host "  x $Label unreachable ($Url) -- continuing" -ForegroundColor Yellow
    return $false
  }
}

function Test-Redis8EvalApi {
  try {
    Invoke-RestMethod "http://127.0.0.1:8010/v1/health" -TimeoutSec 2 -ErrorAction Stop | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Wait-Service {
  param([string]$Url, [string]$Label, [int]$RetryCount = 40, [int]$DelayMs = 500)
  Write-Host "  Waiting for $Label ..." -ForegroundColor Cyan
  for ($i = 0; $i -lt $RetryCount; $i++) {
    try {
      Invoke-RestMethod $Url -TimeoutSec 1 -ErrorAction Stop | Out-Null
      Write-Host "  v $Label ready" -ForegroundColor Green
      return $true
    } catch {
      [System.Threading.Thread]::Sleep($DelayMs)
    }
  }
  Write-Host "  x $Label timed out -- continuing" -ForegroundColor Yellow
  return $false
}

# ── Path resolution (env-overridable, fallback to known locations) ──────────

$TurboPort   = if ($env:TURBO_PORT)        { $env:TURBO_PORT }        else { "8090" }
$TurboStartupProfile = 'ornith-1.5'
$TurboLauncher = Join-Path $Root 'scripts\launch-turboquant.ps1'
$McpPort     = if ($env:TRACE_MCP_PORT)    { $env:TRACE_MCP_PORT }    else { "8788" }
$McpWorkers  = if ($env:TRACE_MCP_WORKERS) { $env:TRACE_MCP_WORKERS } else {
  [Math]::Min([System.Environment]::ProcessorCount, 4)
}
$LangfuseUrl = if ($env:LANGFUSE_URL) { $env:LANGFUSE_URL } else { "http://127.0.0.1:3030" }
$BifrostUrl  = if ($env:BIFROST_URL)  { $env:BIFROST_URL }  else { "http://127.0.0.1:3040/health" }
$StrictHealth = $env:STRICT_TRACE_HEALTH -eq "true"

$TopoScript    = Join-Path $Frontend "scripts\topology-search-server.mjs"
$ClusterScript = Join-Path $Frontend "scripts\start-trace-mcp-cluster.mjs"
$McpServerTs   = Join-Path $Frontend "src\mcp\trace-mcp-server.ts"
$TsxCmd        = Join-Path $Frontend "node_modules\.bin\tsx.cmd"

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Magenta
Write-Host " TRACE inference stack startup  ($RunId)" -ForegroundColor Magenta
Write-Host "=====================================================" -ForegroundColor Magenta
Write-Host ""

# ── TIER 0: pre-flight (Langfuse + Bifrost must be running via Docker) ──────

Write-Host "[Tier 0] Pre-flight: Langfuse + Bifrost" -ForegroundColor Blue

# Langfuse :3030 — inference trace autoencoding (read-only health check)
$langfuseOk = Test-Service -Url $LangfuseUrl -Label "Langfuse  :3030 (inference traces)"
$health["langfuse"] = @{ url = $LangfuseUrl; healthy = $langfuseOk; tier = 0 }
if ($StrictHealth -and -not $langfuseOk) {
  Write-Host "  STRICT_TRACE_HEALTH=true and Langfuse is down — aborting" -ForegroundColor Red
  Write-RunArtifacts; exit 1
}

# Bifrost :3040 — L2 semantic cache; start via Docker if not already up
$bifrostHealthy = $false
try {
  Invoke-RestMethod $BifrostUrl -TimeoutSec 2 -ErrorAction Stop | Out-Null
  Write-Host "  v Bifrost   :3040 (semantic KV cache)" -ForegroundColor Green
  $bifrostHealthy = $true
} catch {}

if (-not $bifrostHealthy) {
  Write-Host "  -> Bifrost :3040 not running — attempting docker compose start ..." -ForegroundColor Cyan
  & docker compose --profile full up -d bifrost 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) {
    Start-Sleep -Seconds 3
    try {
      Invoke-RestMethod $BifrostUrl -TimeoutSec 2 -ErrorAction Stop | Out-Null
      Write-Host "  v Bifrost :3040 started (L2 semantic cache active)" -ForegroundColor Green
      $bifrostHealthy = $true
    } catch {
      Write-Host "  x Bifrost started but not yet responding — L2 cache may warm up shortly" -ForegroundColor Yellow
    }
  } else {
    Write-Host "  x docker compose could not start Bifrost — L2 cache inactive, falling back to L3 direct" -ForegroundColor Yellow
    Write-Host "    Run: docker compose --profile full up -d bifrost" -ForegroundColor DarkGray
  }
}
$health["bifrost"] = @{ url = $BifrostUrl; healthy = $bifrostHealthy; tier = 0 }
Write-Host ""

# ── TIER 0.5: Go retrieval service :8100 / gRPC :50053 ──────────────────────

Write-Host "[Tier 0.5] Go retrieval service (gRPC :50053 / HTTP :8100)" -ForegroundColor Blue

$retrievalUp = $false
try {
  Invoke-RestMethod "http://127.0.0.1:8100/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
  Write-Host "  v go-retrieval-service already :8100" -ForegroundColor Yellow
  $retrievalUp = $true
} catch {}

$retrievalPid = $null
if (-not $retrievalUp) {
  $GoServiceDir = Join-Path $Root "services\go-retrieval-service"
  $GoExe        = Join-Path $GoServiceDir "go-retrieval-service.exe"
  $GoCmd        = "C:\Program Files\Go\bin\go.exe"
  if (Test-Path $GoExe) {
    Write-Host "  -> Starting go-retrieval-service.exe :8100 ..." -ForegroundColor Cyan
    $env:HTTP_PORT              = "8100"
    $env:GRPC_PORT              = "50053"
    $env:QDRANT_URL             = "http://localhost:6333"
    $env:REDIS_URL              = "redis://localhost:6379"
    $env:OLLAMA_URL             = "http://localhost:11434"
    $env:EMBED_SERVICE_URL      = "localhost:50051"
    $env:GPU_EMBED_ENABLED      = "true"
    $env:EMBED_MODEL            = "embeddinggemma:latest"
    $env:GO_RETRIEVAL_ENABLED   = "true"
    $env:GO_RETRIEVAL_HTTP_URL  = "http://127.0.0.1:8100"
    $env:GO_RETRIEVAL_GRPC_ADDR = "127.0.0.1:50053"
    $env:RETRIEVAL_HTTP_ENABLED = "true"
    $retrievalPid = (Start-Process -FilePath $GoExe -WorkingDirectory $GoServiceDir -WindowStyle Minimized -PassThru)?.Id
    Start-Sleep -Seconds 2
  } elseif (Test-Path $GoCmd) {
    Write-Host "  -> go run go-retrieval-service :8100 (slow first start) ..." -ForegroundColor Cyan
    $retrievalPid = (Start-Process -FilePath "powershell.exe" `
      -ArgumentList @("-NonInteractive", "-Command",
        "cd `"$GoServiceDir`"; `$env:HTTP_PORT='8100'; `$env:GRPC_PORT='50053'; `$env:GO_RETRIEVAL_ENABLED='true'; `$env:GO_RETRIEVAL_HTTP_URL='http://127.0.0.1:8100'; `$env:GO_RETRIEVAL_GRPC_ADDR='127.0.0.1:50053'; & `"$GoCmd`" run .") `
      -WindowStyle Minimized -PassThru)?.Id
    Start-Sleep -Seconds 5
  } else {
    Write-Host "  x go-retrieval-service not found — retrieval falls back to inline TS pipeline" -ForegroundColor Yellow
    Write-Host "    Build: npm run go:retrieval:build" -ForegroundColor DarkGray
  }
  try {
    Invoke-RestMethod "http://127.0.0.1:8100/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
    Write-Host "  v go-retrieval-service :8100 ready" -ForegroundColor Green
    $retrievalUp = $true
  } catch {}
}
$health["go_retrieval"] = @{ url = "http://127.0.0.1:8100/health"; healthy = $retrievalUp; tier = "0.5" }
if ($retrievalPid) { $pids["go_retrieval"] = $retrievalPid }
Write-Host ""

# ── TIER 1: Ornith chat + Topology search (parallel, detached) ──────────────

Write-Host "[Tier 1] Ornith chat + Topology search" -ForegroundColor Blue

# 1a. Use the canonical launcher and explicit Ornith profile on :8090.
$turboUp  = $false
$turboPid = $null
$turboModelAlias = $null
try {
  Invoke-RestMethod "http://127.0.0.1:$TurboPort/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
  Write-Host "  v Chat server already healthy on :$TurboPort; preserving the running process" -ForegroundColor Yellow
  $turboUp = $true
} catch {}

if (-not $turboUp) {
  if (-not (Test-Path $TurboLauncher)) {
    Write-Host "  x Canonical model launcher not found at $TurboLauncher" -ForegroundColor Yellow
  } else {
    $pwshCommand = Get-Command pwsh.exe -ErrorAction SilentlyContinue
    if (-not $pwshCommand) {
      Write-Host "  x PowerShell 7 (pwsh.exe) is required by the canonical launcher" -ForegroundColor Yellow
    } else {
      $launchLog = Join-Path $RunDir 'ornith-launch.out.log'
      $launchErrorLog = Join-Path $RunDir 'ornith-launch.err.log'
      $launcherArgs = @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $TurboLauncher),
        '-StartupProfile', $TurboStartupProfile, '-Detached'
      )
      $ollamaEvictionRequested = $env:TRACE_UNLOAD_OLLAMA_FOR_ORNITH -eq 'true'
      if (-not $ollamaEvictionRequested) { $launcherArgs += '-NoEvict' }
      $previousTurboPort = $env:TURBO_PORT
      $env:TURBO_PORT = [string]$TurboPort
      try {
        Write-Host "  -> Loading $TurboStartupProfile through the canonical launcher" -ForegroundColor Cyan
        if ($ollamaEvictionRequested) {
          Write-Host "  ! Ollama unload explicitly requested; EmbeddingGemma may be unavailable until reloaded" -ForegroundColor Yellow
        } else {
          Write-Host "  -> Preserving Ollama/EmbeddingGemma; set TRACE_UNLOAD_OLLAMA_FOR_ORNITH=true to opt into eviction" -ForegroundColor DarkGray
        }
        $launcherProcess = Start-Process -FilePath $pwshCommand.Source -ArgumentList $launcherArgs `
          -WorkingDirectory $Root -WindowStyle Hidden -PassThru -Wait `
          -RedirectStandardOutput $launchLog -RedirectStandardError $launchErrorLog
        if ($launcherProcess.ExitCode -eq 0) {
          try {
            Invoke-RestMethod "http://127.0.0.1:$TurboPort/health" -TimeoutSec 2 -ErrorAction Stop | Out-Null
            $turboUp = $true
            $listener = Get-NetTCPConnection -LocalPort ([int]$TurboPort) -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($listener) { $turboPid = [int]$listener.OwningProcess }
            Write-Host "  v $TurboStartupProfile is healthy on :$TurboPort" -ForegroundColor Green
          } catch {
            Write-Host "  x Canonical launcher exited successfully but :$TurboPort did not pass health check" -ForegroundColor Yellow
          }
        } else {
          Write-Host "  x Ornith launcher failed (exit $($launcherProcess.ExitCode)); logs: $launchLog, $launchErrorLog" -ForegroundColor Yellow
        }
      } finally {
        if ($null -eq $previousTurboPort) { Remove-Item Env:TURBO_PORT -ErrorAction SilentlyContinue }
        else { $env:TURBO_PORT = $previousTurboPort }
      }
    }
  }
}

if ($turboUp) {
  try {
    $modelResponse = Invoke-RestMethod "http://127.0.0.1:$TurboPort/v1/models" -TimeoutSec 3 -ErrorAction Stop
    $turboModelAlias = [string]$modelResponse.data[0].id
    if ($turboModelAlias -and $turboModelAlias -notmatch 'ornith-1\.5') {
      Write-Host "  ! Existing chat server model '$turboModelAlias' is not confirmed as Ornith 1.5; leaving it untouched" -ForegroundColor Yellow
    }
  } catch {
    Write-Host "  ! Chat server is healthy, but its active model alias could not be verified" -ForegroundColor Yellow
  }
}

# 1b. Topology search server :8101
$topoUp  = $false
$topoPid = $null
try {
  Invoke-RestMethod "http://127.0.0.1:8101/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
  Write-Host "  v Topology search already healthy on :8101" -ForegroundColor Yellow
  $topoUp = $true
} catch {}

if (-not $topoUp -and (Test-Path $TopoScript)) {
  Write-Host "  -> Topology search :8101" -ForegroundColor Cyan
  $topoPid = (Start-Process -FilePath "node.exe" -ArgumentList @($TopoScript) `
    -WorkingDirectory $Frontend -WindowStyle Minimized -PassThru)?.Id
}

# Wait for the configured chat server before opening MCP.
if (-not $turboUp) {
  $turboUp = Wait-Service -Url "http://127.0.0.1:$TurboPort/health" `
    -Label "Ornith 1.5 :$TurboPort" -RetryCount 120 -DelayMs 500
}
# Quick topo check after brief wait (non-blocking)
if (-not $topoUp) {
  Start-Sleep -Milliseconds 1500
  try {
    Invoke-RestMethod "http://127.0.0.1:8101/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
    $topoUp = $true
  } catch {}
}

$health["turbo_quant"] = @{ url = "http://127.0.0.1:$TurboPort/health"; healthy = $turboUp; tier = 1; modelProfile = $TurboStartupProfile; expectedModelAlias = 'ornith-1.5-9b'; observedModelAlias = $turboModelAlias; modelLoadedByThisRun = [bool]$turboPid; ollamaEvictionRequested = ($env:TRACE_UNLOAD_OLLAMA_FOR_ORNITH -eq 'true') }
$health["topo_search"]  = @{ url = "http://127.0.0.1:8101/health";        healthy = $topoUp;  tier = 1 }
if ($turboPid) { $pids["turbo_quant"] = $turboPid }
if ($topoPid)  { $pids["topo_search"] = $topoPid }
Write-Host ""

# ── TIER 2: TRACE MCP cluster :8788 ─────────────────────────────────────────

Write-Host "[Tier 2] TRACE MCP server (Gemma4 agentic tools)" -ForegroundColor Blue

$mcpUp  = $false
$mcpPid = $null
try {
  Invoke-RestMethod "http://127.0.0.1:$McpPort/health" -TimeoutSec 1 -ErrorAction Stop | Out-Null
  Write-Host "  v TRACE MCP already healthy on :$McpPort" -ForegroundColor Yellow
  $mcpUp = $true
} catch {}

if (-not $mcpUp) {
  if ((Test-Path $ClusterScript) -and (Test-Path $McpServerTs)) {
    Write-Host "  -> MCP cluster :$McpPort  ($McpWorkers workers, SSE-transparent)" -ForegroundColor Cyan
    $mcpPid = (Start-Process -FilePath "node.exe" `
      -ArgumentList @($ClusterScript, $McpWorkers) `
      -WorkingDirectory $Frontend -WindowStyle Minimized -PassThru)?.Id
  } elseif (Test-Path $McpServerTs) {
    Write-Host "  -> MCP single-worker :$McpPort" -ForegroundColor Cyan
    $tsxExe  = if (Test-Path $TsxCmd) { $TsxCmd } else { "npx" }
    $tsxArgs = if (Test-Path $TsxCmd) { @($McpServerTs) } else { @("tsx", $McpServerTs) }
    $env:TRACE_MCP_PORT = $McpPort
    $mcpPid = (Start-Process -FilePath $tsxExe -ArgumentList $tsxArgs `
      -WorkingDirectory $Frontend -WindowStyle Minimized -PassThru)?.Id
  } else {
    Write-Host "  x trace-mcp-server.ts not found -- skipping" -ForegroundColor Yellow
  }
  $mcpUp = Wait-Service -Url "http://127.0.0.1:$McpPort/health" `
    -Label "TRACE MCP :$McpPort" -RetryCount 40 -DelayMs 500
}
$health["trace_mcp"] = @{ url = "http://127.0.0.1:$McpPort/health"; healthy = $mcpUp; tier = 2; workers = $McpWorkers }
if ($mcpPid) { $pids["trace_mcp"] = $mcpPid }

# ── TIER 2.5: atlas-tools stdio-to-HTTP bridge :8794 ────────────────────────
# Bifrost runs in Docker and cannot launch the local stdio MCP process itself.
# Keep the bridge restart-safe; do not take over a port owned by another process.
$bridgePort = 8794
$bridgeUrl = "http://127.0.0.1:$bridgePort/health"
$bridgeScript = Join-Path $Frontend "scripts\mcp\atlas-tools-http-bridge.mjs"
$bridgeUp = $false
$bridgePid = $null
try {
  $bridgeHealth = Invoke-RestMethod $bridgeUrl -TimeoutSec 1 -ErrorAction Stop
  if ($bridgeHealth.ok -and $bridgeHealth.name -eq "atlas-tools-bridge") {
    Write-Host "  v atlas-tools HTTP bridge already healthy on :$bridgePort" -ForegroundColor Yellow
    $bridgeUp = $true
  }
} catch {}

if (-not $bridgeUp) {
  $portOwner = Get-NetTCPConnection -LocalPort $bridgePort -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($portOwner) {
    Write-Host "  x :$bridgePort is occupied by PID $($portOwner.OwningProcess); not replacing it" -ForegroundColor Red
  } elseif (-not (Test-Path $bridgeScript)) {
    Write-Host "  x atlas-tools bridge script not found: $bridgeScript" -ForegroundColor Yellow
  } else {
    $sidecarLogDir = Join-Path $Root "logs\sidecars"
    New-Item -ItemType Directory -Path $sidecarLogDir -Force | Out-Null
    $bridgePid = (Start-Process -FilePath "node.exe" `
      -ArgumentList @($bridgeScript) `
      -WorkingDirectory $Frontend -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $sidecarLogDir "atlas-tools-bridge-$bridgePort.out.log") `
      -RedirectStandardError (Join-Path $sidecarLogDir "atlas-tools-bridge-$bridgePort.err.log"))?.Id
    $bridgeUp = Wait-Service -Url $bridgeUrl -Label "atlas-tools bridge :$bridgePort" -RetryCount 10 -DelayMs 300
  }
}
$health["atlas_tools_bridge"] = @{ url = $bridgeUrl; healthy = $bridgeUp; tier = 2; pid = $bridgePid }
if ($bridgePid) { $pids["atlas_tools_bridge"] = $bridgePid }

# ── TIER 2.75: restore Atlas Tools admission on Bifrost /mcp ────────────────
# This Bifrost build does not restore allow_by_default from config.json.
# Reapply only to the bounded atlas_tools client; do not broaden TRACE tools.
$bifrostMcpGatewayReady = $false
if ($bifrostHealthy -and $bridgeUp) {
  $bifrostApiBase = $BifrostUrl -replace "/health/?$", ""
  $atlasMcpClient = $null
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    try {
      $clientRoster = Invoke-RestMethod "$bifrostApiBase/api/mcp/clients" -TimeoutSec 3 -ErrorAction Stop
      $atlasMcpClient = @($clientRoster.clients | Where-Object { $_.config.name -eq "atlas_tools" -and $_.state -eq "connected" } | Select-Object -First 1)[0]
      if ($atlasMcpClient -and $atlasMcpClient.config.client_id) { break }
      $atlasMcpClient = $null
    } catch { $atlasMcpClient = $null }
    Start-Sleep -Milliseconds 500
  }

  if (-not $atlasMcpClient) {
    Write-Host "  ! Bifrost atlas_tools client is not connected; /mcp admission was not changed" -ForegroundColor Yellow
  } else {
    $allowedAtlasTools = @($atlasMcpClient.config.tools_to_execute | ForEach-Object { [string]$_ } | Sort-Object -Unique)
    if ($allowedAtlasTools.Count -eq 0 -or $allowedAtlasTools -contains "*") {
      Write-Host "  x atlas_tools allowlist is empty or wildcard; refusing to broaden /mcp admission" -ForegroundColor Red
    } else {
      try {
        $admissionBody = @{ allow_by_default = $true } | ConvertTo-Json -Compress
        Invoke-RestMethod "$bifrostApiBase/api/mcp/client/$($atlasMcpClient.config.client_id)" `
          -Method Put -ContentType "application/json" -Body $admissionBody -TimeoutSec 5 -ErrorAction Stop | Out-Null

        $toolsListBody = '{"jsonrpc":"2.0","id":"startup-atlas-tools-list","method":"tools/list","params":{}}'
        $gatewayTools = Invoke-RestMethod "$bifrostApiBase/mcp" -Method Post `
          -ContentType "application/json" -Body $toolsListBody -TimeoutSec 8 -ErrorAction Stop
        $exposedAtlasTools = @($gatewayTools.result.tools | Where-Object { $_.name -like "atlas_tools-*" } |
          ForEach-Object { $_.name.Substring("atlas_tools-".Length) } | Sort-Object -Unique)
        $unexpectedAtlasTools = @($exposedAtlasTools | Where-Object { $_ -notin $allowedAtlasTools })
        $missingAtlasTools = @($allowedAtlasTools | Where-Object { $_ -notin $exposedAtlasTools })
        if ($missingAtlasTools.Count -eq 0 -and $unexpectedAtlasTools.Count -eq 0) {
          $bifrostMcpGatewayReady = $true
          Write-Host "  v Bifrost /mcp exposes the configured atlas_tools allowlist ($($exposedAtlasTools.Count) tools)" -ForegroundColor Green
        } else {
          Write-Host "  ! Bifrost /mcp allowlist mismatch; missing=$($missingAtlasTools -join ',') unexpected=$($unexpectedAtlasTools -join ',')" -ForegroundColor Yellow
        }
      } catch {
        Write-Host "  ! Bifrost /mcp runtime admission or readback failed: $($_.Exception.Message)" -ForegroundColor Yellow
      }
    }
  }
} elseif (-not $bifrostHealthy) {
  Write-Host "  ! Bifrost is unavailable; skipping runtime /mcp admission" -ForegroundColor Yellow
}
$health["bifrost_mcp_gateway"] = @{ ready = $bifrostMcpGatewayReady; tier = 2; client = "atlas_tools" }
Write-Host ""

# ── TIER 3: SvelteKit dev :5173 ─────────────────────────────────────────────

Write-Host "[Tier 3] SvelteKit dev :5173" -ForegroundColor Blue
$skProc = Start-Process -FilePath "powershell.exe" `
  -ArgumentList @("-NoExit", "-Command", "cd `"$Frontend`"; npm run dev") `
  -WorkingDirectory $Frontend -WindowStyle Normal -PassThru
$health["sveltekit"] = @{ url = "http://127.0.0.1:5173"; healthy = "starting"; tier = 3 }
if ($skProc?.Id) { $pids["sveltekit"] = $skProc.Id }
Write-Host ""

# ── BACKGROUND: Redis 8 eval lane (opt-in, non-blocking) ────────────────────

$redis8EvalRequested = $Redis8EvalEnabled -and (Test-Path $Redis8EvalScript)
if ($redis8EvalRequested) {
  Write-Host "[Background] Launching Redis 8 eval lane (opt-in, eval-only)" -ForegroundColor DarkGray
  $redis8EvalPid = (Start-Process -FilePath "node.exe" `
    -ArgumentList @($Redis8EvalScript) `
    -WorkingDirectory $Frontend -WindowStyle Hidden -PassThru)?.Id
  if ($redis8EvalPid) {
    $bgJobs.Add([ordered]@{
      job       = "redis8:eval"
      pid       = $redis8EvalPid
      startedAt = (Get-Date -Format o)
      evalOnly  = $true
      optional  = $true
      logFile   = "logs/task-output/pipeline-test/startup-redis8-eval.log"
    })
    $pids["redis8_eval"] = $redis8EvalPid
    Start-Sleep -Seconds 2
    $redis8EvalUp = Test-Redis8EvalApi
    if ($redis8EvalUp) {
      Write-Host "  v Redis 8 eval API :8010 is responding" -ForegroundColor Green
    } else {
      Write-Host "  x Redis 8 eval API not ready yet -- lane continues warming in background" -ForegroundColor Yellow
    }
  } else {
    Write-Host "  x Failed to launch Redis 8 eval startup wrapper" -ForegroundColor Yellow
  }
} elseif ($Redis8EvalEnabled) {
  Write-Host "[Background] Redis 8 eval lane requested but startup wrapper is missing" -ForegroundColor Yellow
} else {
  Write-Host "[Background] Redis 8 eval lane skipped (set ENABLE_REDIS8_EVAL=true to opt in)" -ForegroundColor DarkGray
}
$health["redis8_eval"] = @{ url = "http://127.0.0.1:8010/v1/health"; healthy = $redis8EvalUp; tier = "bg"; evalOnly = $true; optional = $true }
Write-Host ""

# ── BACKGROUND: SOM centroid clustering ─────────────────────────────────────

Write-Host "[Background] Launching SOM + graphify:som (non-blocking)" -ForegroundColor DarkGray
$logsDir = Join-Path $Frontend "logs"
if (-not (Test-Path $logsDir)) { New-Item -ItemType Directory -Path $logsDir | Out-Null }
$bgJobs.Add([ordered]@{
  job       = "graphify:som"
  pid       = (Start-Process -FilePath "powershell.exe" `
                 -ArgumentList @("-NonInteractive", "-Command",
                   "cd `"$Frontend`"; npm run graphify:som 2>&1 | Tee-Object -FilePath `"$logsDir\graphify-som.log`"") `
                 -WorkingDirectory $Frontend -WindowStyle Minimized -PassThru)?.Id
  logFile   = "logs/graphify-som.log"
  startedAt = (Get-Date -Format o)
})
Write-Host "  logs -> sveltekit-frontend/logs/graphify-som.log" -ForegroundColor DarkGray

# ── BACKGROUND: graph synthesis → next_actions.md P0/P1 ─────────────────────

$SynthScript = Join-Path $Frontend "scripts\graph\synthesize-next-actions.mjs"
if (Test-Path $SynthScript) {
  Write-Host "[Background] Launching audit synthesis (next_actions.md P0/P1)" -ForegroundColor DarkGray
  $bgJobs.Add([ordered]@{
    job       = "graph:synthesize"
    pid       = (Start-Process -FilePath "node.exe" `
                   -ArgumentList @($SynthScript, "--no-spec-fetch") `
                   -WorkingDirectory $Frontend -WindowStyle Minimized -PassThru)?.Id
    startedAt = (Get-Date -Format o)
  })
  Write-Host "  reading: memory/runs/<latest>/ artifacts" -ForegroundColor DarkGray
}
Write-Host ""

# ── Write artifacts ──────────────────────────────────────────────────────────

Write-RunArtifacts
Write-AceStartupStatus
Write-Host "[Artifacts] Written to memory/runs/$RunId/" -ForegroundColor DarkGray
Write-Host "  .tmp/ace-startup-status.json" -ForegroundColor DarkGray
Write-Host "  startup_health.json   trace_stack_pids.json   background_jobs.json" -ForegroundColor DarkGray
Write-Host ""

# ── Summary ──────────────────────────────────────────────────────────────────

Write-Host "=====================================================" -ForegroundColor Green
Write-Host " TRACE stack launched  ($RunId)" -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  Langfuse traces  $LangfuseUrl"
Write-Host "  Bifrost KV cache $BifrostUrl"
Write-Host "  TurboQuant GGUF  http://127.0.0.1:$TurboPort   (turbo3/4 KV, FA on)"
Write-Host "  Topo search      http://127.0.0.1:8101/health"
Write-Host "  TRACE MCP        http://127.0.0.1:$McpPort/health  ($McpWorkers workers)"
if ($Redis8EvalEnabled) {
  Write-Host "  Redis 8 eval     http://127.0.0.1:8010/v1/health + http://127.0.0.1:9010/sse (opt-in)" -ForegroundColor Cyan
} else {
  Write-Host "  Redis 8 eval     disabled (set ENABLE_REDIS8_EVAL=true)" -ForegroundColor DarkGray
}
Write-Host "  SvelteKit dev    http://127.0.0.1:5173"
Write-Host ""
Write-Host "  MCP endpoint:    http://127.0.0.1:$McpPort" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Green
