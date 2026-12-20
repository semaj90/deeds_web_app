import { describe, expect, it, vi } from 'vitest';
import { createVerifiedContextPostgresAuthorizerV1 } from './verified-context-postgres-authorizer-v1.js';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const workspaceRevision = `sha256:${'a'.repeat(64)}`;
const authority = {
	status: 'TRUSTED' as const,
	workspaceRevision,
	source: 'OPERATOR_PIN' as const,
	receiptCrossCheck: 'MATCHES_ADMISSION_RECEIPT' as const,
	resolverRevision: 'atlas.trusted-workspace-resolver.v1',
};

const grant = {
	schema: 'atlas.actor-workspace-grant.v1' as const,
	actorId: 'actor-1',
	actorType: 'USER' as const,
	workspaceId,
	workspaceRevision,
	repositoryId: 'deeds-web-app',
	permittedSourceRefs: ['src/routes/+page.svelte'],
	grantRevision: `sha256:${'b'.repeat(64)}`,
	status: 'GRANTED' as const,
	authoritativeOwner: 'postgresql:public.atlas_actor_workspace_source_grants_v1',
	issuedAt: '2026-11-24T00:00:00.000Z',
	canonicalAuthority: false as const,
	writesPerformed: false as const,
};

describe('verified-context PostgreSQL workspace authorizer', () => {
	it('binds scope identity to exact permitted sources and tenant', async () => {
		const resolve = async (rows: unknown[]) => createVerifiedContextPostgresAuthorizerV1({
			getGrantsForWorkspaceRevision: async () => rows,
		} as never)({ actorId: 'actor-1', request: { requestId: 'req', query: 'route', workspaceId }, authority });
		const original = await resolve([grant]);
		const changed = await resolve([{ ...grant, permittedSourceRefs: ['src/other.ts'] }]);
		const tenant = await resolve([{ ...grant, tenantId: 'tenant-1' }]);
		expect(original).toMatchObject({ status: 'AUTHORIZED' });
		expect(changed).toMatchObject({ status: 'AUTHORIZED' });
		if (original.status !== 'AUTHORIZED' || changed.status !== 'AUTHORIZED' || tenant.status !== 'AUTHORIZED') throw new Error('fixture authorization failed');
		expect(changed.authorityRef).not.toBe(original.authorityRef);
		expect(tenant.authorityRef).not.toBe(original.authorityRef);
	});
	it('preserves repository-to-source grant pairs', async () => {
		const authorize = createVerifiedContextPostgresAuthorizerV1({ getGrantsForWorkspaceRevision: async () => [
			grant, { ...grant, repositoryId: 'other', permittedSourceRefs: ['src/other.ts'] },
		] } as never);
		const result = await authorize({ actorId: 'actor-1', request: { requestId: 'req', query: 'route', workspaceId }, authority });
		expect(result).toMatchObject({ status: 'AUTHORIZED', repositorySourceBindings: expect.arrayContaining([
			{ repositoryId: 'deeds-web-app', sourceRef: 'src/routes/+page.svelte' },
			{ repositoryId: 'other', sourceRef: 'src/other.ts' },
		]) });
		if (result.status !== 'AUTHORIZED') throw new Error('fixture authorization failed');
		expect(result.repositorySourceBindings).toHaveLength(2);
	});

	it('refuses mixed tenants and non-user grants at the user boundary', async () => {
		const resolve = async (rows: unknown[]) => createVerifiedContextPostgresAuthorizerV1({
			getGrantsForWorkspaceRevision: async () => rows,
		} as never)({ actorId: 'actor-1', request: { requestId: 'req', query: 'route', workspaceId }, authority });
		await expect(resolve([{ ...grant, tenantId: 'a' }, { ...grant, repositoryId: 'other', tenantId: 'b' }]))
			.resolves.toEqual({ status: 'BLOCKED', reason: 'WORKSPACE_GRANT_TENANT_AMBIGUOUS' });
		await expect(resolve([{ ...grant, actorType: 'SERVICE' }]))
			.resolves.toEqual({ status: 'BLOCKED', reason: 'WORKSPACE_GRANT_NOT_FOUND_FOR_REVISION' });
	});

	it('authorizes only the actor, workspace, and trusted revision read back from grants', async () => {
		const grants = { getGrantsForWorkspaceRevision: vi.fn().mockResolvedValue([grant]) };
		const authorize = createVerifiedContextPostgresAuthorizerV1(grants as never);

		const result = await authorize({
			actorId: 'actor-1',
			request: { requestId: 'req-1', query: 'find route', workspaceId },
			authority,
		});

		expect(grants.getGrantsForWorkspaceRevision).toHaveBeenCalledWith('actor-1', workspaceId, workspaceRevision);
		expect(result).toMatchObject({
			status: 'AUTHORIZED', actorId: 'actor-1', workspaceId, workspaceRevision,
			repositoryIds: ['deeds-web-app'], allowedSourceRefs: ['src/routes/+page.svelte'],
			authorityRef: expect.stringMatching(/^postgresql:atlas_actor_workspace_source_grants_v1:[a-f0-9]{64}$/),
		});
	});

	it('blocks a grant from another workspace revision', async () => {
		const grants = {
			getGrantsForWorkspaceRevision: vi.fn().mockResolvedValue([
				{ ...grant, workspaceRevision: `sha256:${'c'.repeat(64)}` },
			]),
		};
		const authorize = createVerifiedContextPostgresAuthorizerV1(grants as never);

		await expect(authorize({
			actorId: 'actor-1',
			request: { requestId: 'req-2', query: 'find route', workspaceId },
			authority,
		})).resolves.toEqual({ status: 'BLOCKED', reason: 'WORKSPACE_GRANT_NOT_FOUND_FOR_REVISION' });
	});

	it('rejects a missing workspace selector without reading grants', async () => {
		const grants = { getGrantsForWorkspaceRevision: vi.fn().mockResolvedValue([grant]) };
		const authorize = createVerifiedContextPostgresAuthorizerV1(grants as never);

		await expect(authorize({
			actorId: 'actor-1',
			request: { requestId: 'req-3', query: 'find route' },
			authority,
		})).resolves.toEqual({ status: 'BLOCKED', reason: 'WORKSPACE_ID_REQUIRED' });
		expect(grants.getGrantsForWorkspaceRevision).not.toHaveBeenCalled();
	});
});
