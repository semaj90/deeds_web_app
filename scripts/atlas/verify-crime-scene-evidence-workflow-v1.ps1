param(
  [string]$Pg18ReceiptSha256 = 'bbf1ac0c18776e5d8929c8a9c533faf035a40359d10ca436fa06b69e0c7aece3'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$SvelteRoot = Join-Path $RepoRoot 'sveltekit-frontend'
$SummaryPath = Join-Path $RepoRoot '.tmp\review\crime-scene-pg18-evidence-summary-v1.json'

function Invoke-CheckedStage([string]$Name, [scriptblock]$Command) {
  Write-Host "== $Name =="
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

Push-Location $RepoRoot
try {
  Invoke-CheckedStage 'PG18 catalog evidence summary (read-only receipt)' {
    node scripts/atlas/summarize-crime-scene-pg18-evidence-v1.mjs `
      --pg18-receipt-sha256 $Pg18ReceiptSha256 `
      --output .tmp/review/crime-scene-pg18-evidence-summary-v1.json | Out-Null
  }
  $Summary = Get-Content -Raw -LiteralPath $SummaryPath | ConvertFrom-Json
  if ($Summary.summary.missingTables.Count -ne 0 -or $Summary.inputs.writesPerformed -ne $false) {
    throw 'PG18 summary failed the no-missing-table/read-only assertion.'
  }
  Write-Host "PG18 summary: $($Summary.summary.mappedTasks) task IDs, $($Summary.summary.mappedTables) tables, catalog-only."

  Push-Location (Join-Path $RepoRoot 'legal')
  try {
    Invoke-CheckedStage 'crime-scene OpenSpec strict validation' {
      openspec validate crime-scene-reconstruction --strict
    }
  } finally { Pop-Location }

  Push-Location $SvelteRoot
  try {
    Invoke-CheckedStage 'focused receipt and evidence handoff tests' {
      npx vitest run `
        'src/routes/(app)/demos/agentic-errors/openspec-completions/openspec-completions.spec.ts' `
        src/lib/server/atlas/openspec-board/receipt-store.spec.ts `
        src/lib/reconstruction/set-the-scene-workflow-v1.spec.ts
    }
    Invoke-CheckedStage 'svelte-check-native' {
      npx svelte-check-native --workspace .
    }
  } finally { Pop-Location }

  Invoke-CheckedStage 'GAN advisory audit (must remain read-only)' {
    $HookJson = node scripts/atlas/gan-validation-hook.mjs | Out-String
    $Hook = $HookJson | ConvertFrom-Json
    if ($Hook.advisoryOnly -ne $true -or $Hook.canonicalAuthority -ne $false -or $Hook.writesPerformed -ne $false) {
      throw 'GAN hook authority/write contract changed.'
    }
    Write-Host "GAN status: $($Hook.status); unsupported checked rows: $($Hook.violations[0].count)."
  }

  Write-Host "Evidence summary: $SummaryPath"
  Write-Host 'No task checkbox, case record, PostgreSQL row, migration, commit, or push was changed by this verifier.'
} finally {
  Pop-Location
}
