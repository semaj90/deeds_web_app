/**
 * WebGPU / ONNX Runtime Web Contextual Tensor Helper (v1)
 *
 * Enforces:
 * - Explicit declaration check before reading `last_hidden_state` or contextual outputs
 * - `preferredOutputLocation: { [outputName]: 'gpu-buffer' }` ONLY when active EP is `'webgpu'`
 * - Never masks WASM fallback as WebGPU (`fallbackAllowed: false`)
 * - Masked token-span pooling with L2 normalization + deterministic ORT tensor `.dispose()`
 */

export type ContextualExecutionProviderV1 = 'webgpu' | 'wasm';

export interface ContextualSessionConfigV1 {
	executionProviders: ContextualExecutionProviderV1[];
	fallbackAllowed: false;
	actualProvider: ContextualExecutionProviderV1;
	preferredOutputLocation?: Record<string, 'gpu-buffer'>;
}

export interface ContextualSpanSpecV1 {
	treeNodeId: string;
	tokenIndices: readonly number[];
}

export interface PooledContextualSpanV1 {
	treeNodeId: string;
	vector: Float32Array;
	l2Norm: number;
	tokenCount: number;
}

export function assertContextualOutputDeclaredV1(
	outputNames: readonly string[],
	requiredOutput = 'last_hidden_state',
): void {
	if (!outputNames.includes(requiredOutput)) {
		throw new Error(
			`CONTEXTUAL_OUTPUT_NOT_DECLARED:${requiredOutput}:declared=[${outputNames.join(',')}]`,
		);
	}
}

export function buildContextualSessionOptionsV1(
	activeProvider: ContextualExecutionProviderV1,
	outputName = 'last_hidden_state',
	keepOnGpu = false,
): ContextualSessionConfigV1 {
	const config: ContextualSessionConfigV1 = {
		executionProviders: [activeProvider],
		fallbackAllowed: false,
		actualProvider: activeProvider,
	};
	if (activeProvider === 'webgpu' && keepOnGpu) {
		config.preferredOutputLocation = { [outputName]: 'gpu-buffer' };
	}
	return config;
}

export function poolContextualTokenSpansV1(
	flatHidden: Float32Array,
	seqLen: number,
	hiddenDim: number,
	spans: readonly ContextualSpanSpecV1[],
): PooledContextualSpanV1[] {
	if (seqLen <= 0 || hiddenDim <= 0) {
		throw new Error(`INVALID_HIDDEN_SHAPE:${seqLen}x${hiddenDim}`);
	}
	if (flatHidden.length < seqLen * hiddenDim) {
		throw new Error(
			`HIDDEN_BUFFER_TOO_SMALL:expected=${seqLen * hiddenDim}:got=${flatHidden.length}`,
		);
	}

	const results: PooledContextualSpanV1[] = [];
	for (const span of spans) {
		const validIndices = span.tokenIndices.filter((idx) => idx >= 0 && idx < seqLen);
		if (validIndices.length === 0) continue;

		const pooled = new Float32Array(hiddenDim);
		for (const tokIdx of validIndices) {
			const offset = tokIdx * hiddenDim;
			for (let d = 0; d < hiddenDim; d += 1) {
				pooled[d] += flatHidden[offset + d];
			}
		}

		let normSq = 0;
		const invCount = 1 / validIndices.length;
		for (let d = 0; d < hiddenDim; d += 1) {
			pooled[d] *= invCount;
			normSq += pooled[d] * pooled[d];
		}

		const norm = Math.sqrt(normSq);
		if (norm > 1e-12) {
			const invNorm = 1 / norm;
			for (let d = 0; d < hiddenDim; d += 1) {
				pooled[d] *= invNorm;
			}
		}

		let verifiedSq = 0;
		for (let d = 0; d < hiddenDim; d += 1) {
			verifiedSq += pooled[d] * pooled[d];
		}

		results.push({
			treeNodeId: span.treeNodeId,
			vector: pooled,
			l2Norm: Math.sqrt(verifiedSq),
			tokenCount: validIndices.length,
		});
	}
	return results;
}

export function disposeContextualOrtOutputsV1(
	outputs: Record<string, { dispose?: () => void } | null | undefined>,
): { disposedCount: number } {
	let disposedCount = 0;
	for (const handle of Object.values(outputs)) {
		if (handle && typeof handle.dispose === 'function') {
			handle.dispose();
			disposedCount += 1;
		}
	}
	return { disposedCount };
}
