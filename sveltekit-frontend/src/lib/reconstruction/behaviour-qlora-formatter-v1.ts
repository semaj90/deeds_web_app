/**
 * QLoRA Text-Formatting Adapter for Canonical `BehaviourRegistryV1` (v1).
 *
 * Consumes admitted, second-reviewer-verified, licence-checked records from
 * `$lib/server/reconstruction/behaviour-training/behaviour-training-registry-v1.js`
 * (never admitting live `CASE_EVIDENCE` or duplicating the registry).
 */
import { createHash } from 'node:crypto';
import type {
	AdmittedBehaviourExampleV1,
	BehaviourRegistryV1,
} from '$lib/server/reconstruction/behaviour-training/behaviour-training-registry-v1.js';

export interface BehaviourQloraRecordV1 {
	exampleId: string;
	split: AdmittedBehaviourExampleV1['split'];
	instruction: string;
	input: {
		provenanceClass: AdmittedBehaviourExampleV1['provenanceClass'];
		sourceSha256: string;
		trackId: string;
		frameCount: number;
		sequenceSha256: string;
	};
	output: {
		label: AdmittedBehaviourExampleV1['label'];
	};
}

export function formatBehaviourRegistryForQloraV1(
	registry: BehaviourRegistryV1,
	options?: { allowBelowFloorDryRun?: boolean },
): {
	schema: 'atlas.behaviour-qlora-formatted.v1';
	registryManifestSha256: string;
	readinessStatus: BehaviourRegistryV1['readiness']['status'];
	dryRunOnly: boolean;
	records: BehaviourQloraRecordV1[];
	datasetSha256: string;
	canonicalAuthority: false;
} {
	const allowDryRun = options?.allowBelowFloorDryRun ?? false;
	if (registry.readiness.status !== 'MEETS_FLOOR' && !allowDryRun) {
		throw new Error(`BEHAVIOUR_REGISTRY_BELOW_FLOOR:${registry.readiness.reviewedNonSynthetic}`);
	}
	const records: BehaviourQloraRecordV1[] = registry.examples.map((ex) => ({
		exampleId: ex.exampleId,
		split: ex.split,
		instruction: 'Classify the observable character FSM action label from the reviewed pose-sequence metadata.',
		input: {
			provenanceClass: ex.provenanceClass,
			sourceSha256: ex.sourceSha256,
			trackId: ex.trackId,
			frameCount: ex.frameCount,
			sequenceSha256: ex.sequenceSha256,
		},
		output: {
			label: ex.label,
		},
	}));
	const datasetSha256 = 'sha256:' + createHash('sha256').update(JSON.stringify(records)).digest('hex');
	return {
		schema: 'atlas.behaviour-qlora-formatted.v1',
		registryManifestSha256: registry.manifestSha256,
		readinessStatus: registry.readiness.status,
		dryRunOnly: registry.readiness.status !== 'MEETS_FLOOR',
		records,
		datasetSha256,
		canonicalAuthority: false,
	};
}
