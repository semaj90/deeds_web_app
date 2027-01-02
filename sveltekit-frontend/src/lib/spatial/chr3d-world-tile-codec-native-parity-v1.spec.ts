// @vitest-environment node
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
	packBuildingDescriptor32bV1,
	packSpatialMatrixV1,
	packXyz10V1,
	type BuildingDescriptorV1,
} from './chr3d-world-tile-codec-v1.js';

function runAsync(
	cmd: string,
	args: string[],
	opts: { cwd?: string; input?: string } = {},
): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, {
			cwd: opts.cwd,
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true,
		});
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (chunk) => { stdout += chunk; });
		child.stderr.on('data', (chunk) => { stderr += chunk; });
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
const harness = path.join(cppDir, 'chr3d_world_tile_codec_v1_parity.cpp');
const wasmHarness = path.join(cppDir, 'chr3d_world_tile_codec_v1_wasm.cpp');
const cApiSource = path.join(cppDir, 'chr3d_codec_c_api_v1.cpp');
const VCVARS =
	'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat';
const CLANG = 'C:\\Program Files\\LLVM\\bin\\clang++.exe';
const hasMsvc = process.platform === 'win32' && existsSync(VCVARS);
const hasClang = hasMsvc && existsSync(CLANG);
const hasWslGpp = process.platform === 'win32';
const toWslPath = (p: string) =>
	p.replace(/^([A-Za-z]):[\\/]/, (_, d: string) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/');

// Field order is the wire order of `<IhhHHHBBHBBHHII`.
const FIELDS = [
	'buildingId', 'tileX', 'tileY', 'localXMm', 'localZMm', 'heightCm', 'floors', 'roofArchetype',
	'facadeDictId', 'paletteId', 'sourceClass', 'yawQ16', 'roomTemplateId', 'seed', 'flags',
] as const;

// Frozen fixture: changing any hex string here is a wire-format change.
const BUILDINGS: Array<{ values: number[]; hex: string }> = [
	{
		values: [42, -3, 7, 12500, 48900, 1850, 6, 2, 312, 5, 0, 16384, 12, 829145, 1],
		hex: '2a000000fdff0700d43004bf3a0706023801050000400c00d9a60c0001000000',
	},
	{ values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], hex: '00'.repeat(32) },
	{
		values: [
			4294967295, -32768, 32767, 65535, 65535, 65535, 255, 255, 65535, 255, 2, 65535, 65535,
			4294967295, 4294967295,
		],
		hex: 'ffffffff0080ff7fffffffffffffffffffffff02ffffffffffffffffffffffff',
	},
	{
		values: [16909060, 258, -258, 772, 1286, 1800, 9, 10, 2828, 13, 1, 3597, 4112, 286397204, 353769240],
		hex: '04030201 0201fefe 04030605 0807090a 0c0b0d01 0d0e1010 14131211 18171615'.replaceAll(' ', ''),
	},
];
const XYZ10: Array<{ values: [number, number, number, number]; hex: string }> = [
	{ values: [1023, 512, 7, 3], hex: 'c07803ff' },
	{ values: [0, 0, 0, 0], hex: '00000000' },
	{ values: [1, 2, 3, 1], hex: '40300801' },
	{ values: [1023, 1023, 1023, 3], hex: 'ffffffff' },
];
const TILES4_MATRIX: { cells: number[]; hex: string } = {
	cells: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
	hex: '1032547698badcfe',
};

const toRecord = (values: number[]) =>
	Object.fromEntries(FIELDS.map((name, i) => [name, values[i]])) as unknown as BuildingDescriptorV1;

describe('CHR3D native parity (TypeScript, Python, MSVC, clang, WSL g++, wasm32)', () => {
	it('TypeScript matches the frozen fixture', () => {
		for (const b of BUILDINGS) {
			expect(Buffer.from(packBuildingDescriptor32bV1(toRecord(b.values))).toString('hex')).toBe(b.hex);
		}
		for (const v of XYZ10) expect(packXyz10V1(...v.values).toString(16).padStart(8, '0')).toBe(v.hex);
		expect(
			Buffer.from(packSpatialMatrixV1(TILES4_MATRIX.cells, { width: 4, height: 4, bitsPerCell: 4 })).toString('hex'),
		).toBe(TILES4_MATRIX.hex);
	});

	it('Python matches the frozen fixture', async () => {
		const script = [
			'import json, sys',
			'sys.path.insert(0, "python")',
			'from atlas_compute.chr3d_world_tile_codec_v1 import pack_building_descriptor_32b_v1, pack_spatial_matrix_v1, pack_xyz10_v1',
			'd = json.load(sys.stdin)',
			'print(json.dumps({"b": [pack_building_descriptor_32b_v1(r).hex() for r in d["b"]],',
			'                  "x": ["%08x" % pack_xyz10_v1(*v) for v in d["x"]],',
			'                  "t": pack_spatial_matrix_v1(d["t"], width=4, height=4, bits_per_cell=4)[0].hex()}))',
		].join('\n');
		const out = JSON.parse(
			await runAsync('py', ['-3.13', '-c', script], {
				cwd: repoRoot,
				input: JSON.stringify({
					b: BUILDINGS.map((b) => toRecord(b.values)),
					x: XYZ10.map((v) => v.values),
					t: TILES4_MATRIX.cells,
				}),
			}),
		);
		expect(out.b).toEqual(BUILDINGS.map((b) => b.hex));
		expect(out.x).toEqual(XYZ10.map((v) => v.hex));
		expect(out.t).toBe(TILES4_MATRIX.hex);
	});

	const compilers = [
		{ name: 'MSVC', available: hasMsvc, command: (exe: string) => `cl /nologo /EHsc /W4 /WX /std:c++20 /I "${cppDir}" "${harness}" "${cApiSource}" /Fe"${exe}"` },
		{ name: 'clang', available: hasClang, command: (exe: string) => `"${CLANG}" -std=c++20 -Wall -Wextra -Werror -I "${cppDir}" "${harness}" "${cApiSource}" -o "${exe}"` },
	];

	for (const compiler of compilers) {
		describe.skipIf(!compiler.available)(`${compiler.name} build`, () => {
			let exe = '';
			const run = (args: Array<string | number>) => runAsync(exe, args.map(String));

			beforeAll(async () => {
				const dir = mkdtempSync(path.join(os.tmpdir(), 'chr3d-parity-'));
				exe = path.join(dir, 'harness.exe');
				const bat = path.join(dir, 'build.bat');
				writeFileSync(
					bat,
					`@echo off\r\ncall "${VCVARS}" >nul 2>&1\r\n${compiler.command(exe, path.join(dir, 'harness.obj'))}\r\n`,
				);
				await runAsync('cmd', ['/c', bat], { cwd: dir });
			}, 120_000);

			it('writes the frozen bytes and reads every field back', async () => {
				expect(await run(['abi'])).toBe('1000');
				expect(await run(['ci4odd'])).toBe('2103 1 2 3');
				expect(await run(['ci4badpad'])).toBe('REJECT');
				for (const b of BUILDINGS) {
					expect(await run(['building', ...b.values])).toBe(`${b.hex} ${b.values.join(' ')}`);
				}
				for (const v of XYZ10) expect(await run(['xyz10', ...v.values])).toBe(`${v.hex} ${v.values.join(' ')}`);
				expect(await run(['tiles4', ...TILES4_MATRIX.cells])).toBe(`${TILES4_MATRIX.hex} ${TILES4_MATRIX.cells.join(' ')}`);
			});

			it('rejects an unknown source class, XYZ10 overflow, and tile4 nibble overflow', async () => {
				const bad = [...BUILDINGS[0].values];
				bad[10] = 3;
				expect(await run(['building', ...bad])).toBe('REJECT');
				expect(await run(['xyz10', 1024, 0, 0, 0])).toBe('REJECT');
				expect(await run(['tiles4', 0, 16])).toBe('REJECT');
			});
		});
	}

	describe.skipIf(!hasWslGpp)('WSL g++ 13.3.0 build', () => {
		let wslAvailable = false;
		let wslExe = '';
		const run = (args: Array<string | number>) => runAsync('wsl', [wslExe, ...args.map(String)]);

		beforeAll(async () => {
			try {
				await runAsync('wsl', ['which', 'g++']);
				wslAvailable = true;
			} catch {
				wslAvailable = false;
				return;
			}
			wslExe = `/tmp/chr3d-parity-${process.pid}`;
			await runAsync('wsl', [
				'g++', '-std=c++20', '-Wall', '-Wextra', '-Werror',
					'-I', toWslPath(cppDir), toWslPath(harness), toWslPath(cApiSource), '-o', wslExe,
			]);
		}, 120_000);

		it('writes the frozen bytes and reads every field back', async () => {
			if (!wslAvailable) return;
			expect(await run(['abi'])).toBe('1000');
			expect(await run(['ci4odd'])).toBe('2103 1 2 3');
			expect(await run(['ci4badpad'])).toBe('REJECT');
			for (const b of BUILDINGS) {
				expect(await run(['building', ...b.values])).toBe(`${b.hex} ${b.values.join(' ')}`);
			}
			for (const v of XYZ10) expect(await run(['xyz10', ...v.values])).toBe(`${v.hex} ${v.values.join(' ')}`);
			expect(await run(['tiles4', ...TILES4_MATRIX.cells])).toBe(`${TILES4_MATRIX.hex} ${TILES4_MATRIX.cells.join(' ')}`);
		});

		it('rejects an unknown source class, XYZ10 overflow, and tile4 nibble overflow', async () => {
			if (!wslAvailable) return;
			const bad = [...BUILDINGS[0].values];
			bad[10] = 3;
			expect(await run(['building', ...bad])).toBe('REJECT');
			expect(await run(['xyz10', 1024, 0, 0, 0])).toBe('REJECT');
			expect(await run(['tiles4', 0, 16])).toBe('REJECT');
		});
	});

	describe.skipIf(!hasClang)('clang++ wasm32 freestanding build (--no-wasm-opt)', () => {
		interface WasmExports {
			memory: WebAssembly.Memory;
			chr3d_c_api_version: () => number;
			chr3d_pack_ci4_odd: () => number;
			chr3d_ci4_odd_byte: (i: number) => number;
			chr3d_io_buf: () => number;
			chr3d_pack_xyz10: (x: number, y: number, z: number, flags: number) => number;
			chr3d_xyz10_word: () => number;
			chr3d_unpack_xyz10: (word: number) => void;
			chr3d_xyz10_field: (i: number) => number;
			chr3d_pack_tiles4: (lo: number, hi: number) => number;
			chr3d_tiles4_byte: () => number;
			chr3d_tile4_low: (v: number) => number;
			chr3d_tile4_high: (v: number) => number;
			chr3d_write_building: (...args: number[]) => number;
			chr3d_decoded_u32: (i: number) => number;
		}
		let exports: WasmExports;

		beforeAll(async () => {
			const dir = mkdtempSync(path.join(os.tmpdir(), 'chr3d-wasm-'));
			const wasmPath = path.join(dir, 'chr3d.wasm');
			await runAsync(CLANG, [
				'--target=wasm32', '-O2', '-fno-builtin', '-nostdlib', '--no-wasm-opt',
				'-std=c++20', '-Wall', '-Wextra', '-Werror',
				'-Wl,--no-entry', '-Wl,--export-all',
				'-I', cppDir, wasmHarness, cApiSource, '-o', wasmPath,
			]);
			const mod = await WebAssembly.instantiate(readFileSync(wasmPath), {});
			exports = mod.instance.exports as unknown as WasmExports;
		}, 120_000);

		it('matches the frozen building, XYZ10, and tiles4 bytes inside Node WebAssembly', () => {
			expect(exports.chr3d_c_api_version()).toBe(1000);
			expect(exports.chr3d_pack_ci4_odd()).toBe(1);
			expect([0, 1].map((i) => exports.chr3d_ci4_odd_byte(i))).toEqual([0x21, 0x03]);
			for (const b of BUILDINGS) {
				expect(exports.chr3d_write_building(...b.values)).toBe(1);
				const bufPtr = exports.chr3d_io_buf() >>> 0;
				const slice = new Uint8Array(exports.memory.buffer, bufPtr, 32);
				expect(Buffer.from(slice).toString('hex')).toBe(b.hex);
				const decoded = FIELDS.map((_, idx) => {
					const raw = exports.chr3d_decoded_u32(idx);
					return idx === 1 || idx === 2 ? raw | 0 : raw >>> 0;
				});
				expect(decoded).toEqual(b.values);
			}
			for (const v of XYZ10) {
				expect(exports.chr3d_pack_xyz10(...v.values)).toBe(1);
				const word = exports.chr3d_xyz10_word() >>> 0;
				expect(word.toString(16).padStart(8, '0')).toBe(v.hex);
				exports.chr3d_unpack_xyz10(word);
				expect([0, 1, 2, 3].map((i) => exports.chr3d_xyz10_field(i) >>> 0)).toEqual(v.values);
			}
			const packedHex: string[] = [];
			for (let i = 0; i < TILES4_MATRIX.cells.length; i += 2) {
				const lo = TILES4_MATRIX.cells[i]!;
				const hi = TILES4_MATRIX.cells[i + 1]!;
				expect(exports.chr3d_pack_tiles4(lo, hi)).toBe(1);
				const byte = exports.chr3d_tiles4_byte() & 0xff;
				packedHex.push(byte.toString(16).padStart(2, '0'));
				expect(exports.chr3d_tile4_low(byte)).toBe(lo);
				expect(exports.chr3d_tile4_high(byte)).toBe(hi);
			}
			expect(packedHex.join('')).toBe(TILES4_MATRIX.hex);
		});

		it('rejects unknown source class, XYZ10 overflow, and tile4 nibble overflow in WASM', () => {
			const bad = [...BUILDINGS[0].values];
			bad[10] = 3;
			expect(exports.chr3d_write_building(...bad)).toBe(0);
			expect(exports.chr3d_pack_xyz10(1024, 0, 0, 0)).toBe(0);
			expect(exports.chr3d_pack_tiles4(0, 16)).toBe(0);
		});
	});
});
