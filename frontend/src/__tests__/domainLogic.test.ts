import { describe, expect, it } from 'vitest';
import type { LevelItem } from '../api/types';
import {
  DEFAULT_BUILD_DRAFT,
  SLAB_THICKNESS_M,
  buildDraftToFloorsPayload,
  computeRoofSlabElevation,
  createEmptyBuildFloor,
  ensureCanonicalStructureSlabs,
  generateBuildPreviewElements,
  isRoofSlabElement,
  type BuildDraftConfig,
} from '../viewer/buildDraftUtils';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { computeSunPosition } from '../viewer/sunMath';
import {
  buildPolygonPts,
  disposeElementGeometryCache,
  getElementGeometry,
} from '../viewer/geometryBuilders';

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
  {
    id: 'lvl-1',
    project_id: 'proj-1',
    name: 'L1 Ground',
    floor_number: 1,
    elevation_m: 0,
    height_m: 3.5,
    scale: 100,
    stage: 'Framing',
  },
  {
    id: 'lvl-2',
    project_id: 'proj-1',
    name: 'L2 Upper',
    floor_number: 2,
    elevation_m: 3.5,
    height_m: 3.5,
    scale: 100,
    stage: 'Framing',
  },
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

  it('produces distinct 3D geometries and wing-safe beams across all 8 building shapes', () => {
    const shapes = [
      'rectangle',
      'l-shape',
      'u-shape',
      't-shape',
      'h-shape',
      'hexagon',
      'y-wing',
      'cylinder',
    ] as const;

    const signatures = new Set<string>();
    const uPts = buildPolygonPts('u-shape', 8, 6);
    expect(uPts.length).toBe(8);

    for (const shape of shapes) {
      const draft: BuildDraftConfig = { ...SAMPLE_DRAFT, shape };
      const slabGeo = getElementGeometry('Slabs', 16, 0.3, 12, 'Fine', shape, false);
      const curtainGeo = getElementGeometry('Windows', 16, 3.2, 12, 'Fine', shape, true);
      const vertCount = slabGeo.getAttribute('position').count;
      const curtainCount = curtainGeo.getAttribute('position').count;
      const box = slabGeo.boundingBox;
      const sig = `${vertCount}:${curtainCount}:${Math.round((box?.max.x ?? 0) * 100)}:${Math.round((box?.max.z ?? 0) * 100)}`;
      signatures.add(sig);

      const els = generateBuildPreviewElements(draft, 'proj-shape');
      const beams = els.filter((e) => e.category === 'Beams');
      expect(beams.length).toBeGreaterThanOrEqual(2);
      if (shape === 't-shape') {
        // No beam may overhang outside the +Z stem flanks (|x| > 0.34*hw when z > -0.2*hd)
        beams.forEach((b) => {
          if (b.planned_z > -1.2) {
            expect(Math.abs(b.planned_x) + b.dim_x * 0.5).toBeLessThanOrEqual(8 * 0.4 + 0.5);
          }
        });
      }
    }
    expect(signatures.size).toBeGreaterThanOrEqual(7);
    disposeElementGeometryCache();
  });

  it('builds merged non-empty geometries for all structural categories and clears cache safely', () => {
    const categories = [
      ['Columns', 0.45, 3.4, 0.45],
      ['Beams', 4.0, 0.42, 0.35],
      ['Doors', 1.1, 2.1, 0.15],
      ['Windows', 1.6, 1.4, 0.15],
      ['Stairs', 2.8, 3.2, 1.2],
      ['MEP Sleeves', 0.4, 0.4, 0.4],
      ['Rebar', 0.8, 3.2, 0.8],
      ['Furniture', 1.8, 0.95, 1.2],
      ['Walls', 3.0, 3.2, 0.25],
    ] as const;

    for (const [cat, dx, dy, dz] of categories) {
      const geo = getElementGeometry(cat, dx, dy, dz, 'Fine', 'rectangle', false);
      expect(geo.getAttribute('position').count).toBeGreaterThan(0);
      expect(geo.boundingBox).not.toBeNull();
    }
    disposeElementGeometryCache();
  });

  it('always emits a canonical Roof Slab at sum(floor heights) for 1, 2, and 3 floors even with cutaway floor slab off', () => {
    for (const floorCount of [1, 2, 3]) {
      const floorH = 3.6;
      const floors = Array.from({ length: floorCount }, (_, idx) => ({
        ...SAMPLE_DRAFT.floors[0],
        floorNumber: idx + 1,
        label: `Floor ${idx + 1}`,
        height: floorH,
        slab: floorCount === 1 ? true : idx < floorCount - 1, // cutaway intermediate top slab off on 2F/3F
      }));
      const draft: BuildDraftConfig = {
        ...SAMPLE_DRAFT,
        floorHeight: floorH,
        floors,
      };
      const elements = generateBuildPreviewElements(draft, `proj-${floorCount}`);
      const { roofBottomY, roofCenterY } = computeRoofSlabElevation(Array(floorCount).fill(floorH));
      expect(roofBottomY).toBeCloseTo(floorCount * floorH, 3);

      const plinth = elements.find((el) => el.name.includes('Base Plinth Slab'));
      expect(plinth).toBeDefined();
      expect(plinth?.planned_y).toBeCloseTo(SLAB_THICKNESS_M * 0.5, 3);

      const roof = elements.find((el) => isRoofSlabElement(el));
      expect(roof).toBeDefined();
      expect(roof?.name).toBe('Roof Slab');
      expect(roof?.planned_y).toBeCloseTo(roofCenterY, 3);
      expect((roof?.planned_y ?? 0) - (roof?.dim_y ?? 0) * 0.5).toBeCloseTo(floorCount * floorH, 3);

      // Shared normalizer across twin/scan viewers guarantees identical Roof Slab if missing
      const withoutRoof = elements.filter((el) => !isRoofSlabElement(el));
      const levels: LevelItem[] = floors.map((f, idx) => ({
        id: `lvl-${f.floorNumber}`,
        project_id: `proj-${floorCount}`,
        bim_model_id: null,
        ifc_global_id: null,
        floor_number: f.floorNumber,
        name: f.label,
        elevation_m: Number((idx * floorH).toFixed(3)),
        height_m: floorH,
        scale: 1,
        stage: 'planned',
      }));
      const normalized = ensureCanonicalStructureSlabs(withoutRoof, null, levels);
      const restoredRoof = normalized.find((el) => isRoofSlabElement(el));
      expect(restoredRoof).toBeDefined();
      expect(restoredRoof?.planned_y).toBeCloseTo(roofCenterY, 3);
    }
  });

  it('starts Build AI empty by default and isolates each structural option cleanly', () => {
    expect(DEFAULT_BUILD_DRAFT.floors).toHaveLength(1);
    const f1 = DEFAULT_BUILD_DRAFT.floors[0];
    expect(f1.pillars).toBe(false);
    expect(f1.rebar).toBe(false);
    expect(f1.slab).toBe(false);
    expect(f1.beams).toBe(false);
    expect(f1.stairs).toBe(false);
    expect(f1.facade).toBe(false);
    expect(f1.furniture).toBe(false);
    expect(generateBuildPreviewElements(DEFAULT_BUILD_DRAFT, 'proj-empty')).toEqual([]);

    const emptyFloor2 = createEmptyBuildFloor(2, 3.5);
    expect(Object.values(emptyFloor2).filter((v) => v === true)).toEqual([]);

    const optionExpectedCategory: Array<
      [
        keyof Pick<
          typeof f1,
          'pillars' | 'rebar' | 'slab' | 'beams' | 'stairs' | 'facade' | 'furniture'
        >,
        string,
      ]
    > = [
      ['pillars', 'Columns'],
      ['rebar', 'Rebar'],
      ['slab', 'Slabs'],
      ['beams', 'Beams'],
      ['stairs', 'Stairs'],
      ['facade', 'Windows'],
      ['furniture', 'Furniture'],
    ];

    for (const [opt, expectedCat] of optionExpectedCategory) {
      const singleDraft: BuildDraftConfig = {
        ...DEFAULT_BUILD_DRAFT,
        floors: [{ ...createEmptyBuildFloor(1, 3.5), [opt]: true }],
      };
      const els = generateBuildPreviewElements(singleDraft, `proj-${opt}`);
      expect(els.length).toBeGreaterThan(0);
      expect(els.every((e) => e.category === expectedCat)).toBe(true);
      // No floating slab disconnected from columns when only slab is ticked on 1F
      if (opt === 'slab') {
        expect(els).toHaveLength(1);
        expect(els[0].name).toContain('Base Plinth Slab');
      }
      // Shared normalizer must NOT inject a slab when only Pillars are ticked
      if (opt === 'pillars') {
        expect(ensureCanonicalStructureSlabs(els, null, [])).toHaveLength(els.length);
      }
    }
  });

  it('renders facade glass on ALL floors including the top floor for 1, 3, 5, 6, and 8 floors', () => {
    for (const n of [1, 3, 5, 6, 8]) {
      const floors = Array.from({ length: n }, (_, idx) => ({
        ...createEmptyBuildFloor(idx + 1, 3.5),
        pillars: true,
        slab: true,
        facade: true,
      }));
      const els = generateBuildPreviewElements(
        { ...DEFAULT_BUILD_DRAFT, floors },
        `proj-glass-${n}`
      );
      const windows = els.filter((e) => e.category === 'Windows');
      expect(windows).toHaveLength(n);
      expect(windows.some((w) => w.name.startsWith(`L${n} `))).toBe(true);
    }
  });
});
