import * as THREE from 'three';
import {
	MeshBVH,
	ObjectBVH,
	PointsBVH,
	SkinnedMeshBVH,
	acceleratedRaycast
} from 'three-mesh-bvh';

export interface SpatialBvhInventoryV1 {
	tlasBuilt: boolean;
	staticMeshCount: number;
	morphedMeshCount: number;
	pointCloudCount: number;
	indexedPointCount: number;
	skinnedMeshCount: number;
	indexedTriangleCount: number;
	poseRevision: number;
}

export interface SpatialClosestPointV1 {
	object: THREE.Mesh;
	localPoint: THREE.Vector3;
	worldPoint: THREE.Vector3;
	distance: number;
	faceIndex: number;
}

type PickableGeometryObject = THREE.Mesh | THREE.Points;
type OriginalRaycast = PickableGeometryObject['raycast'];

/** CPU-side scene picking acceleration. It never owns GPU resources or asset data. */
export class SpatialBvhManagerV1 {
	private roots: THREE.Object3D[] = [];
	private tlas: ObjectBVH | null = null;
	private readonly staticMeshes: THREE.Mesh[] = [];
	private readonly morphedMeshes: THREE.Mesh[] = [];
	private readonly pointClouds: THREE.Points[] = [];
	private readonly pointTrees = new Map<THREE.Points, PointsBVH>();
	private readonly skinnedMeshes: THREE.SkinnedMesh[] = [];
	private readonly skinnedTrees = new Map<THREE.SkinnedMesh, SkinnedMeshBVH>();
	private readonly originalRaycasts = new Map<PickableGeometryObject, OriginalRaycast>();
	private readonly ownedGeometryTrees = new Map<THREE.BufferGeometry, MeshBVH>();
	private readonly meshTrees = new Set<MeshBVH>();
	private _poseRevision = 0;

	get poseRevision(): number {
		return this._poseRevision;
	}

	build(root: THREE.Object3D | readonly THREE.Object3D[]): SpatialBvhInventoryV1 {
		this.dispose();
		this.roots = Array.isArray(root) ? [...root] : [root as THREE.Object3D];
		try {
			for (const sceneRoot of this.roots) sceneRoot.updateWorldMatrix(true, true);
			for (const sceneRoot of this.roots) sceneRoot.traverse((object) => {
				if ((object as THREE.SkinnedMesh).isSkinnedMesh) {
					const mesh = object as THREE.SkinnedMesh;
					if (!mesh.geometry || !mesh.geometry.getAttribute('position')) return;
					mesh.skeleton.update();
					mesh.computeBoundingBox();
					this.originalRaycasts.set(mesh, mesh.raycast);
					const tree = new SkinnedMeshBVH(mesh, { indirect: true, verbose: false });
					this.skinnedTrees.set(mesh, tree);
					mesh.raycast = (raycaster, intersections) => tree.raycastObject3D(mesh, raycaster, intersections);
					this.skinnedMeshes.push(mesh);
					return;
				}

				if ((object as THREE.Points).isPoints) {
					const points = object as THREE.Points;
					const geometry = points.geometry;
					if (!geometry?.getAttribute('position')) return;
					geometry.computeBoundingBox();
					geometry.computeBoundingSphere();
					const tree = new PointsBVH(geometry, { indirect: true, verbose: false });
					this.pointTrees.set(points, tree);
					this.originalRaycasts.set(points, points.raycast);
					points.raycast = (raycaster, intersections) => tree.raycastObject3D(points, raycaster, intersections);
					this.pointClouds.push(points);
					return;
				}

				if (!(object as THREE.Mesh).isMesh) return;
				const mesh = object as THREE.Mesh;
				if (!mesh.geometry?.getAttribute('position')) return;
				// Morph-target meshes deform vertices outside static rest-pose BufferGeometry;
				// keep Three.js's pose-aware raycast (getVertexPosition) and refresh bounds in refit().
				if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
					mesh.geometry.computeBoundingBox();
					mesh.geometry.computeBoundingSphere();
					this.morphedMeshes.push(mesh);
					return;
				}
				if (!mesh.geometry.boundsTree) {
					const tree = new MeshBVH(mesh.geometry, { indirect: true, verbose: false });
					mesh.geometry.boundsTree = tree;
					this.ownedGeometryTrees.set(mesh.geometry, tree);
				}
				const tree = mesh.geometry.boundsTree as MeshBVH | undefined;
				if (tree) this.meshTrees.add(tree);
				this.originalRaycasts.set(mesh, mesh.raycast);
				mesh.raycast = acceleratedRaycast;
				this.staticMeshes.push(mesh);
			});

			this.tlas = new ObjectBVH(this.roots);
			this._poseRevision += 1;
			return this.inventory;
		} catch (error) {
			// A partially indexed GLB must not leave accelerated raycasts or bounds
			// trees attached when scene admission falls back to the unindexed path.
			this.dispose();
			throw error;
		}
	}

	get inventory(): SpatialBvhInventoryV1 {
		let indexedTriangleCount = 0;
		for (const mesh of [...this.staticMeshes, ...this.morphedMeshes, ...this.skinnedMeshes]) {
			const indexCount = mesh.geometry.index?.count;
			const vertexCount = mesh.geometry.getAttribute('position')?.count ?? 0;
			indexedTriangleCount += Math.floor((indexCount ?? vertexCount) / 3);
		}
		let indexedPointCount = 0;
		for (const points of this.pointClouds) indexedPointCount += points.geometry.getAttribute('position')?.count ?? 0;
		return {
			tlasBuilt: this.tlas !== null,
			staticMeshCount: this.staticMeshes.length,
			morphedMeshCount: this.morphedMeshes.length,
			pointCloudCount: this.pointClouds.length,
			indexedPointCount,
			skinnedMeshCount: this.skinnedMeshes.length,
			indexedTriangleCount,
			poseRevision: this._poseRevision
		};
	}

	raycast(raycaster: THREE.Raycaster): THREE.Intersection[] {
		if (!this.tlas) return [];
		for (const root of this.roots) root.updateWorldMatrix(true, true);
		return this.tlas.raycast(raycaster, []).sort((a, b) => a.distance - b.distance);
	}

	/** Return the exact nearest static-mesh surface point in world units. */
	closestPointToPoint(worldPoint: THREE.Vector3, maxDistance = Infinity): SpatialClosestPointV1 | null {
		if (![worldPoint.x, worldPoint.y, worldPoint.z].every(Number.isFinite)) {
			throw new RangeError('SPATIAL_BVH_QUERY_POINT_INVALID');
		}
		if (!(maxDistance >= 0) || Number.isNaN(maxDistance)) throw new RangeError('SPATIAL_BVH_MAX_DISTANCE_INVALID');
		for (const root of this.roots) root.updateWorldMatrix(true, true);
		let closest: SpatialClosestPointV1 | null = null;
		const worldBounds = new THREE.Box3();
		const worldCorners: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
		const worldTriangle = new THREE.Triangle();
		const candidateWorld = new THREE.Vector3();
		const inverseWorld = new THREE.Matrix4();
		const transformBounds = (bounds: THREE.Box3, matrix: THREE.Matrix4): THREE.Box3 => {
			const { min, max } = bounds;
			const values = [
				[min.x, min.y, min.z], [min.x, min.y, max.z], [min.x, max.y, min.z], [min.x, max.y, max.z],
				[max.x, min.y, min.z], [max.x, min.y, max.z], [max.x, max.y, min.z], [max.x, max.y, max.z]
			];
			for (let i = 0; i < values.length; i++) worldCorners[i]!.fromArray(values[i]!).applyMatrix4(matrix);
			return worldBounds.setFromPoints(worldCorners);
		};
		for (const mesh of this.staticMeshes) {
			const tree = mesh.geometry.boundsTree as MeshBVH | undefined;
			if (!tree) continue;
			inverseWorld.copy(mesh.matrixWorld).invert();
			tree.shapecast({
				boundsTraverseOrder: (bounds) => transformBounds(bounds, mesh.matrixWorld).distanceToPoint(worldPoint),
				intersectsBounds: (bounds) => transformBounds(bounds, mesh.matrixWorld).distanceToPoint(worldPoint) <= Math.min(maxDistance, closest?.distance ?? Infinity),
				intersectsTriangle: (triangle, faceIndex) => {
					worldTriangle.a.copy(triangle.a).applyMatrix4(mesh.matrixWorld);
					worldTriangle.b.copy(triangle.b).applyMatrix4(mesh.matrixWorld);
					worldTriangle.c.copy(triangle.c).applyMatrix4(mesh.matrixWorld);
					worldTriangle.closestPointToPoint(worldPoint, candidateWorld);
					const distance = candidateWorld.distanceTo(worldPoint);
					if (distance <= maxDistance && (!closest || distance < closest.distance)) {
						closest = {
							object: mesh,
							localPoint: candidateWorld.clone().applyMatrix4(inverseWorld),
							worldPoint: candidateWorld.clone(),
							distance,
							faceIndex
						};
					}
					return false;
				}
			});
		}
		return closest;
	}

	/** World-space broad phase. The caller owns collision filters and the narrow phase. */
	queryBox(box: THREE.Box3): THREE.Object3D[] {
		const hits: THREE.Object3D[] = [];
		this.tlas?.shapecast({
			intersectsBounds: bounds => bounds.intersectsBox(box),
			intersectsObject: object => { hits.push(object); }
		});
		return hits;
	}

	/** Rigid transforms leave the local triangle trees unchanged. Refresh only the top level. */
	refitRigid(): void {
		if (!this.tlas) return;
		for (const root of this.roots) root.updateWorldMatrix(true, true);
		this.tlas.refit();
		this._poseRevision += 1;
	}

	/** Refit deformed skinned/morphed geometry and object bounds after animation advances. */
	refit(): void {
		if (!this.tlas) return;
		for (const root of this.roots) root.updateWorldMatrix(true, true);
		for (const tree of this.meshTrees) tree.refit();
		for (const tree of this.pointTrees.values()) tree.refit();
		for (const mesh of this.morphedMeshes) {
			mesh.geometry.computeBoundingBox();
			mesh.geometry.computeBoundingSphere();
		}
		for (const [mesh, tree] of this.skinnedTrees) {
			mesh.skeleton.update();
			// ObjectBVH uses the SkinnedMesh's cached object-level box for its
			// broad phase. Refresh it from the current pose before refitting TLAS.
			mesh.computeBoundingBox();
			tree.refit();
		}
		this.tlas.refit();
		this._poseRevision += 1;
	}

	dispose(): void {
		for (const [mesh, raycast] of this.originalRaycasts) mesh.raycast = raycast;
		for (const [geometry, tree] of this.ownedGeometryTrees) {
			if (geometry.boundsTree === tree) delete geometry.boundsTree;
		}
		this.tlas = null;
		this.roots = [];
		this.staticMeshes.length = 0;
		this.morphedMeshes.length = 0;
		this.pointClouds.length = 0;
		this.pointTrees.clear();
		this.skinnedMeshes.length = 0;
		this.skinnedTrees.clear();
		this.meshTrees.clear();
		this.originalRaycasts.clear();
		this.ownedGeometryTrees.clear();
		this._poseRevision = 0;
	}
}
