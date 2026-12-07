import { describe, expect, it } from 'vitest';
import type { LevelItem } from '../api/types';
import {
  buildDraftToFloorsPayload,
  generateBuildPreviewElements,
  type BuildDraftConfig,
} from '../viewer/buildDraftUtils';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { computeSunPosition } from '../viewer/sunMath';

const SAMPLE_DRAFT: BuildDraftConfig = {
  name: 'Meridian Test Tower',
  shape: 'rectangle',
  width: 16,
  depth: 12,
  floorHeight: 3.5,
  pillarsPerFloor: 6,
  foundation: 'raft',
  cementGrade: 'M40',
  ironGrade: 'Fe550',
  paintWallHex: '#94a3b8',
  paintPillarHex: '#cbd5e1',
  furnitureStyle: 'office',
  floors: [
    {
      floorNumber: 1,
      label: 'Floor 1 (Ground)',
      height: 3.5,
      pillars: true,
      rebar: true,
      slab: true,
      beams: true,
      stairs: true,
      facade: true,
      furniture: true,
    },
    {
      floorNumber: 2,
      label: 'Floor 2',
      height: 3.5,
      pillars: true,
      rebar: true,
      slab: true,
      beams: true,
      stairs: true,
      facade: true,
      furniture: true,
    },
  ],
};

const SAMPLE_LEVELS: LevelItem[] = [
  { id: 'lvl-1', project_id: 'proj-1', name: 'L1 Ground', floor_number: 1, elevation_m: 0, height_m: 3.5, scale: 100, stage: 'Framing' },
  { id: 'lvl-2', project_id: 'proj-1', name: 'L2 Upper', floor_number: 2, elevation_m: 3.5, height_m: 3.5, scale: 100, stage: 'Framing' },
];

describe('Parametric BIM, Measurements, Cost Estimator, and Solar Math', () => {
  it('generates multi-floor preview elements including structural pillars and furniture', () => {
    const elements = generateBuildPreviewElements(SAMPLE_DRAFT, 'proj-1');
    expect(elements.length).toBeGreaterThan(10);
    expect(elements.some((el) => el.category === 'Columns')).toBe(true);
    expect(elements.some((el) => el.category === 'Furniture')).toBe(true);

    const payload = buildDraftToFloorsPayload(SAMPLE_DRAFT);
    expect(payload).toHaveLength(2);
    expect(payload[0].floorNumber).toBe(1);
    expect(payload[1].floorNumber).toBe(2);
  });

  it('computes accurate building envelope dimensions and pillar-to-pillar spans', () => {
    const elements = generateBuildPreviewElements(SAMPLE_DRAFT, 'proj-1');
    const summary = computeBuildingMeasurements(elements, null, SAMPLE_LEVELS);
    expect(summary.widthM).toBeGreaterThanOrEqual(10);
    expect(summary.depthM).toBeGreaterThanOrEqual(8);
    expect(summary.floorCount).toBe(2);
    expect(summary.pillarPairs.length).toBeGreaterThan(0);

    const emptySummary = computeBuildingMeasurements([], null, []);
    expect(emptySummary.pillarPairs).toEqual([]);
  });

  it('calculates parametric BOQ cost in INR and USD with finish tier scaling', () => {
    const elements = generateBuildPreviewElements(SAMPLE_DRAFT, 'proj-1');
    const inrStd = computeBuildingMaterialCost(elements, null, SAMPLE_LEVELS, {
      currency: 'INR',
      finishTier: 'standard',
      cementGrade: 'M40',
      ironGrade: 'Fe550',
    });
    const inrPrem = computeBuildingMaterialCost(elements, null, SAMPLE_LEVELS, {
      currency: 'INR',
      finishTier: 'premium',
      cementGrade: 'M60',
      ironGrade: 'ISMB',
    });
    const usdStd = computeBuildingMaterialCost(elements, null, SAMPLE_LEVELS, {
      currency: 'USD',
      finishTier: 'standard',
    });

    expect(inrStd.totalCostNumeric).toBeGreaterThan(0);
    expect(inrPrem.totalCostNumeric).toBeGreaterThan(inrStd.totalCostNumeric);
    expect(usdStd.totalCostCompact).toMatch(/^\$/);
    expect(inrStd.lineItems.length).toBeGreaterThanOrEqual(5);
  });

  it('computes realistic midday vs morning solar elevation angles', () => {
    const noon = computeSunPosition('2026-06-21', 12 * 60, 17.38, 78.48);
    const morning = computeSunPosition('2026-06-21', 7 * 60, 17.38, 78.48);
    expect(noon.elevationDeg).toBeGreaterThan(morning.elevationDeg);
    expect(noon.direction.length()).toBeGreaterThan(10);
  });
});
