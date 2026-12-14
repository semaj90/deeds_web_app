[CmdletBinding()]
param(
  [string]$BundlePath = '.tmp/atlas/colab-g4-bundle-v2',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$tempAtlasRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot '.tmp/atlas'))
$bundleRoot = if ([System.IO.Path]::IsPathRooted($BundlePath)) {
  [System.IO.Path]::GetFullPath($BundlePath)
} else {
  [System.IO.Path]::GetFullPath((Join-Path $repoRoot $BundlePath))
}
$zipPath = "$bundleRoot.zip"
$pathPrefix = $tempAtlasRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
if (-not $bundleRoot.StartsWith($pathPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'BUNDLE_PATH_MUST_BE_UNDER_REPOSITORY_TMP_ATLAS'
}
if (Test-Path -LiteralPath $bundleRoot) { throw "BUNDLE_DESTINATION_ALREADY_EXISTS:$bundleRoot" }
if (Test-Path -LiteralPath $zipPath) { throw "BUNDLE_ARCHIVE_ALREADY_EXISTS:$zipPath" }

$scriptFiles = @(
  'plan-okf-chunks-v1.mjs',
  'search-okf-chunk-plan-v1.mjs',
  'validate-okf-chunk-plan-v1.mjs',
  'audit-okf-html-obo-source-lineage-v1.py',
  'build-okf-masked-span-dataset-v1.py',
  'audit-okf-masked-span-dataset-v1.py',
  'evaluate-okf-masked-span-baseline-v1.py',
  'build-openspec-okf-evidence-proposals-v1.mjs',
  'run-openspec-okf-proposal-batches-v2.mjs',
  'audit-openspec-okf-proposal-batches-v2.mjs',
  'task-okf-recommendations-v1.mjs',
  'build-openspec-okf-evidence-proposals-v1.test.mjs',
  'okf-chunk-plan-v1.test.mjs',
  'plan-okf-directory-index-v1.mjs',
  'plan-okf-agentic-context-v1.mjs',
  'test-okf-agentic-fabric-e2e-v1.mjs',
  'build-openspec-dag-kag-ace-packets-v1.mts',
  'build-candidate-feature-matrix-v1.mjs',
  'build-directory-feature-matrix-v1.mjs',
  'build-feature-matrix-5-arrow-v1.py',
  'phase-16-train-som-20x20.mjs',
  'validate-som-20x20-topology.mjs',
  'compute-som-tricubic-adjacency.mjs',
  'run-som-on-chunks.mjs',
  'prioritize-eg2-unknowns-by-pagerank-v1.mjs',
  'generate-qlora-data.mjs',
  'openspec-task-domain-fanout-v1.py',
  'openspec-task-rank-fuse-v1.py',
  'train-eg2-obo-topology-matrix-v1.py',
  'train-xgboost-classifier.py',
  'prove-rtx-mlp-kmeans-umap-domain-dspy-v1.py',
  'export-openspec-batch-and-rlm-prompts-v1.py',
  'population-runner.mjs',
  'build-colab-g4-bundle-v2.ps1'
)
$pythonDirs = @('atlas_compute', 'atlas_graph_runtime', 'parent_atlas_learning', 'atlas_okf_learning_colab', 'parent_atlas_ontology')
$pythonFiles = @(
  'atlas_okf_docs_pipeline.py',
  'atlas_okf_topic_extractor.py',
  'atlas_symbol_nb_lane_v1.py',
  'train_domain_classifier.py',
  'atlas_oak_gepa_alignment_v1.py',
  'atlas_doc_manifest.py',
  'atlas_doc14_span_integrity_v1.py',
  'atlas_external_docs.py',
  'atlas_external_doc_hypergraph.py',
  'train_latent_autoencoder.py'
)
$weightExtensions = @('.safetensors', '.gguf', '.onnx', '.pt', '.pth', '.bin', '.engine', '.plan', '.ckpt', '.pb', '.tflite')
$excludedDirectories = @('.git', '.tmp', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'node_modules', '.venv', 'venv', 'target', 'build', 'dist')
$specs = [System.Collections.Generic.List[object]]::new()
$excluded = [System.Collections.Generic.List[object]]::new()

function Add-SourceFile([string]$sourceRelative, [string]$bundleRelative, [string]$category) {
  $source = Join-Path $repoRoot $sourceRelative
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "CURATED_SOURCE_MISSING:$sourceRelative" }
  $item = Get-Item -LiteralPath $source -Force
  if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    $excluded.Add([pscustomobject]@{ source = $sourceRelative; reason = 'SYMLINK_OR_REPARSE_POINT' })
    return
  }
  if ($weightExtensions -contains $item.Extension.ToLowerInvariant()) {
    $excluded.Add([pscustomobject]@{ source = $sourceRelative; reason = 'MODEL_OR_ENGINE_WEIGHT' })
    return
  }
  $specs.Add([pscustomobject]@{
    source = $source
    sourceRelative = $sourceRelative.Replace('\', '/')
    bundleRelative = $bundleRelative.Replace('\', '/')
    category = $category
  })
}

function Add-SourceTree([string]$sourceRelative, [string]$bundleRelative, [string]$category, [string[]]$includeExtensions = @()) {
  $sourceRoot = Join-Path $repoRoot $sourceRelative
  if (-not (Test-Path -LiteralPath $sourceRoot -PathType Container)) { throw "CURATED_SOURCE_DIRECTORY_MISSING:$sourceRelative" }
  $stack = [System.Collections.Generic.Stack[string]]::new()
  $stack.Push((Resolve-Path -LiteralPath $sourceRoot).Path)
  while ($stack.Count -gt 0) {
    $directory = $stack.Pop()
    foreach ($entry in [System.IO.Directory]::EnumerateFileSystemEntries($directory)) {
      $attributes = [System.IO.File]::GetAttributes($entry)
      $name = [System.IO.Path]::GetFileName($entry)
      if (($attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        $excluded.Add([pscustomobject]@{ source = $entry.Substring($repoRoot.Length).TrimStart('\', '/').Replace('\', '/'); reason = 'SYMLINK_OR_REPARSE_POINT' })
        continue
      }
      if (($attributes -band [System.IO.FileAttributes]::Directory) -ne 0) {
        if ($excludedDirectories -contains $name) {
          $excluded.Add([pscustomobject]@{ source = $entry.Substring($repoRoot.Length).TrimStart('\', '/').Replace('\', '/'); reason = 'CACHE_OR_BUILD_DIRECTORY' })
          continue
        }
        $stack.Push($entry)
        continue
      }

      $extension = [System.IO.Path]::GetExtension($entry).ToLowerInvariant()
      if ($weightExtensions -contains $extension) {
        $excluded.Add([pscustomobject]@{ source = $entry.Substring($repoRoot.Length).TrimStart('\', '/').Replace('\', '/'); reason = 'MODEL_OR_ENGINE_WEIGHT' })
        continue
      }
      if ($includeExtensions.Count -gt 0 -and $includeExtensions -notcontains $extension) {
        $excluded.Add([pscustomobject]@{ source = $entry.Substring($repoRoot.Length).TrimStart('\', '/').Replace('\', '/'); reason = 'OUT_OF_SCOPE_FILE_TYPE' })
        continue
      }
      $sourceRootPrefix = $sourceRoot.TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
      $sourceSubpath = $entry.Substring($sourceRootPrefix.Length)
      $destination = Join-Path $bundleRelative $sourceSubpath
      $sourceRepoPath = $entry.Substring($repoRoot.Length).TrimStart('\', '/').Replace('\', '/')
      $specs.Add([pscustomobject]@{
        source = $entry
        sourceRelative = $sourceRepoPath
        bundleRelative = $destination.Replace('\', '/')
        category = $category
      })
    }
  }
}

# Corpus and executable helpers are intentionally disjoint in the output tree.
Add-SourceTree '.okf' 'corpus/.okf' 'CORPUS_OKF'
foreach ($name in $scriptFiles) { Add-SourceFile "scripts/atlas/$name" "code/scripts/atlas/$name" 'CODE_ATLAS_SCRIPT' }
Add-SourceTree 'scripts/atlas/taxonomy' 'code/scripts/atlas/taxonomy' 'CODE_TAXONOMY'
foreach ($directory in $pythonDirs) { Add-SourceTree "python/$directory" "code/python/$directory" 'CODE_PYTHON_PACKAGE' }
foreach ($name in $pythonFiles) { Add-SourceFile "python/$name" "code/python/$name" 'CODE_PYTHON_MODULE' }
Add-SourceTree 'colab_atlas_gpu_analysis' 'code/colab_atlas_gpu_analysis' 'CODE_COLAB_NOTEBOOKS'
Add-SourceTree 'turbovec' 'code/turbovec' 'CODE_TURBOVEC_SOURCE'

$duplicateDestinations = @($specs | Group-Object bundleRelative | Where-Object Count -gt 1)
if ($duplicateDestinations.Count -gt 0) {
  throw "DUPLICATE_BUNDLE_PATHS:$($duplicateDestinations.Name -join ',')"
}

$secretNamePattern = '(?i)PASSWORD|SECRET|TOKEN|API_?KEY|PRIVATE|CREDENTIAL|DATABASE_URL'
$localSecretValues = [System.Collections.Generic.List[string]]::new()
foreach ($envPath in @('.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local', 'sveltekit-frontend/.env.ldr.local')) {
  $fullEnvPath = Join-Path $repoRoot $envPath
  if (-not (Test-Path -LiteralPath $fullEnvPath -PathType Leaf)) { continue }
  foreach ($line in [System.IO.File]::ReadAllLines($fullEnvPath)) {
    if ($line -match '^\s*(?:export\s+)?(?<name>[A-Z0-9_]+)\s*=\s*(?<value>.+?)\s*$') {
      $name = $Matches.name
      $value = $Matches.value.Trim().Trim('"', "'")
      if ($name -match $secretNamePattern -and $value.Length -ge 12) { $localSecretValues.Add($value) }
    }
  }
}
$credentialPattern = [System.Text.RegularExpressions.Regex]::new('-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+|DSA\s+)?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{24,}|\bhf_[A-Za-z0-9]{30,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|postgres(?:ql)?://[^\s:/@]+:[^\s/@]+@', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
$blockedSecrets = [System.Collections.Generic.List[object]]::new()
$totalBytes = [long]0
$sourceHashes = [System.Collections.Generic.List[object]]::new()
foreach ($spec in ($specs | Sort-Object bundleRelative)) {
  $bytes = [System.IO.File]::ReadAllBytes($spec.source)
  $totalBytes += $bytes.LongLength
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  $envNameHit = $null
  foreach ($secretValue in $localSecretValues) {
    if ($text.IndexOf($secretValue, [System.StringComparison]::Ordinal) -ge 0) { $envNameHit = 'LOCAL_ENV_VALUE'; break }
  }
  if ($envNameHit -or $credentialPattern.IsMatch($text)) {
    $blockedSecrets.Add([pscustomobject]@{ path = $spec.sourceRelative; reason = if ($envNameHit) { $envNameHit } else { 'CREDENTIAL_PATTERN' } })
    continue
  }
  $sourceHashes.Add([pscustomobject]@{
    source = $spec.source
    sourceRelative = $spec.sourceRelative
    bundleRelative = $spec.bundleRelative
    category = $spec.category
    bytes = $bytes.LongLength
    sha256 = (Get-FileHash -LiteralPath $spec.source -Algorithm SHA256).Hash.ToLowerInvariant()
  })
}
$includedBytes = [long](($sourceHashes | Measure-Object -Property bytes -Sum).Sum)

$categoryCounts = @{}
foreach ($group in ($sourceHashes | Group-Object category)) { $categoryCounts[$group.Name] = $group.Count }
if ($DryRun) {
  [pscustomobject]@{
    schema = 'atlas.colab-g4-staging-bundle.v2'
    status = 'DRY_RUN_READY'
    destination = $bundleRoot
    zipPath = $zipPath
    files = $sourceHashes.Count
    sourceBytes = $includedBytes
    atlasScripts = @($sourceHashes | Where-Object { $_.bundleRelative -like 'code/scripts/atlas/*' } | ForEach-Object { $_.bundleRelative })
    categoryCounts = $categoryCounts
    excludedCount = $excluded.Count
    quarantinedFiles = @($blockedSecrets | ForEach-Object { $_.path })
    localEnvSecretValuesChecked = $localSecretValues.Count
    secretHits = $blockedSecrets.Count
    uploadsPerformed = $false
    gpuExecuted = $false
  } | ConvertTo-Json -Depth 6
  exit 0
}

New-Item -ItemType Directory -Path $bundleRoot -Force | Out-Null
foreach ($asset in $sourceHashes) {
  $destinationPath = Join-Path $bundleRoot $asset.bundleRelative
  New-Item -ItemType Directory -Path (Split-Path -Parent $destinationPath) -Force | Out-Null
  Copy-Item -LiteralPath $asset.source -Destination $destinationPath
  $destinationHash = (Get-FileHash -LiteralPath $destinationPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($destinationHash -ne $asset.sha256) { throw "COPY_SHA256_MISMATCH:$($asset.bundleRelative)" }
}

$readme = @'
# Parent Atlas Colab staging bundle v2

This is a local transfer package. It has not been uploaded or executed.

- `corpus/.okf/` contains the `.okf` corpus, schemas, manifests, pipelines, and ontologies.
- `code/` contains selected Atlas helpers, Python owners, Colab notebooks, and TurboVec source.
- The chunk-plan validator, HTML/OBO lineage audit, and masked-span dataset auditor provide local read-only source-byte checks; generated records stay proposal-only.
- Model weights, compiled engines, caches, and build outputs are excluded.
- Files containing credential-shaped values are quarantined and listed in the manifest; they are not copied.
- The manifest binds every copied asset to its source path, byte length, and SHA-256.
- All generated outputs remain proposal-only. PostgreSQL 18 remains canonical; Colab, Qdrant, and GPU outputs are derived.

EmbeddingGemma 2 is the embedding model. This bundle does not copy or load chat-model weights into llama-server, vLLM, or TensorRT-LLM.
'@
[System.IO.File]::WriteAllText((Join-Path $bundleRoot 'README.md'), $readme, [System.Text.UTF8Encoding]::new($false))
$readmeHash = (Get-FileHash -LiteralPath (Join-Path $bundleRoot 'README.md') -Algorithm SHA256).Hash.ToLowerInvariant()
$readmeBytes = (Get-Item -LiteralPath (Join-Path $bundleRoot 'README.md')).Length
$manifest = [ordered]@{
  schema = 'atlas.colab-g4-staging-bundle.v2'
  createdAt = [DateTime]::UtcNow.ToString('o')
  status = 'LOCAL_STAGED_NOT_UPLOADED'
  gitHead = (git -C $repoRoot rev-parse HEAD).Trim()
  authority = 'PROPOSAL_ONLY'
  canonicalAuthority = $false
  dispatchAuthorized = $false
  uploadsPerformed = $false
  gpuExecuted = $false
  canonicalWrites = @{ postgresql18 = 0; qdrant = 0; neo4j = 0; valkey = 0 }
  workspaceAdmissionBound = $false
  modelWeightsIncluded = $false
  modelWeightsLoaded = $false
  secretScreen = @{ localEnvSecretValuesChecked = $localSecretValues.Count; credentialPatternHits = $blockedSecrets.Count; quarantinedFiles = @($blockedSecrets) }
  excludedCount = ($excluded.Count + $blockedSecrets.Count)
  categoryCounts = $categoryCounts
  files = @($sourceHashes | ForEach-Object {
    [ordered]@{ path = $_.bundleRelative; sourcePath = $_.sourceRelative; category = $_.category; bytes = $_.bytes; sha256 = $_.sha256 }
  }) + @([ordered]@{ path = 'README.md'; sourcePath = $null; category = 'BUNDLE_README'; bytes = $readmeBytes; sha256 = $readmeHash })
}
$manifestPath = Join-Path $bundleRoot 'bundle-manifest.json'
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 12), [System.Text.UTF8Encoding]::new($false))

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($bundleRoot, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

$zipReadback = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $entriesByName = @{}
  foreach ($entry in $zipReadback.Entries) { $entriesByName[$entry.FullName.Replace('\', '/')] = $entry }
  foreach ($asset in @($manifest.files)) {
    if (-not $entriesByName.ContainsKey($asset.path)) { throw "ZIP_ENTRY_MISSING:$($asset.path)" }
    $stream = $entriesByName[$asset.path].Open()
    try {
      $sha = [System.Security.Cryptography.SHA256]::Create()
      try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
      finally { $sha.Dispose() }
    } finally { $stream.Dispose() }
    if ($digest -ne $asset.sha256) { throw "ZIP_SHA256_MISMATCH:$($asset.path)" }
  }
  if ($entriesByName.Count -ne ($manifest.files.Count + 1)) { throw 'ZIP_ENTRY_COUNT_MISMATCH' }
  $manifestEntry = $entriesByName['bundle-manifest.json']
  if (-not $manifestEntry) { throw 'ZIP_MANIFEST_MISSING' }
} finally {
  $zipReadback.Dispose()
}

[pscustomobject]@{
  schema = $manifest.schema
  status = 'LOCAL_STAGED_AND_READBACK_VERIFIED'
  bundleRoot = $bundleRoot
  zipPath = $zipPath
  bundleManifest = $manifestPath
  files = $manifest.files.Count
  sourceBytes = $includedBytes
  categoryCounts = $categoryCounts
  excludedCount = ($excluded.Count + $blockedSecrets.Count)
  quarantinedFiles = @($blockedSecrets | ForEach-Object { $_.path })
  zipSha256 = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  secretHits = $blockedSecrets.Count
  uploadsPerformed = $false
  gpuExecuted = $false
} | ConvertTo-Json -Depth 8
