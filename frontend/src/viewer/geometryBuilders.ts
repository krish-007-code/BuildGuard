import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DetailLevel } from '../stores/useWorkstationStore';

const MAX_GEO_CACHE = 128;
const geoCache = new Map<string, THREE.BufferGeometry>();

function setCachedGeometry(key: string, geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geoCache.size >= MAX_GEO_CACHE) {
    const oldestKey = geoCache.keys().next().value;
    if (oldestKey !== undefined) {
      geoCache.get(oldestKey)?.dispose();
      geoCache.delete(oldestKey);
    }
  }
  geoCache.set(key, geo);
  return geo;
}

export function disposeElementGeometryCache(): void {
  geoCache.forEach((geo) => geo.dispose());
  geoCache.clear();
}

function normalizeNonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geo;
  if (geo.index) {
    g = geo.toNonIndexed();
    geo.dispose();
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  // Strip uv to keep mergeGeometries attributes uniform
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g;
}

function mergeAndDisposeParts(
  parts: THREE.BufferGeometry[],
  fallbackFactory?: () => THREE.BufferGeometry
): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (merged) {
    parts.forEach((p) => p.dispose());
    return merged;
  }
  if (fallbackFactory) {
    parts.forEach((p) => p.dispose());
    return fallbackFactory();
  }
  const keep = parts[parts.length - 1];
  parts.slice(0, -1).forEach((p) => p.dispose());
  return keep;
}

function buildIBeam(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const w = Math.max(0.18, dz);
  const h = Math.max(0.22, dy);
  const len = Math.max(0.4, dx);
  const tf = Math.min(h * 0.18, 0.06);
  const tw = Math.min(w * 0.22, 0.05);

  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, -h / 2);
  shape.lineTo(w / 2, -h / 2);
  shape.lineTo(w / 2, -h / 2 + tf);
  shape.lineTo(tw / 2, -h / 2 + tf);
  shape.lineTo(tw / 2, h / 2 - tf);
  shape.lineTo(w / 2, h / 2 - tf);
  shape.lineTo(w / 2, h / 2);
  shape.lineTo(-w / 2, h / 2);
  shape.lineTo(-w / 2, h / 2 - tf);
  shape.lineTo(-tw / 2, h / 2 - tf);
  shape.lineTo(-tw / 2, -h / 2 + tf);
  shape.lineTo(-w / 2, -h / 2 + tf);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.rotateY(Math.PI / 2);
  geo.translate(-len / 2, 0, 0);
  return normalizeNonIndexed(geo);
}

function buildColumn(dx: number, dy: number, dz: number, isFine: boolean): THREE.BufferGeometry {
  const shaft = normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz));
  if (!isFine) return shaft;
  const collarH = Math.min(0.14, dy * 0.08);
  const basePlate = normalizeNonIndexed(new THREE.BoxGeometry(dx * 1.24, collarH, dz * 1.24));
  basePlate.translate(0, -dy / 2 + collarH / 2, 0);
  const capPlate = normalizeNonIndexed(new THREE.BoxGeometry(dx * 1.24, collarH, dz * 1.24));
  capPlate.translate(0, dy / 2 - collarH / 2, 0);
  const merged = mergeAndDisposeParts([shaft, basePlate, capPlate]);
  return merged;
}

function buildDoor(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const frameT = 0.06;
  const leftJamb = normalizeNonIndexed(new THREE.BoxGeometry(frameT, dy, dz * 1.2));
  leftJamb.translate(-dx / 2 + frameT / 2, 0, 0);
  const rightJamb = normalizeNonIndexed(new THREE.BoxGeometry(frameT, dy, dz * 1.2));
  rightJamb.translate(dx / 2 - frameT / 2, 0, 0);
  const header = normalizeNonIndexed(new THREE.BoxGeometry(dx, frameT, dz * 1.2));
  header.translate(0, dy / 2 - frameT / 2, 0);
  const leaf = normalizeNonIndexed(new THREE.BoxGeometry(dx - frameT * 2, dy - frameT, dz * 0.55));
  leaf.translate(0, -frameT / 2, 0);
  return mergeAndDisposeParts([leftJamb, rightJamb, header, leaf]);
}

function buildWindow(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const f = 0.055;
  const top = normalizeNonIndexed(new THREE.BoxGeometry(dx, f, dz * 1.15));
  top.translate(0, dy / 2 - f / 2, 0);
  const bot = normalizeNonIndexed(new THREE.BoxGeometry(dx, f, dz * 1.15));
  bot.translate(0, -dy / 2 + f / 2, 0);
  const left = normalizeNonIndexed(new THREE.BoxGeometry(f, dy, dz * 1.15));
  left.translate(-dx / 2 + f / 2, 0, 0);
  const right = normalizeNonIndexed(new THREE.BoxGeometry(f, dy, dz * 1.15));
  right.translate(dx / 2 - f / 2, 0, 0);
  const mullion = normalizeNonIndexed(new THREE.BoxGeometry(f * 0.8, dy - f * 2, dz * 0.9));
  const pane = normalizeNonIndexed(
    new THREE.BoxGeometry(dx - f * 2, dy - f * 2, Math.max(0.02, dz * 0.25))
  );
  return mergeAndDisposeParts([top, bot, left, right, mullion, pane]);
}

function buildStair(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const steps = 10;
  const stepRun = dx / steps;
  const stepRise = dy / steps;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < steps; i++) {
    const h = stepRise * (i + 1);
    const tread = normalizeNonIndexed(new THREE.BoxGeometry(stepRun * 1.02, stepRise, dz));
    tread.translate(-dx / 2 + stepRun * (i + 0.5), -dy / 2 + h - stepRise * 0.5, 0);
    parts.push(tread);
  }
  const stringerL = normalizeNonIndexed(new THREE.BoxGeometry(dx, stepRise * 1.2, 0.08));
  stringerL.rotateZ(Math.atan2(dy, dx));
  stringerL.translate(0, 0, -dz / 2 + 0.04);
  const stringerR = stringerL.clone();
  stringerR.translate(0, 0, dz - 0.08);
  parts.push(stringerL, stringerR);
  return mergeAndDisposeParts(parts, () => normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz)));
}

function buildMepSleeve(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const radius = Math.max(0.08, Math.min(dx, dz) * 0.5);
  const height = Math.max(0.18, dy);
  const pipe = normalizeNonIndexed(new THREE.CylinderGeometry(radius, radius, height, 16));
  const flangeTop = normalizeNonIndexed(
    new THREE.CylinderGeometry(radius * 1.32, radius * 1.32, Math.min(0.06, height * 0.2), 16)
  );
  flangeTop.translate(0, height * 0.35, 0);
  const flangeBot = flangeTop.clone();
  flangeBot.translate(0, -height * 0.7, 0);
  return mergeAndDisposeParts([pipe, flangeTop, flangeBot]);
}

function buildRebarCage(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const barR = Math.max(0.015, Math.min(dx, dz) * 0.1);
  const parts: THREE.BufferGeometry[] = [];
  const ox = Math.max(0.04, dx * 0.35);
  const oz = Math.max(0.04, dz * 0.35);
  for (const sx of [-ox, ox]) {
    for (const sz of [-oz, oz]) {
      const bar = normalizeNonIndexed(new THREE.CylinderGeometry(barR, barR, dy, 8));
      bar.translate(sx, 0, sz);
      parts.push(bar);
    }
  }
  const stirrups = Math.max(2, Math.min(6, Math.round(dy / 0.6)));
  for (let i = 0; i < stirrups; i++) {
    const y = -dy / 2 + ((i + 0.5) / stirrups) * dy;
    const ring = normalizeNonIndexed(
      new THREE.BoxGeometry(ox * 2 + barR * 2, barR * 1.4, oz * 2 + barR * 2)
    );
    ring.translate(0, y, 0);
    parts.push(ring);
  }
  return mergeAndDisposeParts(parts, () => normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz)));
}

export function buildPolygonPts(shapeHint: string, rx: number, rz: number): [number, number][] {
  if (shapeHint === 'l-shape') {
    // Shape (sx, sy) maps via rotateX(-PI/2) to world (sx, -sy), so missing (+X,+Z) quadrant is at (+rx, -rz)
    return [
      [-rx, -rz],
      [rx * 0.05, -rz],
      [rx * 0.05, rz * 0.05],
      [rx, rz * 0.05],
      [rx, rz],
      [-rx, rz],
    ];
  }
  if (shapeHint === 'u-shape') {
    // Courtyard opening on +Z side (sy < 0)
    return [
      [-rx, -rz],
      [-rx * 0.42, -rz],
      [-rx * 0.42, rz * 0.2],
      [rx * 0.42, rz * 0.2],
      [rx * 0.42, -rz],
      [rx, -rz],
      [rx, rz],
      [-rx, rz],
    ];
  }
  if (shapeHint === 't-shape') {
    return [
      [-rx, rz],
      [rx, rz],
      [rx, rz * 0.2],
      [rx * 0.34, rz * 0.2],
      [rx * 0.34, -rz],
      [-rx * 0.34, -rz],
      [-rx * 0.34, rz * 0.2],
      [-rx, rz * 0.2],
    ];
  }
  if (shapeHint === 'h-shape') {
    return [
      [-rx, -rz],
      [-rx * 0.42, -rz],
      [-rx * 0.42, -rz * 0.28],
      [rx * 0.42, -rz * 0.28],
      [rx * 0.42, -rz],
      [rx, -rz],
      [rx, rz],
      [rx * 0.42, rz],
      [rx * 0.42, rz * 0.28],
      [-rx * 0.42, rz * 0.28],
      [-rx * 0.42, rz],
      [-rx, rz],
    ];
  }
  if (shapeHint === 'hexagon') {
    const pts: [number, number][] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      pts.push([Math.cos(a) * rx, Math.sin(a) * rz]);
    }
    return pts;
  }
  if (shapeHint === 'y-wing') {
    const pts: [number, number][] = [];
    const rOuter = Math.min(rx, rz);
    const armHalfAngle = 0.26;
    const innerR = rOuter * 0.32;
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      const aPrev = a - Math.PI / 3;
      pts.push([Math.cos(aPrev) * innerR, Math.sin(aPrev) * innerR]);
      pts.push([Math.cos(a - armHalfAngle) * rOuter, Math.sin(a - armHalfAngle) * rOuter]);
      pts.push([Math.cos(a + armHalfAngle) * rOuter, Math.sin(a + armHalfAngle) * rOuter]);
    }
    return pts;
  }
  return [
    [-rx, -rz],
    [rx, -rz],
    [rx, rz],
    [-rx, rz],
  ];
}

function extrudeHorizontalShape(
  pts: [number, number][],
  height: number,
  holePts?: [number, number][]
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  if (holePts && holePts.length >= 3) {
    const hole = new THREE.Path();
    hole.moveTo(holePts[0][0], holePts[0][1]);
    for (let i = holePts.length - 1; i >= 1; i--) hole.lineTo(holePts[i][0], holePts[i][1]);
    hole.closePath();
    shape.holes.push(hole);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -height * 0.5, 0);
  return normalizeNonIndexed(geo);
}

function buildSlabByShape(
  dx: number,
  dy: number,
  dz: number,
  shapeHint: string
): THREE.BufferGeometry {
  if (shapeHint === 'cylinder') {
    const r = Math.max(0.5, dx * 0.5);
    const cyl = new THREE.CylinderGeometry(r, r, dy, 36);
    if (Math.abs(dz - dx) > 0.05) cyl.scale(1, 1, dz / dx);
    return normalizeNonIndexed(cyl);
  }
  if (shapeHint !== 'rectangle') {
    return extrudeHorizontalShape(buildPolygonPts(shapeHint, dx * 0.5, dz * 0.5), dy);
  }
  return normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz));
}

function buildCurtainShell(
  dx: number,
  dy: number,
  dz: number,
  shapeHint: string
): THREE.BufferGeometry {
  if (shapeHint === 'cylinder') {
    const r = Math.max(0.5, dx * 0.5);
    const shell = new THREE.CylinderGeometry(r, r, dy, 36, 1, true);
    if (Math.abs(dz - dx) > 0.05) shell.scale(1, 1, dz / dx);
    return normalizeNonIndexed(shell);
  }
  const outer = buildPolygonPts(shapeHint, dx * 0.5, dz * 0.5);
  const wallT = Math.max(0.12, Math.min(0.32, Math.min(dx, dz) * 0.025));
  const segments: THREE.BufferGeometry[] = [];
  for (let i = 0; i < outer.length; i++) {
    const [x1, y1] = outer[i];
    const [x2, y2] = outer[(i + 1) % outer.length];
    const ax = x1;
    const az = -y1;
    const bx = x2;
    const bz = -y2;
    const ex = bx - ax;
    const ez = bz - az;
    const len = Math.hypot(ex, ez);
    if (len < 0.02) continue;
    const seg = normalizeNonIndexed(new THREE.BoxGeometry(len + wallT * 0.9, dy, wallT));
    seg.rotateY(Math.atan2(-ez, ex));
    seg.translate((ax + bx) * 0.5, 0, (az + bz) * 0.5);
    segments.push(seg);
  }
  if (segments.length === 0) {
    return normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz));
  }
  const merged = mergeGeometries(segments, false);
  segments.forEach((s) => s.dispose());
  return merged ?? normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz));
}

function buildFurniture(dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const w = Math.max(0.8, dx);
  const d = Math.max(0.6, dz);
  const h = Math.max(0.6, Math.min(1.0, dy));

  // Desk tabletop + 4 legs
  const top = normalizeNonIndexed(new THREE.BoxGeometry(w * 0.72, 0.06, d * 0.46));
  top.translate(0, -dy * 0.5 + h * 0.72, -d * 0.14);
  parts.push(top);

  const legH = h * 0.7;
  for (const lx of [-w * 0.31, w * 0.31]) {
    for (const lz of [-d * 0.33, d * 0.05]) {
      const leg = normalizeNonIndexed(new THREE.BoxGeometry(0.06, legH, 0.06));
      leg.translate(lx, -dy * 0.5 + legH * 0.5, lz);
      parts.push(leg);
    }
  }

  // Ergonomic chair behind desk
  const seat = normalizeNonIndexed(new THREE.BoxGeometry(0.46, 0.07, 0.46));
  seat.translate(0, -dy * 0.5 + h * 0.46, d * 0.24);
  const back = normalizeNonIndexed(new THREE.BoxGeometry(0.46, 0.42, 0.07));
  back.translate(0, -dy * 0.5 + h * 0.68, d * 0.44);
  parts.push(seat, back);

  return mergeAndDisposeParts(parts, () => normalizeNonIndexed(new THREE.BoxGeometry(dx, dy, dz)));
}

export function getElementGeometry(
  category: string,
  dx: number,
  dy: number,
  dz: number,
  detailLevel: DetailLevel,
  shapeHint = 'rectangle',
  isCurtainWall = false
): THREE.BufferGeometry {
  const qx = Math.max(0.05, Math.round(dx * 100) / 100);
  const qy = Math.max(0.05, Math.round(dy * 100) / 100);
  const qz = Math.max(0.05, Math.round(dz * 100) / 100);
  const key = `${category}|${detailLevel}|${shapeHint}|${isCurtainWall ? 1 : 0}|${qx}|${qy}|${qz}`;
  const cached = geoCache.get(key);
  if (cached) {
    geoCache.delete(key);
    geoCache.set(key, cached);
    return cached;
  }

  let geo: THREE.BufferGeometry;
  if (category === 'Slabs' && shapeHint !== 'rectangle') {
    geo = buildSlabByShape(qx, qy, qz, shapeHint);
  } else if (category === 'Windows' && isCurtainWall) {
    geo = buildCurtainShell(qx, qy, qz, shapeHint);
  } else if (category === 'Furniture') {
    geo = buildFurniture(qx, qy, qz);
  } else if (detailLevel === 'Coarse') {
    geo = normalizeNonIndexed(new THREE.BoxGeometry(qx, qy, qz));
  } else {
    switch (category) {
      case 'Columns':
        geo = buildColumn(qx, qy, qz, detailLevel === 'Fine');
        break;
      case 'Beams':
        geo = buildIBeam(qx, qy, qz);
        break;
      case 'Doors':
        geo = buildDoor(qx, qy, qz);
        break;
      case 'Windows':
        geo = buildWindow(qx, qy, qz);
        break;
      case 'Stairs':
        geo = buildStair(qx, qy, qz);
        break;
      case 'MEP Sleeves':
        geo = buildMepSleeve(qx, qy, qz);
        break;
      case 'Rebar':
        geo = buildRebarCage(qx, qy, qz);
        break;
      case 'Slabs':
      case 'Walls':
      default:
        geo = normalizeNonIndexed(new THREE.BoxGeometry(qx, qy, qz));
        break;
    }
  }

  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  if (typeof geo.computeBoundsTree === 'function') {
    geo.computeBoundsTree();
  }
  return setCachedGeometry(key, geo);
}

export const CATEGORY_COLORS: Record<string, number> = {
  Columns: 0x64748b,
  Beams: 0x475569,
  Slabs: 0x94a3b8,
  Walls: 0xcbd5e1,
  Doors: 0xb45309,
  Windows: 0x38bdf8,
  Stairs: 0x78716c,
  'MEP Sleeves': 0x0ea5e9,
  Rebar: 0xd97706,
  Furniture: 0xf59e0b,
};

export const STATUS_COLORS: Record<string, number> = {
  match: 0x22c55e,
  minor: 0xeab308,
  critical: 0xef4444,
  missing: 0xa855f7,
  uncertain: 0x64748b,
};
