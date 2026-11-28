import { describe, expect, it, vi } from 'vitest';
import {
	assertContextualOutputDeclaredV1,
	buildContextualSessionOptionsV1,
	disposeContextualOrtOutputsV1,
	poolContextualTokenSpansV1,
} from './contextual-webgpu-helper-v1.js';

describe('contextual-webgpu-helper-v1', () => {
	it('fails closed when last_hidden_state is not declared on the ONNX graph', () => {
		expect(() => assertContextualOutputDeclaredV1(['sentence_embedding'])).toThrow(
			/CONTEXTUAL_OUTPUT_NOT_DECLARED:last_hidden_state/,
		);
		expect(() =>
			assertContextualOutputDeclaredV1(['last_hidden_state', 'sentence_embedding']),
		).not.toThrow();
	});

	it('only sets gpu-buffer preferredOutputLocation for explicit webgpu provider', () => {
		const webgpuCfg = buildContextualSessionOptionsV1('webgpu', 'last_hidden_state', true);
		expect(webgpuCfg.executionProviders).toEqual(['webgpu']);
		expect(webgpuCfg.fallbackAllowed).toBe(false);
		expect(webgpuCfg.preferredOutputLocation).toEqual({ last_hidden_state: 'gpu-buffer' });

		const wasmCfg = buildContextualSessionOptionsV1('wasm', 'last_hidden_state', true);
		expect(wasmCfg.executionProviders).toEqual(['wasm']);
		expect(wasmCfg.preferredOutputLocation).toBeUndefined();
	});

	it('masked-pools token spans into L2-normalized AST vectors and disposes ORT handles', () => {
		const flat = new Float32Array([
			1, 0, 0, 0,
			0, 3, 0, 0,
			0, 0, 4, 0,
		]);
		const pooled = poolContextualTokenSpansV1(flat, 3, 4, [
			{ treeNodeId: 'tn_a', tokenIndices: [0, 1] },
			{ treeNodeId: 'tn_b', tokenIndices: [2] },
		]);
		expect(pooled).toHaveLength(2);
		expect(pooled[0].treeNodeId).toBe('tn_a');
		expect(pooled[0].l2Norm).toBeCloseTo(1, 5);
		expect(pooled[1].l2Norm).toBeCloseTo(1, 5);

		const disposeA = vi.fn();
		const disposeB = vi.fn();
		const disposed = disposeContextualOrtOutputsV1({
			last_hidden_state: { dispose: disposeA },
			sentence_embedding: { dispose: disposeB },
		});
		expect(disposed.disposedCount).toBe(2);
		expect(disposeA).toHaveBeenCalledOnce();
		expect(disposeB).toHaveBeenCalledOnce();
	});
});
