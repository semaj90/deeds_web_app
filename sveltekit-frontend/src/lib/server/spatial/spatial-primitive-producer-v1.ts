/**
 * One evidence image -> validated CPU depth (existing depth producer) -> relief primitive. Writes no database or
 * storage. Used by the slice script and the create route. The temporary copy of the evidence is always removed.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSpatialPrimitiveV1 } from '../../spatial/spatial-primitive-v1.js';
import { DEPTH_MODEL_ID_V1, produceDepthAttachmentPlanV1, spawnDepthWorker } from '../evidence/depth-producer-v1.js';

const PARAMETERS = { cols: 64, rows: 64, reliefScale: 0.6, frameSize: 4 };
export const WINDOWS_DEPTH_PYTHON_313_PATH_V1 = 'C:\\Python313\\python.exe';

/** Resolve the Python interpreter for Depth Anything V2 without clobbering explicit overrides.
 * Prefers explicit arg -> DEPTH_PYTHON env -> pinned Windows Python 3.13 (torch/transformers/PIL) -> 'python'.
 */
export function resolveDepthPythonExecutableV1(
	explicit?: string,
	env: NodeJS.ProcessEnv = process.env,
	existsFn: (path: string) => boolean = existsSync,
	platform: NodeJS.Platform = process.platform
): string {
	const direct = explicit?.trim();
	if (direct) return direct;
	const fromEnv = env.DEPTH_PYTHON?.trim();
	if (fromEnv) return fromEnv;
	if (platform === 'win32' && existsFn(WINDOWS_DEPTH_PYTHON_313_PATH_V1)) {
		return WINDOWS_DEPTH_PYTHON_313_PATH_V1;
	}
	return 'python';
}

/** Bounded, control-char-free stderr excerpt for depth worker failure diagnostics. */
export function sanitizeDepthWorkerStderrV1(raw: string, maxChars = 512): string {
	const cleaned = raw
		.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (cleaned.length <= maxChars) return cleaned;
	return `${cleaned.slice(0, Math.max(0, maxChars - 1))}…`;
}

/** NumPy .npy holding a 2-D little-endian float32 array in C order, which is what the depth worker saves. */
export function parseDepthNpyV1(bytes: Buffer) {
	if (bytes.length < 10 || bytes.toString('latin1', 0, 6) !== '\x93NUMPY' || bytes[6] !== 1) throw new Error('DEPTH_NPY_UNSUPPORTED');
	const start = 10 + bytes.readUInt16LE(8);
	const header = bytes.toString('latin1', 10, start);
	const shape = /'shape':\s*\((\d+),\s*(\d+)\)/.exec(header);
	if (!shape || !header.includes("'<f4'") || !header.includes("'fortran_order': False")) throw new Error('DEPTH_NPY_UNSUPPORTED');
	const height = Number(shape[1]);
	const width = Number(shape[2]);
	if (bytes.length !== start + width * height * 4) throw new Error('DEPTH_NPY_LENGTH_MISMATCH');
	const data = new Float32Array(width * height);
	for (let i = 0; i < data.length; i++) data[i] = bytes.readFloatLE(start + i * 4);
	return { width, height, data };
}

/** Area average onto a (cols+1) x (rows+1) vertex grid, then min/max scaled to 0..1. */
export function sampleDepthGridV1(depth: { width: number; height: number; data: Float32Array }, cols: number, rows: number) {
	const out = new Float32Array((cols + 1) * (rows + 1));
	for (let r = 0; r <= rows; r++) {
		const y0 = Math.floor((r * depth.height) / (rows + 1));
		const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * depth.height) / (rows + 1)));
		for (let c = 0; c <= cols; c++) {
			const x0 = Math.floor((c * depth.width) / (cols + 1));
			const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * depth.width) / (cols + 1)));
			let sum = 0;
			for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += depth.data[y * depth.width + x]!;
			out[r * (cols + 1) + c] = sum / ((y1 - y0) * (x1 - x0));
		}
	}
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of out) {
		if (!Number.isFinite(v)) throw new Error('DEPTH_NOT_FINITE');
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
	}
	const span = Math.max(hi - lo, 1e-6);
	return out.map((v) => Math.min(1, Math.max(0, (v - lo) / span)));
}

export async function produceSpatialPrimitiveV1(input: {
	evidenceId: string;
	caseId: string | null;
	bucket: string;
	sourceBytes: Buffer;
	sourceRevision: string;
	python?: string;
	script?: string;
}) {
	const work = await mkdtemp(join(tmpdir(), 'spatial-slice-'));
	try {
		const imagePath = join(work, 'source.bin');
		await writeFile(imagePath, input.sourceBytes);
		const depth = await produceDepthAttachmentPlanV1(
			{
				evidenceId: input.evidenceId,
				caseId: input.caseId,
				bucket: input.bucket,
				imagePath,
				sourceBytes: input.sourceBytes,
				currentSourceRevision: input.sourceRevision,
				outDir: work
			},
			{
				python: resolveDepthPythonExecutableV1(input.python),
				script: input.script ?? resolve(process.cwd(), '../python/atlas_depth_anything_v1.py'),
				timeoutMs: 600_000,
				// CPU only: the GPU belongs to the running llama-server.
				runner: async (request) => {
					const result = await spawnDepthWorker({ ...request, env: { ...process.env, CUDA_VISIBLE_DEVICES: '' } });
					if (result.exitCode !== 0) {
						const detail = sanitizeDepthWorkerStderrV1(result.stderr);
						throw new Error(detail ? `DEPTH_WORKER_FAILED_EXIT_${result.exitCode}: ${detail}` : `DEPTH_WORKER_FAILED_EXIT_${result.exitCode}`);
					}
					return result;
				}
			}
		);
		const npy = await readFile(join(work, 'depth.npy'));
		return buildSpatialPrimitiveV1(
			{
				evidenceId: input.evidenceId,
				sourceRevision: input.sourceRevision,
				modelId: DEPTH_MODEL_ID_V1,
				modelRevision: depth.receipt.model.revision,
				depthSha256: `sha256:${createHash('sha256').update(npy).digest('hex')}`,
				imageWidth: depth.receipt.input.width,
				imageHeight: depth.receipt.input.height,
				parameters: PARAMETERS
			},
			sampleDepthGridV1(parseDepthNpyV1(npy), PARAMETERS.cols, PARAMETERS.rows)
		);
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}
