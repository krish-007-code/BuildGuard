import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { computePolygonArea, snapIntersectionPoint } from '../viewer/snapUtils';

function makeTriangleHit(point: THREE.Vector3, isInstanced = false): THREE.Intersection {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 4, 0, 0, 0, 4, 0]), 3)
  );
  let object: THREE.Object3D;
  if (isInstanced) {
    const inst = new THREE.InstancedMesh(geom, new THREE.MeshBasicMaterial(), 1);
    inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 0, 0));
    inst.updateMatrixWorld(true);
    object = inst;
  } else {
    const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
    mesh.updateMatrixWorld(true);
    object = mesh;
  }
  return {
    distance: 1,
    point,
    object,
    face: { a: 0, b: 1, c: 2, normal: new THREE.Vector3(0, 0, 1), materialIndex: 0 },
    faceIndex: 0,
    instanceId: isInstanced ? 0 : undefined,
  };
}

describe('snapUtils 3D snapping & polygon area', () => {
  it('snaps to vertex, edge, face, and auto priorities cleanly', () => {
    const nearOrigin = makeTriangleHit(new THREE.Vector3(0.05, 0.04, 0));
    expect(snapIntersectionPoint(nearOrigin, 'vertex').kind).toBe('vertex');
    expect(snapIntersectionPoint(nearOrigin, 'vertex').point.length()).toBeCloseTo(0, 5);
    expect(snapIntersectionPoint(nearOrigin, 'face').kind).toBe('face');
    expect(snapIntersectionPoint(nearOrigin, 'auto').kind).toBe('vertex');

    const nearBottomEdge = makeTriangleHit(new THREE.Vector3(2.0, 0.05, 0));
    expect(snapIntersectionPoint(nearBottomEdge, 'edge').kind).toBe('edge');
    expect(snapIntersectionPoint(nearBottomEdge, 'edge').point.y).toBeCloseTo(0, 5);
    expect(snapIntersectionPoint(nearBottomEdge, 'auto').kind).toBe('edge');

    const interiorPoint = makeTriangleHit(new THREE.Vector3(1.2, 1.2, 0));
    expect(snapIntersectionPoint(interiorPoint, 'auto').kind).toBe('face');
  });

  it('applies InstancedMesh instance transform matrix and computes polygon area', () => {
    const instHit = makeTriangleHit(new THREE.Vector3(10.02, 0.01, 0), true);
    const snapped = snapIntersectionPoint(instHit, 'vertex');
    expect(snapped.point.x).toBeCloseTo(10, 4);

    const square = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(5, 0, 0),
      new THREE.Vector3(5, 0, 4),
      new THREE.Vector3(0, 0, 4),
    ];
    expect(computePolygonArea(square)).toBeCloseTo(20, 5);
    expect(computePolygonArea(square.slice(0, 2))).toBe(0);
  });
});
