/**
 * ML shadow bridge for the canonical domain taxonomy.
 *
 * Deterministic taxonomy output remains the only accepted DomainClassification. EG2 classifier
 * predictions are available through classifyDomainTaxonomyShadowV1 as separate, revision-bound
 * proposals. No calibrated classifier promotion contract currently exists in this repository.
 */

import {
  classifyDomainTaxonomy,
  normalizeDomainLabel,
  type DomainClassification,
  type DomainTaxonomyInput,
} from './domain-taxonomy.js';
import type { AnalysisPassResult } from '../analysis/nlp-feature-compiler.js';

const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/i;
const SHA256_HEX = /^[a-f0-9]{64}$/i;

export interface DomainClassifierShadowProposalV1 {
  schema: 'atlas.domain-classifier-shadow-proposal.v1';
  status: 'SHADOW_PROPOSAL' | 'UNKNOWN' | 'UNAVAILABLE';
  canonicalAuthority: false;
  writesPerformed: false;
  acceptedLabel: null;
  reason: string | null;
  proposedLabel: string | null;
  naiveBayesLabel: string | null;
  logisticRegressionLabel: string | null;
  naiveBayesProbability: number | null;
  logisticRegressionProbability: number | null;
  sourceRef: string | null;
  sourceRevision: string | null;
  workspaceRevision: string | null;
  inputHash: string | null;
  encoderProfile: string | null;
  modelRevision: string | null;
}

export interface DomainTaxonomyShadowResultV1 {
  classification: DomainClassification;
  classifier: DomainClassifierShadowProposalV1;
}

function readCanonicalShadowLabel(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  // The EG2 checkpoint may use legacy class names. Only surface proposals in the detector's
  // canonical vocabulary; unknown classes such as "gpu", "test", or "documentation" abstain.
  return normalizeDomainLabel(value).canonical;
}

function readShadowText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readProbability(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

/**
 * Normalize the EG2 sidecar's uncalibrated classifier output without turning a proposal into a
 * DomainClassification label. The exact source binding and workspace revision are supplied by
 * the caller after resolving the existing admission owner.
 */
export function parseDomainClassifierShadowProposalV1(
  pass: AnalysisPassResult | undefined,
  binding: { sourceRef: string; sourceRevision: string; workspaceRevision: string },
): DomainClassifierShadowProposalV1 {
  const unavailable = (reason: string): DomainClassifierShadowProposalV1 => ({
    schema: 'atlas.domain-classifier-shadow-proposal.v1',
    status: 'UNAVAILABLE',
    canonicalAuthority: false,
    writesPerformed: false,
    acceptedLabel: null,
    reason,
    proposedLabel: null,
    naiveBayesLabel: null,
    logisticRegressionLabel: null,
    naiveBayesProbability: null,
    logisticRegressionProbability: null,
    sourceRef: binding.sourceRef || null,
    sourceRevision: binding.sourceRevision || null,
    workspaceRevision: binding.workspaceRevision || null,
    inputHash: null,
    encoderProfile: null,
    modelRevision: null,
  });

  if (!SHA256_REVISION.test(binding.sourceRevision) || !SHA256_REVISION.test(binding.workspaceRevision)) {
    return unavailable('SOURCE_OR_WORKSPACE_REVISION_INVALID');
  }
  if (!pass || pass.family !== 'classify' || pass.status !== 'succeeded') {
    return unavailable('EG2_CLASSIFIER_PASS_UNAVAILABLE');
  }
  if (pass.sourceRef !== binding.sourceRef || pass.sourceRevision !== binding.sourceRevision
    || pass.workspaceRevision !== binding.workspaceRevision) {
    return unavailable('EG2_CLASSIFIER_LINEAGE_MISMATCH');
  }

  const artifacts = pass.artifacts;
  const features = pass.features;
  if (artifacts.classification_status !== 'UNVALIDATED_SHADOW'
    || artifacts.classification_bin !== 'UNKNOWN'
    || artifacts.guess_authority !== 'SHADOW_ONLY_UNCALIBRATED'
    || artifacts.label !== null || artifacts.accepted_label !== null) {
    return unavailable('EG2_CLASSIFIER_SHADOW_CONTRACT_MISMATCH');
  }
  const encoderProfile = readShadowText(artifacts.encoderProfile);
  const modelRevision = readShadowText(artifacts.model_revision);
  if (encoderProfile !== 'eg2-onnx-q8-mrl-768' || !modelRevision || modelRevision === 'unknown') {
    return unavailable('EG2_MODEL_IDENTITY_UNVERIFIED');
  }
  if (!SHA256_HEX.test(pass.inputHash)) return unavailable('EG2_CLASSIFIER_INPUT_HASH_INVALID');

  const rawNaiveBayesLabel = readShadowText(artifacts.naive_bayes_label);
  const rawLogisticRegressionLabel = readShadowText(artifacts.logistic_regression_label);
  const rawConsensusLabel = readShadowText(artifacts.consensus_label);
  const expectedRawConsensus = rawNaiveBayesLabel && rawNaiveBayesLabel === rawLogisticRegressionLabel
    ? rawNaiveBayesLabel
    : null;
  if (rawConsensusLabel !== expectedRawConsensus) return unavailable('EG2_CLASSIFIER_CONSENSUS_MISMATCH');

  const naiveBayesLabel = readCanonicalShadowLabel(rawNaiveBayesLabel);
  const logisticRegressionLabel = readCanonicalShadowLabel(rawLogisticRegressionLabel);
  const agreedLabel = naiveBayesLabel && naiveBayesLabel === logisticRegressionLabel
    ? naiveBayesLabel
    : null;
  const unsupportedConsensus = expectedRawConsensus !== null
    && normalizeDomainLabel(expectedRawConsensus).canonical === null;

  return {
    schema: 'atlas.domain-classifier-shadow-proposal.v1',
    status: agreedLabel ? 'SHADOW_PROPOSAL' : 'UNKNOWN',
    canonicalAuthority: false,
    writesPerformed: false,
    acceptedLabel: null,
    reason: agreedLabel
      ? 'UNREVIEWED_UNCALIBRATED_PROPOSAL'
      : unsupportedConsensus
        ? 'CLASSIFIER_LABEL_OUTSIDE_CANONICAL_TAXONOMY'
        : 'CLASSIFIER_HEADS_DISAGREE_OR_EMPTY',
    proposedLabel: agreedLabel,
    naiveBayesLabel,
    logisticRegressionLabel,
    naiveBayesProbability: readProbability(features.naive_bayes_domain_probability),
    logisticRegressionProbability: readProbability(features.logistic_regression_domain_probability),
    sourceRef: binding.sourceRef,
    sourceRevision: binding.sourceRevision,
    workspaceRevision: binding.workspaceRevision,
    inputHash: pass.inputHash,
    encoderProfile,
    modelRevision,
  };
}

/** Run the existing EG2 classifier through the admitted source-binding owner and return its
 * prediction separately from deterministic taxonomy output. No label is accepted or persisted. */
export async function classifyDomainTaxonomyShadowV1(
  input: DomainTaxonomyInput,
): Promise<DomainTaxonomyShadowResultV1> {
  const classification = classifyDomainTaxonomy(input);
  const empty = (reason: string): DomainClassifierShadowProposalV1 => ({
    schema: 'atlas.domain-classifier-shadow-proposal.v1',
    status: 'UNAVAILABLE',
    canonicalAuthority: false,
    writesPerformed: false,
    acceptedLabel: null,
    reason,
    proposedLabel: null,
    naiveBayesLabel: null,
    logisticRegressionLabel: null,
    naiveBayesProbability: null,
    logisticRegressionProbability: null,
    sourceRef: input.sourceRef?.trim() || null,
    sourceRevision: null,
    workspaceRevision: input.workspaceRevision?.trim() || null,
    inputHash: null,
    encoderProfile: null,
    modelRevision: null,
  });
  const text = buildClassifyPassText(input);
  if (!text.trim()) return { classification, classifier: empty('CLASSIFIER_INPUT_EMPTY') };
  if (!input.sourceRef?.trim() || !input.workspaceRevision?.trim()) {
    return { classification, classifier: empty('ADMITTED_SOURCE_SCOPE_REQUIRED') };
  }

  try {
    const { resolveAdmittedSourceRevisionV1 } = await import('./identity/admitted-source-revision-resolver-v1.js');
    const binding = await resolveAdmittedSourceRevisionV1({
      sourceRef: input.sourceRef,
      workspaceRevision: input.workspaceRevision,
    });
    const { createMiniforgeNlpSidecarClient } = await import('../nlp/miniforge-nlp-sidecar.js');
    const result = await createMiniforgeNlpSidecarClient().analyze({
      text,
      sourceRef: binding.sourceRef,
      sourceRevision: binding.sourceRevision,
      workspaceRevision: binding.workspaceRevision,
      passes: ['classify'],
    });
    const pass = (result.pass_results ?? []).find((candidate) => candidate.family === 'classify');
    return {
      classification,
      classifier: parseDomainClassifierShadowProposalV1(pass, binding),
    };
  } catch (error) {
    const reason = error instanceof Error && /^SOURCE_BINDING_/.test(error.message)
      ? error.message
      : 'EG2_CLASSIFIER_UNAVAILABLE';
    return {
      classification,
      classifier: {
        schema: 'atlas.domain-classifier-shadow-proposal.v1',
        status: 'UNAVAILABLE',
        canonicalAuthority: false,
        writesPerformed: false,
        acceptedLabel: null,
        reason,
        proposedLabel: null,
        naiveBayesLabel: null,
        logisticRegressionLabel: null,
        naiveBayesProbability: null,
        logisticRegressionProbability: null,
        sourceRef: input.sourceRef?.trim() || null,
        sourceRevision: null,
        workspaceRevision: input.workspaceRevision?.trim() || null,
        inputHash: null,
        encoderProfile: null,
        modelRevision: null,
      },
    };
  }
}

function buildClassifyPassText(input: DomainTaxonomyInput): string {
  return [
    input.sourceRef,
    input.featureId,
    input.summary,
    input.title,
    input.symbol,
    ...(input.imports ?? []),
    ...(input.routes ?? []),
    ...(input.schema ?? []),
    ...(input.dependencies ?? []),
    ...(input.neighbors ?? []),
    ...(input.metadata ?? []),
  ]
    .filter((value): value is string => Boolean(value && String(value).trim()))
    .join(' ');
}

export async function classifyDomainTaxonomyWithLearned(
  input: DomainTaxonomyInput,
): Promise<DomainClassification> {
  // Compatibility surface only. Older deployed sidecars may return a non-null `label` without
  // calibration or promotion evidence; never allow that legacy response into accepted labels.
  // Callers that need experimental predictions must use classifyDomainTaxonomyShadowV1.
  return classifyDomainTaxonomy(input);
}
