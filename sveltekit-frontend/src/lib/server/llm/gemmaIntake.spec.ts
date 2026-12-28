import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	traceLLM: vi.fn(),
	getActiveLocalVlmModel: vi.fn(),
}));

vi.mock('$lib/server/observability/langfuse.js', () => ({
	traceLLM: mocks.traceLLM,
}));

vi.mock('$lib/server/ai/local-llama-provider.js', () => ({
	LLAMA_SERVER_BASE_URL: 'http://127.0.0.1:8090/v1',
	getActiveLocalVlmModel: mocks.getActiveLocalVlmModel,
}));

import { extractCaseStructureWithGemma } from './gemmaIntake.js';

function mockCompletion(content: string, ok = true, status = 200, statusText = 'OK') {
	return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
		new Response(
			ok
				? JSON.stringify({ choices: [{ message: { content } }] })
				: 'upstream error',
			{
				status,
				statusText,
				headers: { 'content-type': ok ? 'application/json' : 'text/plain' },
			}
		)
	);
}

describe('extractCaseStructureWithGemma (dynamic llama-server /v1/models)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getActiveLocalVlmModel.mockResolvedValue('ornith-1.5-9b');
		mocks.traceLLM.mockImplementation(
			async (_name: string, _meta: unknown, fn: (gen: { end: ReturnType<typeof vi.fn> }) => Promise<unknown>) =>
				fn({ end: vi.fn() })
		);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('strips markdown json code fences and preserves trimmed W-fields and existing fields', async () => {
		const fenced = [
			'```json',
			JSON.stringify({
				suggestedTitle: '  Harbor Theft Intake  ',
				who: '  Unknown Male #1, Dock Clerk  ',
				what: '  Missing pallet of copper wire  ',
				when: '  2026-12-20 02:15  ',
				where: '  North Quay Pier 4  ',
				why: '  Suspected resale  ',
				how: '  Cut perimeter padlock  ',
				primaryStatute: '  PC 487  ',
				severityLevel: 3,
				persons: [
					{
						fullName: '  Unknown Male #1  ',
						role: 'suspect',
						riskLevel: 'medium',
						notes: '  Seen near gate  ',
					},
				],
			}),
			'```',
		].join('\n');
		mockCompletion(fenced);

		const result = await extractCaseStructureWithGemma({ narrative: 'Copper wire taken overnight.' });
		expect(result).toStrictEqual({
			suggestedTitle: 'Harbor Theft Intake',
			who: 'Unknown Male #1, Dock Clerk',
			what: 'Missing pallet of copper wire',
			when: '2026-12-20 02:15',
			where: 'North Quay Pier 4',
			why: 'Suspected resale',
			how: 'Cut perimeter padlock',
			primaryStatute: 'PC 487',
			severityLevel: 3,
			persons: [
				{
					fullName: 'Unknown Male #1',
					role: 'suspect',
					riskLevel: 'medium',
					notes: 'Seen near gate',
				},
			],
		});
	});

	it('omits blank/null W-fields and defaults missing persons to empty array', async () => {
		mockCompletion(
			JSON.stringify({
				suggestedTitle: 'Minimal Intake',
				who: '   ',
				what: null,
				when: 'Morning',
			})
		);

		const result = await extractCaseStructureWithGemma({ narrative: 'Short narrative' });
		expect(result).toStrictEqual({
			suggestedTitle: 'Minimal Intake',
			when: 'Morning',
			persons: [],
		});
	});

	it('fails closed on invalid JSON', async () => {
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		mockCompletion('not valid json {');

		await expect(
			extractCaseStructureWithGemma({ narrative: 'Invalid JSON test' })
		).rejects.toThrow('Could not parse intake JSON from llama-server (ornith-1.5-9b)');
		expect(errSpy).toHaveBeenCalledOnce();
	});

	it('fails closed on schema-invalid JSON payload', async () => {
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		mockCompletion(JSON.stringify({ unrelated: true, severityLevel: 99 }));

		await expect(
			extractCaseStructureWithGemma({ narrative: 'Schema mismatch test' })
		).rejects.toThrow('Invalid intake JSON structure from llama-server (ornith-1.5-9b)');
		expect(errSpy).toHaveBeenCalledOnce();
	});

	it('uses whichever model /v1/models reports and surfaces it in errors', async () => {
		mocks.getActiveLocalVlmModel.mockResolvedValue('custom-legal-model-v2');
		const fetchSpy = mockCompletion('', false, 503, 'Service Unavailable');

		await expect(
			extractCaseStructureWithGemma({ narrative: 'Upstream failure test' })
		).rejects.toThrow('llama-server (custom-legal-model-v2) intake extraction failed: 503 Service Unavailable');
		const sentBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}'));
		expect(sentBody.model).toBe('custom-legal-model-v2');
		expect(mocks.getActiveLocalVlmModel).toHaveBeenCalledWith(true);
		expect(mocks.traceLLM).toHaveBeenCalledWith(
			'case-intake',
			expect.objectContaining({ modelSource: 'llama-server-8090', model: 'custom-legal-model-v2' }),
			expect.any(Function)
		);
	});
});
