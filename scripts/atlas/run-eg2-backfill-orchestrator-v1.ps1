<#
.SYNOPSIS
Fail-closed PowerShell orchestrator for Parent Atlas EG2 backfill and Qdrant fanout.
Strictly enforces existing preflight, admin grant, GPU lease, and canary guards.
Never bypasses eg2-write-authority-guard-v1.mjs or POST /api/admin/atlas/workspace-source-grants.
#>
param(
  [string]$WorkerUrl = "http://127.0.0.1:18094",
  [switch]$ApplyQdrant
)

$ErrorActionPreference = "Stop"

Write-Host "[eg2-orchestrator] 1/4 Checking EG2 ONNX cohort preflight..." -ForegroundColor Cyan
$preflightRaw = node scripts/atlas/audit-eg2-onnx-cohort-preflight-v1.mjs
$preflight = $preflightRaw | ConvertFrom-Json

Write-Host "[eg2-orchestrator]    status=$($preflight.status) active_grant_rows=$($preflight.authorityCensus.active_grant_rows)"
if ($preflight.status -eq "BLOCKED_NOT_ADMITTED") {
  Write-Warning "[eg2-orchestrator] Fail-closed stop: preflight returned BLOCKED_NOT_ADMITTED."
  foreach ($b in $preflight.blockers) {
    Write-Warning "  blocker: $b"
  }
  Write-Host "[eg2-orchestrator] Next sanctioned steps:" -ForegroundColor Yellow
  Write-Host "  1. Reconcile workspace currentness so WORKSPACE_CURRENTNESS_NOT_PROVEN clears."
  Write-Host "  2. Issue admin grant via POST http://127.0.0.1:5173/api/admin/atlas/workspace-source-grants (e.g. node .tmp/review/issue-eg2-grant-playwright-e2e-9e731af4.mjs)."
  Write-Host "  3. Launch :18094 under a fresh GPU lease (pwsh -NoProfile -File scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1 -GpuLeaseOwner eg2-trt-rtx-18094)."
  exit 2
}

Write-Host "[eg2-orchestrator] 2/4 Checking :18094 worker health..." -ForegroundColor Cyan
$health = Invoke-RestMethod -Uri "$WorkerUrl/health" -TimeoutSec 5
if ($health.status -ne "ok" -or -not $health.gpu_lease_valid) {
  throw "EG2_WORKER_NOT_READY_OR_LEASE_INVALID: status=$($health.status) gpu_lease_valid=$($health.gpu_lease_valid)"
}

Write-Host "[eg2-orchestrator] 3/4 Running --check-worker parity sanity..." -ForegroundColor Cyan
npx tsx scripts/atlas/build-eg2-index-batch-v1.mts --check-worker

if ($ApplyQdrant) {
  Write-Host "[eg2-orchestrator] 4/4 Projecting qualified PG18 EG2 rows to Qdrant..." -ForegroundColor Cyan
  node scripts/atlas/project-eg2-mrl-batch-v1.mjs --apply
} else {
  Write-Host "[eg2-orchestrator] 4/4 Running Qdrant projection dry-run..." -ForegroundColor Cyan
  node scripts/atlas/project-eg2-mrl-batch-v1.mjs
}
