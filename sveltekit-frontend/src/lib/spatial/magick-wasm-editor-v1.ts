/**
 * Bounded client-side @imagemagick/magick-wasm derivative image editor helper.
 *
 * Strictly emits `provenance: 'DERIVATIVE_EDIT_ONLY'` — never overwrites original
 * legal evidence bytes. Server-side thumbnails remain owned by Sharp 0.34.5.
 */
import { z } from 'zod';

export const MAGICK_WASM_EDITOR_REVISION_V1 = 'atlas-magick-wasm-editor-v1' as const;
export const MAGICK_MAX_INPUT_BYTES_V1 = 16 * 1024 * 1024; // 16 MiB
export const MAGICK_MAX_DIMENSION_V1 = 4096;

export const magickEditRecipeSchemaV1 = z.object({
	width: z.number().int().min(1).max(MAGICK_MAX_DIMENSION_V1).optional(),
	height: z.number().int().min(1).max(MAGICK_MAX_DIMENSION_V1).optional(),
	filter: z.enum(['lanczos', 'point']).default('lanczos'),
	posterizeLevels: z.number().int().min(2).max(64).optional(),
	format: z.enum(['png', 'webp']).default('png')
}).strict();

export type MagickEditRecipeV1 = z.infer<typeof magickEditRecipeSchemaV1>;

export interface MagickDerivativeResultV1 {
	readonly revision: typeof MAGICK_WASM_EDITOR_REVISION_V1;
	readonly provenance: 'DERIVATIVE_EDIT_ONLY';
	readonly format: 'png' | 'webp';
	readonly recipe: MagickEditRecipeV1;
	readonly inputBytes: number;
	readonly outputBytes: number;
	readonly bytes: Uint8Array;
}

export type MagickWasmBackendRunnerV1 = (
	input: Uint8Array,
	recipe: MagickEditRecipeV1
) => Promise<Uint8Array>;

export function validateMagickInputV1(input: Uint8Array): void {
	if (!(input instanceof Uint8Array) || input.byteLength === 0) {
		throw new RangeError('MAGICK_WASM_EMPTY_INPUT');
	}
	if (input.byteLength > MAGICK_MAX_INPUT_BYTES_V1) {
		throw new RangeError(`MAGICK_WASM_INPUT_TOO_LARGE:${input.byteLength}>${MAGICK_MAX_INPUT_BYTES_V1}`);
	}
}

/** Run a bounded derivative edit through @imagemagick/magick-wasm (or an injected test runner). */
export async function applyMagickDerivativeEditV1(
	input: Uint8Array,
	rawRecipe: Partial<MagickEditRecipeV1>,
	runner?: MagickWasmBackendRunnerV1
): Promise<MagickDerivativeResultV1> {
	validateMagickInputV1(input);
	const recipe = magickEditRecipeSchemaV1.parse(rawRecipe);

	const output = runner
		? await runner(input, recipe)
		: await (async () => {
				const magick = await import('@imagemagick/magick-wasm');
				const { ImageMagick, MagickFormat, FilterType } = magick;
				return await new Promise<Uint8Array>((resolve, reject) => {
					try {
						ImageMagick.read(input, (img) => {
							if (recipe.width || recipe.height) {
								img.filterType = recipe.filter === 'point' ? FilterType.Point : FilterType.Lanczos;
								img.resize(recipe.width ?? img.width, recipe.height ?? img.height);
							}
							if (recipe.posterizeLevels) {
								img.posterize(recipe.posterizeLevels);
							}
							const targetFormat = recipe.format === 'webp' ? MagickFormat.WebP : MagickFormat.Png;
							img.write(targetFormat, (data) => resolve(new Uint8Array(data)));
						});
					} catch (err) {
						reject(err);
					}
				});
			})();

	return {
		revision: MAGICK_WASM_EDITOR_REVISION_V1,
		provenance: 'DERIVATIVE_EDIT_ONLY',
		format: recipe.format,
		recipe,
		inputBytes: input.byteLength,
		outputBytes: output.byteLength,
		bytes: output
	};
}
