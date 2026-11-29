# Receipt-matched launcher for the EG2 TensorRT-RTX 1.7 embedding worker on 127.0.0.1:18094.
#
# Does NOT stop an existing worker. Refuses to start if :18094 is already listening, so a
# running worker must be stopped first through the documented shutdown procedure.
# Refuses to start unless the EPContext graph and engine match the sealed compile receipt.
[CmdletBinding()]
param(
  [string]$Receipt = '.tmp/review/eg2-rtx-ep-context-20261127/receipt.json',
  [string]$ReceiptSha256 = 'b77f6ae7fb3471d76d7e422e7d27f6f013ab5c5ca7b6e5591045693de46b15de',
  [string]$ProfileDirName = "eg2-rtx-18094-$(Get-Date -Format 'yyyyMMddTHHmmss')"
)

$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$receiptPath = Join-Path $root $Receipt

# 1. Receipt integrity
$actualReceiptHash = (Get-FileHash -Algorithm SHA256 -Path $receiptPath).Hash.ToLowerInvariant()
if ($actualReceiptHash -ne $ReceiptSha256) { throw "REFUSED: receipt sha256 mismatch ($actualReceiptHash)" }
$receipt = Get-Content -Raw -Path $receiptPath | ConvertFrom-Json

# 2. Artifact hashes must match the receipt before anything starts
foreach ($a in $receipt.artifacts) {
  $full = Join-Path $root ($a.path -replace '/', '\')
  if (-not (Test-Path $full)) { throw "REFUSED: artifact missing: $($a.path)" }
  $h = (Get-FileHash -Algorithm SHA256 -Path $full).Hash.ToLowerInvariant()
  if ($h -ne $a.sha256) { throw "REFUSED: artifact digest mismatch: $($a.path)" }
}

# 3. Refuse if a worker is already listening
$listener = Get-NetTCPConnection -LocalPort 18094 -State Listen -ErrorAction SilentlyContinue
if ($listener) { throw "REFUSED: :18094 already listening (pid $($listener.OwningProcess)); stop it through the documented procedure first" }

# 4. Receipt-matched configuration
$profileDir = Join-Path $root ".tmp\review\$ProfileDirName"
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null

$env:HOST = '127.0.0.1'
$env:PORT = '18094'
$env:GEMMA2_ONNX_DIR = Join-Path $root 'models\embeddinggemma2\onnx-q8'
$env:GEMMA2_ONNX_FILE = Join-Path $root '.tmp\review\eg2-rtx-ep-context-20261127\model_trt_ctx.onnx'
$env:GEMMA2_MODEL_ID = 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx'
$env:GEMMA2_MAX_TOKENS = '1024'
$env:ORT_PROVIDER_MODE = 'trt_rtx'
$env:ORT_FALLBACK_TO_CPU = '0'
$env:ORT_WORKERS = '1'
$env:GEMMA2_REPORT_ARTIFACT_HASHES = '1'
$env:ORT_TRT_CACHE_DIR = Join-Path $root '.tmp\review\eg2-rtx-ep-context-20261127\trt_cache'
$env:ORT_PROFILE_PREFIX = Join-Path $profileDir 'prof'

Write-Output "LAUNCH receipt_ok artifacts_ok profile_prefix=$($env:ORT_PROFILE_PREFIX)"
& (Join-Path $root '.venv-eg2-gpu\Scripts\python.exe') (Join-Path $root 'scripts\atlas\gemma2-onnx-embed-server-v1.py')
