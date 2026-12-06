#!/usr/bin/env node
/**
 * Parent Atlas — Gap-Aware Adaptive Feature Intelligence (v1, PROPOSAL_ONLY)
 *
 * Implements P0–P7 read-only:
 *   P0: 4-owner vocabulary separation (12-key classifier, 17-group .okf taxonomy, 189 feature defs, 24 keyword entries)
 *   P1: Typed Gap Ledger (multi-gap per candidate, nullable scores, availability masks, blocking conditions)
 *   P2: Adaptive Gap Priority: P(g) = 100 * (0.35*U + 0.25*D + 0.20*E + 0.20*R), authorization outside score
 *   P3/P4: Incorporates live EG2 delta dispositions & PG18 feature_registry uuid-schema findings
 *   P7: AI Chat Image Upload -> Evidence Board vertical slice with real owner readback & readiness scores
 */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

import {
  classifyAdaptiveIntentV1,
  computeAdaptiveLaneWeightsV1,
} from './adaptive-intent-retrieval-controller-v1.mts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (buf: Buffer | string) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;

export type GapCategoryV1 =
  | 'SOURCE_FRESHNESS'
  | 'CANONICAL_IDENTITY'
  | 'FEATURE_IDENTITY'
  | 'MISSING_REPRESENTATION'
  | 'GRAPH_MEMBERSHIP'
  | 'RUNTIME_AVAILABILITY'
  | 'VALIDATION_EVIDENCE'
  | 'GOVERNANCE_ADMISSION';

export interface TypedGapRecordV1 {
  readonly gapId: string;
  readonly candidateKey: string;
  readonly category: GapCategoryV1;
  readonly blockingCondition: string;
  readonly resolutionOwner: string;
  readonly recommendedAction: string;
  readonly sourceEvidenceRefs: readonly string[];
  readonly metrics: {
    readonly intentRelevanceU: number;
    readonly dependencyImportanceD: number;
    readonly evidenceStrengthE: number;
    readonly readinessImprovementR: number;
  };
  readonly availabilityMask: Record<string, 0 | 1>;
  readonly priorityScore: number;
  readonly dispatchAuthorized: false;
}

export function computeGapPriorityV1(m: TypedGapRecordV1['metrics']): number {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const raw = 100 * (0.35 * clamp(m.intentRelevanceU) + 0.25 * clamp(m.dependencyImportanceD) + 0.20 * clamp(m.evidenceStrengthE) + 0.20 * clamp(m.readinessImprovementR));
  return Number(raw.toFixed(2));
}

export function buildTypedGapRecordV1(input: Omit<TypedGapRecordV1, 'priorityScore' | 'dispatchAuthorized'>): TypedGapRecordV1 {
  return {
    ...input,
    priorityScore: computeGapPriorityV1(input.metrics),
    dispatchAuthorized: false,
  };
}

async function fileDigestOrNull(relPath: string): Promise<{ exists: boolean; sha256: string | null; bytes: number }> {
  try {
    const bytes = await readFile(path.join(ROOT, relPath));
    return { exists: true, sha256: sha256(bytes), bytes: bytes.length };
  } catch {
    return { exists: false, sha256: null, bytes: 0 };
  }
}

async function main() {
  const startedAt = Date.now();
  const [sharedRaw, taxYaml, featureRegRaw, kwYaml, eg2BridgeRaw] = await Promise.all([
    readFile(path.join(ROOT, 'sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json'), 'utf8'),
    readFile(path.join(ROOT, '.okf/domains/atlas-domain-taxonomy.yaml'), 'utf8'),
    readFile(path.join(ROOT, 'feature-registry.json'), 'utf8'),
    readFile(path.join(ROOT, '.okf/corpora/keyword-corpus.yaml'), 'utf8'),
    readFile(path.join(ROOT, '.tmp/atlas/ast-to-eg2-chunk-bridge-proof-v1.json'), 'utf8').catch(() => '{}'),
  ]);

  const sharedRegistry = JSON.parse(sharedRaw) as Array<{ key: string }>;
  const domainTaxonomy = (parseYaml(taxYaml) as { groups?: Array<{ group_id: string }> }) ?? { groups: [] };
  const featureRegistry = JSON.parse(featureRegRaw) as { features?: Array<{ name: string; description?: string }> };
  const keywordCorpus = (parseYaml(kwYaml) as { entries?: Array<{ id: string }> }) ?? { entries: [] };
  const eg2Bridge = JSON.parse(eg2BridgeRaw || '{}');

  // P0: Separate Vocabularies
  const vocabularies = {
    classifier12: {
      owner: 'sveltekit-frontend/src/lib/server/labels/feature-label-registry.shared.json',
      count: sharedRegistry.length,
      keys: sharedRegistry.map((r) => r.key),
    },
    domainTaxonomy17: {
      owner: '.okf/domains/atlas-domain-taxonomy.yaml',
      count: (domainTaxonomy.groups ?? []).length,
      keys: (domainTaxonomy.groups ?? []).map((g) => g.group_id),
      note: 'No separate 21-key product taxonomy file exists in the repository; 17 groups are registered in atlas-domain-taxonomy.yaml.',
    },
    featureDefinitions189: {
      owner: 'feature-registry.json',
      count: (featureRegistry.features ?? []).length,
      canonicalAuthority: false,
    },
    okfKeywords24: {
      owner: '.okf/corpora/keyword-corpus.yaml',
      count: (keywordCorpus.entries ?? []).length,
    },
  };

  // P7: AI Chat Image Upload -> Evidence Board Vertical Slice
  const p7OwnerPaths = [
    'sveltekit-frontend/src/lib/server/evidence/evidence-upload-identity.ts',
    'sveltekit-frontend/src/lib/server/evidence/evidence-upload-followup-v1.ts',
    'sveltekit-frontend/src/lib/server/evidence/evidence-upload-e2e-safety-v1.ts',
    'sveltekit-frontend/src/routes/(app)/evidence-board/+page.server.ts',
    'sveltekit-frontend/src/routes/api/evidence/upload/evidence-upload.route.spec.ts',
    'sveltekit-frontend/src/routes/(app)/evidence/evidence-upload.action.spec.ts',
  ];
  const p7OwnerChecks = await Promise.all(p7OwnerPaths.map(async (p) => ({ path: p, ...(await fileDigestOrNull(p)) })));
  const implFilesPresent = p7OwnerChecks.filter((c) => !c.path.endsWith('.spec.ts') && c.exists).length;
  const implFilesTotal = p7OwnerChecks.filter((c) => !c.path.endsWith('.spec.ts')).length;
  const specFilesPresent = p7OwnerChecks.filter((c) => c.path.endsWith('.spec.ts') && c.exists).length;
  const specFilesTotal = p7OwnerChecks.filter((c) => c.path.endsWith('.spec.ts')).length;

  const p7Intent = classifyAdaptiveIntentV1('Connect AI chat image upload to evidence board with canonical asset readback');
  const p7Weights = computeAdaptiveLaneWeightsV1({ intentClass: p7Intent.intentClass });

  // P1 + P2: Typed Gap Ledger across P3, P4, and P7
  const gaps: TypedGapRecordV1[] = [
    buildTypedGapRecordV1({
      gapId: 'GAP-P7-IMAGE-ASSET-BOARD-BINDING',
      candidateKey: 'ai-chat-image-upload-to-evidence-board',
      category: 'CANONICAL_IDENTITY',
      blockingCondition: 'Asset-to-board evidence node binding lacks live end-to-end readback receipt.',
      resolutionOwner: 'sveltekit-frontend/src/lib/server/evidence/evidence-upload-identity.ts',
      recommendedAction: 'Verify canonical image asset SHA-256 readback and evidence_board node association.',
      sourceEvidenceRefs: p7OwnerChecks.filter((c) => c.exists).map((c) => `${c.path}#${c.sha256}`),
      metrics: { intentRelevanceU: 0.95, dependencyImportanceD: 0.90, evidenceStrengthE: 0.80, readinessImprovementR: 0.75 },
      availabilityMask: { ast: 1, eg2: 0, pg18: 1, spec: 1 },
    }),
    buildTypedGapRecordV1({
      gapId: 'GAP-P3-EG2-MISSING-27-PATHS',
      candidateKey: 'codebase_chunk_eg2_embeddings',
      category: 'MISSING_REPRESENTATION',
      blockingCondition: '27 code paths have current PG18 chunk hashes but 0 matching content_hash rows in codebase_chunk_eg2_embeddings.',
      resolutionOwner: 'scripts/atlas/prove-ast-to-eg2-chunk-bridge-v1.mjs',
      recommendedAction: 'Run admitted EG2 backfill on the 27 MISSING_EG2_REPRESENTATION paths before 145D scoring.',
      sourceEvidenceRefs: ['.tmp/atlas/ast-to-eg2-chunk-bridge-proof-v1.json'],
      metrics: { intentRelevanceU: 0.88, dependencyImportanceD: 0.92, evidenceStrengthE: 0.95, readinessImprovementR: 0.85 },
      availabilityMask: { ast: 1, eg2: 0, pg18: 1, spec: 1 },
    }),
    buildTypedGapRecordV1({
      gapId: 'GAP-P4-PG18-FEATURE-REGISTRY-EMPTY',
      candidateKey: 'public.feature_registry',
      category: 'FEATURE_IDENTITY',
      blockingCondition: 'PG18 public.feature_registry has 0 rows and uses uuid PK (id uuid, feature_key text UNIQUE), incompatible with BIGINT DDL proposals.',
      resolutionOwner: 'openspec/changes/feature-label-semantic-derivation/tasks.md',
      recommendedAction: 'Reconcile Drizzle uuid schema + human-reviewed feature crosswalk before inserting any canonical rows.',
      sourceEvidenceRefs: ['sveltekit-frontend/src/lib/server/db/schema/feature-registry.ts'],
      metrics: { intentRelevanceU: 0.82, dependencyImportanceD: 0.88, evidenceStrengthE: 0.90, readinessImprovementR: 0.70 },
      availabilityMask: { ast: 1, eg2: 0, pg18: 1, spec: 1 },
    }),
    buildTypedGapRecordV1({
      gapId: 'GAP-P3-STALE-40-CHUNKS',
      candidateKey: 'codebase_chunk_index',
      category: 'SOURCE_FRESHNESS',
      blockingCondition: '40 module paths have drifted file_content_hash vs local workspace bytes (3,029 stale-hash line overlaps).',
      resolutionOwner: 'scripts/atlas/prove-ast-to-eg2-chunk-bridge-v1.mjs',
      recommendedAction: 'Run targeted delta chunk re-index on the 40 SOURCE_CONTENT_CHANGED paths.',
      sourceEvidenceRefs: ['.tmp/atlas/ast-to-eg2-chunk-bridge-proof-v1.json'],
      metrics: { intentRelevanceU: 0.78, dependencyImportanceD: 0.80, evidenceStrengthE: 0.92, readinessImprovementR: 0.72 },
      availabilityMask: { ast: 1, eg2: 0, pg18: 1, spec: 1 },
    }),
  ].sort((a, b) => b.priorityScore - a.priorityScore || a.gapId.localeCompare(b.gapId));

  const report = {
    schema: 'atlas.gap-aware-feature-intelligence.v1',
    generatedAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    elapsedMs: Date.now() - startedAt,
    vocabularies,
    pg18FeatureRegistryAudit: {
      table: 'public.feature_registry',
      primaryKeyType: 'uuid',
      uniqueKey: 'feature_key (text)',
      liveRowCount: 0,
      note: 'Uploaded BIGINT DDL is incompatible with live uuid PK and must not be executed.',
    },
    eg2DeltaSummary: eg2Bridge.pathDispositions ?? null,
    p7VerticalSlice: {
      capability: 'AI chat image upload to evidence board',
      intent: p7Intent.intentClass,
      laneWeights: p7Weights,
      openSpecTaskIds: [
        'courtroom-upload-story-pipeline:FAIL-03',
        'courtroom-upload-story-pipeline:FAIL-05',
        'courtroom-upload-story-pipeline:FAIL-07',
        'crime-scene-reconstruction:VR-11',
        'crime-scene-reconstruction:AUD-06',
      ],
      ownerChecks: p7OwnerChecks,
      implementationReadinessPct: Number(((implFilesPresent / implFilesTotal) * 100).toFixed(1)),
      validationReadinessPct: Number(((specFilesPresent / specFilesTotal) * 100).toFixed(1)),
      canonicalFeatureId: null,
      featureLabelProposal: null,
      dispatchAuthorized: false,
    },
    rankedGaps: gaps,
    firstBlockingInvariant: gaps[0],
  };

  const outPath = path.join(ROOT, '.tmp/atlas/gap-aware-feature-intelligence-v1.json');
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    schema: report.schema,
    outPath: '.tmp/atlas/gap-aware-feature-intelligence-v1.json',
    elapsedMs: report.elapsedMs,
    vocabularies: {
      classifier12: vocabularies.classifier12.count,
      domainTaxonomy17: vocabularies.domainTaxonomy17.count,
      featureDefinitions189: vocabularies.featureDefinitions189.count,
      okfKeywords24: vocabularies.okfKeywords24.count,
    },
    p7VerticalSlice: {
      implementationReadinessPct: report.p7VerticalSlice.implementationReadinessPct,
      validationReadinessPct: report.p7VerticalSlice.validationReadinessPct,
      openSpecTaskIds: report.p7VerticalSlice.openSpecTaskIds,
    },
    rankedGaps: gaps.map((g) => ({ gapId: g.gapId, category: g.category, priorityScore: g.priorityScore, dispatchAuthorized: g.dispatchAuthorized })),
    firstBlockingInvariant: gaps[0].gapId,
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
