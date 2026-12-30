# Receipt-matched launcher for the EG2 TensorRT-RTX 1.7 embedding worker on 127.0.0.1:18094.
#
# Does NOT stop an existing worker. Refuses to start if :18094 is already listening, so a
# running worker must be stopped first through the documented shutdown procedure.
# Refuses to start unless the EPContext graph and engine match the sealed compile receipt.
[CmdletBinding()]
param(
  [string]$Receipt = 'models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127/receipt.json',
  [string]$ReceiptSha256 = 'b77f6ae7fb3471d76d7e422e7d27f6f013ab5c5ca7b6e5591045693de46b15de',
  [string]$ProfileDirName = "eg2-rtx-18094-$(Get-Date -Format 'yyyyMMddTHHmmss')",
  # Conservative VRAM default. Batch 8 at 512 tokens measured about 1,971 MiB; larger batches need explicit review.
  [ValidateRange(2500, 8192)]
  [int]$MinFreeVramMiB = 2500,
  # Must match the owner recorded in the shared GPU lease issued by the existing lifecycle owner.
  [string]$GpuLeaseOwner = '',
  # Context is a ceiling, not a target. The batch builder uses actual token counts to form
  # consecutive microbatches under MaxPaddedTokens; non-512 settings require a new representation ID.
  [ValidateSet(512, 1024, 2048, 4096, 8192)]
  [int]$ContextTokens = 512,
  [ValidateRange(1, 8)]
  [int]$BatchSize = 4,
  [ValidateRange(512, 65536)]
  [int]$MaxPaddedTokens = 2048,
  [ValidateRange(2048, 65536)]
  [int]$MaxChars = 8192,
  # Opt-in CUDA Graph capture (Wave 81 proved +7.2% wall / +6.5% server / -10.53 ms P95 / bitwise parity
  # on fixed batch=8 seq=256 for +118 MiB VRAM). Keep default off ('0') for mixed dynamic shapes.
  [switch]$EnableCudaGraph,
  # Run the preflight and print settings without starting the worker or running inference.
  [switch]$ValidateOnly
)

# Text-only EG2 lane: Python TensorRT-RTX wheel in .venv-eg2-gpu. It is separate from the in-app
# onnxruntime-node (CPU) multimodal adapter and from the CPU q8 container on :8094.
# A matching lease from the shared GPU lifecycle owner is required before the worker can start.
# 512 remains the qualified default. Longer profiles change truncation identity and need a separate
# representation ID plus GPU shape/memory qualification before they can be used for indexing.
$ContextTokens = [Math]::Min(8192, $ContextTokens)
if ($MaxPaddedTokens -lt $ContextTokens) {
	throw "REFUSED: MaxPaddedTokens must fit at least one maximum-length input ($ContextTokens)"
}
if ($MaxChars -lt ($ContextTokens * 4)) {
  throw "REFUSED: MaxChars must be at least four times ContextTokens ($($ContextTokens * 4)) so long inputs are not character-capped before tokenization"
}
$EnvironmentPath = '.venv-eg2-gpu\Scripts\python.exe'

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$receiptPath = if ([IO.Path]::IsPathRooted($Receipt)) { $Receipt } else { Join-Path $root $Receipt }

# 1. Receipt integrity
$actualReceiptHash = (Get-FileHash -Algorithm SHA256 -Path $receiptPath).Hash.ToLowerInvariant()
if ($actualReceiptHash -ne $ReceiptSha256) { throw "REFUSED: receipt sha256 mismatch ($actualReceiptHash)" }
# PowerShell names are case-insensitive: do not call this $receipt, which is the [string]$Receipt parameter.
$compileReceipt = Get-Content -Raw -Path $receiptPath | ConvertFrom-Json

# 2. Artifact hashes must match the receipt before anything starts. Paths are relative to the receipt's folder.
$artifactDir = Split-Path -Parent $receiptPath
$artifacts = @($compileReceipt.artifacts | Where-Object { $_ })
if (@($artifacts | Where-Object { $_.path -eq 'model_trt_ctx.onnx' }).Count -ne 1 -or @($artifacts | Where-Object { $_.path -like '*.engine' }).Count -ne 1) {
  throw 'REFUSED: receipt must list exactly one model_trt_ctx.onnx and one .engine artifact'
}
foreach ($a in $artifacts) {
  $full = Join-Path $artifactDir ($a.path -replace '/', '\')
  if (-not (Test-Path $full)) { throw "REFUSED: artifact missing: $($a.path)" }
  $h = (Get-FileHash -Algorithm SHA256 -Path $full).Hash.ToLowerInvariant()
  if ($h -ne $a.sha256) { throw "REFUSED: artifact digest mismatch: $($a.path)" }
}

# 3. Refuse if a worker is already listening
$listener = Get-NetTCPConnection -LocalPort 18094 -State Listen -ErrorAction SilentlyContinue
if ($listener) { throw "REFUSED: :18094 already listening (pid $($listener.OwningProcess)); stop it through the documented procedure first" }

# 4. This lane's own Python environment must carry the TensorRT-RTX wheel
$python = Join-Path $root $EnvironmentPath
if (-not (Test-Path $python)) { throw "REFUSED: missing $EnvironmentPath" }
$wheel = & $python -I -c "import importlib.metadata as m; print(m.version('onnxruntime-ep-nv-tensorrt-rtx-cu13'), m.version('onnxruntime'))"
if ($LASTEXITCODE -ne 0) { throw 'REFUSED: TensorRT-RTX wheel or onnxruntime missing from .venv-eg2-gpu' }
# The server imports `python.atlas_graph_runtime...`, which needs the repo root on the import path.
$env:PYTHONPATH = $root
& $python -c "import python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1"
if ($LASTEXITCODE -ne 0) { throw 'REFUSED: server RPC packet module cannot be imported from .venv-eg2-gpu' }

# 5. Require the existing shared GPU lease; free VRAM alone is not admission.
if ([string]::IsNullOrWhiteSpace($GpuLeaseOwner)) { throw 'REFUSED: EG2_GPU_LEASE_OWNER_REQUIRED' }
$gpuLeasePath = Join-Path $root '.tmp\atlas\gpu-vram-lease.json'
if (-not (Test-Path $gpuLeasePath)) { throw 'REFUSED: EG2_GPU_LEASE_UNAVAILABLE' }
$leaseValidator = @'
import { readFileSync } from 'node:fs';
import { validateGpuLeaseV1 } from './scripts/atlas/lib/eg2-reembed-batch-v1.mjs';
try {
  const lease = JSON.parse(readFileSync(process.argv[1], 'utf8').replace(/^\uFEFF/, ''));
  const result = validateGpuLeaseV1(lease, { expectedOwner: process.argv[2] });
  process.stdout.write(JSON.stringify({ ok: true, lease: result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
  process.exitCode = 2;
}
'@
$leaseValidationJson = & node --input-type=module -e $leaseValidator $gpuLeasePath $GpuLeaseOwner
$leaseValidationExitCode = $LASTEXITCODE
$leaseValidation = $leaseValidationJson | ConvertFrom-Json
if ($leaseValidationExitCode -ne 0 -or -not $leaseValidation.ok) {
  $leaseValidationDiagnostic = if ($leaseValidation.error) { $leaseValidation.error } else { 'VALIDATION_OUTPUT_INVALID' }
  throw "REFUSED: EG2_GPU_LEASE_INVALID $leaseValidationDiagnostic"
}
$leaseSummary = $leaseValidation.lease
$gpuIdentity = (& nvidia-smi --query-gpu=uuid --format=csv,noheader,nounits | Select-Object -First 1).Trim()
if ([string]::IsNullOrWhiteSpace($gpuIdentity) -or $gpuIdentity -ne $leaseSummary.gpuIdentity) {
  throw 'REFUSED: EG2_GPU_IDENTITY_MISMATCH'
}

# 6. GPU memory floor (read-only query; lease is independently required above)
$freeText = (& nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits | Select-Object -First 1)
$freeVramMiB = 0
if (-not [int]::TryParse("$freeText".Trim(), [ref]$freeVramMiB)) { throw 'REFUSED: free GPU memory unreadable' }
if ($freeVramMiB -lt $MinFreeVramMiB) { throw "REFUSED: free GPU memory $freeVramMiB MiB below floor $MinFreeVramMiB MiB" }

# 6. Receipt-matched configuration
$profileDir = Join-Path $root ".tmp\review\$ProfileDirName"

# Do not inherit settings from the multimodal bridge or an earlier shell.
foreach ($name in 'GEMMA2_MULTIMODAL_TRT_RTX_ENABLED', 'GEMMA2_MULTIMODAL_RPC_TOKEN', 'GEMMA2_MULTIMODAL_ONNX_DIR', 'GEMMA2_MULTIMODAL_MODEL_ID', 'GEMMA2_MULTIMODAL_MODEL_REVISION', 'ORT_DISABLE_GRAPH_OPTIMIZATION') {
  Remove-Item "Env:$name" -ErrorAction SilentlyContinue
}

# One session. Adaptive client batches remain within the configured padded-token budget.
$env:GEMMA2_MAX_BATCH = "$BatchSize"
$env:GEMMA2_MAX_PADDED_TOKENS = "$MaxPaddedTokens"
$env:GEMMA2_MAX_CHARS = "$MaxChars"
$env:GEMMA2_REJECT_OVER_CONTEXT = '0'
$env:GEMMA2_ENABLE_CUDA_GRAPH = if ($EnableCudaGraph) { '1' } else { '0' }
$env:ORT_INTRA_THREADS = '4'

$env:HOST = '127.0.0.1'
$env:PORT = '18094'
$env:GEMMA2_ALLOW_LOCAL_SHUTDOWN = '1'
$env:GEMMA2_ONNX_DIR = Join-Path $root 'models\embeddinggemma2\onnx-q8'
$env:GEMMA2_ONNX_FILE = Join-Path $artifactDir 'model_trt_ctx.onnx'
$env:GEMMA2_MODEL_ID = 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx'
$env:GEMMA2_MAX_TOKENS = "$ContextTokens"
$env:ORT_PROVIDER_MODE = 'trt_rtx'
$env:ORT_FALLBACK_TO_CPU = '0'
$env:ORT_WORKERS = '1'
$env:GEMMA2_REPORT_ARTIFACT_HASHES = '1'
$env:ORT_TRT_CACHE_DIR = Join-Path $artifactDir 'trt_cache'
$env:ORT_PROFILE_PREFIX = Join-Path $profileDir 'prof'
$env:ATLAS_GPU_LEASE_PATH = $gpuLeasePath
$env:ATLAS_GPU_LEASE_ID = [string]$leaseSummary.leaseId
$env:ATLAS_GPU_LEASE_GENERATION = [string]$leaseSummary.generation
$env:ATLAS_GPU_IDENTITY = [string]$leaseSummary.gpuIdentity
$env:ATLAS_EG2_WORKER_INSTANCE_ID = [string]$leaseSummary.workerInstanceId

$summary = "receipt_ok artifacts_ok lease_owner=$($leaseSummary.owner) lease_id=$($leaseSummary.leaseId) generation=$($leaseSummary.generation) lease_expires_at=$($leaseSummary.expiresAt) worker_instance=$($leaseSummary.workerInstanceId) gpu_identity=$gpuIdentity wheel_ort=[$wheel] context_tokens=$ContextTokens max_batch=$BatchSize max_padded_tokens=$($env:GEMMA2_MAX_PADDED_TOKENS) cuda_graph=$($env:GEMMA2_ENABLE_CUDA_GRAPH) free_vram_mib=$freeVramMiB floor_mib=$MinFreeVramMiB"
if ($ValidateOnly) {
  Write-Output "VALIDATE_ONLY $summary worker_started=false"
  return
}

New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
Write-Output "LAUNCH $summary profile_prefix=$($env:ORT_PROFILE_PREFIX)"
& $python (Join-Path $root 'scripts\atlas\gemma2-onnx-embed-server-v1.py')
