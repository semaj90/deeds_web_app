import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { buildEvidenceFtsQueryV1 } from './evidence-search-query-v1.js';

const dialect = new PgDialect();

describe('evidence PostgreSQL FTS query builder', () => {
	it('builds a valid WHERE clause for global search', () => {
		const query = dialect.sqlToQuery(buildEvidenceFtsQueryV1({ actorId: 9, query: 'lease clause', limit: 10 }));
		expect(query.sql).toContain('FROM evidence e');
		expect(query.sql).toContain('file_name AS "fileName"');
		expect(query.sql).toContain('e.search_vector @@ plainto_tsquery');
		expect(query.sql).toContain('e.deleted_at IS NULL');
		expect(query.sql).toContain('e.uploaded_by');
		expect(query.params).toEqual(['lease clause', 9, 9, 9, 9, 'lease clause', 10]);
	});

	it('adds case scope and retains the caller actor binding', () => {
		const caseId = '11111111-1111-4111-8111-111111111111';
		const query = dialect.sqlToQuery(buildEvidenceFtsQueryV1({ actorId: 9, caseId, query: 'motion', limit: 7 }));
		expect(query.sql).toContain('AND e.case_id = $2');
		expect(query.sql).toContain('e.search_vector @@ plainto_tsquery');
		expect(query.params).toEqual(['motion', caseId, 'motion', 7]);
	});
});
