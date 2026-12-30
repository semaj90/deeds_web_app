import { z } from 'zod';
import { SceneCompilationDagV1, SceneDirtyFlags } from './scene-compilation-dag-v1.js';
import { SceneScriptEngineV1, type SceneScriptRuntimeAdapterV1 } from './scene-script-engine-v1.js';

export type SceneToolMode =
	| 'select'
	| 'translate'
	| 'rotate'
	| 'scale'
	| 'primitive'
	| 'deform'
	| 'animate'
	| 'measure';

export const sceneToolModeSchema = z.enum([
	'select',
	'translate',
	'rotate',
	'scale',
	'primitive',
	'deform',
	'animate',
	'measure'
]);

export interface TransformStateV1 {
	position: [number, number, number];
	rotation: [number, number, number, number]; // Quaternion [x, y, z, w]
	scale: [number, number, number];
}

const finiteNumber = z.number().finite();

export const UNIT_QUATERNION_TOLERANCE = 1e-3;

export function isValidUnitQuaternion(q: readonly [number, number, number, number], tolerance = UNIT_QUATERNION_TOLERANCE): boolean {
	if (!q.every((v) => Number.isFinite(v))) return false;
	const norm = Math.hypot(q[0], q[1], q[2], q[3]);
	return Number.isFinite(norm) && Math.abs(norm - 1) <= tolerance;
}

export const transformStateV1Schema = z.object({
	position: z.tuple([finiteNumber, finiteNumber, finiteNumber]),
	rotation: z
		.tuple([finiteNumber, finiteNumber, finiteNumber, finiteNumber])
		.refine((q) => isValidUnitQuaternion(q as TransformStateV1['rotation']), { message: 'rotation must be a unit quaternion' }),
	scale: z
		.tuple([finiteNumber, finiteNumber, finiteNumber])
		.refine((s) => (s as number[]).every((v) => Math.abs(v) > 1e-9), { message: 'scale components must be non-zero' })
});

export function assertValidTransformV1(transform: TransformStateV1): TransformStateV1 {
	const parsed = transformStateV1Schema.safeParse(transform);
	if (!parsed.success) {
		throw new Error(`SCENE_INVALID_TRANSFORM:${parsed.error.issues[0]?.message ?? 'invalid'}`);
	}
	return {
		position: [...parsed.data.position] as TransformStateV1['position'],
		rotation: [...parsed.data.rotation] as TransformStateV1['rotation'],
		scale: [...parsed.data.scale] as TransformStateV1['scale']
	};
}

export interface SceneObjectDescriptorV1 {
	readonly id: string;
	readonly kind: string;
	readonly name: string;
	transform: TransformStateV1;
	visible: boolean;
	locked?: boolean;
	materialId?: string | null;
	evidenceRef?: { evidenceId: string; sourceRevision: string } | null;
	metadata?: Record<string, unknown>;
}

export interface SceneExecutionContext {
	getObject(id: string): SceneObjectDescriptorV1 | undefined;
	setObjectTransform(id: string, transform: TransformStateV1): void;
	setObjectMaterial?(id: string, materialId: string | null): void;
	setObjectEvidenceRef?(id: string, evidenceRef: { evidenceId: string; sourceRevision: string } | null): void;
	addObject(object: SceneObjectDescriptorV1): void;
	removeObject(id: string): void;
	selectObject(id: string | null): void;
	getSelectedObjectId(): string | null;
	getToolMode(): SceneToolMode;
	setToolMode(mode: SceneToolMode): void;
}

export interface SceneCommand {
	readonly id: string;
	readonly type: string;
	readonly timestampMs: number;
	execute(context: SceneExecutionContext): void;
	undo(context: SceneExecutionContext): void;
	toSerializable(): Record<string, unknown>;
}

function generateCommandId(prefix: string): string {
	const rnd = Math.random().toString(36).substring(2, 9);
	return `${prefix}-${Date.now()}-${rnd}`;
}

export class TransformObjectCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'transform_object';
	readonly timestampMs: number;
	readonly oldTransform: TransformStateV1;
	readonly newTransform: TransformStateV1;

	constructor(
		readonly objectId: string,
		oldTransform: TransformStateV1,
		newTransform: TransformStateV1
	) {
		this.oldTransform = assertValidTransformV1(oldTransform);
		this.newTransform = assertValidTransformV1(newTransform);
		this.id = generateCommandId('cmd-xform');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.setObjectTransform(this.objectId, this.newTransform);
	}

	undo(context: SceneExecutionContext): void {
		context.setObjectTransform(this.objectId, this.oldTransform);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			objectId: this.objectId,
			oldTransform: this.oldTransform,
			newTransform: this.newTransform
		};
	}
}

export class SetMaterialCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'set_material';
	readonly timestampMs: number;

	constructor(
		readonly objectId: string,
		readonly previousMaterialId: string | null,
		readonly nextMaterialId: string | null
	) {
		this.id = generateCommandId('cmd-mat');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.setObjectMaterial?.(this.objectId, this.nextMaterialId);
	}

	undo(context: SceneExecutionContext): void {
		context.setObjectMaterial?.(this.objectId, this.previousMaterialId);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			objectId: this.objectId,
			previousMaterialId: this.previousMaterialId,
			nextMaterialId: this.nextMaterialId
		};
	}
}

export class LinkEvidenceCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'link_evidence';
	readonly timestampMs: number;

	constructor(
		readonly objectId: string,
		readonly previousEvidenceRef: { evidenceId: string; sourceRevision: string } | null,
		readonly nextEvidenceRef: { evidenceId: string; sourceRevision: string } | null
	) {
		this.id = generateCommandId('cmd-ev');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.setObjectEvidenceRef?.(this.objectId, this.nextEvidenceRef);
	}

	undo(context: SceneExecutionContext): void {
		context.setObjectEvidenceRef?.(this.objectId, this.previousEvidenceRef);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			objectId: this.objectId,
			previousEvidenceRef: this.previousEvidenceRef,
			nextEvidenceRef: this.nextEvidenceRef
		};
	}
}

export class TransactionCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'transaction';
	readonly timestampMs: number;
	readonly commands: readonly SceneCommand[];

	constructor(
		readonly label: string,
		commands: readonly SceneCommand[]
	) {
		this.commands = [...commands];
		this.id = generateCommandId('cmd-tx');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		for (const cmd of this.commands) cmd.execute(context);
	}

	undo(context: SceneExecutionContext): void {
		for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo(context);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			label: this.label,
			commands: this.commands.map((cmd) => cmd.toSerializable())
		};
	}
}

export class AddObjectCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'add_object';
	readonly timestampMs: number;

	constructor(readonly object: SceneObjectDescriptorV1) {
		this.id = generateCommandId('cmd-add');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.addObject(this.object);
		context.selectObject(this.object.id);
	}

	undo(context: SceneExecutionContext): void {
		context.removeObject(this.object.id);
		if (context.getSelectedObjectId() === this.object.id) {
			context.selectObject(null);
		}
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			object: this.object
		};
	}
}

export class RemoveObjectCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'remove_object';
	readonly timestampMs: number;

	constructor(readonly object: SceneObjectDescriptorV1) {
		this.id = generateCommandId('cmd-rm');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.removeObject(this.object.id);
		if (context.getSelectedObjectId() === this.object.id) {
			context.selectObject(null);
		}
	}

	undo(context: SceneExecutionContext): void {
		context.addObject(this.object);
		context.selectObject(this.object.id);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			object: this.object
		};
	}
}

export class SelectObjectCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'select_object';
	readonly timestampMs: number;

	constructor(
		readonly previousId: string | null,
		readonly nextId: string | null
	) {
		this.id = generateCommandId('cmd-sel');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.selectObject(this.nextId);
	}

	undo(context: SceneExecutionContext): void {
		context.selectObject(this.previousId);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			previousId: this.previousId,
			nextId: this.nextId
		};
	}
}

export class SetToolModeCommand implements SceneCommand {
	readonly id: string;
	readonly type = 'set_tool_mode';
	readonly timestampMs: number;

	constructor(
		readonly previousMode: SceneToolMode,
		readonly nextMode: SceneToolMode
	) {
		this.id = generateCommandId('cmd-tool');
		this.timestampMs = Date.now();
	}

	execute(context: SceneExecutionContext): void {
		context.setToolMode(this.nextMode);
	}

	undo(context: SceneExecutionContext): void {
		context.setToolMode(this.previousMode);
	}

	toSerializable(): Record<string, unknown> {
		return {
			id: this.id,
			type: this.type,
			timestampMs: this.timestampMs,
			previousMode: this.previousMode,
			nextMode: this.nextMode
		};
	}
}

export class CommandHistory {
	private undoStack: SceneCommand[] = [];
	private redoStack: SceneCommand[] = [];
	private maxCapacity: number;

	constructor(maxCapacity = 100) {
		this.maxCapacity = Math.max(1, maxCapacity);
	}

	execute(command: SceneCommand, context: SceneExecutionContext): void {
		command.execute(context);
		this.undoStack.push(command);
		if (this.undoStack.length > this.maxCapacity) {
			this.undoStack.shift();
		}
		this.redoStack = [];
	}

	undo(context: SceneExecutionContext): SceneCommand | null {
		const command = this.undoStack.pop();
		if (!command) return null;
		command.undo(context);
		this.redoStack.push(command);
		return command;
	}

	redo(context: SceneExecutionContext): SceneCommand | null {
		const command = this.redoStack.pop();
		if (!command) return null;
		command.execute(context);
		this.undoStack.push(command);
		return command;
	}

	canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	getUndoCount(): number {
		return this.undoStack.length;
	}

	getRedoCount(): number {
		return this.redoStack.length;
	}

	clear(): void {
		this.undoStack = [];
		this.redoStack = [];
	}

	toActionLog(): Array<Record<string, unknown>> {
		return this.undoStack.map((cmd) => cmd.toSerializable());
	}
}

export class InMemorySceneExecutionContext implements SceneExecutionContext {
	private objects = new Map<string, SceneObjectDescriptorV1>();
	private selectedObjectId: string | null = null;
	private toolMode: SceneToolMode = 'select';

	getObject(id: string): SceneObjectDescriptorV1 | undefined {
		const found = this.objects.get(id);
		if (!found) return undefined;
		return {
			...found,
			transform: {
				position: [...found.transform.position],
				rotation: [...found.transform.rotation],
				scale: [...found.transform.scale]
			}
		};
	}

	setObjectTransform(id: string, transform: TransformStateV1): void {
		const found = this.objects.get(id);
		if (!found) return;
		found.transform = assertValidTransformV1(transform);
	}

	setObjectMaterial(id: string, materialId: string | null): void {
		const found = this.objects.get(id);
		if (!found) return;
		found.materialId = materialId;
	}

	setObjectEvidenceRef(id: string, evidenceRef: { evidenceId: string; sourceRevision: string } | null): void {
		const found = this.objects.get(id);
		if (!found) return;
		found.evidenceRef = evidenceRef ? { ...evidenceRef } : null;
	}

	addObject(object: SceneObjectDescriptorV1): void {
		this.objects.set(object.id, {
			...object,
			transform: assertValidTransformV1(object.transform),
			evidenceRef: object.evidenceRef ? { ...object.evidenceRef } : object.evidenceRef
		});
	}

	removeObject(id: string): void {
		this.objects.delete(id);
	}

	selectObject(id: string | null): void {
		this.selectedObjectId = id;
	}

	getSelectedObjectId(): string | null {
		return this.selectedObjectId;
	}

	getToolMode(): SceneToolMode {
		return this.toolMode;
	}

	setToolMode(mode: SceneToolMode): void {
		this.toolMode = mode;
	}

	getAllObjects(): SceneObjectDescriptorV1[] {
		return Array.from(this.objects.values());
	}
}

export interface TransformDragSessionV1 {
	readonly objectId: string;
	readonly initialTransform: TransformStateV1;
	previewTransform: TransformStateV1;
}

export class SceneControllerV1 {
	readonly history: CommandHistory;
	readonly dag: SceneCompilationDagV1;
	private context: SceneExecutionContext;
	private listeners = new Set<(event: { type: string; payload?: unknown }) => void>();
	private dirty = false;
	private disposed = false;
	private sceneRevision: string;
	private activeDrag: TransformDragSessionV1 | null = null;
	private activeTransaction: { label: string; commands: SceneCommand[] } | null = null;

	constructor(
		context?: SceneExecutionContext,
		maxHistory = 100,
		initialSceneRevision = 'rev-0',
		dag?: SceneCompilationDagV1
	) {
		this.context = context ?? new InMemorySceneExecutionContext();
		this.history = new CommandHistory(maxHistory);
		this.sceneRevision = initialSceneRevision;
		this.dag = dag ?? new SceneCompilationDagV1(initialSceneRevision);
	}

	private assertNotDisposed(): void {
		if (this.disposed) throw new Error('SCENE_CONTROLLER_DISPOSED');
	}

	private assertMutableObject(id: string): SceneObjectDescriptorV1 {
		const obj = this.context.getObject(id);
		if (!obj) throw new Error(`SCENE_OBJECT_NOT_FOUND:${id}`);
		if (obj.locked) throw new Error(`SCENE_OBJECT_LOCKED:${id}`);
		return obj;
	}

	private assertRevision(expectedRevision?: string): void {
		if (expectedRevision !== undefined && expectedRevision !== this.sceneRevision) {
			throw new Error(`SCENE_STALE_REVISION:${expectedRevision}!=${this.sceneRevision}`);
		}
	}

	getSceneRevision(): string {
		return this.sceneRevision;
	}

	setSceneRevision(nextRevision: string): void {
		this.assertNotDisposed();
		this.sceneRevision = nextRevision;
		this.dag.setSceneRevision(nextRevision);
	}

	isDisposed(): boolean {
		return this.disposed;
	}

	dispose(): void {
		if (this.disposed) return;
		this.activeDrag = null;
		this.activeTransaction = null;
		this.listeners.clear();
		this.history.clear();
		this.dag.clear();
		this.disposed = true;
	}

	private recordOrExecute(cmd: SceneCommand): void {
		if (this.activeTransaction) {
			cmd.execute(this.context);
			this.activeTransaction.commands.push(cmd);
		} else {
			this.history.execute(cmd, this.context);
		}
	}

	runTransaction<T>(label: string, fn: () => T): T {
		this.assertNotDisposed();
		if (this.activeTransaction) throw new Error('SCENE_NESTED_TRANSACTION_NOT_ALLOWED');
		const tx = { label, commands: [] as SceneCommand[] };
		this.activeTransaction = tx;
		try {
			const result = fn();
			this.activeTransaction = null;
			if (tx.commands.length > 0) {
				this.history.execute(new TransactionCommand(label, []), this.context);
				// Replace empty marker command so undo/redo replays the real batch without double-executing.
				(this.history as unknown as { undoStack: SceneCommand[] }).undoStack.pop();
				(this.history as unknown as { undoStack: SceneCommand[] }).undoStack.push(
					new TransactionCommand(label, tx.commands)
				);
				this.dirty = true;
				this.notify('transaction_committed', { label, count: tx.commands.length });
			}
			return result;
		} catch (err) {
			for (let i = tx.commands.length - 1; i >= 0; i--) tx.commands[i].undo(this.context);
			this.activeTransaction = null;
			throw err;
		}
	}

	beginTransformDrag(id: string, expectedRevision?: string): TransformDragSessionV1 {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const obj = this.assertMutableObject(id);
		const initial = assertValidTransformV1(obj.transform);
		this.activeDrag = {
			objectId: id,
			initialTransform: initial,
			previewTransform: assertValidTransformV1(initial)
		};
		this.notify('transform_drag_started', { id });
		return this.activeDrag;
	}

	previewTransformDrag(nextTransform: TransformStateV1): void {
		this.assertNotDisposed();
		if (!this.activeDrag) throw new Error('SCENE_NO_ACTIVE_TRANSFORM_DRAG');
		const validated = assertValidTransformV1(nextTransform);
		this.activeDrag.previewTransform = validated;
		this.context.setObjectTransform(this.activeDrag.objectId, validated);
		this.notify('transform_drag_preview', { id: this.activeDrag.objectId, transform: validated });
	}

	commitTransformDrag(expectedRevision?: string): boolean {
		this.assertNotDisposed();
		if (!this.activeDrag) return false;
		const drag = this.activeDrag;
		this.activeDrag = null;
		this.assertRevision(expectedRevision);
		const cmd = new TransformObjectCommand(drag.objectId, drag.initialTransform, drag.previewTransform);
		this.recordOrExecute(cmd);
		this.dag.registerObject(drag.objectId);
		this.dag.markDirty(drag.objectId, SceneDirtyFlags.TRANSFORM);
		this.dirty = true;
		this.notify('object_transformed', { id: drag.objectId, transform: drag.previewTransform, fromDrag: true });
		return true;
	}

	cancelTransformDrag(): boolean {
		if (!this.activeDrag) return false;
		const drag = this.activeDrag;
		this.activeDrag = null;
		this.context.setObjectTransform(drag.objectId, drag.initialTransform);
		this.notify('transform_drag_cancelled', { id: drag.objectId, transform: drag.initialTransform });
		return true;
	}

	getContext(): SceneExecutionContext {
		return this.context;
	}

	subscribe(fn: (event: { type: string; payload?: unknown }) => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private notify(type: string, payload?: unknown): void {
		this.listeners.forEach((fn) => {
			try {
				fn({ type, payload });
			} catch (err) {
				console.error('SceneController listener error:', err);
			}
		});
	}

	getToolMode(): SceneToolMode {
		return this.context.getToolMode();
	}

	setToolMode(mode: SceneToolMode): void {
		const current = this.context.getToolMode();
		if (current === mode) return;
		this.history.execute(new SetToolModeCommand(current, mode), this.context);
		this.notify('tool_mode_changed', { mode });
	}

	getSelectedObjectId(): string | null {
		return this.context.getSelectedObjectId();
	}

	selectObject(id: string | null): void {
		const current = this.context.getSelectedObjectId();
		if (current === id) return;
		this.history.execute(new SelectObjectCommand(current, id), this.context);
		this.notify('selection_changed', { id });
	}

	transformObject(id: string, newTransform: TransformStateV1, expectedRevision?: string): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const obj = this.assertMutableObject(id);
		const cmd = new TransformObjectCommand(id, obj.transform, newTransform);
		this.recordOrExecute(cmd);
		this.dag.registerObject(id);
		this.dag.markDirty(id, SceneDirtyFlags.TRANSFORM);
		this.dirty = true;
		this.notify('object_transformed', { id, transform: cmd.newTransform });
	}

	setObjectMaterial(id: string, materialId: string | null, expectedRevision?: string): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const obj = this.assertMutableObject(id);
		const cmd = new SetMaterialCommand(id, obj.materialId ?? null, materialId);
		this.recordOrExecute(cmd);
		this.dag.registerObject(id);
		this.dag.markDirty(id, SceneDirtyFlags.MATERIAL);
		this.dirty = true;
		this.notify('object_material_changed', { id, materialId });
	}

	linkObjectEvidence(
		id: string,
		evidenceRef: { evidenceId: string; sourceRevision: string } | null,
		expectedRevision?: string
	): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const obj = this.assertMutableObject(id);
		const cmd = new LinkEvidenceCommand(id, obj.evidenceRef ?? null, evidenceRef);
		this.recordOrExecute(cmd);
		this.dag.registerObject(id);
		this.dag.markDirty(id, SceneDirtyFlags.EVIDENCE);
		this.dirty = true;
		this.notify('object_evidence_linked', { id, evidenceRef });
	}

	addObject(object: SceneObjectDescriptorV1, expectedRevision?: string): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const cmd = new AddObjectCommand(object);
		this.recordOrExecute(cmd);
		this.dag.registerObject(object.id);
		this.dag.markDirty(object.id, SceneDirtyFlags.TRANSFORM | SceneDirtyFlags.PERSIST);
		this.dirty = true;
		this.notify('object_added', { object });
	}

	removeObject(id: string, expectedRevision?: string): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		const obj = this.assertMutableObject(id);
		const cmd = new RemoveObjectCommand(obj);
		this.recordOrExecute(cmd);
		this.dirty = true;
		this.notify('object_removed', { id });
	}

	executeCommand(cmd: SceneCommand, expectedRevision?: string): void {
		this.assertNotDisposed();
		this.assertRevision(expectedRevision);
		this.recordOrExecute(cmd);
		this.dirty = true;
		this.notify('command_executed', { command: cmd });
	}

	executeScript(rawProgram: unknown, customAdapter?: SceneScriptRuntimeAdapterV1): { stepsExecuted: number; programId: string } {
		const engine = new SceneScriptEngineV1();
		const adapter: SceneScriptRuntimeAdapterV1 = customAdapter ?? {
			cueCamera: (position, lookAt, durationMs) => {
				this.notify('script_cue_camera', { position, lookAt, durationMs });
			},
			playAnimation: (targetId, clipName, timeSeconds) => {
				this.notify('script_play_animation', { targetId, clipName, timeSeconds });
			},
			setVisibility: (targetId, visible) => {
				this.notify('script_set_visibility', { targetId, visible });
			},
			highlightObservation: (observationId, observationSha256, targetId, colorHex) => {
				this.notify('script_highlight_observation', { observationId, observationSha256, targetId, colorHex });
			},
			placeProxy: (proxyId, recipeId, position, snapToGround) => {
				this.notify('script_place_proxy', { proxyId, recipeId, position, snapToGround });
			}
		};
		const result = engine.execute(rawProgram, adapter);
		this.notify('script_executed', result);
		return result;
	}

	undo(): boolean {
		if (!this.history.canUndo()) return false;
		const undone = this.history.undo(this.context);
		if (undone) {
			this.dirty = true;
			this.notify('undo', { command: undone });
			return true;
		}
		return false;
	}

	redo(): boolean {
		if (!this.history.canRedo()) return false;
		const redone = this.history.redo(this.context);
		if (redone) {
			this.dirty = true;
			this.notify('redo', { command: redone });
			return true;
		}
		return false;
	}

	isDirty(): boolean {
		return this.dirty;
	}

	markClean(): void {
		this.dirty = false;
	}
}
