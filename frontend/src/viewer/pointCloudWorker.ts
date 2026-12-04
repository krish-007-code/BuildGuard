// Web Worker for zero-copy octree point cloud decoding and synthetic 5k/2M stress generation
import type { ElementItem } from '../api/types';

type WorkerRequest =
  | { type: 'decode-binary-chunk'; buffer: ArrayBuffer; pointCount: number }
  | { type: 'generate-stress-benchmark'; elementCount: number; pointCount: number };

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'decode-binary-chunk') {
    const { buffer, pointCount } = msg;
    const f32 = new Float32Array(buffer);
    const floatsPerArray = pointCount * 3;
    const positions = f32.slice(0, floatsPerArray);
    const colors = f32.slice(floatsPerArray, floatsPerArray * 2);
    (self as unknown as Worker).postMessage(
      { type: 'binary-chunk-decoded', positions, colors, pointCount },
      [positions.buffer, colors.buffer]
    );
    return;
  }

  if (msg.type === 'generate-stress-benchmark') {
    const elements: ElementItem[] = [];
    const cats: Array<{ cat: string; ifc: string; dx: number; dy: number; dz: number }> = [
      { cat: 'Columns', ifc: 'IfcColumn', dx: 0.45, dy: 3.2, dz: 0.45 },
      { cat: 'Beams', ifc: 'IfcBeam', dx: 3.6, dy: 0.42, dz: 0.3 },
      { cat: 'Walls', ifc: 'IfcWall', dx: 3.4, dy: 3.0, dz: 0.24 },
      { cat: 'Windows', ifc: 'IfcWindow', dx: 2.2, dy: 1.5, dz: 0.14 },
      { cat: 'Slabs', ifc: 'IfcSlab', dx: 4.0, dy: 0.26, dz: 4.0 },
      { cat: 'MEP Sleeves', ifc: 'IfcPipeSegment', dx: 0.4, dy: 0.25, dz: 1.8 },
    ];

    const gridN = 10; // 10x10 bays = 100 locations/floor
    const perFloor = 200; // 25 floors * 200 = 5,000 elements
    const floors = Math.ceil(msg.elementCount / perFloor);
    let idx = 0;

    for (let f = 0; f < floors && idx < msg.elementCount; f++) {
      const baseY = f * 3.5;
      for (let m = 0; m < perFloor && idx < msg.elementCount; m++) {
        const spec = cats[m % cats.length];
        const gx = (m % gridN) - (gridN - 1) * 0.5;
        const gz = Math.floor((m % 100) / gridN) - (gridN - 1) * 0.5;
        const px = gx * 4.2 + (m >= 100 ? 1.8 : 0);
        const pz = gz * 4.2;
        const py =
          spec.cat === 'Beams'
            ? baseY + 3.25
            : spec.cat === 'Slabs'
              ? baseY + 0.13
              : baseY + spec.dy * 0.5;

        elements.push({
          id: `stress-el-${idx}`,
          project_id: 'stress-benchmark',
          level_id: `stress-lvl-${f + 1}`,
          ifc_global_id: `STRESS_${idx}`,
          name: `L${f + 1} ${spec.cat.slice(0, -1)} #${m + 1}`,
          category: spec.cat,
          ifc_type: spec.ifc,
          planned_x: px,
          planned_y: py,
          planned_z: pz,
          dim_x: spec.dx,
          dim_y: spec.dy,
          dim_z: spec.dz,
          properties_json: { source: 'stress-benchmark' },
        });
        idx++;
      }
    }

    (self as unknown as Worker).postMessage({ type: 'stress-elements', elements });

    // Stream 2,000,000 points across 8 octant chunks (250k each) to prevent blocking main thread
    const chunkCount = 8;
    const ptsPerChunk = Math.floor(msg.pointCount / chunkCount);
    const totalH = floors * 3.5;

    for (let c = 0; c < chunkCount; c++) {
      const positions = new Float32Array(ptsPerChunk * 3);
      const colors = new Float32Array(ptsPerChunk * 3);
      const octX = c & 1 ? 1 : -1;
      const octY = c & 2 ? 1 : 0;
      const octZ = c & 4 ? 1 : -1;
      let seed = 1337 + c * 977;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      for (let i = 0; i < ptsPerChunk; i++) {
        const i3 = i * 3;
        const px = octX * (1 + rand() * 21);
        const py = octY * (totalH * 0.5) + rand() * (totalH * 0.5);
        const pz = octZ * (1 + rand() * 21);
        positions[i3] = px;
        positions[i3 + 1] = py;
        positions[i3 + 2] = pz;

        // Elevation-tinted LiDAR reflectance
        const t = py / Math.max(1, totalH);
        colors[i3] = 0.2 + 0.55 * t;
        colors[i3 + 1] = 0.78 - 0.15 * Math.abs(t - 0.5);
        colors[i3 + 2] = 0.92 - 0.4 * t;
      }

      (self as unknown as Worker).postMessage(
        {
          type: 'stress-point-chunk',
          positions,
          colors,
          pointCount: ptsPerChunk,
          chunkIndex: c,
          totalChunks: chunkCount,
        },
        [positions.buffer, colors.buffer]
      );
    }
  }
};
