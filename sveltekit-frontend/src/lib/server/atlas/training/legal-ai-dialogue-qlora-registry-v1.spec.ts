import { describe, expect, it } from 'vitest';
import {
	buildDialogueQloraRegistryV1,
	type DialogueQloraExampleV1,
} from './legal-ai-dialogue-qlora-registry-v1';

describe('legal-ai-dialogue-qlora-registry-v1', () => {
	const valid: DialogueQloraExampleV1 = {
		exampleId: 'dlg-1',
		domain: 'legal_ai',
		mode: 'DIALOGUE',
		sourceSha256: 'sha256:' + 'a'.repeat(64),
		spdxLicense: 'Apache-2.0',
		query: 'Which file owns SearchRuntime RRF fusion?',
		admittedRefs: ['sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts'],
		citedRefs: ['sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts'],
		assistantResponse: 'Canonical RRF fusion lives in search-runtime.ts.',
		labelerId: 'annotator-1',
		reviewerId: 'reviewer-2',
		reviewState: 'REVIEWED',
		containsHiddenThoughts: false,
	};

	it('admits reviewed grounded dialogue and rejects self-review, non-commercial, and ungrounded citations', () => {
		const reg = buildDialogueQloraRegistryV1([
			valid,
			{ ...valid, exampleId: 'dlg-self', reviewerId: 'annotator-1' },
			{ ...valid, exampleId: 'dlg-nc', spdxLicense: 'CC-BY-NC-4.0' },
			{ ...valid, exampleId: 'dlg-hallucinated', citedRefs: ['missing.ts'] },
		]);

		expect(reg.admitted).toHaveLength(1);
		expect(reg.admitted[0].mode).toBe('DIALOGUE');
		expect(reg.rejected).toEqual([
			{ exampleId: 'dlg-self', reason: 'SELF_REVIEW' },
			{ exampleId: 'dlg-nc', reason: 'SPDX_LICENSE_BLOCKED:CC-BY-NC-4.0' },
			{ exampleId: 'dlg-hallucinated', reason: 'UNGROUNDED_CITATION' },
		]);
		expect(reg.readiness.status).toBe('BELOW_FLOOR');
		expect(reg.hiddenThoughtsPersisted).toBe(false);
		expect(reg.canonicalAuthority).toBe(false);
	});
});
