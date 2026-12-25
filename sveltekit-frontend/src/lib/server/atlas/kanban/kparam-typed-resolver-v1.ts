/**
 * KPARAM-03 Zod typed parameter resolver (parity with `scripts/atlas/lib/kanban-params-v1.mjs`
 * and `python/atlas_kparam_registry_v1.py`).
 *
 * Raw params stay strings; unknown keys are rejected (`.strict()`); boolean parsing never uses
 * `z.coerce.boolean()`. Emits an identical canonical SHA-256 across Node, TS/Zod, and Python/Pydantic.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';

export const KPARAM_TYPED_SCHEMA_VERSION_V1 = 'atlas.kparam-typed-params.v1' as const;

export const StrictBooleanParamSchemaV1 = z
	.string()
	.transform((v) => v.trim())
	.refine((v) => v === 'true' || v === 'false', {
		message: 'KPARAM_INVALID_BOOLEAN: expected literal "true" or "false"',
	})
	.transform((v) => v === 'true');

export const DeclaredKanbanParamsSchemaV1 = z
	.object({
		site: z
			.string()
			.transform((v) => v.trim())
			.refine((v) => /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(v), {
				message: 'KPARAM_INVALID_VALUE:site',
			})
			.optional(),
		maxPages: z
			.string()
			.transform((v) => v.trim())
			.refine((v) => /^[1-9]\d{0,5}$/.test(v), {
				message: 'KPARAM_INVALID_VALUE:maxPages',
			})
			.transform((v) => Number(v))
			.refine((n) => Number.isSafeInteger(n) && n >= 1 && n <= 100000, {
				message: 'KPARAM_OUT_OF_RANGE:maxPages',
			})
			.optional(),
	})
	.strict();

export type ResolvedDeclaredKanbanParamsV1 = z.infer<typeof DeclaredKanbanParamsSchemaV1>;

function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value && typeof value === 'object') {
		const rec = value as Record<string, unknown>;
		const keys = Object.keys(rec).sort();
		return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
	}
	return JSON.stringify(value);
}

export function resolveTypedKanbanParamsZodV1(rawParams: Record<string, string>) {
	const parsed = DeclaredKanbanParamsSchemaV1.parse(rawParams);
	const resolved: Record<string, unknown> = {};
	for (const k of Object.keys(parsed).sort()) {
		const v = (parsed as Record<string, unknown>)[k];
		if (v !== undefined) resolved[k] = v;
	}
	const canonicalPayload = canonicalJson({
		schemaVersion: KPARAM_TYPED_SCHEMA_VERSION_V1,
		resolved,
	});
	const resolvedSha256 = `sha256:${createHash('sha256').update(canonicalPayload, 'utf8').digest('hex')}`;
	return {
		schemaVersion: KPARAM_TYPED_SCHEMA_VERSION_V1,
		raw: { ...rawParams },
		resolved,
		resolvedSha256,
		grantsWritePermission: false as const,
		grantsGpuPermission: false as const,
	};
}
