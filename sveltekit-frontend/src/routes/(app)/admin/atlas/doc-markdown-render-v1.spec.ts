import { describe, expect, it } from 'vitest';
import { renderCapturedMarkdownSafeV1, sanitizeDocHref } from './doc-markdown-render-v1.js';

describe('renderCapturedMarkdownSafeV1', () => {
	it('renders headings, code blocks, and parameter tables with deterministic outline IDs', () => {
		const md = [
			'# answer_passage_match',
			'',
			'```python',
			'answer_passage_match(example, pred, trace=None)',
			'```',
			'',
			'| Name | Type |',
			'| --- | --- |',
			'| example | dspy.Example |',
			'| pred | dspy.Prediction |'
		].join('\n');
		const rendered = renderCapturedMarkdownSafeV1(md);
		expect(rendered.headings).toEqual([
			{ level: 1, text: 'answer_passage_match', id: 'doc-h-answer-passage-match' }
		]);
		expect(rendered.html).toContain('<h1 id="doc-h-answer-passage-match">answer_passage_match</h1>');
		expect(rendered.html).toContain('<pre><code class="language-python">');
		expect(rendered.html).toContain('<table>');
		expect(rendered.html).toContain('<td>example</td>');
		expect(rendered.html).toContain('<td>dspy.Example</td>');
	});

	it('escapes raw HTML/XSS payloads and strips unsafe link schemes', () => {
		const md = '<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n[ok](https://dspy.ai/3.5.0/)';
		const rendered = renderCapturedMarkdownSafeV1(md);
		expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(rendered.html).not.toContain('<script>');
		expect(rendered.html).not.toContain('javascript:');
		expect(rendered.html).toContain('<a href="https://dspy.ai/3.5.0/" target="_blank" rel="noopener noreferrer">ok</a>');
		expect(sanitizeDocHref('javascript:alert(1)')).toBeNull();
		expect(sanitizeDocHref('data:text/html,<svg>')).toBeNull();
		expect(sanitizeDocHref('#section')).toBe('#section');
	});
});
