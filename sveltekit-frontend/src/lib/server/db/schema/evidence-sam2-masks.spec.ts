// @vitest-environment node
import { readFileSync } from 'node:fs';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { evidenceSam2Masks } from './evidence-sam2-masks.js';

describe('evidence_sam2_masks declaration', () => {
	it('has the same columns, checks and indexes as its SQL file', () => {
		const ddl = readFileSync('drizzle/manual/20261226_evidence_sam2_masks_v1_PROPOSAL.sql', 'utf8').replace(/--.*$/gm, '');
		const table = getTableConfig(evidenceSam2Masks);
		const names = (pattern: RegExp) => [...ddl.matchAll(pattern)].map((match) => match[1]).sort();
		expect(table.columns.map((column) => column.name).sort()).toEqual(names(/^ {2}([a-z0-9_]+) (?:uuid|text|integer|double|timestamptz)/gm));
		expect(table.checks.map((item) => item.name).sort()).toEqual(names(/CONSTRAINT ([a-z0-9_]+) CHECK/g));
		expect(table.indexes.map((item) => item.config.name).sort()).toEqual(names(/INDEX IF NOT EXISTS ([a-z0-9_]+)/g));
	});
});
