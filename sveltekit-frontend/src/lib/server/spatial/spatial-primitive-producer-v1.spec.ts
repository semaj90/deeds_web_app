import { describe, expect, it } from 'vitest';
import {
	WINDOWS_DEPTH_PYTHON_313_PATH_V1,
	resolveDepthPythonExecutableV1,
	sanitizeDepthWorkerStderrV1
} from './spatial-primitive-producer-v1.js';

describe('spatial-primitive-producer-v1 interpreter & stderr diagnostics', () => {
	it('prefers explicit python -> DEPTH_PYTHON -> Windows Python 3.13 -> python fallback', () => {
		expect(
			resolveDepthPythonExecutableV1('D:\\custom\\python.exe', { DEPTH_PYTHON: 'E:\\env\\python.exe' }, () => true, 'win32')
		).toBe('D:\\custom\\python.exe');
		expect(
			resolveDepthPythonExecutableV1(undefined, { DEPTH_PYTHON: '  C:\\Python313\\python.exe  ' }, () => false, 'win32')
		).toBe('C:\\Python313\\python.exe');
		expect(
			resolveDepthPythonExecutableV1(undefined, {}, (p) => p === WINDOWS_DEPTH_PYTHON_313_PATH_V1, 'win32')
		).toBe(WINDOWS_DEPTH_PYTHON_313_PATH_V1);
		expect(resolveDepthPythonExecutableV1(undefined, {}, () => false, 'win32')).toBe('python');
		expect(resolveDepthPythonExecutableV1(undefined, {}, () => true, 'linux')).toBe('python');
	});

	it('sanitizes control codes and bounds stderr length', () => {
		const noisy = '\x1b[31mModuleNotFoundError\x1b[0m: No module named \x07\'torch\'\n\tline 2';
		expect(sanitizeDepthWorkerStderrV1(noisy, 120)).toBe("ModuleNotFoundError: No module named 'torch' line 2");
		const longText = 'x'.repeat(800);
		const clipped = sanitizeDepthWorkerStderrV1(longText, 64);
		expect(clipped.length).toBe(64);
		expect(clipped.endsWith('…')).toBe(true);
	});
});
