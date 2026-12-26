type FileIdentity = Pick<File, 'name' | 'size' | 'lastModified'>;

/**
 * Keys for evidence uploads without a confirmed response. Retrying the same file for the same case
 * reuses its key, so the server returns the first upload instead of storing a second one.
 */
export function createUploadIdempotencyKeys(newKey: () => string = () => crypto.randomUUID()) {
	const pending = new Map<string, string>();
	const idOf = (caseId: string | null | undefined, file: FileIdentity) =>
		JSON.stringify([caseId ?? '', file.name, file.size, file.lastModified]);

	return {
		keyFor(caseId: string | null | undefined, file: FileIdentity): string {
			const id = idOf(caseId, file);
			const key = pending.get(id) ?? newKey();
			pending.set(id, key);
			return key;
		},
		/** Forget the key once the server accepted the file, or said the key belongs to other bytes. */
		settle(caseId: string | null | undefined, file: FileIdentity, ok: boolean, error?: unknown): void {
			if (ok || error === 'IDEMPOTENCY_KEY_REUSED') pending.delete(idOf(caseId, file));
		}
	};
}

const MESSAGES: Record<string, string> = {
	UPLOAD_IN_PROGRESS: 'This file is still being saved. Wait a moment, then choose it again.',
	IDEMPOTENCY_KEY_REUSED: 'This file changed since the last attempt. Choose it again to upload it as new evidence.'
};

export function uploadRetryMessage(error: unknown): string | null {
	return typeof error === 'string' ? (MESSAGES[error] ?? null) : null;
}
