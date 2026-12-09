<#
.SYNOPSIS
Fail-closed end-to-end runner for Parent Atlas EG2 TensorRT-RTX batch indexing,
768->512->128 MRL + Turbo8 Qdrant projection, Hot/Warm/Cold ae:train readiness,
and Go-Retrieval (:8100) + semantic AST-aware replay.

.DESCRIPTION
Defaults to read-only / dry-run verification. Pass -Apply only during a quiet
workspace window after confirming no concurrent edits to tracked files.
Never bypasses eg2-write-authority-guard-v1.mjs, workspace admission, or GPU leases.
#>
[CmdletBinding()]
param(
  [switch]$Apply,
  [switch]$RunAeTrainInspect,
  [switch]$RunGoTests,
  [switch]$ProjectQdrant,
  [string]$GpuLeaseOwner = "eg2-trt-rtx-18094",
  [string]$ActorId = "5",
  [string]$WorkspaceId = "625743d2-092b-4fa8-abe0-9dc094920c80",
  [string]$TaskId = "parent-atlas-retrieval-fusion-reachability#eg2-semantic768-indexing-v1",
  [string]$CompileReceipt = "models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127/receipt.json",
  [string]$CompileReceiptSha256 = "b77f6ae7fb3471d76d7e422e7d27f6f013ab5c5ca7b6e5591045693de46b15de",
  [string]$ServerModelId = "onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx",
  [int]$ChildIndex = 0
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Push-Location $RepoRoot

try {
  Write-Host "[eg2-handoff] 1/7 Checking GPU VRAM & lease status (read-only)..." -ForegroundColor Cyan
  pwsh -NoProfile -File scripts/manage-llama-8090-vram.ps1 -Action status

  if ($RunGoTests) {
    Write-Host "[eg2-handoff] 2/7 Verifying Go-Retrieval service (with pg_reconciled_count fix)..." -ForegroundColor Cyan
    Push-Location services/go-retrieval-service
    try {
      go test ./...
      if ($LASTEXITCODE -ne 0) { throw "GO_TEST_FAILED" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Host "[eg2-handoff] 2/7 Checking Go-Retrieval & Qdrant smoke..." -ForegroundColor Cyan
    node scripts/atlas/go-retrieval-smoke.mjs
    if ($LASTEXITCODE -ne 0) { throw "GO_RETRIEVAL_SMOKE_FAILED" }
  }

  Write-Host "[eg2-handoff] 3/7 Running read-only EG2 + Qdrant Turbo8 + ParadeDB BM25 + :8095 AST replay..." -ForegroundColor Cyan
  node scripts/atlas/replay-eg2-ast-pipeline-readonly-v1.mjs
  if ($LASTEXITCODE -ne 0) { throw "EG2_AST_REPLAY_FAILED" }

  if ($RunAeTrainInspect) {
    Write-Host "[eg2-handoff] 4/7 Inspecting Hot/Warm/Cold ae:train DB readiness..." -ForegroundColor Cyan
    Push-Location sveltekit-frontend
    try {
      npm run ae:train:db-inspect
      if ($LASTEXITCODE -ne 0) { throw "AE_TRAIN_DB_INSPECT_FAILED" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Host "[eg2-handoff] 4/7 Skipping ae:train:db-inspect (pass -RunAeTrainInspect to run)." -ForegroundColor DarkGray
  }

  if (-not $Apply) {
    Write-Host "[eg2-handoff] 5/7 Dry-run Qdrant MRL/Turbo8 projection check..." -ForegroundColor Cyan
    node scripts/atlas/project-eg2-mrl-batch-v1.mjs
    Write-Host "[eg2-handoff] Dry-run complete. Re-run with -Apply during a quiet workspace window to execute:" -ForegroundColor Yellow
    Write-Host "  1. Capture + admit quiet snapshot -> ATLAS_ADMITTED_WORKSPACE_REVISION"
    Write-Host "  2. Apply content-reconciled source bindings + scoped GRANTED row"
    Write-Host "  3. Build parent/child plan -> run child-0 canary against :18094"
    Write-Host "  4. Stop :18094 -> --verify-gpu-run=<run.json> -> resume children 1..N"
    Write-Host "  5. Project MRL 768/512/128 + Turbo8 to Qdrant (codebase_chunks_eg2_*)"
    return
  }

  Write-Host "[eg2-handoff] 5/7 Verifying :18094 TensorRT-RTX worker health..." -ForegroundColor Cyan
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:18094/health" -TimeoutSec 5
  if ($health.status -ne "ok" -or -not $health.gpu_lease_valid) {
    throw "EG2_WORKER_18094_NOT_READY: status=$($health.status) gpu_lease_valid=$($health.gpu_lease_valid)"
  }

  $admission = Get-Content "docs/reports/workspace-revision-tournament-admission-v1.json" -Raw | ConvertFrom-Json
  if ($admission.status -ne "WORKSPACE_REVISION_TOURNAMENT_ADMITTED" -or -not $admission.authority) {
    throw "WORKSPACE_ADMISSION_REQUIRED"
  }
  $env:ATLAS_ADMITTED_WORKSPACE_REVISION = $admission.workspaceRevision

  $planDir = ".tmp/review/eg2-parent-batches-3ffc3bf1-20261206"
  $receipt = Get-Content (Join-Path $planDir "build-receipt.json") -Raw | ConvertFrom-Json
  $child = $receipt.children | Where-Object { $_.childIndex -eq $ChildIndex } | Select-Object -First 1
  if (-not $child) { throw "EG2_CHILD_INDEX_NOT_FOUND:$ChildIndex" }

  Write-Host "[eg2-handoff] 6/7 Executing bounded EG2 RTX batch child-$ChildIndex (workspace=$($admission.workspaceRevision))..." -ForegroundColor Cyan
  & ./sveltekit-frontend/node_modules/.bin/tsx scripts/atlas/build-eg2-index-batch-v1.mts `
    --apply `
    --confirm-eg2-canonical-write-v1=AUTHORIZE_EG2_CANONICAL_WRITE_V1 `
    --gpu-lease-owner=$GpuLeaseOwner `
    --manifest=(Join-Path $planDir $child.path) `
    --manifest-sha256=$($child.manifestSha256) `
    --parent-manifest=(Join-Path $planDir "parent.json") `
    --parent-manifest-sha256=$($receipt.parentSha256) `
    --parent-source-manifest=(Join-Path $planDir "source-manifest.ndjson") `
    --provenance-source-manifest=.tmp/review/eg2-source-manifest-2k-3ffc3bf1.ndjson `
    --provenance-source-manifest-sha256=$($receipt.provenanceManifestSha256) `
    --provenance-audit=.tmp/review/eg2-provenance-audit-2k-3ffc3bf1.json `
    --provenance-audit-sha256=$($receipt.provenanceAuditSha256) `
    --child-index=$ChildIndex `
    --task-id=$TaskId `
    --actor-id=$ActorId `
    --representation-id=semantic_768_eg2_trt_rtx_v1 `
    --model-revision=$($receipt.modelRevision) `
    --compile-receipt=$CompileReceipt `
    --compile-receipt-sha256=$CompileReceiptSha256 `
    --server-model-id=$ServerModelId
  if ($LASTEXITCODE -ne 0) { throw "EG2_INDEX_BATCH_APPLY_FAILED_OR_BLOCKED" }

  if ($ProjectQdrant) {
    Write-Host "[eg2-handoff] 7/7 Projecting verified EG2 MRL 768/512/128 + Turbo8 rows to Qdrant..." -ForegroundColor Cyan
    node scripts/atlas/project-eg2-mrl-batch-v1.mjs --apply
    if ($LASTEXITCODE -ne 0) { throw "QDRANT_MRL_PROJECTION_FAILED" }
  } else {
    Write-Host "[eg2-handoff] 7/7 Next: stop :18094 to flush ORT profile, then run --verify-gpu-run=<run.json> before children 1..N." -ForegroundColor Yellow
  }
} finally {
  Pop-Location
}
