import { describe, expect, it } from 'vitest';
import {
	EXCHANGES,
	QUEUE_NAMES,
	parseQueuePayload,
} from './queues.js';

describe('RabbitMQ queue contracts', () => {
	it('aligns canonical queue and exchange names with rabbitmq-manager-fixed', () => {
		expect(QUEUE_NAMES.AUDIO_PROCESS).toBe('audio.process');
		expect(QUEUE_NAMES.EVIDENCE_PROCESS).toBe('evidence.process');
		expect(QUEUE_NAMES.DOCUMENT_EMBED).toBe('document.embed');
		expect(QUEUE_NAMES.VECTOR_INDEX).toBe('vector.index');
		expect(EXCHANGES.AUDIO_PROCESSING).toBe('audio.processing');
	});

	it('validates audio.process job payload with workspace/actor/job/objectKey envelope', () => {
		const parsed = parseQueuePayload(QUEUE_NAMES.AUDIO_PROCESS, {
			workspaceId: 'ws-1',
			actorId: 'user-1',
			analysisJobId: 'job-1',
			objectKey: 'audio/ws-1/sample.wav',
			evidenceId: 'ev-1',
			caseId: 'case-1',
		});
		expect(parsed.queue).toBe('audio.process');
		expect(parsed.mimeType).toBe('audio/wav');
	});

	it('fails closed when required envelope fields are missing', () => {
		expect(() =>
			parseQueuePayload(QUEUE_NAMES.VECTOR_INDEX, {
				workspaceId: 'ws-1',
				collectionName: 'atlas_codebase_eg2_mrl_v1',
				pointIds: ['p1'],
			})
		).toThrow();
	});
});
