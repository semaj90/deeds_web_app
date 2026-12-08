import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildEg2ParentBatchPlanV1, parseManifestV1, recipeFromCompileReceiptV1, sha256Hex } from './lib/eg2-reembed-batch-v1.mjs';

function flag(name: string) {
	const prefix = `--${name}=`;
	const arg = process.argv.slice(2).find((value) => value.startsWith(prefix));
	return arg?.slice(prefix.length);
}

function required(name: string) {
	const value = flag(name);
	if (!value) throw new Error(`EG2_PARENT_PLAN_${name.toUpperCase().replaceAll('-', '_')}_REQUIRED`);
	return value;
}

const manifestPath = path.resolve(required('manifest'));
const originalManifestBytes = readFileSync(manifestPath);
const originalManifestSha256 = required('manifest-sha256').replace(/^sha256:/i, '').toLowerCase();
const originalParsed = parseManifestV1(originalManifestBytes, { expectedSha256: originalManifestSha256, limit: 5001 });
const auditPath = path.resolve(required('provenance-audit'));
const auditBytes = readFileSync(auditPath);
const audit = JSON.parse(auditBytes.toString('utf8'));
const refusedList = Array.isArray(audit.refused) ? audit.refused : audit.sampleRefused;
if (audit.schema !== 'atlas.eg2-binding-derived-provenance-audit.v1' ||
	String(audit.manifestSha256).replace(/^sha256:/i, '').toLowerCase() !== originalManifestSha256 ||
	audit.checkedRows !== originalParsed.entries.length || audit.exactBindingDerivedProofs + audit.refusedRows + audit.duplicateBindingRows !== audit.checkedRows ||
	audit.duplicateBindingRows !== 0 || !Array.isArray(refusedList) || refusedList.length !== audit.refusedRows) {
	throw new Error('EG2_PARENT_PROVENANCE_AUDIT_NOT_EXACT');
}
const workspaceRevision = required('workspace-revision');
if (audit.workspaceRevision !== workspaceRevision) throw new Error('EG2_PARENT_AUDIT_WORKSPACE_REVISION_MISMATCH');
const refusedIds = new Set(refusedList.map((row: any) => String(row.id)));
if (refusedIds.size !== audit.refusedRows || [...refusedIds].some((id) => !originalParsed.entries.some((entry: any) => entry.id === id))) {
	throw new Error('EG2_PARENT_AUDIT_REFUSED_ID_SET_INVALID');
}
const eligibleEntries = originalParsed.entries.filter((entry: any) => !refusedIds.has(entry.id));
if (eligibleEntries.length !== audit.exactBindingDerivedProofs) throw new Error('EG2_PARENT_AUDIT_QUALIFIED_COUNT_MISMATCH');
const manifestBytes = Buffer.from(`${eligibleEntries.map((entry: any) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
const manifestSha256 = sha256Hex(manifestBytes);
const compileReceiptBytes = readFileSync(path.resolve(required('compile-receipt')));
const compileReceiptSha256 = required('compile-receipt-sha256').replace(/^sha256:/i, '').toLowerCase();
const recipe = recipeFromCompileReceiptV1(compileReceiptBytes, compileReceiptSha256);
const sourceAdmissionReceiptPath = flag('source-admission-receipt');
const sourceAdmissionReceiptSha256 = sourceAdmissionReceiptPath
	? sha256Hex(readFileSync(path.resolve(sourceAdmissionReceiptPath)))
	: null;
const parentId = randomUUID();
const plan = buildEg2ParentBatchPlanV1({
	manifestBytes,
	expectedManifestSha256: manifestSha256,
	parentId,
	taskId: required('task-id'),
	workspaceRevision,
	sourceAdmissionReceiptSha256,
	provenanceAuditSha256: sha256Hex(auditBytes),
	provenanceManifestSha256: originalManifestSha256,
	refusedRowCount: audit.refusedRows,
	representationId: required('representation-id'),
	modelRevision: recipe.modelRevision,
	compileReceiptSha256,
});
const outputDir = path.resolve(flag('out') ?? path.join('.tmp', 'review', 'eg2-parent-batches', `${Date.now()}-${parentId}`));
mkdirSync(path.dirname(outputDir), { recursive: true });
mkdirSync(outputDir, { recursive: false });
const childrenDir = path.join(outputDir, 'children');
mkdirSync(childrenDir, { recursive: false });
writeFileSync(path.join(outputDir, 'source-manifest.ndjson'), manifestBytes, { flag: 'wx' });
writeFileSync(path.join(outputDir, 'provenance-source-manifest.ndjson'), originalManifestBytes, { flag: 'wx' });
writeFileSync(path.join(outputDir, 'provenance-audit.json'), auditBytes, { flag: 'wx' });
writeFileSync(path.join(outputDir, 'refused-rows.json'), `${JSON.stringify({
	schema: 'atlas.eg2-parent-refused-rows.v1', auditSha256: sha256Hex(auditBytes),
	manifestSha256: originalManifestSha256, workspaceRevision: audit.workspaceRevision,
	refusedRows: audit.sampleRefused, canonicalAuthority: false,
}, null, 2)}\n`, { flag: 'wx' });
writeFileSync(path.join(outputDir, 'parent.json'), plan.parentBytes, { flag: 'wx' });
for (const child of plan.childManifests) writeFileSync(path.join(outputDir, child.path), child.bytes, { flag: 'wx' });
const report = {
	schema: 'atlas.eg2-parent-batch-plan-build.v1',
	status: plan.parent.status,
	parentId,
	parentPath: path.relative(process.cwd(), path.join(outputDir, 'parent.json')),
	parentSha256: plan.parentSha256,
	sourceManifestPath: path.relative(process.cwd(), path.join(outputDir, 'source-manifest.ndjson')),
	sourceManifestSha256: plan.parent.sourceManifestSha256,
	provenanceAuditSha256: plan.parent.provenanceAuditSha256,
	provenanceManifestSha256: plan.parent.provenanceManifestSha256,
	refusedRowCount: plan.parent.refusedRowCount,
	taskId: plan.parent.taskId,
	workspaceRevision: plan.parent.workspaceRevision,
	representationId: plan.parent.representationId,
	modelRevision: plan.parent.modelRevision,
	entryCount: plan.parent.entryCount,
	childCount: plan.parent.children.length,
	children: plan.parent.children,
	canonicalAuthority: false,
	writesPerformed: false,
};
const reportPath = path.join(outputDir, 'build-receipt.json');
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ ...report, reportPath: path.relative(process.cwd(), reportPath) }, null, 2));
