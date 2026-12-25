import { describe, expect, it } from 'vitest';
import {
	StrictBooleanParamSchemaV1,
	resolveTypedKanbanParamsZodV1,
} from './kparam-typed-resolver-v1.js';

describe('KPARAM-03 Zod typed parameter resolver', () => {
	it('resolves DOCPIPE-01 params deterministically and rejects unknown keys', () => {
		const r1 = resolveTypedKanbanParamsZodV1({ site: 'oaklib', maxPages: '500' });
		const r2 = resolveTypedKanbanParamsZodV1({ maxPages: '500', site: 'oaklib' });
		expect(r1.resolved).toEqual({ maxPages: 500, site: 'oaklib' });
		expect(r1.resolvedSha256).toBe(r2.resolvedSha256);
		expect(r1.grantsWritePermission).toBe(false);
		expect(r1.grantsGpuPermission).toBe(false);

		expect(() =>
			resolveTypedKanbanParamsZodV1({ site: 'oaklib', grantGpu: 'true' } as Record<string, string>)
		).toThrow();
	});

	it('never coerces "false" to true', () => {
		expect(StrictBooleanParamSchemaV1.parse('false')).toBe(false);
		expect(StrictBooleanParamSchemaV1.parse('true')).toBe(true);
		expect(() => StrictBooleanParamSchemaV1.parse('0')).toThrow();
		expect(() => StrictBooleanParamSchemaV1.parse('yes')).toThrow();
	});
});
