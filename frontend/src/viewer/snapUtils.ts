import * as THREE from 'three';
import type { SnapMode } from '../stores/useWorkstationStore';

export interface SnapResult {
  point: THREE.Vector3;
  kind: 'vertex' | 'edge' | 'face';
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _edgePt = new THREE.Vector3();
const _line = new THREE.Line3();

/**
 * Resolves exact Vertex, Edge, or Face snap points on a BVH-raycast intersection.
 */
export function snapIntersectionPoint(
  hit: THREE.Intersection,
  mode: SnapMode
): SnapResult {
  const mesh = hit.object as THREE.Mesh;
  const hitWorld = hit.point.clone();

  if (!hit.face || !mesh.geometry) {
    return { point: hitWorld, kind: 'face' };
  }

  const pos = mesh.geometry.getAttribute('position');
  if (!pos) return { point: hitWorld, kind: 'face' };

  const worldMat = mesh.matrixWorld.clone();
  if ((mesh as THREE.InstancedMesh).isInstancedMesh && hit.instanceId !== undefined) {
    const instMat = new THREE.Matrix4();
    (mesh as THREE.InstancedMesh).getMatrixAt(hit.instanceId, instMat);
    worldMat.multiply(instMat);
  }

  _vA.fromBufferAttribute(pos, hit.face.a).applyMatrix4(worldMat);
  _vB.fromBufferAttribute(pos, hit.face.b).applyMatrix4(worldMat);
  _vC.fromBufferAttribute(pos, hit.face.c).applyMatrix4(worldMat);

  const verts = [_vA.clone(), _vB.clone(), _vC.clone()];
  let bestVert = verts[0];
  let bestVertDist = hitWorld.distanceTo(verts[0]);
  for (let i = 1; i < verts.length; i++) {
    const d = hitWorld.distanceTo(verts[i]);
    if (d < bestVertDist) {
      bestVertDist = d;
      bestVert = verts[i];
    }
  }

  const edges: [THREE.Vector3, THREE.Vector3][] = [
    [verts[0], verts[1]],
    [verts[1], verts[2]],
    [verts[2], verts[0]],
  ];
  let bestEdgePt = hitWorld.clone();
  let bestEdgeDist = Infinity;
  for (const [e0, e1] of edges) {
    _line.set(e0, e1);
    _line.closestPointToPoint(hitWorld, true, _edgePt);
    const d = hitWorld.distanceTo(_edgePt);
    if (d < bestEdgeDist) {
      bestEdgeDist = d;
      bestEdgePt = _edgePt.clone();
    }
  }

  if (mode === 'vertex') return { point: bestVert, kind: 'vertex' };
  if (mode === 'edge') return { point: bestEdgePt, kind: 'edge' };
  if (mode === 'face') return { point: hitWorld, kind: 'face' };

  // Auto mode prioritizes vertex -> edge -> face within crisp world thresholds
  if (bestVertDist < 0.22) return { point: bestVert, kind: 'vertex' };
  if (bestEdgeDist < 0.14) return { point: bestEdgePt, kind: 'edge' };
  return { point: hitWorld, kind: 'face' };
}

export function computePolygonArea(pts: THREE.Vector3[]): number {
  if (pts.length < 3) return 0;
  const origin = pts[0];
  let total = 0;
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    ab.subVectors(pts[i], origin);
    ac.subVectors(pts[i + 1], origin);
    cross.crossVectors(ab, ac);
    total += cross.length() * 0.5;
  }
  return total;
}
