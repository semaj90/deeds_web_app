// @vitest-environment node
/**
 * NATIVE-02: Live CPU-only Node-API (`<node_api.h>`, zero V8 headers) verification of
 * `simd-bridge/cpp/psw_chr3d_napi_v1.h` (the exact header mounted inside `binding.cc`).
 * Compiles a temporary `.node` binary against cached Node headers + `node.lib` via MSVC `/std:c++17`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	SOURCE_CLASS_OBSERVED_V1,
	SOURCE_CLASS_SYNTHETIC_V1,
	WORLD_PACKET_MAX_BYTES_V1
} from './chr3d-world-tile-codec-v1.js';
import {
	PSW_PACKET_HEADER_BYTES_V1,
	UNBOUND_EVIDENCE_ORDINAL_V1,
	assembleWorldPacketV1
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
const smokeSrc = path.join(cppDir, 'psw_chr3d_napi_v1_smoke.cc');
const VCVARS =
	'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat';
const nodeVer = process.version.replace(/^v/, '');
const nodeCacheDir = path.join(process.env.LOCALAPPDATA ?? '', 'node-gyp', 'Cache', nodeVer);
const nodeIncDir = path.join(nodeCacheDir, 'include', 'node');
const nodeLibPath = path.join(nodeCacheDir, 'x64', 'node.lib');
const canBuildNapi =
	process.platform === 'win32' &&
	existsSync(VCVARS) &&
	existsSync(path.join(nodeIncDir, 'node_api.h')) &&
	existsSync(nodeLibPath);

interface PswChr3dNapiAddon {
	chr3dPackXyz10: (x: number, y: number, z: number, flags?: number) => number;
	chr3dPackTiles4: (lo: number, high: number) => number;
	psw1Sha256: (bytes: Uint8Array | Buffer) => string;
	psw1Validate: (bytes: Uint8Array | Buffer) => {
		ok: boolean;
		error: string;
		totalBytes: number;
		version: number;
		gridCount: number;
		buildingCount: number;
		footprintCount: number;
		dictCount: number;
		syntheticCount: number;
		inferredCount: number;
		observedCount: number;
		sha256: string;
	};
	psw1Roundtrip: (bytes: Uint8Array | Buffer) => Uint8Array;
}

describe.skipIf(!canBuildNapi)('NATIVE-02 Node-API wrapper (psw_chr3d_napi_v1.h)', () => {
	let addon!: PswChr3dNapiAddon;
	const pkt = assembleWorldPacketV1({
		anchorLatDeg: 37.7749,
		anchorLonDeg: -122.4194,
		tileWidthM: 100,
		quantBits: 16,
		grids: [{ layerId: 1, width: 4, height: 4, bitsPerCell: 4, cells: Array.from({ length: 16 }, (_, i) => i) }],
		buildings: [
			{
				buildingId: 101, tileX: -2, tileY: 3, localXMm: 12000, localZMm: 24000, heightCm: 850,
				floors: 2, roofArchetype: 1, facadeDictId: 4, paletteId: 2, sourceClass: SOURCE_CLASS_OBSERVED_V1,
				yawQ16: 16384, roomTemplateId: 0, seed: 42, evidenceOrdinal: 0
			},
			{
				buildingId: 102, tileX: 0, tileY: 0, localXMm: 5000, localZMm: 5000, heightCm: 420,
				floors: 1, roofArchetype: 0, facadeDictId: 0, paletteId: 1, sourceClass: SOURCE_CLASS_SYNTHETIC_V1,
				yawQ16: 0, roomTemplateId: 0, seed: 99
			}
		],
		footprints: [{ buildingId: 101, ringXZ: [[0, 0], [10, 0], [10, 8], [0, 8]] }],
		evidenceDict: [{ ordinal: 0, evidenceId: 'ev-exhibit-01', sourceRevision: 'rev-1', contentSha256: 'a'.repeat(64) }]
	});

	beforeAll(async () => {
		const dir = mkdtempSync(path.join(os.tmpdir(), 'psw-napi-'));
		const outNode = path.join(dir, 'psw_chr3d_smoke.node');
		const bat = path.join(dir, 'build.bat');
		writeFileSync(
			bat,
			[
				'@echo off',
				`call "${VCVARS}" >nul 2>&1`,
				`cl /nologo /EHsc /W4 /WX /std:c++17 /O2 /LD /DNODE_GYP_MODULE_NAME=psw_chr3d_smoke /I "${nodeIncDir}" /I "${cppDir}" "${smokeSrc}" /Fo"${path.join(dir, 'smoke.obj')}" /Fe"${outNode}" /link "${nodeLibPath}"`
			].join('\r\n')
		);
		await runAsync('cmd', ['/c', bat], dir);
		const req = createRequire(import.meta.url);
		addon = req(outNode) as PswChr3dNapiAddon;
	}, 120_000);

	it('packs CHR3D XYZ10 & tiles4 identically and throws RangeError on overflow', () => {
		expect(addon.chr3dPackXyz10(1023, 512, 7, 3) >>> 0).toBe(0xc07803ff);
		expect(addon.chr3dPackXyz10(0, 0, 0)).toBe(0);
		expect(() => addon.chr3dPackXyz10(1024, 0, 0, 0)).toThrow(RangeError);
		expect(addon.chr3dPackTiles4(0, 1)).toBe(0x10);
		expect(addon.chr3dPackTiles4(14, 15)).toBe(0xfe);
		expect(() => addon.chr3dPackTiles4(0, 16)).toThrow(RangeError);
	});

	it('validates, SHA-256 hashes, and round-trips PSW1 Buffer/Uint8Array identically', () => {
		expect(addon.psw1Sha256(new Uint8Array(0))).toBe(createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
		expect(addon.psw1Sha256(Buffer.from('abc', 'ascii'))).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);

		const resU8 = addon.psw1Validate(pkt.bytes);
		expect(resU8).toEqual({
			ok: true,
			error: 'OK',
			totalBytes: pkt.bytes.byteLength,
			version: 1,
			gridCount: 1,
			buildingCount: 2,
			footprintCount: 1,
			dictCount: 1,
			syntheticCount: 1,
			inferredCount: 0,
			observedCount: 1,
			sha256: pkt.payloadSha256
		});

		// Repeated copy-out round-trips under GC loop (Buffer + Uint8Array)
		const bufView = Buffer.from(pkt.bytes);
		for (let i = 0; i < 200; i++) {
			const rt = addon.psw1Roundtrip(i % 2 === 0 ? pkt.bytes : bufView);
			expect(Buffer.from(rt).toString('hex')).toBe(bufView.toString('hex'));
		}
	});

	it('rejects malformed packets, oversize (>1 MiB), missing observed evidence, and wrong JS types', () => {
		const badMagic = new Uint8Array(pkt.bytes);
		badMagic[0] ^= 1;
		expect(addon.psw1Validate(badMagic)).toMatchObject({ ok: false, error: 'PSW_PACKET_BAD_MAGIC' });
		expect(() => addon.psw1Roundtrip(badMagic)).toThrow('REJECT:PSW_PACKET_BAD_MAGIC');

		const badRes = new Uint8Array(pkt.bytes);
		badRes[44] = 1;
		expect(addon.psw1Validate(badRes)).toMatchObject({ ok: false, error: 'PSW_HEADER_RESERVED_NONZERO' });

		const tampered = new Uint8Array(pkt.bytes);
		tampered[tampered.length - 1] ^= 1;
		expect(addon.psw1Validate(tampered)).toMatchObject({ ok: false, error: 'PSW_PAYLOAD_SHA256_MISMATCH' });

		expect(addon.psw1Validate(pkt.bytes.subarray(0, 40))).toMatchObject({ ok: false, error: 'PSW_PACKET_TOO_SHORT' });
		expect(addon.psw1Validate(new Uint8Array(WORLD_PACKET_MAX_BYTES_V1 + 1))).toMatchObject({
			ok: false,
			error: 'PSW_PACKET_OVER_MAX_BUDGET'
		});

		// Missing observed evidence with valid recomputed SHA
		const missingObs = new Uint8Array(pkt.bytes);
		const ordOff = PSW_PACKET_HEADER_BYTES_V1 + 18 + 32;
		new DataView(missingObs.buffer).setUint16(ordOff, UNBOUND_EVIDENCE_ORDINAL_V1, true);
		missingObs.set(createHash('sha256').update(missingObs.subarray(PSW_PACKET_HEADER_BYTES_V1)).digest(), 48);
		expect(addon.psw1Validate(missingObs)).toMatchObject({ ok: false, error: 'PSW_OBSERVED_MISSING_EVIDENCE' });

		// Wrong JS argument types fail with TypeError
		expect(() => addon.psw1Validate(null as unknown as Uint8Array)).toThrow(TypeError);
		expect(() => addon.psw1Validate(123 as unknown as Uint8Array)).toThrow(TypeError);
		expect(() => addon.psw1Validate(new Float32Array(4) as unknown as Uint8Array)).toThrow(TypeError);
		expect(() => addon.psw1Roundtrip('abc' as unknown as Uint8Array)).toThrow(TypeError);
	});
});
