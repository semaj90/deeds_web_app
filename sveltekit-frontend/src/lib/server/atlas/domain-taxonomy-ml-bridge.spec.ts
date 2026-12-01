import { describe, expect, it } from 'vitest';
import type { AnalysisPassResult } from '../analysis/nlp-feature-compiler.js';
import { classifyDomainTaxonomy } from './domain-taxonomy.js';
import {
	classifyDomainTaxonomyShadowV1,
	classifyDomainTaxonomyWithLearned,
	parseDomainClassifierShadowProposalV1,
} from './domain-taxonomy-ml-bridge.js';

const binding = {
	sourceRef: 'src/lib/server/graph/pagerank.ts',
	sourceRevision: `sha256:${'a'.repeat(64)}`,
	workspaceRevision: `sha256:${'b'.repeat(64)}`,
};

function shadowPass(overrides: Partial<AnalysisPassResult> = {}): AnalysisPassResult {
	return {
		requestId: 'request-1',
		packetKey: null,
		sourceRef: binding.sourceRef,
		sourceRevision: binding.sourceRevision,
		workspaceRevision: binding.workspaceRevision,
		family: 'classify',
		passName: 'classify',
		passRevision: 'atlas-domain-classifier-v1',
		backend: 'sklearn-lr',
		backendVersion: 'scikit-learn',
		device: 'cpu',
		inputHash: 'c'.repeat(64),
		outputHash: 'd'.repeat(64),
		startedAt: '2026-11-30T12:00:00.000Z',
		completedAt: '2026-11-30T12:00:00.001Z',
		status: 'succeeded',
		features: {
			naive_bayes_domain_probability: 0.76,
			logistic_regression_domain_probability: 0.81,
		},
		artifacts: {
			label: null,
			accepted_label: null,
			consensus_label: 'graph',
			classification_status: 'UNVALIDATED_SHADOW',
			classification_bin: 'UNKNOWN',
			guess_authority: 'SHADOW_ONLY_UNCALIBRATED',
			naive_bayes_label: 'graph',
			logistic_regression_label: 'graph',
			model_revision: 'eg2-classifier-checkpoint-sha256',
			encoderProfile: 'eg2-onnx-q8-mrl-768',
		},
		evidence: [],
		warnings: ['unvalidated'],
		...overrides,
	};
}

describe('EG2 domain taxonomy shadow bridge', () => {
	it('returns agreed EG2 predictions as revision-bound shadow data, never an accepted label', () => {
		const proposal = parseDomainClassifierShadowProposalV1(shadowPass(), binding);

		expect(proposal).toMatchObject({
			status: 'SHADOW_PROPOSAL',
			canonicalAuthority: false,
			writesPerformed: false,
			acceptedLabel: null,
			proposedLabel: 'graph',
			sourceRef: binding.sourceRef,
			sourceRevision: binding.sourceRevision,
			workspaceRevision: binding.workspaceRevision,
			encoderProfile: 'eg2-onnx-q8-mrl-768',
			naiveBayesProbability: 0.76,
			logisticRegressionProbability: 0.81,
		});
	});

	it('refuses a pass from a different source or workspace revision', () => {
		const proposal = parseDomainClassifierShadowProposalV1(
			shadowPass({ sourceRevision: `sha256:${'e'.repeat(64)}` }),
			binding,
		);

		expect(proposal.status).toBe('UNAVAILABLE');
		expect(proposal.reason).toBe('EG2_CLASSIFIER_LINEAGE_MISMATCH');
		expect(proposal.acceptedLabel).toBeNull();
	});

	it('refuses a stale sidecar that puts a proposal in the accepted label field', () => {
		const proposal = parseDomainClassifierShadowProposalV1(shadowPass({
			artifacts: {
				...shadowPass().artifacts,
				label: 'graph',
				accepted_label: 'graph',
			},
		}), binding);

		expect(proposal.status).toBe('UNAVAILABLE');
		expect(proposal.reason).toBe('EG2_CLASSIFIER_SHADOW_CONTRACT_MISMATCH');
		expect(proposal.proposedLabel).toBeNull();
	});

	it('keeps invalid classifier probabilities out of the shadow receipt', () => {
		const proposal = parseDomainClassifierShadowProposalV1(shadowPass({
			features: {
				naive_bayes_domain_probability: 1.2,
				logistic_regression_domain_probability: Number.NaN,
			},
		}), binding);

		expect(proposal.status).toBe('SHADOW_PROPOSAL');
		expect(proposal.naiveBayesProbability).toBeNull();
		expect(proposal.logisticRegressionProbability).toBeNull();
	});

	it('normalizes legacy classifier classes to detector taxonomy labels', () => {
		const proposal = parseDomainClassifierShadowProposalV1(shadowPass({
			artifacts: {
				...shadowPass().artifacts,
				consensus_label: 'graph_ontology',
				naive_bayes_label: 'graph_ontology',
				logistic_regression_label: 'graph_ontology',
			},
		}), binding);

		expect(proposal.status).toBe('SHADOW_PROPOSAL');
		expect(proposal.proposedLabel).toBe('graph');
		expect(proposal.naiveBayesLabel).toBe('graph');
	});

	it('keeps agreed classes outside the detector vocabulary as UNKNOWN', () => {
		const proposal = parseDomainClassifierShadowProposalV1(shadowPass({
			artifacts: {
				...shadowPass().artifacts,
				consensus_label: 'gpu',
				naive_bayes_label: 'gpu',
				logistic_regression_label: 'gpu',
			},
		}), binding);

		expect(proposal.status).toBe('UNKNOWN');
		expect(proposal.reason).toBe('CLASSIFIER_LABEL_OUTSIDE_CANONICAL_TAXONOMY');
		expect(proposal.proposedLabel).toBeNull();
		expect(proposal.acceptedLabel).toBeNull();
	});

	it('keeps the legacy learned API deterministic until a promotion owner exists', async () => {
		const input = {
			sourceRef: binding.sourceRef,
			workspaceRevision: binding.workspaceRevision,
			summary: 'Personalized PageRank over an admitted graph',
		};

		expect(await classifyDomainTaxonomyWithLearned(input)).toEqual(classifyDomainTaxonomy(input));
	});

	it('returns deterministic classification when no admitted lineage is supplied', async () => {
		const input = { summary: 'Personalized PageRank over an admitted graph' };
		const result = await classifyDomainTaxonomyShadowV1(input);

		expect(result.classification).toEqual(classifyDomainTaxonomy(input));
		expect(result.classifier.status).toBe('UNAVAILABLE');
		expect(result.classifier.reason).toBe('ADMITTED_SOURCE_SCOPE_REQUIRED');
		expect(result.classifier.acceptedLabel).toBeNull();
	});
});
