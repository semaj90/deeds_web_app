// @vitest-environment node
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import AgentActivityDrawer from './AgentActivityDrawer.svelte';

describe('AgentActivityDrawer SSR', () => {
	it('renders the Bits UI notification trigger safely without JS or auto-fetching', () => {
		const { body } = render(AgentActivityDrawer, { props: { initialEvents: [] } });
		expect(body).toContain('data-testid="agent-activity-bell"');
		expect(body).toContain('Agent Activity');
		expect(body).not.toContain('b2f3f976 promoted');
	});
});
