import { describe, expect, it } from 'vitest';
import { createUploadIdempotencyKeys, uploadRetryMessage } from './upload-idempotency-keys-v1.js';

const file = { name: 'a.pdf', size: 10, lastModified: 1 };

describe('upload idempotency keys', () => {
	it('reuses a key until the upload is accepted and separates cases and files', () => {
		let n = 0;
		const keys = createUploadIdempotencyKeys(() => `key-${++n}`);
		expect(keys.keyFor('case-a', file)).toBe('key-1');
		keys.settle('case-a', file, false, 'Network error');
		expect(keys.keyFor('case-a', file)).toBe('key-1');
		expect(keys.keyFor('case-b', file)).toBe('key-2');
		expect(keys.keyFor('case-a', { ...file, lastModified: 2 })).toBe('key-3');
		keys.settle('case-a', file, true);
		expect(keys.keyFor('case-a', file)).toBe('key-4');
		keys.settle('case-a', file, false, 'IDEMPOTENCY_KEY_REUSED');
		expect(keys.keyFor('case-a', file)).toBe('key-5');
	});

	it('explains only the two retry conflicts', () => {
		expect(uploadRetryMessage('UPLOAD_IN_PROGRESS')).toContain('still being saved');
		expect(uploadRetryMessage('Case not found')).toBeNull();
	});
});
