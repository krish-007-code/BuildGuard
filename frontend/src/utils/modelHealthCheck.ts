import type { ElementItem, LevelItem } from '../api/types';

export type ModelHealthCode =
  'MISSING_SLAB' | 'FLOATING_BEAM' | 'COLUMN_NOT_REACHING_SLAB' | 'ZERO_SIZE_ELEMENT';

export interface ModelHealthWarning {
  code: ModelHealthCode;
  severity: 'warning' | 'critical';
  elementId?: string;
  elementName: string;
  message: string;
}

export interface ModelHealthReport {
  healthy: boolean;
  warnings: ModelHealthWarning[];
}

function overlapsXz(a: ElementItem, b: ElementItem, marginM: number): boolean {
  const halfX = Math.max(0.1, a.dim_x) * 0.5 + Math.max(0.1, b.dim_x) * 0.5 + marginM;
  const halfZ = Math.max(0.1, a.dim_z) * 0.5 + Math.max(0.1, b.dim_z) * 0.5 + marginM;
  return (
    Math.abs(a.planned_x - b.planned_x) <= halfX && Math.abs(a.planned_z - b.planned_z) <= halfZ
  );
}

/**
 * Runs a lightweight Revit-style structural continuity & geometry audit before report/export.
 */
export function analyzeModelHealth(
  elements: ElementItem[],
  levels: LevelItem[]
): ModelHealthReport {
  const warnings: ModelHealthWarning[] = [];
  if (elements.length === 0) {
    return { healthy: true, warnings };
  }

  for (const el of elements) {
    if (el.dim_x <= 0.01 || el.dim_y <= 0.01 || el.dim_z <= 0.01) {
      warnings.push({
        code: 'ZERO_SIZE_ELEMENT',
        severity: 'critical',
        elementId: el.id,
        elementName: el.name,
        message: `${el.name} has zero or degenerate dimensions (${el.dim_x.toFixed(2)} × ${el.dim_y.toFixed(2)} × ${el.dim_z.toFixed(2)} m).`,
      });
    }
  }

  const slabs = elements.filter((el) => el.category === 'Slabs');
  const columns = elements.filter((el) => el.category === 'Columns');
  const beams = elements.filter((el) => el.category === 'Beams');
  const walls = elements.filter((el) => el.category === 'Walls');

  const topFloorElevation =
    levels.length > 0
      ? Math.max(...levels.map((l) => l.elevation_m + l.height_m))
      : Math.max(...elements.map((e) => e.planned_y + e.dim_y * 0.5));

  if (slabs.length === 0) {
    warnings.push({
      code: 'MISSING_SLAB',
      severity: 'critical',
      elementName: 'Structure Slabs',
      message: 'No floor or roof slabs detected in model.',
    });
  } else if (columns.length > 0 || beams.length > 0) {
    const hasRoofSlab = slabs.some(
      (s) =>
        s.name.toLowerCase().includes('roof') ||
        s.planned_y + s.dim_y * 0.5 >= topFloorElevation - 0.5
    );
    if (!hasRoofSlab) {
      warnings.push({
        code: 'MISSING_SLAB',
        severity: 'warning',
        elementName: 'Roof Slab',
        message: `Topmost slab missing near roof elevation (+${topFloorElevation.toFixed(2)} m).`,
      });
    }
  }

  // Check beams for vertical support (column, wall, or slab within contact tolerance)
  const supports = [...columns, ...walls, ...slabs];
  for (const beam of beams) {
    const beamBottom = beam.planned_y - beam.dim_y * 0.5;
    const beamTop = beam.planned_y + beam.dim_y * 0.5;
    const hasSupport =
      supports.length === 0 ||
      supports.some((sup) => {
        if (!overlapsXz(beam, sup, 0.75)) return false;
        const supTop = sup.planned_y + sup.dim_y * 0.5;
        const supBottom = sup.planned_y - sup.dim_y * 0.5;
        // Support touches underneath/alongside beam or shares slab level within 0.45 m
        return supTop >= beamBottom - 0.45 && supBottom <= beamTop + 0.45;
      });
    if (!hasSupport) {
      warnings.push({
        code: 'FLOATING_BEAM',
        severity: 'warning',
        elementId: beam.id,
        elementName: beam.name,
        message: `${beam.name} at Y=${beam.planned_y.toFixed(2)}m has no supporting column, wall, or slab within 0.45 m.`,
      });
    }
  }

  // Check columns reach an overhead slab / beam or rest on base slab/ground
  const upperReceivers = [...slabs, ...beams];
  if (upperReceivers.length > 0) {
    for (const col of columns) {
      const colBottom = col.planned_y - col.dim_y * 0.5;
      const colTop = col.planned_y + col.dim_y * 0.5;

      const reachesTop = upperReceivers.some((rec) => {
        const recBottom = rec.planned_y - rec.dim_y * 0.5;
        const recTop = rec.planned_y + rec.dim_y * 0.5;
        const vertGap =
          colTop < recBottom ? recBottom - colTop : colTop > recTop + 0.35 ? colTop - recTop : 0;
        return vertGap <= 0.35 && overlapsXz(col, rec, 0.85);
      });

      const restsAtBase =
        colBottom <= 0.35 ||
        slabs.some((s) => {
          const sTop = s.planned_y + s.dim_y * 0.5;
          return (
            Math.abs(colBottom - sTop) <= 0.35 ||
            (colBottom >= s.planned_y - s.dim_y * 0.5 && colBottom <= sTop + 0.35)
          );
        });

      if (!reachesTop || !restsAtBase) {
        warnings.push({
          code: 'COLUMN_NOT_REACHING_SLAB',
          severity: 'warning',
          elementId: col.id,
          elementName: col.name,
          message: !reachesTop
            ? `${col.name} top (+${colTop.toFixed(2)}m) does not reach a slab or beam above within 0.35 m.`
            : `${col.name} base (+${colBottom.toFixed(2)}m) does not rest on ground or a lower slab within 0.35 m.`,
        });
      }
    }
  }

  return {
    healthy: warnings.length === 0,
    warnings,
  };
}
