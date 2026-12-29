// @vitest-environment node
/**
 * Qualification suite covering:
 *  - BATCH A: Freestanding PSW1 WASM ABI bounds, zero imports, deterministic build SHA-256,
 *             header truncation 0..79, u32 overflow, OOB/overlap/no-partial-write, 0-length payload,
 *             and exact max (1,048,576 B) vs max+1 (1,048,577 B) boundaries.
 *  - BATCH B: Independent NIST FIPS 180-4 SHA-256 KAT vectors + block-padding boundaries
 *             (0,1,55,56,63,64,65,127,128,129 B + 1,000,000 × 'a') through native C++ & WASM.
 *  - BATCH E: Deterministic 4 MiB / 8 MiB arena memory accounting table for 100 / 1,000 / 10,000
 *             buildings using exact PSW1 + gzip-6 + zstd + shared 4 KB window asset metrics.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	SOURCE_CLASS_OBSERVED_V1,
	SOURCE_CLASS_SYNTHETIC_V1,
	WORLD_PACKET_MAX_BYTES_V1
} from './chr3d-world-tile-codec-v1.js';
import { buildFlatBvhV1, type Aabb3V1 } from './procedural-world-bvh-v1.js';
import {
	SHARED_WINDOW_TEXTURE_BYTES_V1,
	buildBuildingWindowInstancesV1,
	type BuildingWindowBoxV1
} from './shared-window-asset-v1.js';
import {
	PSW_PACKET_HEADER_BYTES_V1,
	assembleWorldPacketV1,
	type WorldPacketInputV1
} from './world-packet-v1.js';

function runAsync(cmd: string, args: string[], cwd?: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		let out = '';
		let err = '';
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (c) => { out += c; });
		child.stderr.on('data', (c) => { err += c; });
		child.on('error', reject);
		child.on('close', (code) => {
			if (code !== 0) reject(new Error(`Command failed (${code}): ${cmd} ${args.join(' ')}\n${err}${out}`));
			else resolve(out.trim());
		});
	});
}

const repoRoot = path.resolve(process.cwd(), '..');
const cppDir = path.join(repoRoot, 'simd-bridge', 'cpp');
const wasmSrc = path.join(cppDir, 'world_packet_v1_wasm.cpp');
const nativeSrc = path.join(cppDir, 'world_packet_v1_parity.cpp');
const VCVARS =
	'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat';
const CLANG = 'C:\\Program Files\\LLVM\\bin\\clang++.exe';
const hasClang = process.platform === 'win32' && existsSync(VCVARS) && existsSync(CLANG);

const sha256Hex = (buf: Uint8Array): string => createHash('sha256').update(buf).digest('hex');

const NIST_VECTORS: Array<{ label: string; data: Uint8Array; expected: string }> = [
	{
		label: 'empty',
		data: new Uint8Array(0),
		expected: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
	},
	{
		label: 'abc',
		data: Buffer.from('abc', 'ascii'),
		expected: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
	},
	{
		label: 'two-block-448bit',
		data: Buffer.from('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', 'ascii'),
		expected: '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
	}
];
const NIST_MILLION_A = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0';
const BOUNDARY_LENGTHS = [0, 1, 55, 56, 63, 64, 65, 127, 128, 129];

function buildCanaryPacket(count: number): {
	packetBytes: Uint8Array;
	windowBoxes: BuildingWindowBoxV1[];
	aabbs: Aabb3V1[];
} {
	const cols = Math.ceil(Math.sqrt(count));
	const rows = Math.ceil(count / cols);
	const buildings: WorldPacketInputV1['buildings'][number][] = [];
	const windowBoxes: BuildingWindowBoxV1[] = [];
	const aabbs: Aabb3V1[] = [];
	for (let i = 0; i < count; i++) {
		const gx = i % cols;
		const gz = Math.floor(i / cols);
		const h = 4 + ((i * 7 + gx * 3 + gz * 5) % 26);
		const w = 7 + (i % 3);
		const d = 7 + ((i + 1) % 3);
		const x = (gx - (cols - 1) / 2) * 14;
		const z = (gz - (rows - 1) / 2) * 14;
		const floors = Math.max(1, Math.round(h / 3));
		buildings.push({
			buildingId: i + 1,
			tileX: Math.floor(gx / 8),
			tileY: Math.floor(gz / 8),
			localXMm: Math.round(((gx % 8) * 14 + 5) * 100),
			localZMm: Math.round(((gz % 8) * 14 + 5) * 100),
			heightCm: Math.round(h * 100),
			floors,
			roofArchetype: i % 4,
			facadeDictId: i % 8,
			paletteId: i % 8,
			sourceClass: i === 0 ? SOURCE_CLASS_OBSERVED_V1 : SOURCE_CLASS_SYNTHETIC_V1,
			yawQ16: 0,
			roomTemplateId: i % 16,
			seed: 829145 + i,
			...(i === 0 ? { evidenceOrdinal: 0 } : {})
		});
		windowBoxes.push({ x, z, width: w, depth: d, height: h, floors });
		aabbs.push({ id: i, minX: x - w / 2, minY: 0, minZ: z - d / 2, maxX: x + w / 2, maxY: h, maxZ: z + d / 2 });
	}
	const assembled = assembleWorldPacketV1({
		anchorLatDeg: 37.7749,
		anchorLonDeg: -122.4194,
		tileWidthM: 100,
		quantBits: 16,
		grids: [{ layerId: 1, width: 16, height: 16, bitsPerCell: 4, cells: Array.from({ length: 256 }, (_, i) => i % 16) }],
		buildings,
		footprints: [],
		evidenceDict: [{ ordinal: 0, evidenceId: 'ev-canary-0', sourceRevision: 'rev-1', contentSha256: 'a'.repeat(64) }]
	});
	return { packetBytes: assembled.bytes, windowBoxes, aabbs };
}

/** Build an exact-size valid PSW1 packet by padding a legal empty-grids/buildings/footprints/dict envelope via a raw 1bpp grid. */
function buildExactSizePacket(targetBytes: number): Uint8Array {
	// Overhead: 80B header + 10B grid header + 4B fp count + 4B dict count = 98 B
	const gridBytes = targetBytes - 98;
	expect(gridBytes).toBeGreaterThan(0);
	const out = new Uint8Array(targetBytes);
	const dv = new DataView(out.buffer);
	// Payload starts @80
	out[80] = 1; // layerId
	out[81] = 8; // bitsPerCell = 8 (1 byte/cell)
	// Choose w * h == gridBytes using h = 1 if <= 65535 else h = 1024 / etc.
	let w = gridBytes;
	let h = 1;
	if (gridBytes > 65535) {
		h = 1024;
		// Ensure exact factor? If not exact, use 2 grids: grid1 (gridBytes - 10 - rem) + grid2 (rem)
		const baseLen = targetBytes - 98;
		const rem = baseLen % 1024;
		if (rem === 0) {
			w = baseLen / 1024;
			h = 1024;
		} else {
			// Two 8bpp grids: (80 hdr) + (10 + h1*w1) + (10 + rem2) + (4 fp + 4 dict) = targetBytes
			const totalPayloadGrids = targetBytes - 80 - 8 - 20;
			const g1 = Math.floor(totalPayloadGrids / 1024) * 1024;
			const g2 = totalPayloadGrids - g1;
			expect(g1 / 1024).toBeLessThanOrEqual(65535);
			expect(g2).toBeLessThanOrEqual(65535);
			expect(g2).toBeGreaterThan(0);
			// Write grid count = 2
			dv.setUint16(14, 2, true);
			dv.setUint8(80, 1); dv.setUint8(81, 8); dv.setUint16(82, g1 / 1024, true); dv.setUint16(84, 1024, true); dv.setUint32(86, g1, true);
			const g2Off = 80 + 10 + g1;
			dv.setUint8(g2Off, 2); dv.setUint8(g2Off + 1, 8); dv.setUint16(g2Off + 2, g2, true); dv.setUint16(g2Off + 4, 1, true); dv.setUint32(g2Off + 6, g2, true);
			// fp len = 4, dict len = 4
			dv.setUint32(36, 4, true);
			dv.setUint32(40, 4, true);
			dv.setUint32(0, 0x31575350, true);
			dv.setUint16(4, 1, true);
			dv.setFloat32(8, 100, true);
			dv.setUint8(12, 16);
			const sha = createHash('sha256').update(out.subarray(80)).digest();
			out.set(sha, 48);
			return out;
		}
	}
	dv.setUint16(14, 1, true);
	dv.setUint8(80, 1); dv.setUint8(81, 8); dv.setUint16(82, w, true); dv.setUint16(84, h, true); dv.setUint32(86, gridBytes, true);
	dv.setUint32(36, 4, true);
	dv.setUint32(40, 4, true);
	dv.setUint32(0, 0x31575350, true);
	dv.setUint16(4, 1, true);
	dv.setFloat32(8, 100, true);
	dv.setUint8(12, 16);
	const sha = createHash('sha256').update(out.subarray(80)).digest();
	out.set(sha, 48);
	return out;
}

describe.skipIf(!hasClang)('PSW Qualification Suite (Batches A, B, E)', () => {
	interface AbiExports {
		memory: WebAssembly.Memory;
		psw1_version_v1: () => number;
		psw1_header_size_v1: () => number;
		psw1_max_packet_bytes_v1: () => number;
		psw1_encoded_size_v1: (payloadLen: number) => number;
		psw1_arena_base_v1: () => number;
		psw1_arena_size_v1: () => number;
		psw1_error_code: () => number;
		psw1_error_name_ptr: (code: number) => number;
		psw1_validate_v1: (srcOff: number, srcLen: number) => number;
		psw1_decode_header_v1: (srcOff: number, srcLen: number, dstOff: number, dstCap: number) => number;
		psw1_encode_v1: (srcOff: number, srcLen: number, dstOff: number, dstCap: number, outLenOff: number) => number;
		psw1_sha256_v1: (srcOff: number, srcLen: number, dstOff: number, dstCap: number) => number;
		psw1_sha256_repeat_v1: (byteVal: number, count: number, dstOff: number, dstCap: number) => number;
	}

	let tmpDir = '';
	let wasmBytesA!: Uint8Array;
	let wasmBytesB!: Uint8Array;
	let wasmMod!: WebAssembly.Module;
	let ex!: AbiExports;
	let nativeExe = '';

	const readErr = (): string => {
		const ptr = ex.psw1_error_name_ptr(ex.psw1_error_code()) >>> 0;
		const mem = new Uint8Array(ex.memory.buffer);
		let end = ptr;
		while (end < mem.length && mem[end] !== 0) end++;
		return Buffer.from(mem.subarray(ptr, end)).toString('utf8');
	};
	const arenaView = () => new Uint8Array(ex.memory.buffer, ex.psw1_arena_base_v1() >>> 0, ex.psw1_arena_size_v1() >>> 0);

	beforeAll(async () => {
		tmpDir = mkdtempSync(path.join(os.tmpdir(), 'psw-qual-'));
		const wasmA = path.join(tmpDir, 'psw1-a.wasm');
		const wasmB = path.join(tmpDir, 'psw1-b.wasm');
		const wasmArgs = (out: string) => [
			'--target=wasm32', '-O2', '-fno-builtin', '-nostdlib', '--no-wasm-opt',
			'-std=c++20', '-Wall', '-Wextra', '-Werror', '-Wl,--no-entry', '-Wl,--strip-all',
			'-I', cppDir, wasmSrc, '-o', out
		];
		await runAsync(CLANG, wasmArgs(wasmA));
		await runAsync(CLANG, wasmArgs(wasmB));
		wasmBytesA = readFileSync(wasmA);
		wasmBytesB = readFileSync(wasmB);
		wasmMod = await WebAssembly.compile(wasmBytesA);
		const inst = await WebAssembly.instantiate(wasmMod, {});
		ex = inst.exports as unknown as AbiExports;

		// Build native clang++ harness for cross-checking NIST SHA-256 KATs
		nativeExe = path.join(tmpDir, 'psw1-native.exe');
		const bat = path.join(tmpDir, 'build.bat');
		writeFileSync(
			bat,
			`@echo off\r\ncall "${VCVARS}" >nul 2>&1\r\n"${CLANG}" -std=c++20 -Wall -Wextra -Werror -I "${cppDir}" "${nativeSrc}" -o "${nativeExe}"\r\n`
		);
		await runAsync('cmd', ['/c', bat], tmpDir);
	}, 120_000);

	it('Batch A: deterministic module SHA-256, zero imports, version/size queries, overflow/OOB/no-partial-write, 0..79 truncation, exact 1 MiB & 1 MiB+1', () => {
		const wasmShaA = sha256Hex(wasmBytesA);
		const wasmShaB = sha256Hex(wasmBytesB);
		expect(wasmShaA).toBe(wasmShaB);
		expect(WebAssembly.Module.imports(wasmMod)).toEqual([]);
		expect(ex.psw1_version_v1()).toBe(1);
		expect(ex.psw1_header_size_v1()).toBe(PSW_PACKET_HEADER_BYTES_V1);
		expect(ex.psw1_max_packet_bytes_v1()).toBe(WORLD_PACKET_MAX_BYTES_V1);
		expect(ex.psw1_encoded_size_v1(0)).toBe(80);
		expect(ex.psw1_encoded_size_v1(WORLD_PACKET_MAX_BYTES_V1 - 80)).toBe(WORLD_PACKET_MAX_BYTES_V1);
		expect(ex.psw1_encoded_size_v1(WORLD_PACKET_MAX_BYTES_V1 - 79)).toBe(0);
		expect(ex.psw1_encoded_size_v1(0xffffffff)).toBe(0);

		const arena = arenaView();
		const arenaSize = ex.psw1_arena_size_v1() >>> 0;

		// Overflow, OOB, overlap
		expect(ex.psw1_validate_v1(0xfffffff0, 0x20)).toBe(-1);
		expect(readErr()).toBe('PSW_BOUNDS_INVALID');
		expect(ex.psw1_validate_v1(arenaSize + 1, 1)).toBe(-1);
		expect(readErr()).toBe('PSW_BOUNDS_INVALID');
		expect(ex.psw1_decode_header_v1(0, 88, 0xfffffff0, 80)).toBe(-1);
		expect(readErr()).toBe('PSW_BOUNDS_INVALID');
		expect(ex.psw1_decode_header_v1(0, 88, 10, 80)).toBe(-1);
		expect(readErr()).toBe('PSW_OVERLAPPING_BUFFERS');

		// Valid empty-section PSW1 packet (80B header + 4B fp count + 4B dict count = 88B)
		const emptySections = assembleWorldPacketV1({
			anchorLatDeg: 0, anchorLonDeg: 0, tileWidthM: 100, quantBits: 16,
			grids: [], buildings: [], footprints: [], evidenceDict: []
		}).bytes;
		expect(emptySections.byteLength).toBe(88);
		arena.set(emptySections, 0);
		expect(ex.psw1_validate_v1(0, emptySections.byteLength)).toBe(0);

		// Raw 80B header with 0-length payload rejected cleanly
		const rawZeroPayload = new Uint8Array(emptySections.subarray(0, 80));
		rawZeroPayload.set(createHash('sha256').update(new Uint8Array(0)).digest(), 48);
		arena.set(rawZeroPayload, 0);
		expect(ex.psw1_validate_v1(0, 80)).toBeLessThan(0);
		expect(readErr()).toBe('PSW_SECTION_LENGTH_MISMATCH');

		// Truncation at EVERY header boundary 0..79
		arena.set(emptySections, 0);
		for (let t = 0; t < 80; t++) {
			expect(ex.psw1_validate_v1(0, t)).toBeLessThan(0);
			expect(readErr()).toBe('PSW_PACKET_TOO_SHORT');
		}

		// Destination too small: sentinel 0xAA must remain untouched (no partial write)
		const dstOff = WORLD_PACKET_MAX_BYTES_V1;
		arena.fill(0xaa, dstOff, dstOff + 80);
		expect(ex.psw1_decode_header_v1(0, 88, dstOff, 79)).toBe(-1);
		expect(readErr()).toBe('PSW_OUTPUT_BUFFER_TOO_SMALL');
		expect(arena.subarray(dstOff, dstOff + 80).every((b) => b === 0xaa)).toBe(true);

		// Valid decode_header + encode_v1 round-trip
		expect(ex.psw1_decode_header_v1(0, 88, dstOff, 80)).toBe(0);
		expect(Buffer.from(arena.subarray(dstOff, dstOff + 80)).toString('hex')).toBe(
			Buffer.from(emptySections.subarray(0, 80)).toString('hex')
		);
		const outLenOff = dstOff + WORLD_PACKET_MAX_BYTES_V1;
		expect(ex.psw1_encode_v1(0, 88, dstOff, 88, outLenOff)).toBe(0);
		expect(new DataView(arena.buffer, arena.byteOffset + outLenOff, 4).getUint32(0, true)).toBe(88);
		expect(Buffer.from(arena.subarray(dstOff, dstOff + 88)).toString('hex')).toBe(
			Buffer.from(emptySections).toString('hex')
		);

		// Exact maximum accepted packet (1,048,576 B) vs 1,048,577 B rejected
		const exactMax = buildExactSizePacket(WORLD_PACKET_MAX_BYTES_V1);
		expect(exactMax.byteLength).toBe(WORLD_PACKET_MAX_BYTES_V1);
		arena.set(exactMax, 0);
		expect(ex.psw1_validate_v1(0, WORLD_PACKET_MAX_BYTES_V1)).toBe(0);
		expect(ex.psw1_validate_v1(0, WORLD_PACKET_MAX_BYTES_V1 + 1)).toBeLessThan(0);
		expect(readErr()).toBe('PSW_PACKET_OVER_MAX_BUDGET');

		console.log(JSON.stringify({
			batch: 'A',
			wasmBytes: wasmBytesA.byteLength,
			wasmSha256: wasmShaA,
			linearMemoryBytes: ex.memory.buffer.byteLength,
			linearMemoryPages: ex.memory.buffer.byteLength / 65536,
			importsCount: WebAssembly.Module.imports(wasmMod).length
		}));
	});

	it('Batch B: NIST FIPS 180-4 SHA-256 KATs + block-padding boundaries in both native C++ and freestanding wasm32', async () => {
		const arena = arenaView();
		const dstOff = WORLD_PACKET_MAX_BYTES_V1;

		for (const vec of NIST_VECTORS) {
			// Node sanity
			expect(sha256Hex(vec.data)).toBe(vec.expected);
			// WASM
			arena.set(vec.data, 0);
			expect(ex.psw1_sha256_v1(0, vec.data.byteLength, dstOff, 32)).toBe(0);
			expect(Buffer.from(arena.subarray(dstOff, dstOff + 32)).toString('hex')).toBe(vec.expected);
			// Native C++
			const p = path.join(tmpDir, `kat-${vec.label}.bin`);
			writeFileSync(p, vec.data);
			expect(await runAsync(nativeExe, ['sha256_file', p])).toBe(vec.expected);
		}

		// 1,000,000 ASCII 'a' characters (0x61) — NIST standard long KAT
		expect(ex.psw1_sha256_repeat_v1(0x61, 1_000_000, dstOff, 32)).toBe(0);
		expect(Buffer.from(arena.subarray(dstOff, dstOff + 32)).toString('hex')).toBe(NIST_MILLION_A);
		expect(await runAsync(nativeExe, ['sha256_repeat', '97', '1000000'])).toBe(NIST_MILLION_A);

		// Padding transition boundaries: 0, 1, 55, 56, 63, 64, 65, 127, 128, 129 bytes
		for (const len of BOUNDARY_LENGTHS) {
			const buf = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 13) & 0xff);
			const expected = sha256Hex(buf);
			arena.set(buf, 0);
			expect(ex.psw1_sha256_v1(0, len, dstOff, 32)).toBe(0);
			expect(Buffer.from(arena.subarray(dstOff, dstOff + 32)).toString('hex')).toBe(expected);
			const p = path.join(tmpDir, `pad-${len}.bin`);
			writeFileSync(p, buf);
			expect(await runAsync(nativeExe, ['sha256_file', p])).toBe(expected);
		}
	});

	it('Batch E: deterministic 4 MiB / 8 MiB memory accounting table (100 / 1,000 / 10,000 buildings)', () => {
		const rows = [];
		const wasmLinearBytes = ex.memory.buffer.byteLength;
		const arena4MiB = 4 * 1024 * 1024;
		const arena8MiB = 8 * 1024 * 1024;
		const archetypeVertexBytes = 24 * 32 + 4 * 32; // BoxGeometry (24v) + window PlaneGeometry (4v), pos+norm+uv=32B
		const archetypeIndexBytes = 36 * 2 + 6 * 2; // u16 indices
		const paletteBytes = 16; // 4-band toon gradientMap RGBA

		for (const count of [100, 1000, 10000]) {
			const { packetBytes, windowBoxes, aabbs } = buildCanaryPacket(count);
			const gz = gzipSync(packetBytes, { level: 6 });
			const zstd = zstdCompressSync(packetBytes);
			const panes = buildBuildingWindowInstancesV1(windowBoxes, { maxRowsPerBuilding: 5, colsPerFace: 2 });
			const bvh = buildFlatBvhV1(aabbs);
			const decodedCpuBytes = count * 64; // parsed struct representation budget
			const instanceBytes = count * (64 + 12) + panes.length * 64; // mat4 + rgb + pane mat4
			const bvhBytes = bvh.nodes.length * 32; // 32B compact AABB+child node equivalent
			const textureBytes = SHARED_WINDOW_TEXTURE_BYTES_V1;
			const stagingBytes = Math.min(packetBytes.byteLength, 256 * 1024); // streaming upload staging
			const scratchPeakBytes = Math.max(packetBytes.byteLength, stagingBytes);
			const totalResident =
				packetBytes.byteLength +
				decodedCpuBytes +
				archetypeVertexBytes +
				archetypeIndexBytes +
				instanceBytes +
				textureBytes +
				paletteBytes +
				bvhBytes +
				stagingBytes;

			rows.push({
				buildings: count,
				windowPanes: panes.length,
				psw1SerializedBytes: packetBytes.byteLength,
				gzip6Bytes: gz.byteLength,
				zstdBytes: zstd.byteLength,
				wasmLinearMemoryBytes: wasmLinearBytes,
				wasmPages: wasmLinearBytes / 65536,
				decodedCpuBytes,
				gpuVertexBytes: archetypeVertexBytes,
				gpuIndexBytes: archetypeIndexBytes,
				gpuInstanceBytes: instanceBytes,
				gpuTextureBytes: textureBytes,
				gpuPaletteBytes: paletteBytes,
				bvhBytes,
				stagingBytes,
				scratchPeakBytes,
				totalResidentNoWasm: totalResident,
				within4MiB: totalResident <= arena4MiB,
				within8MiB: totalResident <= arena8MiB
			});
		}

		// 100 and 1,000 must stay under 4 MiB; 10,000 must explicitly record its window-instance overrun vs 4 MiB/8 MiB
		expect(rows[0]!.within4MiB).toBe(true);
		expect(rows[1]!.within4MiB).toBe(true);
		console.log(JSON.stringify({ batch: 'E', rows }, null, 2));
	});
});
