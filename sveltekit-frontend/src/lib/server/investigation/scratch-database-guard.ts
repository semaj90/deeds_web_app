/**
 * Test support for the *.scratch.spec.ts suites. Checking the DATABASE_URL string is not enough:
 * an ATLAS_DATA_ENVIRONMENT profile makes env.server.ts ignore that variable. Ask the connection
 * itself which database it is on before any row is written.
 */
import { sql } from 'drizzle-orm';

export const SCRATCH_DB = 'legal_ai_live_integration_scratch';

export async function assertScratchDatabase(): Promise<void> {
	const { db } = await import('$lib/server/db/client.js');
	const result = (await db.execute(sql`select current_database() as name`)) as unknown as { rows: Array<{ name: string }> };
	const name = result.rows[0]?.name;
	if (name !== SCRATCH_DB) {
		throw new Error(`Refusing to run: connected to ${name ?? 'an unknown database'}, not ${SCRATCH_DB}`);
	}
}
