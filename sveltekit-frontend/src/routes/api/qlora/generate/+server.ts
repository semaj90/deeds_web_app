import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types.js';

/**
 * Legacy evidence-to-QLoRA export endpoint.
 *
 * Evidence metadata is not a reviewed target label and this route has no
 * persisted validation-receipt reader. Keep it closed until the qualified
 * dataset export owner is wired to immutable receipt and source readback.
 */
export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });
	return json({
		error: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED',
		message: 'Evidence-derived JSONL export is disabled until reviewed labels, source lineage, and immutable validation receipts are read back by the qualified dataset owner.',
		records: [],
		writesPerformed: false,
		trainingEligible: false,
	}, { status: 409 });
};
