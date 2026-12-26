/** Shared model call for reconstruction proposals. The caller validates the returned text. */
import { BIFROST_CHAT_MODEL } from '$lib/ai/model-ids.js';
import { bifrostChat } from '$lib/server/ollama.js';
import type { TaskType } from '$lib/server/features/ai/ai/hypergraph-store.js';

export async function proposeReconstructionJsonV1(
	prompt: { system: string; user: string },
	taskType: TaskType,
): Promise<string> {
	const raw = (await bifrostChat(
		[{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
		BIFROST_CHAT_MODEL,
		{ temperature: 0, maxTokens: 2048, taskType },
	)) as string;
	return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
}
