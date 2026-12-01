import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { z } from 'zod';

const sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const keyframeSchema = z.object({
	pts_ms: z.number().int().nonnegative().safe(),
	sample_index: z.number().int().nonnegative().safe(),
	reason: z.enum(['first_frame', 'visual_change', 'periodic_fallback']),
	change: z.number().finite().nonnegative(),
	sharpness: z.number().finite().nonnegative(),
	dhash_hex: z.string().regex(/^[a-f0-9]{16}$/),
}).strict();

const selectorReceiptSchema = z.object({
	schema: z.literal('atlas-keyframe-select.v1'),
	source: z.object({
		sha256: sha256Schema,
		bytes: z.number().int().positive().safe(),
		timeBase: z.string().nullable(),
		durationS: z.number().finite().positive().nullable(),
		codec: z.string().min(1),
		width: z.number().int().positive().safe(),
		height: z.number().int().positive().safe(),
	}).strict(),
	params: z.object({ sampleFps: z.number().finite().positive(), changeThreshold: z.number().finite().nonnegative(), maxKeyframes: z.number().int().positive().safe() }).strict(),
	sampling: z.object({
		sampledFrames: z.number().int().nonnegative().safe(),
		firstPtsMs: z.number().int().nonnegative().safe().nullable(),
		lastPtsMs: z.number().int().nonnegative().safe().nullable(),
	}).strict(),
	keyframes: z.array(keyframeSchema).max(60),
	limits: z.array(z.string().min(1)).max(16),
}).strict();

export type AdaptiveKeyframeSelectionV1 = {
	policy: 'pyav-adaptive-change-pts-ms-v1';
	receiptSha256: string;
	sourceRevision: string;
	sourceBytes: number;
	sampleFps: number;
	keyframes: Array<{ ptsMs: number; sampleIndex: number; reason: 'first_frame' | 'visual_change' | 'periodic_fallback' }>;
};

export type AdaptiveKeyframeSelectorOptionsV1 = {
	python: string;
	script: string;
	timeoutMs?: number;
	maxOutputBytes?: number;
};

export function selectExtractedFramesForAdaptiveKeyframesV1<T extends { timestampMs: number }>(
	frames: readonly T[], selection: AdaptiveKeyframeSelectionV1, sampleFps: number,
): Array<T & { selectedPtsMs: number }> {
	if (!Number.isFinite(sampleFps) || sampleFps <= 0 || frames.length === 0 || selection.keyframes.length === 0) {
		throw new Error('KEYFRAME_SELECTOR_FRAME_POOL_INVALID');
	}
	const available = new Set(frames.map((_, index) => index));
	const toleranceMs = Math.max(100, Math.ceil(500 / sampleFps));
	const selected: Array<T & { selectedPtsMs: number }> = [];
	for (const keyframe of selection.keyframes) {
		let nearestIndex = -1;
		let nearestDistance = Number.POSITIVE_INFINITY;
		for (const index of available) {
			const frame = frames[index]!;
			const distance = Math.abs(frame.timestampMs - keyframe.ptsMs);
			if (distance < nearestDistance) {
				nearestDistance = distance;
				nearestIndex = index;
			}
		}
		if (nearestIndex < 0 || nearestDistance > toleranceMs) throw new Error('KEYFRAME_SELECTOR_FRAME_PTS_MISMATCH');
		available.delete(nearestIndex);
		selected.push({ ...frames[nearestIndex]!, selectedPtsMs: keyframe.ptsMs });
	}
	return selected;
}

export function validateAdaptiveKeyframeSelectorOutputV1(
	result: Buffer,
	input: { sourceRevision: string; sourceBytes: number; sampleFps: number; maxKeyframes: number },
): AdaptiveKeyframeSelectionV1 {
	let raw: unknown;
	try { raw = JSON.parse(result.toString('utf8')); }
	catch { throw new Error('KEYFRAME_SELECTOR_OUTPUT_NOT_JSON'); }
	const parsed = selectorReceiptSchema.safeParse(raw);
	if (!parsed.success) throw new Error('KEYFRAME_SELECTOR_RECEIPT_INVALID');
	const receipt = parsed.data;
	if (receipt.source.sha256 !== input.sourceRevision || receipt.source.bytes !== input.sourceBytes ||
		receipt.params.sampleFps !== input.sampleFps || receipt.params.maxKeyframes !== input.maxKeyframes ||
		receipt.keyframes.length > input.maxKeyframes ||
		receipt.sampling.sampledFrames === 0 && receipt.keyframes.length !== 0 ||
		receipt.sampling.sampledFrames > 0 && receipt.keyframes.length === 0 ||
		receipt.sampling.sampledFrames > 0 && (receipt.sampling.firstPtsMs === null || receipt.sampling.lastPtsMs === null ||
			receipt.sampling.firstPtsMs > receipt.sampling.lastPtsMs)) {
		throw new Error('KEYFRAME_SELECTOR_SOURCE_OR_POLICY_MISMATCH');
	}
	let priorPts = -1;
	let priorIndex = -1;
	for (const keyframe of receipt.keyframes) {
		if (keyframe.pts_ms <= priorPts || keyframe.sample_index <= priorIndex || keyframe.sample_index >= receipt.sampling.sampledFrames ||
			keyframe.pts_ms < (receipt.sampling.firstPtsMs ?? 0) || keyframe.pts_ms > (receipt.sampling.lastPtsMs ?? -1)) {
			throw new Error('KEYFRAME_SELECTOR_ORDER_OR_INDEX_INVALID');
		}
		priorPts = keyframe.pts_ms;
		priorIndex = keyframe.sample_index;
	}
	return {
		policy: 'pyav-adaptive-change-pts-ms-v1',
		receiptSha256: `sha256:${createHash('sha256').update(result).digest('hex')}`,
		sourceRevision: receipt.source.sha256,
		sourceBytes: receipt.source.bytes,
		sampleFps: receipt.params.sampleFps,
		keyframes: receipt.keyframes.map((frame) => ({ ptsMs: frame.pts_ms, sampleIndex: frame.sample_index, reason: frame.reason })),
	};
}

export function createAdaptiveKeyframeSelectorV1(options: AdaptiveKeyframeSelectorOptionsV1) {
	const timeoutMs = options.timeoutMs ?? 120_000;
	const maxOutputBytes = options.maxOutputBytes ?? 1_048_576;
	if (!options.python.trim() || !options.script.trim() || timeoutMs < 1000 || maxOutputBytes < 1024) {
		throw new Error('KEYFRAME_SELECTOR_CONFIGURATION_INVALID');
	}

	return async (input: {
		videoPath: string;
		sourceRevision: string;
		sourceBytes: number;
		sampleFps: number;
		maxKeyframes: number;
	}): Promise<AdaptiveKeyframeSelectionV1> => {
		if (!/^sha256:[a-f0-9]{64}$/.test(input.sourceRevision) || !input.videoPath ||
			!Number.isSafeInteger(input.sourceBytes) || input.sourceBytes <= 0 ||
			!Number.isFinite(input.sampleFps) || input.sampleFps <= 0 || input.sampleFps > 2 ||
			!Number.isSafeInteger(input.maxKeyframes) || input.maxKeyframes < 1 || input.maxKeyframes > 60) {
			throw new Error('KEYFRAME_SELECTOR_INPUT_INVALID');
		}
		const stdout: Buffer[] = [];
		let stdoutBytes = 0;
		let stderr = '';
		const child = spawn(options.python, [options.script, '--video', input.videoPath,
			'--sample-fps', String(input.sampleFps), '--max-keyframes', String(input.maxKeyframes)],
		{ shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
		const result = await new Promise<Buffer>((resolve, reject) => {
			let settled = false;
			const finish = (error?: Error, value?: Buffer) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				if (error) reject(error); else resolve(value ?? Buffer.alloc(0));
			};
			const timer = setTimeout(() => {
				child.kill();
				finish(new Error('KEYFRAME_SELECTOR_TIMEOUT'));
			}, timeoutMs);
			child.stdout.on('data', (chunk: Buffer) => {
				stdoutBytes += chunk.byteLength;
				if (stdoutBytes > maxOutputBytes) {
					child.kill();
					finish(new Error('KEYFRAME_SELECTOR_OUTPUT_TOO_LARGE'));
					return;
				}
				stdout.push(Buffer.from(chunk));
			});
			child.stderr.on('data', (chunk: Buffer | string) => {
				if (stderr.length < 4096) stderr += chunk.toString();
			});
			child.on('error', () => finish(new Error('KEYFRAME_SELECTOR_SPAWN_FAILED')));
			child.on('close', (code) => {
				if (code !== 0) finish(new Error(`KEYFRAME_SELECTOR_FAILED:${code}:${stderr.slice(-300)}`));
				else finish(undefined, Buffer.concat(stdout));
			});
		});
		return validateAdaptiveKeyframeSelectorOutputV1(result, input);
	};
}
