import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { LLAMA_SERVER_BASE_URL, getActiveLocalVlmModel } from '$lib/server/ai/local-llama-provider.js';
import {
	PromptBlockoutRequestV1Schema,
	buildPromptBlockoutSystemPrompt,
	parsePromptBlockoutV1
} from '$lib/reconstruction/prompt-blockout-v1.js';
import {
	buildCarPrefabV1,
	classifyWorldEnvironmentV1,
	inferCarSpecFromPromptV1
} from '$lib/reconstruction/world-scene-taxonomy-v1.js';

/**
 * Stateless prompt -> Zod-validated primitive blockout generator.
 * Uses whichever model llama-server (:8090/v1/models) currently has loaded.
 * Zero database writes; output is strictly illustrative and uncalibrated.
 */
export const POST: RequestHandler = async ({ request }) => {
	let rawBody: unknown;
	try {
		rawBody = await request.json();
	} catch {
		return json({ ok: false, error: 'Invalid JSON request body.', modelId: null, plan: null }, { status: 400 });
	}

	const parsedReq = PromptBlockoutRequestV1Schema.safeParse(rawBody);
	if (!parsedReq.success) {
		return json(
			{ ok: false, error: 'Prompt must be between 3 and 800 characters.', modelId: null, plan: null },
			{ status: 400 }
		);
	}

	const startedAt = Date.now();
	let activeModel: string;
	try {
		activeModel = await getActiveLocalVlmModel(true);
	} catch (err) {
		return json(
			{
				ok: false,
				error: `Unable to resolve loaded model from llama-server (:8090/v1/models): ${err instanceof Error ? err.message : 'unknown'}`,
				modelId: null,
				plan: null
			},
			{ status: 503 }
		);
	}

	let content = '';
	try {
		const res = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				model: activeModel,
				messages: [
					{ role: 'system', content: buildPromptBlockoutSystemPrompt() },
					{ role: 'user', content: parsedReq.data.prompt }
				],
				stream: false,
				temperature: 0.2,
				max_tokens: 2048,
				response_format: { type: 'json_object' }
			}),
			signal: AbortSignal.timeout(60_000)
		});
		if (!res.ok) {
			return json(
				{
					ok: false,
					error: `llama-server (${activeModel}) returned HTTP ${res.status} ${res.statusText}.`,
					modelId: activeModel,
					plan: null
				},
				{ status: 502 }
			);
		}
		const payload = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
		content = payload.choices?.[0]?.message?.content ?? '';
	} catch (err) {
		return json(
			{
				ok: false,
				error: `llama-server (${activeModel}) request failed: ${err instanceof Error ? err.message : 'unavailable'}`,
				modelId: activeModel,
				plan: null
			},
			{ status: 503 }
		);
	}

	try {
		const plan = parsePromptBlockoutV1(content, { modelId: activeModel, prompt: parsedReq.data.prompt });
		const environment = classifyWorldEnvironmentV1(parsedReq.data.prompt);
		const inferredCar = inferCarSpecFromPromptV1(parsedReq.data.prompt);
		const carPrefab = inferredCar ? buildCarPrefabV1(inferredCar) : null;
		return json({
			ok: true,
			modelId: activeModel,
			elapsedMs: Date.now() - startedAt,
			plan,
			taxonomy: {
				environmentId: environment.id,
				environmentLabel: environment.label,
				conceptId: environment.conceptId,
				tilePreset: environment.tilePreset,
				carPrefab: carPrefab
					? {
							style: carPrefab.spec.style,
							partCounts: carPrefab.partCounts,
							bspTier: carPrefab.bsp.tier,
							tileKey: carPrefab.texture.tileKey,
							shaderTarget: carPrefab.texture.shaderTarget
						}
					: null
			},
			error: null
		});
	} catch (err) {
		return json(
			{
				ok: false,
				error: `llama-server (${activeModel}) returned an invalid blockout plan (${err instanceof Error ? err.message : 'validation failed'}).`,
				modelId: activeModel,
				plan: null
			},
			{ status: 502 }
		);
	}
};
