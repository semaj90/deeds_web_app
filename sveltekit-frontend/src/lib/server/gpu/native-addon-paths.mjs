import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function uniquePaths(paths) {
	return [...new Set(paths.filter((candidate) => typeof candidate === 'string' && candidate.length > 0))];
}

/** Shared by the application bridge and the read-only startup probe. */
export function bridgeCandidatePaths(cwd = process.cwd()) {
	const envOverride = process.env.TENSORRT_BRIDGE_NODE_PATH?.trim();
	const thisDir = dirname(fileURLToPath(import.meta.url));
	return uniquePaths([
		envOverride,
		resolve(thisDir, '../../../../../simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node'),
		resolve(thisDir, '../../../../../../simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node'),
		resolve(cwd, '../simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node'),
		resolve(cwd, 'simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node'),
		'C:/Users/james/Videos/deeds-web-app/simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node',
		resolve(thisDir, '../../../../../simd-bridge/cpp/build/Release/tensorrt_bridge.node'),
		resolve(thisDir, '../../../../../../simd-bridge/cpp/build/Release/tensorrt_bridge.node'),
		resolve(cwd, '../simd-bridge/cpp/build/Release/tensorrt_bridge.node'),
		resolve(cwd, '../simd-bridge/cpp/build/tensorrt_bridge.node'),
		resolve(cwd, '../simd-bridge/build/Release/tensorrt_bridge.node'),
		resolve(cwd, 'simd-bridge/cpp/build/Release/tensorrt_bridge.node'),
		'C:/Users/james/Videos/deeds-web-app/simd-bridge/cpp/build/Release/tensorrt_bridge.node',
	]);
}

/**
 * Loads the first candidate that exists and loads. `path` records which build
 * the caller got; `failures` records candidates that exist but failed to load.
 */
export function loadTensorrtBridge(candidates = bridgeCandidatePaths()) {
	const require = createRequire(import.meta.url);
	const failures = [];
	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue;
		try {
			return { addon: require(candidate), path: candidate, failures };
		} catch (error) {
			failures.push({ path: candidate, message: error instanceof Error ? error.message : String(error) });
		}
	}
	return { addon: null, path: null, failures };
}
