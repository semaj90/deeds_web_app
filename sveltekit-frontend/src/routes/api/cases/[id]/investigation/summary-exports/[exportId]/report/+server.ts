import { json } from '@sveltejs/kit';
import { authorizeCaseActor, errorResponse, uuidSchema } from '$lib/server/investigation/investigation-http-v1.js';
import { getSummaryExportReport } from '$lib/server/investigation/investigation-v1.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	const exportId = uuidSchema.safeParse(params.exportId);
	if (!exportId.success) return json({ success: false, data: null, message: 'Invalid export id' }, { status: 400 });
	const access = await authorizeCaseActor(locals, params.id);
	if ('response' in access) return access.response;
	try {
		const report = await getSummaryExportReport({ caseId: params.id, exportId: exportId.data });
		return new Response(report.markdown, {
			headers: {
				'Content-Type': 'text/markdown; charset=utf-8',
				'Content-Disposition': `attachment; filename="${report.fileName}"`,
				'Cache-Control': 'private, no-store',
				'X-Content-Type-Options': 'nosniff'
			}
		});
	} catch (cause) {
		return errorResponse(cause, 'summary report');
	}
};
