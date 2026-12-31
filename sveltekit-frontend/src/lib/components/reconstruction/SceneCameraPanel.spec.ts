import { render, fireEvent, waitFor, cleanup } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SceneCameraPanel from './SceneCameraPanel.svelte';
import { serializeCameraSplineV1, type CameraSplinePointV1 } from '$lib/reconstruction/scene-camera-spline-v1.js';

afterEach(cleanup);

const points: CameraSplinePointV1[] = [1, 2, 3].map((x) => ({ position: [x, 5, 9], lookAt: [0, 0, 0], fov: 45, t: (x - 1) * 4000 }));
const view1: CameraSplinePointV1 = { position: [9, 9, 9], lookAt: [0, 0, 0], quaternion: [0, 0, 0, 1], fov: 45 };

function mount(props: Record<string, unknown> = {}) {
	const calls = {
		getview: vi.fn(() => view1), onfps: vi.fn(), onprojection: vi.fn(), onpoints: vi.fn(), onindex: vi.fn(), onfreecamera: vi.fn(),
		onduration: vi.fn(), onsuggest: vi.fn(), onexport: vi.fn()
	};
	const view = render(SceneCameraPanel, { points, activeIndex: 1, ...calls, ...props });
	const button = (name: string) => view.getByRole('button', { name }) as HTMLButtonElement;
	return { view, calls, button };
}

describe('scene camera panel', () => {
	it('reports buttons as callbacks', async () => {
		const { view, calls, button } = mount({ timeMs: 2000 });
		await fireEvent.click(button('Point 3'));
		await fireEvent.click(button('Previous point'));
		expect(calls.onindex.mock.calls).toEqual([[2], [0]]);
		await fireEvent.click(button('Add keyframe from current view'));
		expect(calls.onpoints).toHaveBeenLastCalledWith([points[0], { ...view1, t: 2000 }, points[1], points[2]]);
		await fireEvent.click(button('Update selected keyframe'));
		expect(calls.onpoints).toHaveBeenLastCalledWith([points[0], { ...view1, t: 4000 }, points[2]]);
		await fireEvent.click(button('Orthographic'));
		await fireEvent.change(view.getByRole('combobox'), { target: { value: '24' } });
		expect(calls.onprojection).toHaveBeenCalledWith('orthographic');
		expect(calls.onfps).toHaveBeenCalledWith(24);
		await fireEvent.click(button('Remove point'));
		expect(calls.onpoints).toHaveBeenLastCalledWith([points[0], points[2]]);
		await fireEvent.click(button('Top'));
		await fireEvent.click(button('Free camera'));
		await fireEvent.change(view.getByRole('slider'), { target: { value: '20' } });
		await fireEvent.click(button('Export spline'));
		expect(calls.onsuggest).toHaveBeenCalledWith('top');
		expect(calls.onfreecamera).toHaveBeenCalledWith(true);
		expect(calls.onduration).toHaveBeenCalledWith(20000);
		expect(calls.onexport).toHaveBeenCalledWith(serializeCameraSplineV1(points));
	});

	it('handles shortcuts, but not while typing', async () => {
		const { calls } = mount();
		for (const key of [']', '[', '1']) await fireEvent.keyDown(document.body, { key });
		expect(calls.onindex.mock.calls).toEqual([[2], [0], [0]]);
		await fireEvent.keyDown(document.body, { key: '9' });
		await fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
		for (const tag of ['input', 'textarea', 'select', 'div']) {
			const field = document.body.appendChild(document.createElement(tag));
			if (tag === 'div') field.setAttribute('contenteditable', 'true');
			await fireEvent.keyDown(field, { key: 'k' });
			await fireEvent.keyDown(field, { key: '1' });
			field.remove();
		}
		expect(calls.onindex).toHaveBeenCalledTimes(3);
		expect(calls.onpoints).not.toHaveBeenCalled();
	});

	it('will not put two keyframes on one time', async () => {
		const { view, calls, button } = mount({ timeMs: 4000 });
		await fireEvent.click(button('Add keyframe from current view'));
		expect(view.getByRole('alert').textContent).toContain('has a keyframe');
		expect(calls.onpoints).not.toHaveBeenCalled();
	});

	it('does nothing when disabled', async () => {
		const { calls } = mount({ disabled: true });
		for (const key of ['k', 'f', ']']) await fireEvent.keyDown(document.body, { key });
		expect(calls.onpoints).not.toHaveBeenCalled();
		expect(calls.onfreecamera).not.toHaveBeenCalled();
		expect(calls.onindex).not.toHaveBeenCalled();
	});

	it('imports a valid spline and refuses a bad one', async () => {
		const { view, calls } = mount();
		const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
		const choose = async (text: string) => {
			const file = { size: text.length, text: async () => text };
			Object.defineProperty(input, 'files', { value: [file], configurable: true });
			await fireEvent.change(input);
		};
		await choose('{"points":[]}');
		await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Invalid camera spline'));
		expect(calls.onpoints).not.toHaveBeenCalled();
		await choose(serializeCameraSplineV1(points));
		await waitFor(() => expect(calls.onpoints).toHaveBeenCalledWith(points));
	});
});
