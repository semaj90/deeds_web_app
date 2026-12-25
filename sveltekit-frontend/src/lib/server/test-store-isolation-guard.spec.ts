import { describe, expect, it } from 'vitest';
import {
	checkScratchPostgresUriV1,
	checkTestQdrantAccessV1,
	checkTestValkeyAccessV1,
} from './test-store-isolation-guard.js';

describe('TEST-ISOLATION-01 fail-closed store guards', () => {
	it('blocks live legal_ai_db and requires *_scratch or *_test suffix for PG tests', () => {
		expect(
			checkScratchPostgresUriV1('postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db', {}).allowed
		).toBe(false);
		expect(
			checkScratchPostgresUriV1('postgresql://legal_admin:123456@127.0.0.1:5434/atlas_scratch', {}).allowed
		).toBe(true);
		expect(
			checkScratchPostgresUriV1('postgresql://legal_admin:123456@127.0.0.1:15434/unit_test', {}).allowed
		).toBe(true);
	});

	it('blocks live Valkey :6379 by default and permits disposable port :16379', () => {
		expect(checkTestValkeyAccessV1('redis://127.0.0.1:6379', {}).allowed).toBe(false);
		expect(checkTestValkeyAccessV1('redis://127.0.0.1:16379', {}).allowed).toBe(true);
		expect(
			checkTestValkeyAccessV1('redis://127.0.0.1:6379', { ATLAS_ALLOW_LIVE_VALKEY_TEST: '1' }).allowed
		).toBe(true);
	});

	it('blocks live Qdrant :6333/:6334 by default and permits disposable port :16333', () => {
		expect(checkTestQdrantAccessV1('http://127.0.0.1:6333', {}).allowed).toBe(false);
		expect(checkTestQdrantAccessV1('http://127.0.0.1:6334', {}).allowed).toBe(false);
		expect(checkTestQdrantAccessV1('http://127.0.0.1:16333', {}).allowed).toBe(true);
	});
});
