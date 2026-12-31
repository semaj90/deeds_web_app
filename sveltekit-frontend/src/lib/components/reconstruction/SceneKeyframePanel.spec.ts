import { render, fireEvent, waitFor, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SceneKeyframePanel from './SceneKeyframePanel.svelte';
import { encoderPoseAtV1 } from '$lib/reconstruction/scene-encoder-keyframes-v1.js';

afterEach(cleanup);

// Own fixture, so a change to the demo track or clip length does not move these expectations.
const TRACK = [0, 2500, 5000, 8000].map((t, i) => ({
	t, position: [i * 10, 8, 20] as [number, number, number], lookAt: [0, 1, 0] as [number, number, number], fov: 45
}));
type Keys = typeof TRACK;

/** Plays the parent: feeds onchange and onseek back into the props. */
function mount(props: Record<string, unknown> = {}) {
	const onchange = vi.fn((keys: Keys) => void view.rerender({ keys }));
	const onseek = vi.fn((frame: number) => void view.rerender({ frame }));
	const view = render(SceneKeyframePanel, { keys: TRACK, frame: 0, onchange, onseek, ...props });
	const button = (name: string | RegExp) => view.getByRole('button', { name }) as HTMLButtonElement;
	const input = (name: string) => view.getByLabelText(name) as HTMLInputElement;
	return { view, onchange, onseek, button, input };
}

describe('scene keyframe panel', () => {
	it('uses the clip duration as the frame limit', async () => {
		const { onchange, button, input } = mount({ durationMs: 20000, frame: 450 });
		expect(input('KF-04 frame').max).toBe('600');
		expect(button('Move KF-04 one frame later').disabled).toBe(false);
		await fireEvent.click(button('Add key at frame 450'));
		expect(onchange.mock.calls[0]![0].at(-1)!.t).toBe(15000);
	});

	it('adds and updates keys from the current view', async () => {
		const pose = { position: [1, 2, 3] as [number, number, number], lookAt: [0, 0, 0] as [number, number, number], fov: 30 };
		const { onchange, button } = mount({ frame: 30, getview: () => pose });
		await fireEvent.click(button('Add key at frame 30'));
		expect(onchange.mock.calls[0]![0][1]).toEqual({ ...pose, t: 1000 });
		pose.position = [4, 5, 6];
		await fireEvent.click(button('Update key at frame 30 from view'));
		expect(onchange.mock.calls[1]![0][1]).toEqual({ ...pose, t: 1000 });
	});

	it('adds the interpolated pose on the current frame and only once', async () => {
		const { onchange, button } = mount({ frame: 30 });
		await fireEvent.click(button('Add key at frame 30'));
		const keys = onchange.mock.calls[0]![0];
		expect(keys.map((k) => k.t)).toEqual([0, 1000, 2500, 5000, 8000]);
		expect(keys[1]).toEqual({ t: 1000, ...encoderPoseAtV1(1000, TRACK) });
		expect(button('Add key at frame 30').disabled).toBe(true);
		await waitFor(() => expect(document.activeElement?.textContent).toContain('KF-02'));
	});

	it('moves with the keyboard, seeks to the key and keeps focus when the order changes', async () => {
		const { onchange, onseek, button, input } = mount();
		await fireEvent.keyDown(button(/^KF-02/), { key: 'ArrowRight', shiftKey: true });
		expect(onseek).toHaveBeenLastCalledWith(76);
		expect(onchange.mock.calls[0]![0][1]!.t).toBe(2533);
		await fireEvent.change(input('KF-02 frame'), { target: { value: '180' } });
		expect(onchange.mock.calls[1]![0].map((k) => k.t)).toEqual([0, 5000, 6000, 8000]);
		await waitFor(() => expect(document.activeElement).toBe(input('KF-03 frame')));
	});

	it('refuses a collision or empty frame and leaves the track unchanged', async () => {
		const { view, onchange, input } = mount();
		await fireEvent.change(input('KF-02 frame'), { target: { value: '150' } });
		expect(view.getByRole('alert').textContent).toContain('A key already exists');
		expect(input('KF-02 frame').value).toBe('75');
		await fireEvent.change(input('KF-02 frame'), { target: { value: '' } });
		expect(input('KF-02 frame').value).toBe('75');
		expect(onchange).not.toHaveBeenCalled();
	});

	it('removes with Delete and never goes below two keys', async () => {
		const { view, onchange, button } = mount({ keys: TRACK.slice(0, 3) });
		await fireEvent.keyDown(button(/^KF-02/), { key: 'Delete' });
		expect(onchange.mock.calls[0]![0].map((k) => k.t)).toEqual([0, 5000]);
		expect(button('Remove KF-01').disabled).toBe(true);
		await fireEvent.keyDown(button(/^KF-01/), { key: 'Delete' });
		expect(view.getByRole('alert').textContent).toContain('At least 2 keys');
		expect(onchange).toHaveBeenCalledTimes(1);
	});

	it('blocks edits while disabled', async () => {
		const { onchange, button } = mount({ disabled: true });
		await fireEvent.keyDown(button(/^KF-02/), { key: 'Delete' });
		expect(button('Remove KF-02').disabled).toBe(true);
		expect(onchange).not.toHaveBeenCalled();
	});

	it('reads out the current pick', async () => {
		const { view } = mount();
		const readout = view.getByRole('group', { name: 'Selected object' });
		expect(readout.textContent).toContain('No object selected');
		await view.rerender({ pick: { id: 'demo/ground', distance: 12.345, point: [1, 0, -2] } });
		expect(readout.textContent).toContain('demo/ground');
		expect(readout.textContent).toContain('12.35');
		expect(readout.textContent).toContain('1.00, 0.00, -2.00');
	});
});
