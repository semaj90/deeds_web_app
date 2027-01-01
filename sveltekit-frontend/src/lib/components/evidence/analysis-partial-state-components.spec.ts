import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { PARTIAL_MESSAGE_V1, UNVERIFIED_STAGES_MESSAGE_V1 } from './analysis-completion-state-v1.js';

vi.mock('./upload-progress-storage', () => ({
	getEvidenceUploadDurationSamples: async () => [],
	recordEvidenceUploadDuration: async () => {},
}));

class FakeEventSource {
	static instances: FakeEventSource[] = [];
	readonly listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();
	onopen: (() => void) | null = null;
	onerror: (() => void) | null = null;
	constructor(readonly url: string) {
		FakeEventSource.instances.push(this);
	}
	addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	dispatch(type: string, data: unknown, lastEventId = '') {
		const event = new MessageEvent(type, { data: JSON.stringify(data), lastEventId });
		for (const listener of this.listeners.get(type) ?? []) listener(event);
	}
	close() {}
}

const caseId = '11111111-1111-4111-8111-111111111111';
const jobId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '33333333-3333-4333-8333-333333333333';
const stageFailures = [{ stage: 'transcription', status: 'FAILED', error: 'ASR 403' }];
const completed = {
	eventId: '44444444-4444-4444-8444-444444444444', jobId, evidenceId, caseId,
	stage: 'complete', status: 'completed', progress: 100, sourceRevision: `sha256:${'a'.repeat(64)}`,
};

let detail: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
	FakeEventSource.instances = [];
	detail = () => json({ jobs: [{ id: jobId, status: 'completed', analysisStatus: 'PARTIAL', stageFailures }] });
	vi.stubGlobal('EventSource', FakeEventSource);
	vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url === '/api/evidence/upload') return json({ id: evidenceId, jobId, fileName: 'evidence.pdf' });
		if (url.endsWith('/detail')) return detail();
		return json({ results: [] });
	}));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

async function stream() {
	await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
	return FakeEventSource.instances[0]!;
}

async function expectPartial() {
	await screen.findByText(PARTIAL_MESSAGE_V1);
	expect(screen.getByRole('list', { name: 'Failed analysis stages' }).textContent).toContain('transcription FAILED: ASR 403');
}

async function pickFile() {
	const file = new File(['evidence'], 'evidence.pdf', { type: 'application/pdf' });
	await fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
}

const uploaders = {
	EvidenceUploadProgress: async (scoped: boolean) => {
		const { default: component } = await import('./EvidenceUploadProgress.svelte');
		render(component, { props: { jobId, caseId: scoped ? caseId : null } });
	},
	EnhancedDocumentUploader: async (scoped: boolean) => {
		const { default: component } = await import('../ai/EnhancedDocumentUploader.svelte');
		render(component, { props: { caseId: scoped ? caseId : '' } });
		await pickFile();
		await fireEvent.click(screen.getByRole('button', { name: /Upload & Process/ }));
	},
	SmartDocumentForm: async (scoped: boolean) => {
		const { default: component } = await import('../forms/SmartDocumentForm.svelte');
		render(component, { props: { caseId: scoped ? caseId : '', onocrresult: vi.fn() } });
		await pickFile();
	},
};

describe.each(Object.entries(uploaders))('%s partial analysis state', (_name, start) => {
	it('shows failed stages from the legacy complete event', async () => {
		await start(false);
		(await stream()).dispatch('complete', { evidenceId, analysisStatus: 'PARTIAL', stageFailures });
		await expectPartial();
	});

	it('reads failed stages back after a case stream completes', async () => {
		await start(true);
		(await stream()).dispatch('analysis-progress', completed, '1');
		await expectPartial();
	});

	it('does not claim the stages are clean when the read-back fails', async () => {
		detail = () => json({ error: 'down' }, 503);
		await start(true);
		(await stream()).dispatch('analysis-progress', completed, '1');
		await screen.findByText(UNVERIFIED_STAGES_MESSAGE_V1);
	});
});

describe('EvidenceUploadProgress stream errors', () => {
	async function errored(code: string) {
		await uploaders.EvidenceUploadProgress(true);
		const source = await stream();
		const close = vi.spyOn(source, 'close');
		source.dispatch('stream-error', { code });
		return close;
	}

	it('stops reconnecting when the source revision no longer matches', async () => {
		expect(await errored('SOURCE_REVISION_UNAVAILABLE')).toHaveBeenCalled();
		await screen.findByText(/source revision could not be verified/i);
	});

	it('keeps the stream open for a transient read failure', async () => {
		expect(await errored('PROGRESS_READ_UNAVAILABLE')).not.toHaveBeenCalled();
	});
});

describe('EvidenceUploadProgress connection loss', () => {
	async function connected() {
		await uploaders.EvidenceUploadProgress(true);
		const source = (await stream()) as FakeEventSource & { readyState?: number };
		return { source, close: vi.spyOn(source, 'close') };
	}

	it('stops at once when the browser reports the connection as closed', async () => {
		const { source, close } = await connected();
		source.readyState = 2;
		source.onerror?.();
		expect(close).toHaveBeenCalled();
	});

	it('gives up after five consecutive drops', async () => {
		const { source, close } = await connected();
		for (let i = 0; i < 4; i++) source.onerror?.();
		expect(close).not.toHaveBeenCalled();
		source.onerror?.();
		expect(close).toHaveBeenCalled();
	});

	it('closes the stream when the component is destroyed', async () => {
		const { close } = await connected();
		cleanup();
		expect(close).toHaveBeenCalled();
	});
});
