export interface VideoVaultUploadReceiptV1 {
	ok: true;
	evidenceId: string;
	jobId: string;
	status: 'queued';
	sourceRevision: string;
	fileName: string;
	storageUri: string;
	statusUrl: string;
}

/** Sends the File as the request body so the browser can stream it without arrayBuffer(). */
export async function uploadVideoToLocalVaultV1(input: {
	file: File;
	caseId: string;
	title?: string;
	description?: string;
	signal?: AbortSignal;
}): Promise<VideoVaultUploadReceiptV1> {
	const response = await fetch('/api/evidence/video/ingest', {
		method: 'POST',
		headers: {
			'content-type': 'application/octet-stream',
			'x-atlas-case-id': input.caseId,
			'x-atlas-file-name': encodeURIComponent(input.file.name),
			'x-atlas-file-content-type': input.file.type || 'application/octet-stream',
			...(input.title ? { 'x-atlas-title': encodeURIComponent(input.title) } : {}),
			...(input.description ? { 'x-atlas-description': encodeURIComponent(input.description) } : {}),
		},
		body: input.file,
		signal: input.signal,
	});
	const payload = await response.json() as Partial<VideoVaultUploadReceiptV1> & { error?: string };
	if (!response.ok || payload.ok !== true || !payload.evidenceId || !payload.jobId || !payload.sourceRevision) {
		throw new Error(payload.error || `Video upload failed (${response.status})`);
	}
	return { ...payload, statusUrl: `/api/evidence/realtime?jobId=${encodeURIComponent(payload.jobId)}` } as VideoVaultUploadReceiptV1;
}
