// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	SOURCE_CLASS_OBSERVED_V1,
	SOURCE_CLASS_SYNTHETIC_V1
} from './chr3d-world-tile-codec-v1.js';
import {
	assembleWorldPacketV1,
	decodeWorldPacketV1,
	type WorldPacketInputV1
} from './world-packet-v1.js';

const repoRoot = path.resolve(process.cwd(), '..');
const cppDir = path.join(repoRoot, 'simd-bridge', 'cpp');
const harness = path.join(cppDir, 'world_packet_v1_parity.cpp');
const VCVARS =
	'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat';
const CLANG = 'C:\\Program Files\\LLVM\\bin\\clang++.exe';
const hasMsvc = process.platform === 'win32' && existsSync(VCVARS);
const hasClang = hasMsvc && existsSync(CLANG);
const hasWslGpp = (() => {
	if (process.platform !== 'win32') return false;
	try {
		execFileSync('wsl', ['which', 'g++'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();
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

describe('PSW1 native packet parity (TypeScript, Python, MSVC, clang)', () => {
	const tsPacket = assembleWorldPacketV1(SAMPLE_INPUT);
	const expectedSummary = `OK ${tsPacket.bytes.byteLength} ${tsPacket.payloadSha256} 1 1 2 1 1 1 0 1`;

	it('TypeScript and Python produce byte-identical PSW1 packets and decode cleanly', () => {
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
			execFileSync('py', ['-3.13', '-c', script], {
				cwd: repoRoot,
				input: JSON.stringify(SAMPLE_INPUT),
				encoding: 'utf8'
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
			const run = (args: string[]) => execFileSync(exe, args, { encoding: 'utf8' }).trim();

			beforeAll(() => {
				dir = mkdtempSync(path.join(os.tmpdir(), 'psw1-parity-'));
				exe = path.join(dir, 'harness.exe');
				goodPath = path.join(dir, 'good.psw1');
				writeFileSync(goodPath, tsPacket.bytes);
				const bat = path.join(dir, 'build.bat');
				writeFileSync(
					bat,
					`@echo off\r\ncall "${VCVARS}" >nul 2>&1\r\n${compiler.command(exe, path.join(dir, 'harness.obj'))}\r\n`
				);
				execFileSync('cmd', ['/c', bat], { cwd: dir, encoding: 'utf8' });
			}, 120_000);

			it('decodes and round-trips TS PSW1 bytes identically', () => {
				const outPath = path.join(dir, 'rt.psw1');
				expect(run(['decode', goodPath])).toBe(expectedSummary);
				expect(run(['roundtrip', goodPath, outPath])).toBe(expectedSummary);
				expect(Buffer.from(readFileSync(outPath)).toString('hex')).toBe(
					Buffer.from(tsPacket.bytes).toString('hex')
				);
			});

			it('rejects bad magic, reserved nonzero, tampered payload, and truncation', () => {
				const badMagic = new Uint8Array(tsPacket.bytes);
				badMagic[0] ^= 0x01;
				const badMagicPath = path.join(dir, 'bad-magic.psw1');
				writeFileSync(badMagicPath, badMagic);
				expect(run(['decode', badMagicPath])).toBe('REJECT:PSW_PACKET_BAD_MAGIC');

				const badRes = new Uint8Array(tsPacket.bytes);
				badRes[44] = 1;
				const badResPath = path.join(dir, 'bad-res.psw1');
				writeFileSync(badResPath, badRes);
				expect(run(['decode', badResPath])).toBe('REJECT:PSW_HEADER_RESERVED_NONZERO');

				const tampered = new Uint8Array(tsPacket.bytes);
				tampered[tampered.length - 1] ^= 0x01;
				const tamperedPath = path.join(dir, 'tampered.psw1');
				writeFileSync(tamperedPath, tampered);
				expect(run(['decode', tamperedPath])).toBe('REJECT:PSW_PAYLOAD_SHA256_MISMATCH');

				const truncPath = path.join(dir, 'trunc.psw1');
				writeFileSync(truncPath, tsPacket.bytes.subarray(0, 40));
				expect(run(['decode', truncPath])).toBe('REJECT:PSW_PACKET_TOO_SHORT');
			});
		});
	}

	describe.skipIf(!hasWslGpp)('WSL g++ 13.3.0 PSW1 build', () => {
		let dir = '';
		let wslExe = '';
		let goodPath = '';
		const run = (args: string[]) => execFileSync('wsl', [wslExe, ...args], { encoding: 'utf8' }).trim();

		beforeAll(() => {
			dir = mkdtempSync(path.join(os.tmpdir(), 'psw1-wsl-'));
			wslExe = `/tmp/psw1-parity-${process.pid}`;
			goodPath = path.join(dir, 'good.psw1');
			writeFileSync(goodPath, tsPacket.bytes);
			execFileSync(
				'wsl',
				['g++', '-std=c++20', '-Wall', '-Wextra', '-Werror', '-I', toWslPath(cppDir), toWslPath(harness), '-o', wslExe],
				{ encoding: 'utf8' }
			);
		}, 120_000);

		it('decodes and round-trips TS PSW1 bytes identically under WSL g++', () => {
			const outPath = path.join(dir, 'rt.psw1');
			expect(run(['decode', toWslPath(goodPath)])).toBe(expectedSummary);
			expect(run(['roundtrip', toWslPath(goodPath), toWslPath(outPath)])).toBe(expectedSummary);
			expect(Buffer.from(readFileSync(outPath)).toString('hex')).toBe(
				Buffer.from(tsPacket.bytes).toString('hex')
			);
		});

		it('rejects bad magic, reserved nonzero, tampered payload, and truncation under WSL g++', () => {
			const badMagic = new Uint8Array(tsPacket.bytes);
			badMagic[0] ^= 0x01;
			const badMagicPath = path.join(dir, 'bad-magic.psw1');
			writeFileSync(badMagicPath, badMagic);
			expect(run(['decode', toWslPath(badMagicPath)])).toBe('REJECT:PSW_PACKET_BAD_MAGIC');

			const badRes = new Uint8Array(tsPacket.bytes);
			badRes[44] = 1;
			const badResPath = path.join(dir, 'bad-res.psw1');
			writeFileSync(badResPath, badRes);
			expect(run(['decode', toWslPath(badResPath)])).toBe('REJECT:PSW_HEADER_RESERVED_NONZERO');

			const tampered = new Uint8Array(tsPacket.bytes);
			tampered[tampered.length - 1] ^= 0x01;
			const tamperedPath = path.join(dir, 'tampered.psw1');
			writeFileSync(tamperedPath, tampered);
			expect(run(['decode', toWslPath(tamperedPath)])).toBe('REJECT:PSW_PAYLOAD_SHA256_MISMATCH');

			const truncPath = path.join(dir, 'trunc.psw1');
			writeFileSync(truncPath, tsPacket.bytes.subarray(0, 40));
			expect(run(['decode', toWslPath(truncPath)])).toBe('REJECT:PSW_PACKET_TOO_SHORT');
		});
	});
});
