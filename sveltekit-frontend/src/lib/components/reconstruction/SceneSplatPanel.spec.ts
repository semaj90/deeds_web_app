import { readFileSync, readdirSync } from 'node:fs';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SceneSplatPanel from './SceneSplatPanel.svelte';

afterEach(cleanup);

const dir = 'src/lib/splat/fixtures';
const fixture = readdirSync(dir).find((n) => n.endsWith('.spz'))!;
const bytes = new Uint8Array(readFileSync(`${dir}/${fixture}`));

function spzFile(name = 'a.spz', data: Uint8Array = bytes) {
	const file = new File([data as BlobPart], name);
	Object.defineProperty(file, 'arrayBuffer', { value: async () => data.slice().buffer });
	return file;
}

function mount(onadd = vi.fn()) {
	const onremove = vi.fn();
	const onchange = vi.fn();
	const view = render(SceneSplatPanel, { onadd, onremove, onchange });
	const pick = (...files: File[]) =>
		fireEvent.change(view.getByLabelText(/Choose SPZ files|Reading/), { target: { files } });
	return { view, onadd, onremove, onchange, pick };
}

describe('scene splat panel', () => {
	it('loads once per hash, transforms, hides and removes', async () => {
		const { view, onadd, onremove, onchange, pick } = mount();
		await pick(spzFile(), spzFile('copy.spz'));
		await waitFor(() => expect(view.getByRole('status').textContent).toContain('already loaded'));
		expect(onadd).toHaveBeenCalledTimes(1);
		const id = onadd.mock.calls[0]![0].assetId;
		expect(id).toMatch(/^spz-[a-f0-9]{64}$/);

		await fireEvent.change(view.getByLabelText('a.spz Position (m) X'), { target: { value: '2' } });
		expect(onchange.mock.lastCall![1].transform.translation).toEqual([2, 0, 0]);
		await fireEvent.click(view.getByLabelText('Visible'));
		expect(onchange.mock.lastCall![1].visible).toBe(false);
		await fireEvent.click(view.getByRole('button', { name: 'Remove a.spz' }));
		expect(onremove).toHaveBeenCalledWith(id);
	});

	it('solves anchors, applies a passing fit and withholds a failing one', async () => {
		const { view, onchange, pick } = mount();
		await pick(spzFile());
		const area = await view.findByLabelText(/One per line/);
		const good = 'fit 0 0 0 1 0 0\nfit 1 0 0 2 0 0\nfit 0 1 0 1 1 0\ncheck 0 0 1 1 0 1';
		await fireEvent.input(area, { target: { value: good } });
		await fireEvent.click(view.getByRole('button', { name: 'Solve alignment' }));
		expect(view.getByTestId('ssp-fit').textContent).toMatch(/PASS[\s\S]*Applied/);
		expect(onchange.mock.lastCall![1].transform.translation[0]).toBeCloseTo(1);

		onchange.mockClear();
		await fireEvent.input(area, { target: { value: good.replace('check 0 0 1 1 0 1', 'check 0 0 1 9 0 1') } });
		await fireEvent.click(view.getByRole('button', { name: 'Solve alignment' }));
		expect(view.getByTestId('ssp-fit').textContent).toContain('Not applied');
		expect(onchange).not.toHaveBeenCalled();
	});

	it('rejects a bad file and drops an asset the renderer refuses', async () => {
		const onadd = vi.fn().mockRejectedValue(new Error('NO_RENDERER'));
		const { view, onremove, pick } = mount(onadd);
		await pick(spzFile('x.ply'), spzFile('a.spz'));
		await waitFor(() => expect(view.getByRole('alert').textContent).toContain('NO_RENDERER'));
		expect(view.getByRole('alert').textContent).toContain('Only .spz');
		expect(onremove).toHaveBeenCalledTimes(1);
		expect(view.queryByRole('button', { name: /^Remove/ })).toBeNull();
	});
});
