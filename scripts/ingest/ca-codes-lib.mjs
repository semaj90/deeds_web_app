/** Pure helpers for ingest-ca-codes.mjs: no database, network or file access. */
import { createHash } from 'node:crypto';

const CHUNK_MAX = 1500;

export const CODES = {
	PEN: { title: 'California Penal Code', short: 'Cal. Pen. Code' },
	HSC: { title: 'California Health and Safety Code', short: 'Cal. Health & Safety Code' },
	CIV: { title: 'California Civil Code', short: 'Cal. Civ. Code' },
	EVID: { title: 'California Evidence Code', short: 'Cal. Evid. Code' },
	WIC: { title: 'California Welfare and Institutions Code', short: 'Cal. Welf. & Inst. Code' },
	CCP: { title: 'California Code of Civil Procedure', short: 'Cal. Civ. Proc. Code' },
	FAM: { title: 'California Family Code', short: 'Cal. Fam. Code' },
	VEH: { title: 'California Vehicle Code', short: 'Cal. Veh. Code' },
	LAB: { title: 'California Labor Code', short: 'Cal. Lab. Code' },
	PROB: { title: 'California Probate Code', short: 'Cal. Prob. Code' },
	CONS: { title: 'California Constitution', short: 'Cal. Const.', corpusType: 'constitution' },
};

/** `legal_nodes.node_path`. The Constitution restarts section numbers in each article. */
export function sectionPath(section) {
	const { law_code, article, section_num } = section;
	return law_code === 'CONS' ? `${law_code}/${article}/${section_num}` : `${law_code}/${section_num}`;
}

/** `name` plus the section reference: the citation label or heading. */
export function sectionLabel(name, section) {
	const { law_code, article, section_num } = section;
	return law_code === 'CONS' ? `${name}, art. ${article}, § ${section_num}` : `${name} § ${section_num}`;
}

export function chunkSection(label, text) {
	const paras = text.split('\n');
	const out = [];
	let cur = '';
	const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
	for (let p of paras) {
		while (p.length > CHUNK_MAX) {
			const cut = Math.max(p.lastIndexOf('. ', CHUNK_MAX), p.lastIndexOf('; ', CHUNK_MAX), CHUNK_MAX >> 1);
			const head = p.slice(0, cut + 1);
			if (cur && (cur.length + head.length) > CHUNK_MAX) push();
			cur += (cur ? '\n' : '') + head; push();
			p = p.slice(cut + 1).trimStart();
		}
		if (cur && (cur.length + p.length + 1) > CHUNK_MAX) push();
		cur += (cur ? '\n' : '') + p;
	}
	push();
	// each chunk is self-describing for retrieval
	return out.map((c) => `${label}\n${c}`);
}

/** `library_documents.source_hash` of a code: SHA-256 over the sorted section hashes. */
export function corpusSourceHash(sectionHashes) {
	return createHash('sha256').update([...sectionHashes].sort().join('')).digest('hex');
}

/** Why an extract row cannot be ingested, or null when it can. */
export function rejectReason(section) {
	if (!CODES[section.law_code]) return 'unknownCode';
	if (!section.section_num) return 'missingSectionNum';
	if (section.law_code === 'CONS' && !section.article) return 'missingArticle';
	if (!section.text) return 'missingText';
	return null;
}

/** `existing` maps node_path to the stored section SHA-256. */
export function classifySection(existing, path, sha256) {
	if (!existing.has(path)) return 'newNodes';
	return existing.get(path) === sha256 ? 'unchanged' : 'changedSkipped';
}
