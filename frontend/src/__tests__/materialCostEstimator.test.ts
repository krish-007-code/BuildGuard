import { describe, expect, it } from 'vitest';
import type { Project } from '../api/types';
import {
  DEFAULT_BUILD_DRAFT,
  generateBuildPreviewElements,
  type BuildDraftConfig,
} from '../viewer/buildDraftUtils';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';

const BASE_PROJECT: Project = {
  id: 'boq-proj-1',
  name: 'BOQ Verification Tower',
  category: 'Commercial',
  type_tag: 'Superstructure',
  location: 'Hyderabad',
  client: 'QA Test',
  footprint_shape: 'rectangle',
  foundation_type: 'raft',
  structural_system: 'rcc',
  plot_width: 16,
  plot_depth: 12,
  show_crane: false,
  is_demo: false,
  photo_path: null,
  health_score: 95,
  progress_4d: 80,
  rms_error_mm: 1.5,
  telemetry_json: {},
  trend_4d_json: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  level_count: 3,
  element_count: 0,
  bim_model_count: 1,
  scan_count: 1,
};

describe('Material quantity & BOQ cost estimation', () => {
  it('returns zero quantities and cost for empty DEFAULT_BUILD_DRAFT and positive totals when populated', () => {
    const emptyEls = generateBuildPreviewElements(DEFAULT_BUILD_DRAFT, BASE_PROJECT.id);
    expect(emptyEls).toEqual([]);
    const emptyCost = computeBuildingMaterialCost(emptyEls, BASE_PROJECT, [], { currency: 'INR' });
    expect(emptyCost.concreteM3).toBe(0);
    expect(emptyCost.steelTonnes).toBe(0);
    expect(emptyCost.totalCostNumeric).toBe(0);

    const draft: BuildDraftConfig = {
      ...DEFAULT_BUILD_DRAFT,
      width: 16,
      depth: 12,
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
      ],
    };
    const elements = generateBuildPreviewElements(draft, BASE_PROJECT.id);

    const inr = computeBuildingMaterialCost(elements, BASE_PROJECT, [], {
      currency: 'INR',
      finishTier: 'commercial',
      cementGrade: 'M25',
      ironGrade: 'Fe500D',
      foundation: 'raft',
      shape: 'rectangle',
    });

    const usd = computeBuildingMaterialCost(elements, BASE_PROJECT, [], {
      currency: 'USD',
      finishTier: 'commercial',
      cementGrade: 'M25',
      ironGrade: 'Fe500D',
      foundation: 'raft',
      shape: 'rectangle',
    });

    expect(inr.lineItems.length).toBeGreaterThanOrEqual(6);
    expect(inr.concreteM3).toBeGreaterThan(0);
    expect(inr.cementBags).toBeGreaterThan(inr.concreteM3 * 6);
    expect(inr.steelTonnes).toBeGreaterThan(0);
    expect(inr.totalCostFormatted).toContain('₹');
    expect(usd.totalCostFormatted).toContain('$');

    const summedInr = inr.lineItems.reduce((acc, item) => acc + item.costNumeric, 0);
    expect(Math.abs(summedInr - inr.totalCostNumeric)).toBeLessThan(10);
  });

  it('scales material cost higher for M60 + ISMB + premium finish than M25 + Fe500D + standard', () => {
    const draft: BuildDraftConfig = {
      ...DEFAULT_BUILD_DRAFT,
      shape: 'u-shape',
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
      ],
    };
    const elements = generateBuildPreviewElements(draft, BASE_PROJECT.id);

    const standardEst = computeBuildingMaterialCost(elements, BASE_PROJECT, [], {
      currency: 'INR',
      finishTier: 'standard',
      cementGrade: 'M25',
      ironGrade: 'Fe500D',
      foundation: 'footings',
      shape: 'u-shape',
    });

    const premiumEst = computeBuildingMaterialCost(elements, BASE_PROJECT, [], {
      currency: 'INR',
      finishTier: 'premium',
      cementGrade: 'M60',
      ironGrade: 'ISMB',
      foundation: 'piles',
      shape: 'u-shape',
    });

    expect(premiumEst.totalCostNumeric).toBeGreaterThan(standardEst.totalCostNumeric * 1.25);
    expect(premiumEst.cementBags).toBeGreaterThan(standardEst.cementBags);
  });
});
