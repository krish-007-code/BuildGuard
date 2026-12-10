import type { ElementItem, LevelItem, Project } from '../api/types';
import { CEMENT_GRADES, IRON_GRADES, type BuildingShapeType } from './buildDraftUtils';
import { computeBuildingMeasurements } from './buildingMeasurements';

export type CostCurrency = 'INR' | 'USD';
export type FinishTier = 'standard' | 'commercial' | 'premium';

export interface MaterialEstimatorOptions {
  currency?: CostCurrency;
  finishTier?: FinishTier;
  cementGrade?: 'M25' | 'M40' | 'M60';
  ironGrade?: 'Fe500D' | 'Fe550' | 'ISMB';
  foundation?: 'raft' | 'piles' | 'footings';
  shape?: BuildingShapeType;
  customRates?: {
    concrete_inr_m3?: number;
    steel_inr_tonne?: number;
    glazing_inr_m2?: number;
    finishing_inr_m2?: number;
  };
}

export interface MaterialLineItem {
  id: string;
  name: string;
  spec: string;
  quantityDisplay: string;
  unitRateDisplay: string;
  costNumeric: number;
  costFormatted: string;
  sharePct: number;
  group: 'structure' | 'envelope' | 'interiors' | 'execution';
  accentColor: string;
}

export interface BuildingCostAnalysis {
  currency: CostCurrency;
  finishTier: FinishTier;
  buildingName: string;
  shape: string;
  structuralSystem: string;
  foundation: string;
  cementGrade: 'M25' | 'M40' | 'M60';
  cementLabel: string;
  ironGrade: 'Fe500D' | 'Fe550' | 'ISMB';
  ironLabel: string;
  floorCount: number;
  gfaM2: number;
  footprintAreaM2: number;
  concreteM3: number;
  cementBags: number;
  sandTonnes: number;
  aggregateTonnes: number;
  steelTonnes: number;
  glassAreaM2: number;
  paintLitres: number;
  stairFlights: number;
  furnitureSets: number;
  totalCostNumeric: number;
  totalCostFormatted: string;
  totalCostCompact: string;
  costPerSqmFormatted: string;
  costPerSqftFormatted: string;
  lineItems: MaterialLineItem[];
}

const SHAPE_FILL_FACTOR: Record<string, number> = {
  rectangle: 1.0,
  cylinder: 0.785,
  hexagon: 0.75,
  'u-shape': 0.72,
  'l-shape': 0.68,
  't-shape': 0.65,
  'h-shape': 0.74,
  'y-wing': 0.62,
};

const CEMENT_BAGS_PER_M3: Record<'M25' | 'M40' | 'M60', number> = {
  M25: 7.2,
  M40: 8.4,
  M60: 9.6,
};

const TIER_MULTIPLIER: Record<
  FinishTier,
  { envelope: number; interiors: number; mep: number; label: string }
> = {
  standard: { envelope: 0.85, interiors: 0.8, mep: 0.85, label: 'Standard' },
  commercial: { envelope: 1.0, interiors: 1.0, mep: 1.0, label: 'Commercial' },
  premium: { envelope: 1.28, interiors: 1.35, mep: 1.22, label: 'Premium' },
};

const RATES = {
  INR: {
    cementBag: { M25: 390, M40: 445, M60: 525 },
    sandTonne: 1450,
    aggregateTonne: 1150,
    steelTonne: { Fe500D: 66000, Fe550: 71500, ISMB: 79000 },
    foundationM3: { footings: 4200, raft: 5600, piles: 8400 },
    glassM2: 4600,
    stairFlight: 48000,
    furnitureSet: 19500,
    paintLitre: 340,
    laborMepPerSqm: 7800,
  },
  USD: {
    cementBag: { M25: 9.5, M40: 11.2, M60: 13.8 },
    sandTonne: 38,
    aggregateTonne: 32,
    steelTonne: { Fe500D: 1180, Fe550: 1290, ISMB: 1450 },
    foundationM3: { footings: 135, raft: 175, piles: 265 },
    glassM2: 195,
    stairFlight: 2400,
    furnitureSet: 620,
    paintLitre: 14,
    laborMepPerSqm: 340,
  },
} as const;

export function formatCurrencyAmount(
  amount: number,
  currency: CostCurrency,
  compact = false
): string {
  if (currency === 'INR') {
    if (compact) {
      if (amount >= 1e7) return `₹${(amount / 1e7).toFixed(2)} Cr`;
      if (amount >= 1e5) return `₹${(amount / 1e5).toFixed(2)} L`;
    }
    return `₹${Math.round(amount).toLocaleString('en-IN')}`;
  }
  if (compact) {
    if (amount >= 1e6) return `$${(amount / 1e6).toFixed(2)}M`;
    if (amount >= 1e3) return `$${(amount / 1e3).toFixed(1)}k`;
  }
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

function detectCementGrade(
  elements: ElementItem[],
  project: Project | null,
  explicit?: 'M25' | 'M40' | 'M60'
): 'M25' | 'M40' | 'M60' {
  if (explicit) return explicit;
  const text = elements.map((e) => e.name).join(' ');
  if (text.includes('M60')) return 'M60';
  if (text.includes('M25')) return 'M25';
  if (text.includes('M40')) return 'M40';
  if (project?.structural_system === 'composite') return 'M60';
  return 'M40';
}

function detectIronGrade(
  elements: ElementItem[],
  project: Project | null,
  explicit?: 'Fe500D' | 'Fe550' | 'ISMB'
): 'Fe500D' | 'Fe550' | 'ISMB' {
  if (explicit) return explicit;
  const text = elements.map((e) => e.name).join(' ');
  if (text.includes('ISMB')) return 'ISMB';
  if (text.includes('Fe-550') || text.includes('Fe550')) return 'Fe550';
  if (text.includes('Fe-500') || text.includes('Fe500D')) return 'Fe500D';
  if (project?.structural_system === 'steel') return 'ISMB';
  if (project?.structural_system === 'composite') return 'Fe550';
  return 'Fe500D';
}

function detectFoundation(
  project: Project | null,
  explicit?: 'raft' | 'piles' | 'footings'
): 'raft' | 'piles' | 'footings' {
  if (explicit) return explicit;
  const f = (project?.foundation_type ?? '').toLowerCase();
  if (f.includes('pile')) return 'piles';
  if (f.includes('foot')) return 'footings';
  return 'raft';
}

export function computeBuildingMaterialCost(
  elements: ElementItem[],
  project: Project | null,
  levels: LevelItem[],
  options: MaterialEstimatorOptions = {}
): BuildingCostAnalysis {
  const currency: CostCurrency = options.currency ?? 'INR';
  const finishTier: FinishTier = options.finishTier ?? 'commercial';
  const tier = TIER_MULTIPLIER[finishTier];
  const rates = RATES[currency];

  const metrics = computeBuildingMeasurements(elements, project, levels);
  const shape = options.shape ?? project?.footprint_shape ?? 'rectangle';
  const shapeFill = SHAPE_FILL_FACTOR[shape] ?? 0.88;
  const structuralSystem = project?.structural_system ?? 'rcc';
  const foundation = detectFoundation(project, options.foundation);
  const cementGrade = detectCementGrade(elements, project, options.cementGrade);
  const ironGrade = detectIronGrade(elements, project, options.ironGrade);

  // Extract geometric volumes & quantities from the actual BIM parts
  let slabVolM3 = 0;
  let columnVolM3 = 0;
  let wallVolM3 = 0;
  let footingVolM3 = 0;
  let beamSteelM3 = 0;
  let rebarSteelM3 = 0;
  let glassAreaM2 = 0;
  let stairFlights = 0;
  let furnitureSets = 0;

  for (const el of elements) {
    const rawVol = Math.max(0.01, el.dim_x * el.dim_y * el.dim_z);
    if (el.category === 'Slabs') {
      slabVolM3 += rawVol * shapeFill;
    } else if (el.category === 'Columns') {
      columnVolM3 += rawVol;
    } else if (el.category === 'Walls') {
      wallVolM3 += rawVol;
    } else if (el.category === 'Footings') {
      footingVolM3 += rawVol;
    } else if (el.category === 'Beams') {
      // Wide-flange / ISMB structural web & flange solid ratio (~5.5% of bounding box prism)
      beamSteelM3 += rawVol * 0.055;
    } else if (el.category === 'Rebar') {
      // Open reinforcing core bar lattice (~1.8% solid steel ratio inside cage prism)
      rebarSteelM3 += rawVol * 0.018;
    } else if (el.category === 'Windows') {
      const nLower = el.name.toLowerCase();
      if (nLower.includes('curtain') || nLower.includes('all-sides')) {
        glassAreaM2 += 2 * (el.dim_x + el.dim_z) * el.dim_y * (shape === 'cylinder' ? 0.8 : 0.92);
      } else {
        const span = Math.max(el.dim_x, el.dim_z);
        glassAreaM2 += span * el.dim_y;
      }
    } else if (el.category === 'Stairs') {
      stairFlights += 1;
    } else if (el.category === 'Furniture') {
      furnitureSets += 1;
    }
  }

  if (elements.length === 0) {
    return {
      currency,
      finishTier,
      buildingName: project?.name ?? 'Empty Plot',
      shape,
      structuralSystem,
      foundation,
      cementGrade,
      cementLabel: CEMENT_GRADES[cementGrade].label,
      ironGrade,
      ironLabel: IRON_GRADES[ironGrade].label,
      floorCount: 0,
      gfaM2: 0,
      footprintAreaM2: 0,
      concreteM3: 0,
      cementBags: 0,
      sandTonnes: 0,
      aggregateTonnes: 0,
      steelTonnes: 0,
      glassAreaM2: 0,
      paintLitres: 0,
      stairFlights: 0,
      furnitureSets: 0,
      totalCostNumeric: 0,
      totalCostFormatted: formatCurrencyAmount(0, currency),
      totalCostCompact: formatCurrencyAmount(0, currency, true),
      costPerSqmFormatted: formatCurrencyAmount(0, currency),
      costPerSqftFormatted: formatCurrencyAmount(0, currency),
      lineItems: [],
    };
  }

  const effectiveFootprintM2 = slabVolM3 > 0 ? Math.max(1, metrics.footprintAreaM2 * shapeFill) : 0;
  const floorCount = Math.max(1, metrics.floorCount);
  const gfaM2 = Math.round(effectiveFootprintM2 * floorCount);

  // Substructure concrete only when slabs or footings are present (never inject when only e.g. pillars/glass are ticked)
  const subFoundationVolM3 =
    footingVolM3 > 0.5
      ? footingVolM3
      : slabVolM3 > 0
        ? effectiveFootprintM2 *
          (foundation === 'piles' ? 0.52 : foundation === 'raft' ? 0.42 : 0.28)
        : 0;

  const concreteFactor = CEMENT_GRADES[cementGrade].factor;
  const rawConcreteM3 =
    slabVolM3 + columnVolM3 + wallVolM3 * 0.45 + subFoundationVolM3 + stairFlights * 2.4;
  const concreteM3 =
    rawConcreteM3 > 0
      ? Number((rawConcreteM3 * (0.94 + (concreteFactor - 1) * 0.35)).toFixed(1))
      : 0;

  // Dry mix constituents
  const cementBags = Math.round(concreteM3 * CEMENT_BAGS_PER_M3[cementGrade]);
  const sandTonnes = Number((concreteM3 * 0.68).toFixed(1));
  const aggregateTonnes = Number((concreteM3 * 1.22).toFixed(1));

  // Steel tonnage: direct Beams + Rebar cages + embedded RCC reinforcement in slabs/columns/foundation
  const embeddedSteelKg =
    slabVolM3 * 65 + columnVolM3 * 105 + subFoundationVolM3 * 80 + wallVolM3 * 28;
  const frameSteelTonnes = (beamSteelM3 + rebarSteelM3) * 7.85;
  const rawSteelTonnes = embeddedSteelKg / 1000 + frameSteelTonnes;
  const systemMultiplier =
    structuralSystem === 'steel' ? 1.32 : structuralSystem === 'composite' ? 1.18 : 1.0;
  const steelTonnes =
    rawSteelTonnes > 0
      ? Number((rawSteelTonnes * IRON_GRADES[ironGrade].factor * systemMultiplier).toFixed(1))
      : 0;

  // Paint & waterproofing surface area (only when structural elements exist)
  const coatedSurfaceM2 =
    concreteM3 > 0
      ? effectiveFootprintM2 * floorCount * 0.85 +
        (metrics.widthM + metrics.depthM) * 2 * metrics.heightM * 0.35
      : 0;
  const paintLitres = coatedSurfaceM2 > 0 ? Math.max(1, Math.round(coatedSurfaceM2 * 0.24)) : 0;

  // Cost components (allow per-project editable unit rate overrides)
  const ov = options.customRates ?? project?.boq_rates_json ?? {};
  const fxDiv = currency === 'USD' ? 84 : 1;
  const effCementBagRate =
    ov.concrete_inr_m3 && ov.concrete_inr_m3 > 0
      ? (ov.concrete_inr_m3 * 0.45) / CEMENT_BAGS_PER_M3[cementGrade] / fxDiv
      : rates.cementBag[cementGrade];
  const effSteelRate =
    ov.steel_inr_tonne && ov.steel_inr_tonne > 0
      ? ov.steel_inr_tonne / fxDiv
      : rates.steelTonne[ironGrade];
  const effGlassRate =
    ov.glazing_inr_m2 && ov.glazing_inr_m2 > 0 ? ov.glazing_inr_m2 / fxDiv : rates.glassM2;
  const effFinishPerSqm =
    ov.finishing_inr_m2 && ov.finishing_inr_m2 > 0
      ? (ov.finishing_inr_m2 * 0.2) / fxDiv
      : currency === 'INR'
        ? 1450
        : 58;

  const cementCost = cementBags * effCementBagRate;
  const sandAggCost = sandTonnes * rates.sandTonne + aggregateTonnes * rates.aggregateTonne;
  const steelCost = steelTonnes * effSteelRate;
  const foundationExecutionCost = subFoundationVolM3 * rates.foundationM3[foundation];
  const glassCost = glassAreaM2 * effGlassRate * tier.envelope;
  const stairAndMasonryCost =
    stairFlights * rates.stairFlight + gfaM2 * effFinishPerSqm * tier.interiors;
  const furnitureCost = furnitureSets * rates.furnitureSet * tier.interiors;
  const paintCost = paintLitres * rates.paintLitre * tier.envelope;
  const laborMepCost =
    gfaM2 *
    rates.laborMepPerSqm *
    tier.mep *
    (structuralSystem === 'composite' ? 1.08 : structuralSystem === 'steel' ? 1.05 : 1.0);

  const rawItems: Array<Omit<MaterialLineItem, 'costFormatted' | 'sharePct'>> = [
    {
      id: 'cement',
      name: `Cement (${cementGrade} Mix)`,
      spec: `${CEMENT_GRADES[cementGrade].label} · ${concreteM3} m³ RCC`,
      quantityDisplay: `${cementBags.toLocaleString()} bags`,
      unitRateDisplay: `${formatCurrencyAmount(rates.cementBag[cementGrade], currency)} / bag`,
      costNumeric: cementCost,
      group: 'structure',
      accentColor: '#94a3b8',
    },
    {
      id: 'steel',
      name: `Steel & Rebar (${ironGrade})`,
      spec: `${IRON_GRADES[ironGrade].label} · Columns, Slabs & Girders`,
      quantityDisplay: `${steelTonnes.toFixed(1)} t`,
      unitRateDisplay: `${formatCurrencyAmount(rates.steelTonne[ironGrade], currency)} / t`,
      costNumeric: steelCost,
      group: 'structure',
      accentColor: '#e09f3e',
    },
    {
      id: 'aggregates',
      name: 'Sand & Crushed Aggregates',
      spec: `${sandTonnes} t M-Sand · ${aggregateTonnes} t 20mm Aggregate`,
      quantityDisplay: `${(sandTonnes + aggregateTonnes).toFixed(0)} t`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round(rates.sandTonne * 0.36 + rates.aggregateTonne * 0.64), currency)} avg/t`,
      costNumeric: sandAggCost,
      group: 'structure',
      accentColor: '#78716c',
    },
    {
      id: 'foundation',
      name: `Substructure (${foundation.charAt(0).toUpperCase() + foundation.slice(1)})`,
      spec: `Excavation, PCC, waterproofing & footing pour`,
      quantityDisplay: `${subFoundationVolM3.toFixed(1)} m³`,
      unitRateDisplay: `${formatCurrencyAmount(rates.foundationM3[foundation], currency)} / m³`,
      costNumeric: foundationExecutionCost,
      group: 'structure',
      accentColor: '#38bdf8',
    },
    {
      id: 'glazing',
      name: 'Perimeter Glass & Glazing',
      spec:
        glassAreaM2 > 0 ? 'Tempered curtain wall & aluminum mullions' : 'No glass facade selected',
      quantityDisplay: `${Math.round(glassAreaM2)} m²`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round(rates.glassM2 * tier.envelope), currency)} / m²`,
      costNumeric: glassCost,
      group: 'envelope',
      accentColor: '#38bdf8',
    },
    {
      id: 'stairs_finish',
      name: 'Interior Steps & Floor Finishes',
      spec: `${stairFlights} stair flight(s), tiling & partitions (${tier.label})`,
      quantityDisplay: `${gfaM2.toLocaleString()} m² GFA`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round((currency === 'INR' ? 1450 : 58) * tier.interiors), currency)} / m²`,
      costNumeric: stairAndMasonryCost,
      group: 'interiors',
      accentColor: '#a78bfa',
    },
    {
      id: 'paint',
      name: 'Exterior Paint & Weather Coat',
      spec: `Primer + 2-coat acrylic weather shield`,
      quantityDisplay: `${paintLitres} L`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round(rates.paintLitre * tier.envelope), currency)} / L`,
      costNumeric: paintCost,
      group: 'envelope',
      accentColor: '#34d399',
    },
    {
      id: 'furniture',
      name: 'Interior Furniture & Fitout',
      spec:
        furnitureSets > 0
          ? `${furnitureSets} interior module(s) installed`
          : 'No furniture included',
      quantityDisplay: `${furnitureSets} sets`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round(rates.furnitureSet * tier.interiors), currency)} / set`,
      costNumeric: furnitureCost,
      group: 'interiors',
      accentColor: '#fbbf24',
    },
    {
      id: 'labor_mep',
      name: 'Labor, Site Plant & MEP Allowance',
      spec: `Formwork, skilled crew, electrical & HVAC (${tier.label})`,
      quantityDisplay: `${gfaM2.toLocaleString()} m² GFA`,
      unitRateDisplay: `${formatCurrencyAmount(Math.round(rates.laborMepPerSqm * tier.mep), currency)} / m²`,
      costNumeric: laborMepCost,
      group: 'execution',
      accentColor: '#60a5fa',
    },
  ];

  const totalCostNumeric = rawItems.reduce((sum, item) => sum + item.costNumeric, 0);
  const lineItems: MaterialLineItem[] = rawItems
    .map((item) => ({
      ...item,
      costFormatted: formatCurrencyAmount(item.costNumeric, currency),
      sharePct:
        totalCostNumeric > 0 ? Number(((item.costNumeric / totalCostNumeric) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.costNumeric - a.costNumeric);

  const safeGfa = Math.max(1, gfaM2);
  const costPerSqm = totalCostNumeric / safeGfa;
  const costPerSqft = costPerSqm / 10.7639;

  return {
    currency,
    finishTier,
    buildingName: project?.name ?? 'Selected Building',
    shape,
    structuralSystem,
    foundation,
    cementGrade,
    cementLabel: CEMENT_GRADES[cementGrade].label,
    ironGrade,
    ironLabel: IRON_GRADES[ironGrade].label,
    floorCount,
    gfaM2,
    footprintAreaM2: Math.round(effectiveFootprintM2),
    concreteM3,
    cementBags,
    sandTonnes,
    aggregateTonnes,
    steelTonnes,
    glassAreaM2: Math.round(glassAreaM2),
    paintLitres,
    stairFlights,
    furnitureSets,
    totalCostNumeric,
    totalCostFormatted: formatCurrencyAmount(totalCostNumeric, currency, false),
    totalCostCompact: formatCurrencyAmount(totalCostNumeric, currency, true),
    costPerSqmFormatted: `${formatCurrencyAmount(costPerSqm, currency)}/m²`,
    costPerSqftFormatted: `${formatCurrencyAmount(costPerSqft, currency)}/ft²`,
    lineItems,
  };
}
