// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const values = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db/client.js', () => ({ db: { insert: () => ({ values }) } }));
vi.mock('$lib/server/db/schema-postgres.js', () => ({ userInteractionHistory: {} }));

import { UserHistoryTracker } from './user-history.js';

const uuid = '6b2749f6-03d8-42b7-a4e0-93983c62cc1d';
const tracker = () => new UserHistoryTracker('7');
const saves: Array<[string, () => Promise<void>]> = [
	['view', () => tracker().recordView('doc-text', 'unknown', 0)],
	['click', () => tracker().recordClick('', 'doc-text', 'unknown')],
	['save', () => tracker().recordSave('doc-text', '')],
	['share', () => tracker().recordShare('doc-text', 'link', uuid)],
	['dismiss', () => tracker().recordDismiss('', 'doc-text')],
];

describe('interaction saves', () => {
	beforeEach(() => {
		values.mockReset();
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	it.each(saves)('%s reports a database failure', async (_name, save) => {
		values.mockRejectedValue(new Error('insert failed'));
		await expect(save()).rejects.toThrow('insert failed');
	});

	it.each(saves)('%s sends only UUIDs or null to uuid columns and keeps raw ids', async (_name, save) => {
		values.mockResolvedValue(undefined);
		await save();
		const row = values.mock.calls[0][0] as Record<string, unknown> & { metadata: Record<string, unknown> };
		for (const column of ['documentId', 'caseId', 'recommendationId']) {
			expect([null, undefined, uuid]).toContain(row[column]);
		}
		expect(row.userId).toBe(7);
		expect(row.metadata.rawDocumentId).toBe('doc-text');
	});
});
