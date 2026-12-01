// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isShadowFileWriteEnabledV1, resolveShadowSourcePathV1 } from './shadow-file-write-guard.js';

describe('shadow file write guard', () => {
	it('requires an explicit true value in development', () => {
		expect(isShadowFileWriteEnabledV1({ NODE_ENV: 'development', DEV_BYPASS_AUTH: 'true' })).toBe(true);
		expect(isShadowFileWriteEnabledV1({ NODE_ENV: 'development', DEV_BYPASS_AUTH: ' TRUE ' })).toBe(true);
	});

	it.each([undefined, '', ' ', 'false', '0', 'no', 'off', 'enabled', 'anything'])(
		'refuses missing, false, and malformed values (%s)',
		(value) => {
			expect(isShadowFileWriteEnabledV1({ NODE_ENV: 'development', DEV_BYPASS_AUTH: value })).toBe(false);
		},
	);

	it.each(['production', 'test', undefined])('refuses non-development mode (%s)', (nodeEnv) => {
		expect(isShadowFileWriteEnabledV1({ NODE_ENV: nodeEnv, DEV_BYPASS_AUTH: 'true' })).toBe(false);
	});

	it('keeps shadow writes inside the source tree', () => {
		expect(resolveShadowSourcePathV1('C:/repo', 'src/lib/example.ts')).toBe('C:\\repo\\src\\lib\\example.ts');
		expect(resolveShadowSourcePathV1('C:/repo', 'src/../../outside.ts')).toBeNull();
		expect(resolveShadowSourcePathV1('C:/repo', 'src2/outside.ts')).toBeNull();
		expect(resolveShadowSourcePathV1('C:/repo', 'C:/repo/src/outside.ts')).toBeNull();
	});
});
