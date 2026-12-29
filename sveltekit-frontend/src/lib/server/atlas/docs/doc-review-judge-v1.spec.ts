import {it,expect,vi} from 'vitest';
import {reviewFallback} from './doc-review-judge-v1.js';
const verifiedReadback = {
	schema: 'atlas.external-doc-citation-readback.v1' as const,
	status: 'VERIFIED' as const,
	blockers: [],
	readOnly: true as const,
	writesPerformed: false as const,
	citations: [{
		schema: 'atlas.external-doc-verified-citation.v1' as const,
		chunkId: 'chunk-1', pageId: 'page-1', documentChunkOrdinal: 4, url: 'https://svelte.dev/docs/$state',
		provider: 'svelte', product: 'svelte', productVersion: '5.0',
		sourceRevision: `sha256:${'b'.repeat(64)}`, chunkEvidenceRevision: `sha256:${'c'.repeat(64)}`,
		startByte: 0, endByte: 40, chunkChecksum: 'd'.repeat(64),
		verifiedText: 'Use $state runes for reactive state in components.',
		sourceAuthority: 'OFFICIAL' as const, canonicalAuthority: false as const,
	}],
};
it('skips the judge for historical DAG hits and blocked citations',async()=>{
 const infer=vi.fn();
 expect((await reviewFallback('state',verifiedReadback,async()=>true,undefined,infer)).status).toBe('DAG_HIT');
 expect((await reviewFallback('state',{...verifiedReadback,status:'BLOCKED'},async()=>false,undefined,infer)).status).toMatch(/ABSTAIN/);
 expect(infer).not.toHaveBeenCalled();
});
it('binds approval to an exact manifest and rejects fabricated quotes',async()=>{
 const infer=vi.fn().mockResolvedValue({decision:'RELEVANT',chunkId:'chunk-1',quote:'invented quote'});
 const run=(query:string,approval?:string)=>reviewFallback(query,verifiedReadback,async()=>false,approval,infer);
 const {checksum}=await run('state');
 expect(checksum).toHaveLength(64);
 expect((await run('other',checksum)).status).toMatch(/APPROVAL_REQUIRED/);
 expect(infer).not.toHaveBeenCalled();
 expect((await run('state',checksum)).status).toMatch(/INVALID_CITATION/);
 infer.mockResolvedValue({decision:'RELEVANT',chunkId:'chunk-1',quote:'reactive state'});
 expect((await run('state',checksum)).status).toBe('PROPOSAL_ONLY');
});
