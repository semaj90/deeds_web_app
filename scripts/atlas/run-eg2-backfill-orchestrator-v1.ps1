<#
.SYNOPSIS
Runs one existing EG2 parent child through the PG18 batch builder.

.DESCRIPTION
Default mode is a bounded no-write child dry-run. -ApplyEmbeddings explicitly
requests one child apply, but never bypasses the batch writer's workspace,
source-binding, admin-grant, lease, canary, and write-authority guards.
The PG18 cohort preflight is diagnostic only: it reports counts and blockers,
but does not materialize or authorize a cohort. Qdrant projection is a separate
step after PG18 readback.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$ParentPlanDirectory,

  [Parameter(Mandatory = $true)]
  [string]$CompileReceipt,

  [ValidateRange(0, 4999)]
  [int]$ChildIndex = 0,

  [string]$Admission = "docs/reports/workspace-revision-tournament-admission-v1.json",
  [string]$ActorId,
  [string]$AdmittedWorkspaceRevision,
  [string]$CanaryRun,
  [string]$CanaryAcceptance,
  [string]$GpuLeaseOwner = "eg2-trt-rtx-18094",
  [switch]$ApplyEmbeddings
)

$ErrorActionPreference = "Stop"

function Get-Sha256Hex([string]$Path) {
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Require-File([string]$Path, [string]$Name) {
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "EG2_REQUIRED_FILE_MISSING name=$Name path=$Path"
  }
  return (Resolve-Path -LiteralPath $Path).Path
}

$planDir = (Resolve-Path -LiteralPath $ParentPlanDirectory).Path
$parentPath = Require-File (Join-Path $planDir "parent.json") "parent-manifest"
$sourceManifestPath = Require-File (Join-Path $planDir "source-manifest.ndjson") "parent-source-manifest"
$provenanceManifestPath = Require-File (Join-Path $planDir "provenance-source-manifest.ndjson") "provenance-source-manifest"
$provenanceAuditPath = Require-File (Join-Path $planDir "provenance-audit.json") "provenance-audit"
$compileReceiptPath = Require-File $CompileReceipt "compile-receipt"

$parentBytes = [System.IO.File]::ReadAllBytes($parentPath)
$parent = [System.Text.Encoding]::UTF8.GetString($parentBytes) | ConvertFrom-Json
$parentSha = Get-Sha256Hex $parentPath
$compileReceiptSha = Get-Sha256Hex $compileReceiptPath
$provenanceManifestSha = (Get-Sha256Hex $provenanceManifestPath)
$provenanceAuditSha = (Get-Sha256Hex $provenanceAuditPath)

if ($parent.schema -ne "atlas.eg2-parent-batch-manifest.v1") { throw "EG2_PARENT_MANIFEST_SCHEMA_INVALID" }
if ($parent.representationId -ne "semantic_768_eg2_trt_rtx_v1") { throw "EG2_PARENT_REPRESENTATION_MISMATCH" }
if ($parent.compileReceiptSha256 -ne $compileReceiptSha) { throw "EG2_COMPILE_RECEIPT_DIGEST_MISMATCH" }
if ($parent.provenanceManifestSha256 -ne $provenanceManifestSha) { throw "EG2_PROVENANCE_MANIFEST_DIGEST_MISMATCH" }
if ($parent.provenanceAuditSha256 -ne $provenanceAuditSha) { throw "EG2_PROVENANCE_AUDIT_DIGEST_MISMATCH" }

$child = @($parent.children | Where-Object { [int]$_.childIndex -eq $ChildIndex }) | Select-Object -First 1
if ($null -eq $child) { throw "EG2_CHILD_INDEX_NOT_FOUND index=$ChildIndex" }
if ([int]$child.entryCount -lt 1 -or [int]$child.entryCount -gt 100) { throw "EG2_CHILD_SIZE_INVALID" }
$childRelativePath = [string]$child.path
if ($childRelativePath -ne ("children/child-{0:D3}.ndjson" -f $ChildIndex)) { throw "EG2_CHILD_PATH_INVALID" }
$childPath = Require-File (Join-Path $planDir ($childRelativePath -replace '/', [System.IO.Path]::DirectorySeparatorChar)) "child-manifest"
$childSha = Get-Sha256Hex $childPath
if ($childSha -ne [string]$child.manifestSha256) { throw "EG2_CHILD_MANIFEST_DIGEST_MISMATCH" }

Write-Host "[eg2] Read-only PG18 preflight (diagnostic; not an authorization decision)..." -ForegroundColor Cyan
$preflightPath = ".tmp/review/eg2-backfill-preflight-$([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')).json"
$preflightRaw = & node scripts/atlas/audit-eg2-onnx-cohort-preflight-v1.mjs "--output=$preflightPath"
if ($LASTEXITCODE -ne 0) { throw "EG2_PREFLIGHT_COMMAND_FAILED exit=$LASTEXITCODE" }
$preflight = ($preflightRaw | ConvertFrom-Json)
Write-Host "[eg2] preflight=$($preflight.status); selectedForEmbedding=$($preflight.admission.selectedForEmbedding); writesPerformed=$($preflight.writesPerformed)"
foreach ($blocker in @($preflight.blockers)) { Write-Host "[eg2] diagnostic blocker: $blocker" -ForegroundColor Yellow }

$batchArgs = @(
  "tsx",
  "scripts/atlas/build-eg2-index-batch-v1.mts",
  "--manifest=$childPath",
  "--manifest-sha256=$childSha",
  "--representation-id=$($parent.representationId)",
  "--model-revision=$($parent.modelRevision)",
  "--compile-receipt=$compileReceiptPath",
  "--compile-receipt-sha256=$compileReceiptSha",
  "--limit=$([int]$child.entryCount)",
  "--batch=4",
  "--max-tokens=512"
)

if ($ApplyEmbeddings) {
  $admissionPath = Require-File $Admission "admission"
  if ($parent.status -ne "CANDIDATE_REQUIRES_CURRENT_AUTHORITY" -or -not $parent.sourceAdmissionReceiptSha256) {
    throw "EG2_PARENT_SOURCE_ADMISSION_RECEIPT_REQUIRED status=$($parent.status)"
  }
  if ((Get-Sha256Hex $admissionPath) -ne [string]$parent.sourceAdmissionReceiptSha256) {
    throw "EG2_PARENT_ADMISSION_RECEIPT_DIGEST_MISMATCH"
  }
  if ([string]::IsNullOrWhiteSpace($ActorId)) { throw "EG2_ACTOR_ID_REQUIRED" }
  if ([string]::IsNullOrWhiteSpace($AdmittedWorkspaceRevision) -or $AdmittedWorkspaceRevision -ne [string]$parent.workspaceRevision) {
    throw "EG2_ADMITTED_WORKSPACE_REVISION_MISMATCH"
  }
  if ([string]::IsNullOrWhiteSpace($CanaryRun)) { throw "EG2_CANARY_RUN_RECEIPT_REQUIRED" }
  if ([string]::IsNullOrWhiteSpace($CanaryAcceptance)) { throw "EG2_CANARY_ACCEPTANCE_REQUIRED" }
  $canaryRunPath = Require-File $CanaryRun "canary-run"
  $canaryAcceptancePath = Require-File $CanaryAcceptance "canary-acceptance"
  $originalAdmittedRevision = $env:ATLAS_ADMITTED_WORKSPACE_REVISION
  try {
    $env:ATLAS_ADMITTED_WORKSPACE_REVISION = $AdmittedWorkspaceRevision
    $batchArgs += @(
      "--apply",
      "--parent-manifest=$parentPath",
      "--parent-manifest-sha256=$parentSha",
      "--parent-source-manifest=$sourceManifestPath",
      "--provenance-source-manifest=$provenanceManifestPath",
      "--provenance-source-manifest-sha256=$provenanceManifestSha",
      "--provenance-audit=$provenanceAuditPath",
      "--provenance-audit-sha256=$provenanceAuditSha",
      "--child-index=$ChildIndex",
      "--task-id=$($parent.taskId)",
      "--admission=$admissionPath",
      "--actor-id=$ActorId",
      "--gpu-lease-owner=$GpuLeaseOwner",
      "--canary-run=$canaryRunPath",
      "--canary-acceptance=$canaryAcceptancePath",
      "--confirm-eg2-canonical-write-v1=AUTHORIZE_EG2_CANONICAL_WRITE_V1"
    )
    Write-Host "[eg2] Applying one 100-row maximum child through the existing guarded PG18 batch writer..." -ForegroundColor Yellow
    & npx @batchArgs
    if ($LASTEXITCODE -ne 0) { throw "EG2_CHILD_BATCH_FAILED exit=$LASTEXITCODE" }
  } finally {
    $env:ATLAS_ADMITTED_WORKSPACE_REVISION = $originalAdmittedRevision
  }
} else {
  Write-Host "[eg2] Running bounded child dry-run; no inference or PG18 writes..." -ForegroundColor Cyan
  & npx @batchArgs
  if ($LASTEXITCODE -ne 0) { throw "EG2_CHILD_DRY_RUN_FAILED exit=$LASTEXITCODE" }
}

Write-Host "[eg2] Child processing finished. Qdrant projection is a separate step after PG18 readback." -ForegroundColor Green
