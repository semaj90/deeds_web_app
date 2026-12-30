// @vitest-environment node
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import EvaluationPanel from './EvaluationPanel.svelte';

describe('EvaluationPanel SSR', () => {
	it('renders the Domain 10 DSPy 3.5.0 proposal-only evaluation configurator', () => {
		const { body } = render(EvaluationPanel, { props: { dspyVersion: '3.5.0', gepaVersion: '0.1.4' } });
		expect(body).toContain('data-testid="dspy-evaluation-panel"');
		expect(body).toContain('DSPy 3.5.0');
		expect(body).toContain('answer_passage_match');
		expect(body).toContain('Canonical admission: Disabled');
		expect(body).toContain('Training eligibility: Disabled');
		expect(body).toContain('Export proposal config (JSON)');
	});
});
