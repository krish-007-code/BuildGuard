import type { ElementItem, LevelItem, Project } from '../api/types';

export interface PillarSpanPair {
  fromName: string;
  toName: string;
  from: [number, number, number];
  to: [number, number, number];
  distanceM: number;
  distanceMm: number;
}

export interface BuildingMeasurementsSummary {
  widthM: number;
  depthM: number;
  heightM: number;
  floorCount: number;
  avgFloorHeightM: number;
  footprintAreaM2: number;
  pillarCountFirstFloor: number;
  totalPillarCount: number;
  minPillarSpacingM: number | null;
  maxPillarSpacingM: number | null;
  avgPillarSpacingM: number | null;
  pillarPairs: PillarSpanPair[];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

export function computeBuildingMeasurements(
  elements: ElementItem[],
  project: Project | null,
  levels: LevelItem[]
): BuildingMeasurementsSummary {
  if (elements.length === 0) {
    const w = project?.plot_width ?? 14;
    const d = project?.plot_depth ?? 12;
    const fc = Math.max(1, levels.length || 1);
    const h = fc * 3.5;
    return {
      widthM: Number(w.toFixed(2)),
      depthM: Number(d.toFixed(2)),
      heightM: Number(h.toFixed(2)),
      floorCount: fc,
      avgFloorHeightM: 3.5,
      footprintAreaM2: Number((w * d).toFixed(1)),
      pillarCountFirstFloor: 0,
      totalPillarCount: 0,
      minPillarSpacingM: null,
      maxPillarSpacingM: null,
      avgPillarSpacingM: null,
      pillarPairs: [],
      boundsMin: [-w * 0.5, 0, -d * 0.5],
      boundsMax: [w * 0.5, h, d * 0.5],
    };
  }

  let minX = Infinity,
    maxX = -Infinity;
  let minY = Infinity,
    maxY = -Infinity;
  let minZ = Infinity,
    maxZ = -Infinity;

  elements.forEach((el) => {
    minX = Math.min(minX, el.planned_x - el.dim_x * 0.5);
    maxX = Math.max(maxX, el.planned_x + el.dim_x * 0.5);
    minY = Math.min(minY, el.planned_y - el.dim_y * 0.5);
    maxY = Math.max(maxY, el.planned_y + el.dim_y * 0.5);
    minZ = Math.min(minZ, el.planned_z - el.dim_z * 0.5);
    maxZ = Math.max(maxZ, el.planned_z + el.dim_z * 0.5);
  });

  const widthM = Number(Math.max(0.1, maxX - minX).toFixed(2));
  const depthM = Number(Math.max(0.1, maxZ - minZ).toFixed(2));
  const heightM = Number(Math.max(0.1, maxY - minY).toFixed(2));

  const cols = elements.filter((e) => e.category === 'Columns');
  let firstFloorCols: ElementItem[] = [];
  if (cols.length > 0) {
    const lowestY = Math.min(...cols.map((c) => c.planned_y));
    firstFloorCols = cols.filter((c) => Math.abs(c.planned_y - lowestY) < 0.8);
  }

  // Sort ground columns counter-clockwise around centroid so adjacent pairs trace perimeter bays
  if (firstFloorCols.length >= 2) {
    const cx = firstFloorCols.reduce((s, c) => s + c.planned_x, 0) / firstFloorCols.length;
    const cz = firstFloorCols.reduce((s, c) => s + c.planned_z, 0) / firstFloorCols.length;
    firstFloorCols = [...firstFloorCols].sort(
      (a, b) =>
        Math.atan2(a.planned_z - cz, a.planned_x - cx) -
        Math.atan2(b.planned_z - cz, b.planned_x - cx)
    );
  }

  const pillarPairs: PillarSpanPair[] = [];
  for (let i = 0; i < firstFloorCols.length; i++) {
    if (firstFloorCols.length === 2 && i === 1) break;
    const a = firstFloorCols[i];
    const b = firstFloorCols[(i + 1) % firstFloorCols.length];
    const dist = Math.hypot(b.planned_x - a.planned_x, b.planned_z - a.planned_z);
    if (dist > 0.05) {
      pillarPairs.push({
        fromName: a.name,
        toName: b.name,
        from: [a.planned_x, a.planned_y, a.planned_z],
        to: [b.planned_x, b.planned_y, b.planned_z],
        distanceM: Number(dist.toFixed(2)),
        distanceMm: Math.round(dist * 1000),
      });
    }
  }

  const minPillarSpacingM =
    pillarPairs.length > 0 ? Math.min(...pillarPairs.map((p) => p.distanceM)) : null;
  const maxPillarSpacingM =
    pillarPairs.length > 0 ? Math.max(...pillarPairs.map((p) => p.distanceM)) : null;
  const avgPillarSpacingM =
    pillarPairs.length > 0
      ? Number((pillarPairs.reduce((s, p) => s + p.distanceM, 0) / pillarPairs.length).toFixed(2))
      : null;

  const fc = Math.max(1, levels.length || Math.round(heightM / 3.5) || 1);
  return {
    widthM,
    depthM,
    heightM,
    floorCount: fc,
    avgFloorHeightM: Number((heightM / fc).toFixed(2)),
    footprintAreaM2: Number((widthM * depthM).toFixed(1)),
    pillarCountFirstFloor: firstFloorCols.length,
    totalPillarCount: cols.length,
    minPillarSpacingM,
    maxPillarSpacingM,
    avgPillarSpacingM,
    pillarPairs,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ],
  };
}
