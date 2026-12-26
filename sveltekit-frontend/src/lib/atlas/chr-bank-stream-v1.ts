/**
 * Loads CHR banks on demand and keeps the expanded index pixels under a byte budget (openspec TEX-03).
 * An animation is plain data: tile IDs per frame. Playing one never edits a bank or a texture.
 */
import { createTileBudgetCacheV1, type TileBudgetStatsV1 } from '$lib/splat/n64-tile-budget-cache-v1.js';
import { CHR_BANK_TEXTURE_HEIGHT_V1, CHR_BANK_TEXTURE_WIDTH_V1, chrBankToIndexPixelsV1 } from './chr-bank-texture-v1.js';

export const CHR_BANK_INDEX_BYTES_V1 = CHR_BANK_TEXTURE_WIDTH_V1 * CHR_BANK_TEXTURE_HEIGHT_V1;
const TILES_PER_BANK = CHR_BANK_INDEX_BYTES_V1 / 64;

export type ChrBankStreamV1 = {
	/** Index pixels for one bank. Concurrent requests for the same bank share one load. */
	get(bankId: string): Promise<Uint8Array>;
	stats(): TileBudgetStatsV1;
};

export function createChrBankStreamV1(options: {
	maxBytes: number;
	loadBank: (bankId: string) => Promise<Uint8Array>;
}): ChrBankStreamV1 {
	if (options.maxBytes < CHR_BANK_INDEX_BYTES_V1) throw new Error('CHR_BANK_STREAM_BUDGET_TOO_SMALL');
	const cache = createTileBudgetCacheV1<Uint8Array>(options.maxBytes);
	const loading = new Map<string, Promise<Uint8Array>>();
	return {
		async get(bankId) {
			const resident = cache.get(bankId);
			if (resident) return resident;
			const pending = loading.get(bankId);
			if (pending) return pending;
			const load = options.loadBank(bankId).then((bank) => {
				const pixels = chrBankToIndexPixelsV1(bank);
				cache.put(bankId, pixels, pixels.byteLength);
				return pixels;
			}).finally(() => loading.delete(bankId));
			loading.set(bankId, load);
			return load;
		},
		stats: () => cache.stats(),
	};
}

export type ChrTileAnimationV1 = Readonly<{
	bankId: string;
	frameDurationMs: number;
	loop: boolean;
	/** One entry per frame. Every frame lists the same number of tile IDs, one per sprite cell. */
	frames: readonly (readonly number[])[];
}>;

/** Tile IDs to draw at an elapsed time. */
export function chrAnimationTilesAtV1(animation: ChrTileAnimationV1, elapsedMs: number): readonly number[] {
	const { frames, frameDurationMs, loop } = animation;
	if (frames.length === 0 || !(frameDurationMs > 0)) throw new Error('CHR_ANIMATION_INVALID');
	const cells = frames[0].length;
	if (frames.some((frame) => frame.length !== cells || frame.some((tile) => !Number.isInteger(tile) || tile < 0 || tile >= TILES_PER_BANK))) {
		throw new Error('CHR_ANIMATION_TILE_INVALID');
	}
	const step = Math.floor(Math.max(0, elapsedMs) / frameDurationMs);
	return frames[loop ? step % frames.length : Math.min(step, frames.length - 1)];
}
