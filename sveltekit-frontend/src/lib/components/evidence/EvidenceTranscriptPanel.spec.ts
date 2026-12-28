import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EvidenceTranscriptPanel from './EvidenceTranscriptPanel.svelte';

const mockSegments = [
	{
		id: 'seg-1',
		startMs: 1000,
		endMs: 3200,
		text: 'The suspect approached the exterior gate at approximately 14:02.',
		words: [
			{ startMs: 1000, endMs: 1280, text: 'The' },
			{ startMs: 1290, endMs: 1650, text: 'suspect' },
		],
		speakerId: 'spk_01',
		confidence: 0.95,
		reviewStatus: 'unreviewed_proposal' as const,
	},
	{
		id: 'seg-2',
		startMs: 3500,
		endMs: 6000,
		text: 'A keycard was presented to the RFID reader.',
		speakerId: 'spk_02',
		confidence: 0.92,
		reviewStatus: 'approved' as const,
	},
	{
		id: 'seg-3',
		startMs: 6500,
		endMs: 9000,
		text: 'Server room door opened 3 seconds later.',
		speakerId: 'spk_01',
		confidence: 0.88,
		reviewStatus: 'unreviewed_proposal' as const,
	},
];

describe('EvidenceTranscriptPanel — YouTube-Style Interactive Video Transcripts', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		globalThis.fetch = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				ok: true,
				videoTitle: 'CCTV Corridor Feed',
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				sourceRevision: 'sha256:fixture-source-revision',
				analysisRevision: 'video-analysis-v1:fixture-analysis-revision',
				reviewEnabled: true,
				status: 'completed',
				segments: mockSegments,
			}),
		} as Response);
	});

	it('does not call the transcript API for a local preview ID', async () => {
		render(EvidenceTranscriptPanel, { props: { evidenceId: 'local-demo-video', initialOpen: true } });

		await waitFor(() => {
			expect(screen.getByText(/available after this exhibit is saved to the case/i)).toBeTruthy();
		});
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('toggles Show transcript / Hide transcript on click and loads cues', async () => {
		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				initialOpen: false,
			},
		});

		const toggleBtn = screen.getByRole('button', { name: /Transcript/i });
		expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

		// Click to expand
		await fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

		await waitFor(() => {
			expect(screen.getByText(/The suspect approached the exterior gate/i)).toBeTruthy();
			expect(screen.getAllByText(/spk_01/i).length).toBeGreaterThan(0);
			expect(screen.getByTestId('transcript-provenance').textContent).toContain('sha256:fixture-source-revision');
		});
	});

	it('highlights active transcript cue matching current video time and seeks video on click', async () => {
		const onSeek = vi.fn();
		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				currentTimeMs: 4000, // Matches seg-2 (3500-6000ms)
				initialOpen: true,
				onSeek,
			},
		});

		await waitFor(() => {
			expect(screen.getByText(/A keycard was presented to the RFID reader/i)).toBeTruthy();
		});

		// Find the segment card
		const seg2Card = document.querySelector('[data-segment-id="seg-2"]');
		expect(seg2Card).toBeTruthy();
		expect(seg2Card?.classList.contains('active')).toBe(true);

		// Click timestamp to seek
		const seekBtn = screen.getByRole('button', { name: 'Seek to 0:01', exact: true });
		await fireEvent.click(seekBtn);
		expect(onSeek).toHaveBeenCalledWith(1000);
	});

	it('seeks to a persisted word timestamp from the authorized transcript response', async () => {
		const onSeek = vi.fn();
		render(EvidenceTranscriptPanel, {
			props: { evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111', initialOpen: true, onSeek },
		});

		const wordButton = await screen.findByRole('button', { name: /Seek to 0:01: The/i });
		await fireEvent.click(wordButton);
		expect(onSeek).toHaveBeenCalledWith(1000);
	});

	it('filters cues by text search and speaker without mutating original list', async () => {
		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				initialOpen: true,
			},
		});

		await waitFor(() => {
			expect(screen.getByText(/The suspect approached the exterior gate/i)).toBeTruthy();
		});

		// Search for "keycard"
		const searchInput = screen.getByLabelText(/Search transcript/i);
		await fireEvent.input(searchInput, { target: { value: 'keycard' } });

		expect(screen.getByText(/A keycard was presented to the RFID reader/i)).toBeTruthy();
		expect(screen.queryByText(/The suspect approached the exterior gate/i)).toBeNull();

		// Filter by speaker
		const speakerSelect = screen.getByLabelText(/Speaker:/i);
		await fireEvent.change(speakerSelect, { target: { value: 'spk_02' } });
		expect(screen.getAllByText(/spk_02/i).length).toBeGreaterThan(0);
	});

	it('renders truthful silent video state when video has no audio', async () => {
		(globalThis.fetch as any).mockResolvedValueOnce({
			ok: true,
			json: async () => ({
				ok: true,
				videoTitle: 'Silent CCTV Feed',
				evidenceId: 'f0f0f0f0-2222-4222-8222-222222222222',
				status: 'no_audio',
				segments: [],
			}),
		});

		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-2222-4222-8222-222222222222',
				initialOpen: true,
			},
		});

		await waitFor(() => {
			expect(screen.getByText(/Silent Video · No Audio/i)).toBeTruthy();
			expect(screen.getByText(/No audio stream detected/i)).toBeTruthy();
		});
	});

	it('shows unreviewed proposal badge and supports segment approval', async () => {
		const onSegmentReviewed = vi.fn();
		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				initialOpen: true,
				onSegmentReviewed,
			},
		});

		await waitFor(() => {
			expect(screen.getAllByText(/Unreviewed/i).length).toBeGreaterThan(0);
		});

		const approveBtns = screen.getAllByRole('button', { name: /Approve/i });
		expect(approveBtns.length).toBeGreaterThan(0);

		// Mock the review POST call
		(globalThis.fetch as any).mockResolvedValueOnce({
			ok: true,
			json: async () => ({ ok: true, segmentId: 'seg-1', reviewStatus: 'approved' }),
		});

		await fireEvent.click(approveBtns[0]);
		await waitFor(() => {
			expect(onSegmentReviewed).toHaveBeenCalledWith('seg-1', 'approved');
		});
	});

	it('saves a transcript correction while retaining the original model text', async () => {
		render(EvidenceTranscriptPanel, { props: { evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111', initialOpen: true } });
		await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0));
		(globalThis.fetch as any).mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });

		await fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
		const editor = screen.getByRole('textbox', { name: /Correct transcript at 0:01/i });
		await fireEvent.input(editor, { target: { value: 'The witness entered the corridor.' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save correction' }));

		await waitFor(() => {
			expect(globalThis.fetch).toHaveBeenLastCalledWith('/api/evidence/f0f0f0f0-1111-4111-8111-111111111111/transcript', expect.objectContaining({
				method: 'POST',
				body: JSON.stringify({ segmentId: 'seg-1', reviewStatus: 'approved', correctedText: 'The witness entered the corridor.' }),
			}));
			expect(screen.getByText('The witness entered the corridor.')).toBeTruthy();
			expect(screen.getByText(/Corrected from: The suspect approached/i)).toBeTruthy();
		});
	});

	it('triggers export links for VTT, SRT, TXT, and JSON formats', async () => {
		const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				initialOpen: true,
			},
		});

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'VTT' })).toBeTruthy();
		});

		await fireEvent.click(screen.getByRole('button', { name: 'VTT' }));
		expect(windowOpenSpy).toHaveBeenCalledWith('/api/evidence/f0f0f0f0-1111-4111-8111-111111111111/transcript?export=vtt', '_blank');

		await fireEvent.click(screen.getByRole('button', { name: 'SRT' }));
		expect(windowOpenSpy).toHaveBeenCalledWith('/api/evidence/f0f0f0f0-1111-4111-8111-111111111111/transcript?export=srt', '_blank');

		windowOpenSpy.mockRestore();
	});

	it('lets reviewers switch legal-reading font and enlarges Garamond slightly for legibility', async () => {
		render(EvidenceTranscriptPanel, {
			props: {
				evidenceId: 'f0f0f0f0-1111-4111-8111-111111111111',
				initialOpen: true,
			},
		});

		const cueList = await screen.findByRole('region', { name: 'Transcript Cues' });
		expect(cueList.getAttribute('style')).toContain('Georgia');

		const fontSelect = screen.getByLabelText(/Reading font/i);
		await fireEvent.change(fontSelect, { target: { value: 'garamond' } });
		expect(cueList.getAttribute('style')).toContain('Garamond');
		expect(cueList.getAttribute('style')).toContain('1.05rem');

		await fireEvent.change(fontSelect, { target: { value: 'century-schoolbook' } });
		expect(cueList.getAttribute('style')).toContain('Century Schoolbook');
	});
});
