// @vitest-environment node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	SOURCE_CLASS_OBSERVED_V1,
	SOURCE_CLASS_SYNTHETIC_V1
} from './chr3d-world-tile-codec-v1.js';
import {
	PSW_PACKET_HEADER_BYTES_V1,
	UNBOUND_EVIDENCE_ORDINAL_V1,
	assembleWorldPacketV1,
	decodeWorldPacketV1,
	type WorldPacketInputV1
} from './world-packet-v1.js';

function runAsync(
	cmd: string,
	args: string[],
	opts: { cwd?: string; input?: string } = {}
): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, {
			cwd: opts.cwd,
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true
		});
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (chunk) => {
			stdout += chunk;
		});
		child.stderr.on('data', (chunk) => {
			stderr += chunk;
		});
		child.on('error', reject);
		child.on('close', (code) => {
			if (code !== 0) {
				reject(new Error(`Command failed (${code}): ${cmd} ${args.join(' ')}\n${stderr}${stdout}`));
			} else {
				resolve(stdout.trim());
			}
		});
		if (opts.input !== undefined) child.stdin.end(opts.input);
		else child.stdin.end();
	});
}

const repoRoot = path.resolve(process.cwd(), '..');
const cppDir = path.join(repoRoot, 'simd-bridge', 'cpp');
const harness = path.join(cppDir, 'world_packet_v1_parity.cpp');
const wasmHarness = path.join(cppDir, 'world_packet_v1_wasm.cpp');
const VCVARS =
	'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat';
const CLANG = 'C:\\Program Files\\LLVM\\bin\\clang++.exe';
const hasMsvc = process.platform === 'win32' && existsSync(VCVARS);
const hasClang = hasMsvc && existsSync(CLANG);
const hasWslGpp = process.platform === 'win32';
const toWslPath = (p: string) =>
	p.replace(/^([A-Za-z]):[\\/]/, (_, d: string) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/');

const VALID_SHA = 'a'.repeat(64);
const SAMPLE_INPUT: WorldPacketInputV1 = {
	anchorLatDeg: 37.7749,
	anchorLonDeg: -122.4194,
	tileWidthM: 100,
	quantBits: 16,
	grids: [
		{
			layerId: 1,
			width: 4,
			height: 4,
			bitsPerCell: 4,
			cells: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
		}
	],
	buildings: [
		{
			buildingId: 101,
			tileX: -2,
			tileY: 3,
			localXMm: 12000,
			localZMm: 24000,
			heightCm: 850,
			floors: 2,
			roofArchetype: 1,
			facadeDictId: 4,
			paletteId: 2,
			sourceClass: SOURCE_CLASS_OBSERVED_V1,
			yawQ16: 16384,
			roomTemplateId: 0,
			seed: 42,
			evidenceOrdinal: 0
		},
		{
			buildingId: 102,
			tileX: 0,
			tileY: 0,
			localXMm: 5000,
			localZMm: 5000,
			heightCm: 420,
			floors: 1,
			roofArchetype: 0,
			facadeDictId: 0,
			paletteId: 1,
			sourceClass: SOURCE_CLASS_SYNTHETIC_V1,
			yawQ16: 0,
			roomTemplateId: 0,
			seed: 99
		}
	],
	footprints: [
		{
			buildingId: 101,
			ringXZ: [[0, 0], [5, 0.01], [10, 0], [10, 8], [0, 8], [0, 0]]
		}
	],
	evidenceDict: [
		{ ordinal: 0, evidenceId: 'ev-exhibit-01', sourceRevision: 'rev-1', contentSha256: VALID_SHA }
	]
};

describe('PSW1 native packet parity (TypeScript, Python, MSVC, clang, WSL g++, wasm32)', () => {
	const tsPacket = assembleWorldPacketV1(SAMPLE_INPUT);
	const expectedSummary = `OK ${tsPacket.bytes.byteLength} ${tsPacket.payloadSha256} 1 1 2 1 1 1 0 1`;

	it('TypeScript and Python produce byte-identical PSW1 packets and decode cleanly', async () => {
		const dec = decodeWorldPacketV1(tsPacket.bytes);
		expect(dec.payloadSha256).toBe(tsPacket.payloadSha256);

		const script = [
			'import json, sys',
			'sys.path.insert(0, "python")',
			'from atlas_compute.world_packet_v1 import assemble_world_packet_v1, decode_world_packet_v1',
			'payload = json.load(sys.stdin)',
			'res = assemble_world_packet_v1(payload)',
			'dec = decode_world_packet_v1(res["bytes"])',
			'print(json.dumps({"hex": res["bytes"].hex(), "sha": res["payloadSha256"], "counts": dec["sourceClassCounts"], "total": dec["totalBytes"]}))'
		].join('\n');

		const out = JSON.parse(
			await runAsync('py', ['-3.13', '-c', script], {
				cwd: repoRoot,
				input: JSON.stringify(SAMPLE_INPUT)
			})
		);
		expect(out.hex).toBe(Buffer.from(tsPacket.bytes).toString('hex'));
		expect(out.sha).toBe(tsPacket.payloadSha256);
		expect(out.counts).toEqual({ synthetic: 1, inferred: 0, observed: 1 });
		expect(out.total).toBe(tsPacket.bytes.byteLength);
	});

	const compilers = [
		{
			name: 'MSVC',
			available: hasMsvc,
			command: (exe: string, obj: string) =>
				`cl /nologo /EHsc /W4 /WX /std:c++20 /I "${cppDir}" "${harness}" /Fo"${obj}" /Fe"${exe}"`
		},
		{
			name: 'clang',
			available: hasClang,
			command: (exe: string) =>
				`"${CLANG}" -std=c++20 -Wall -Wextra -Werror -I "${cppDir}" "${harness}" -o "${exe}"`
		}
	];

	for (const compiler of compilers) {
		describe.skipIf(!compiler.available)(`${compiler.name} PSW1 build`, () => {
			let dir = '';
			let exe = '';
			let goodPath = '';
			const run = (args: string[]) => runAsync(exe, args);

			beforeAll(async () => {
				dir = mkdtempSync(path.join(os.tmpdir(), 'psw1-parity-'));
				exe = path.join(dir, 'harness.exe');
				goodPath = path.join(dir, 'good.psw1');
				writeFileSync(goodPath, tsPacket.bytes);
				const bat = path.join(dir, 'build.bat');
				writeFileSync(
					bat,
					`@echo off\r\ncall "${VCVARS}" >nul 2>&1\r\n${compiler.command(exe, path.join(dir, 'harness.obj'))}\r\n`
				);
				await runAsync('cmd', ['/c', bat], { cwd: dir });
			}, 120_000);

			it('decodes and round-trips TS PSW1 bytes identically', async () => {
				const outPath = path.join(dir, 'rt.psw1');
				expect(await run(['decode', goodPath])).toBe(expectedSummary);
				expect(await run(['roundtrip', goodPath, outPath])).toBe(expectedSummary);
				expect(Buffer.from(readFileSync(outPath)).toString('hex')).toBe(
					Buffer.from(tsPacket.bytes).toString('hex')
				);
			});

			it('rejects bad magic, reserved nonzero, tampered payload, and truncation', async () => {
				const badMagic = new Uint8Array(tsPacket.bytes);
				badMagic[0] ^= 0x01;
				const badMagicPath = path.join(dir, 'bad-magic.psw1');
				writeFileSync(badMagicPath, badMagic);
				expect(await run(['decode', badMagicPath])).toBe('REJECT:PSW_PACKET_BAD_MAGIC');

				const badRes = new Uint8Array(tsPacket.bytes);
				badRes[44] = 1;
				const badResPath = path.join(dir, 'bad-res.psw1');
				writeFileSync(badResPath, badRes);
				expect(await run(['decode', badResPath])).toBe('REJECT:PSW_HEADER_RESERVED_NONZERO');

				const tampered = new Uint8Array(tsPacket.bytes);
				tampered[tampered.length - 1] ^= 0x01;
				const tamperedPath = path.join(dir, 'tampered.psw1');
				writeFileSync(tamperedPath, tampered);
				expect(await run(['decode', tamperedPath])).toBe('REJECT:PSW_PAYLOAD_SHA256_MISMATCH');

				const truncPath = path.join(dir, 'trunc.psw1');
				writeFileSync(truncPath, tsPacket.bytes.subarray(0, 40));
				expect(await run(['decode', truncPath])).toBe('REJECT:PSW_PACKET_TOO_SHORT');
			});
		});
	}

	describe.skipIf(!hasWslGpp)('WSL g++ 13.3.0 PSW1 build', () => {
		let wslAvailable = false;
		let dir = '';
		let wslExe = '';
		let goodPath = '';
		const run = (args: string[]) => runAsync('wsl', [wslExe, ...args]);

		beforeAll(async () => {
			try {
				await runAsync('wsl', ['which', 'g++']);
				wslAvailable = true;
			} catch {
				wslAvailable = false;
				return;
			}
			dir = mkdtempSync(path.join(os.tmpdir(), 'psw1-wsl-'));
			wslExe = `/tmp/psw1-parity-${process.pid}`;
			goodPath = path.join(dir, 'good.psw1');
			writeFileSync(goodPath, tsPacket.bytes);
			await runAsync('wsl', [
				'g++', '-std=c++20', '-Wall', '-Wextra', '-Werror',
				'-I', toWslPath(cppDir), toWslPath(harness), '-o', wslExe
			]);
		}, 120_000);

		it('decodes and round-trips TS PSW1 bytes identically under WSL g++', async () => {
			if (!wslAvailable) return;
			const outPath = path.join(dir, 'rt.psw1');
			expect(await run(['decode', toWslPath(goodPath)])).toBe(expectedSummary);
			expect(await run(['roundtrip', toWslPath(goodPath), toWslPath(outPath)])).toBe(expectedSummary);
			expect(Buffer.from(readFileSync(outPath)).toString('hex')).toBe(
				Buffer.from(tsPacket.bytes).toString('hex')
			);
		});

		it('rejects bad magic, reserved nonzero, tampered payload, and truncation under WSL g++', async () => {
			if (!wslAvailable) return;
			const badMagic = new Uint8Array(tsPacket.bytes);
			badMagic[0] ^= 0x01;
			const badMagicPath = path.join(dir, 'bad-magic.psw1');
			writeFileSync(badMagicPath, badMagic);
			expect(await run(['decode', toWslPath(badMagicPath)])).toBe('REJECT:PSW_PACKET_BAD_MAGIC');

			const badRes = new Uint8Array(tsPacket.bytes);
			badRes[44] = 1;
			const badResPath = path.join(dir, 'bad-res.psw1');
			writeFileSync(badResPath, badRes);
			expect(await run(['decode', toWslPath(badResPath)])).toBe('REJECT:PSW_HEADER_RESERVED_NONZERO');

			const tampered = new Uint8Array(tsPacket.bytes);
			tampered[tampered.length - 1] ^= 0x01;
			const tamperedPath = path.join(dir, 'tampered.psw1');
			writeFileSync(tamperedPath, tampered);
			expect(await run(['decode', toWslPath(tamperedPath)])).toBe('REJECT:PSW_PAYLOAD_SHA256_MISMATCH');

			const truncPath = path.join(dir, 'trunc.psw1');
			writeFileSync(truncPath, tsPacket.bytes.subarray(0, 40));
			expect(await run(['decode', toWslPath(truncPath)])).toBe('REJECT:PSW_PACKET_TOO_SHORT');
		});
	});

	describe.skipIf(!hasClang)('clang++ wasm32 freestanding PSW1 build (explicit export_name, --no-wasm-opt)', () => {
		interface PswWasmExports {
			memory: WebAssembly.Memory;
			psw1_buffer_cap: () => number;
			psw1_input_ptr: () => number;
			psw1_output_ptr: () => number;
			psw1_output_len: () => number;
			psw1_sha256_ptr: () => number;
			psw1_error_code: () => number;
			psw1_error_name_ptr: (code: number) => number;
			psw1_sha256: (inLen: number) => number;
			psw1_decode: (inLen: number) => number;
			psw1_roundtrip: (inLen: number) => number;
			psw1_summary_u32: (idx: number) => number;
		}
		let exports: PswWasmExports;
		let exportNames: string[] = [];

		const readCString = (ptr: number): string => {
			const mem = new Uint8Array(exports.memory.buffer);
			let end = ptr >>> 0;
			while (end < mem.length && mem[end] !== 0) end++;
			return Buffer.from(mem.subarray(ptr >>> 0, end)).toString('utf8');
		};
		const writeInput = (bytes: Uint8Array): void => {
			new Uint8Array(exports.memory.buffer).set(bytes, exports.psw1_input_ptr() >>> 0);
		};
		const readShaHex = (): string => {
			const ptr = exports.psw1_sha256_ptr() >>> 0;
			return Buffer.from(new Uint8Array(exports.memory.buffer, ptr, 32)).toString('hex');
		};

		beforeAll(async () => {
			const dir = mkdtempSync(path.join(os.tmpdir(), 'psw1-wasm-'));
			const wasmPath = path.join(dir, 'psw1.wasm');
			// Explicit export_name attributes only — intentionally NO -Wl,--export-all.
			await runAsync(CLANG, [
				'--target=wasm32', '-O2', '-fno-builtin', '-nostdlib', '--no-wasm-opt',
				'-std=c++20', '-Wall', '-Wextra', '-Werror',
				'-Wl,--no-entry',
				'-I', cppDir, wasmHarness, '-o', wasmPath
			]);
			const mod = await WebAssembly.instantiate(readFileSync(wasmPath), {});
			exports = mod.instance.exports as unknown as PswWasmExports;
			exportNames = Object.keys(mod.instance.exports).sort();
		}, 120_000);

		it('exposes only explicit psw1_* ABI symbols with zero C++ mangling or libc leakage', () => {
			expect(exportNames).toEqual([
				'memory',
				'psw1_arena_base_v1',
				'psw1_arena_size_v1',
				'psw1_buffer_cap',
				'psw1_decode',
				'psw1_decode_header_v1',
				'psw1_encode_v1',
				'psw1_encoded_size_v1',
				'psw1_error_code',
				'psw1_error_name_ptr',
				'psw1_header_size_v1',
				'psw1_input_ptr',
				'psw1_max_packet_bytes_v1',
				'psw1_output_len',
				'psw1_output_ptr',
				'psw1_roundtrip',
				'psw1_sha256',
				'psw1_sha256_ptr',
				'psw1_sha256_repeat_v1',
				'psw1_sha256_v1',
				'psw1_summary_u32',
				'psw1_validate_v1',
				'psw1_version_v1'
			]);
		});

		it('matches Node SHA-256 and decodes/round-trips TS PSW1 bytes identically in WebAssembly', () => {
			// Empty SHA-256 vector
			expect(exports.psw1_sha256(0)).toBe(1);
			expect(readShaHex()).toBe(createHash('sha256').update(Buffer.alloc(0)).digest('hex'));

			// Payload SHA-256 vector
			const payload = tsPacket.bytes.subarray(PSW_PACKET_HEADER_BYTES_V1);
			writeInput(payload);
			expect(exports.psw1_sha256(payload.byteLength)).toBe(1);
			expect(readShaHex()).toBe(tsPacket.payloadSha256);

			// Decode & byte-identical round-trip
			writeInput(tsPacket.bytes);
			expect(exports.psw1_decode(tsPacket.bytes.byteLength)).toBe(1);
			const summary = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => exports.psw1_summary_u32(i));
			expect(summary).toEqual([tsPacket.bytes.byteLength, 1, 1, 2, 1, 1, 1, 0, 1, 1]);
			expect(readShaHex()).toBe(tsPacket.payloadSha256);

			expect(exports.psw1_roundtrip(tsPacket.bytes.byteLength)).toBe(1);
			const outLen = exports.psw1_output_len() >>> 0;
			expect(outLen).toBe(tsPacket.bytes.byteLength);
			const outBytes = new Uint8Array(exports.memory.buffer, exports.psw1_output_ptr() >>> 0, outLen);
			expect(Buffer.from(outBytes).toString('hex')).toBe(Buffer.from(tsPacket.bytes).toString('hex'));
		});

		it('rejects bad magic, reserved nonzero, tampered SHA, truncation, missing observed evidence, and over-cap in WASM', () => {
			const expectReject = (bytes: Uint8Array, expectedErr: string, lenOverride?: number) => {
				if (lenOverride === undefined) writeInput(bytes);
				expect(exports.psw1_decode(lenOverride ?? bytes.byteLength)).toBe(0);
				expect(readCString(exports.psw1_error_name_ptr(exports.psw1_error_code()))).toBe(expectedErr);
			};

			const badMagic = new Uint8Array(tsPacket.bytes);
			badMagic[0] ^= 0x01;
			expectReject(badMagic, 'PSW_PACKET_BAD_MAGIC');

			const badRes = new Uint8Array(tsPacket.bytes);
			badRes[44] = 1;
			expectReject(badRes, 'PSW_HEADER_RESERVED_NONZERO');

			const tampered = new Uint8Array(tsPacket.bytes);
			tampered[tampered.length - 1] ^= 0x01;
			expectReject(tampered, 'PSW_PAYLOAD_SHA256_MISMATCH');

			expectReject(tsPacket.bytes.subarray(0, 40), 'PSW_PACKET_TOO_SHORT');

			// Over static scratch cap
			expectReject(new Uint8Array(0), 'PSW_PACKET_OVER_MAX_BUDGET', exports.psw1_buffer_cap() + 1);

			// Valid SHA-256 over a mutated payload where observed building 101 loses its evidenceOrdinal
			const missingObs = new Uint8Array(tsPacket.bytes);
			// Layout: 80B header + (10B grid hdr + 8B 4x4 4bpp grid) + 32B desc + 2B evidenceOrdinal
			const ordOff = PSW_PACKET_HEADER_BYTES_V1 + 18 + 32;
			const dv = new DataView(missingObs.buffer);
			dv.setUint16(ordOff, UNBOUND_EVIDENCE_ORDINAL_V1, true);
			const recomputed = createHash('sha256')
				.update(missingObs.subarray(PSW_PACKET_HEADER_BYTES_V1))
				.digest();
			missingObs.set(recomputed, 48);
			expectReject(missingObs, 'PSW_OBSERVED_MISSING_EVIDENCE');
		});
	});
});
