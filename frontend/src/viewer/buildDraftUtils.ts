import type { BuildFloorSpec, ElementItem } from '../api/types';

export interface BuildLayerState {
  floorNumber: number;
  label: string;
  height: number;
  pillars: boolean;
  rebar: boolean;
  slab: boolean;
  beams: boolean;
  stairs: boolean;
  facade: boolean;
  furniture: boolean;
}

export type BuildingShapeType =
  'rectangle' | 'l-shape' | 'u-shape' | 't-shape' | 'h-shape' | 'hexagon' | 'y-wing' | 'cylinder';

export interface BuildDraftConfig {
  name: string;
  shape: BuildingShapeType;
  width: number;
  depth: number;
  floorHeight: number;
  pillarsPerFloor: number;
  foundation: 'raft' | 'piles' | 'footings';
  cementGrade: 'M25' | 'M40' | 'M60';
  ironGrade: 'Fe500D' | 'Fe550' | 'ISMB';
  paintWallHex: string;
  paintPillarHex: string;
  furnitureStyle: 'office' | 'residential' | 'conference' | 'lobby';
  floors: BuildLayerState[];
}

export const PAINT_PALETTES = [
  { name: 'Steel Slate', wall: '#64748b', pillar: '#94a3b8' },
  { name: 'Ivory Limestone', wall: '#e2e8f0', pillar: '#cbd5e1' },
  { name: 'Terracotta Warm', wall: '#c2410c', pillar: '#fdba74' },
  { name: 'Ocean Cobalt', wall: '#0284c7', pillar: '#7dd3fc' },
  { name: 'Sandstone Gold', wall: '#d97706', pillar: '#fcd34d' },
  { name: 'Forest Sage', wall: '#15803d', pillar: '#86efac' },
];

export const CEMENT_GRADES: Record<
  'M25' | 'M40' | 'M60',
  { label: string; colorHex: string; factor: number }
> = {
  M25: { label: 'M25 Grey Cement', colorHex: '#64748b', factor: 1.0 },
  M40: { label: 'M40 Precast Concrete', colorHex: '#94a3b8', factor: 1.15 },
  M60: { label: 'M60 High-Strength White', colorHex: '#cbd5e1', factor: 1.3 },
};

export const IRON_GRADES: Record<
  'Fe500D' | 'Fe550' | 'ISMB',
  { label: string; colorHex: string; factor: number }
> = {
  Fe500D: { label: 'Fe-500D TMT Iron', colorHex: '#d97706', factor: 1.0 },
  Fe550: { label: 'Fe-550 High-Tensile', colorHex: '#b91c1c', factor: 1.12 },
  ISMB: { label: 'ISMB Structural Steel', colorHex: '#38bdf8', factor: 1.25 },
};

export const DEFAULT_BUILD_DRAFT: BuildDraftConfig = {
  name: 'Custom Structural Scheme',
  shape: 'rectangle',
  width: 14,
  depth: 12,
  floorHeight: 3.5,
  pillarsPerFloor: 6,
  foundation: 'raft',
  cementGrade: 'M40',
  ironGrade: 'Fe500D',
  paintWallHex: '#94a3b8',
  paintPillarHex: '#64748b',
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
    {
      floorNumber: 3,
      label: 'Floor 3',
      height: 3.5,
      pillars: true,
      rebar: true,
      slab: true,
      beams: true,
      stairs: false,
      facade: true,
      furniture: false,
    },
  ],
};

export function computeShapeColumnCoords(
  shape: BuildingShapeType,
  w: number,
  d: number,
  count: number
): Array<{ nx: number; nz: number }> {
  if (shape === 'y-wing') {
    return Array.from({ length: Math.max(3, count) }, (_, i) => {
      const wing = i % 3;
      const ring = Math.floor(i / 3);
      const r = ring === 0 ? 0.85 : 0.48;
      const a = (wing * 2 * Math.PI) / 3;
      return { nx: Math.cos(a) * r, nz: Math.sin(a) * r };
    });
  }
  if (shape === 'hexagon') {
    return Array.from({ length: Math.max(6, count) }, (_, i) => {
      const a = (i / Math.max(6, count)) * Math.PI * 2;
      return { nx: Math.cos(a) * 0.84, nz: Math.sin(a) * 0.84 };
    });
  }
  if (shape === 'u-shape') {
    const uPts = [
      { nx: -0.85, nz: -0.85 },
      { nx: 0.0, nz: -0.85 },
      { nx: 0.85, nz: -0.85 },
      { nx: -0.85, nz: 0.0 },
      { nx: 0.85, nz: 0.0 },
      { nx: -0.85, nz: 0.85 },
      { nx: 0.85, nz: 0.85 },
      { nx: -0.52, nz: 0.85 },
      { nx: 0.52, nz: 0.85 },
    ];
    return uPts.slice(0, Math.min(count, uPts.length));
  }
  if (shape === 't-shape') {
    const tPts = [
      { nx: -0.85, nz: -0.85 },
      { nx: 0.0, nz: -0.85 },
      { nx: 0.85, nz: -0.85 },
      { nx: -0.85, nz: -0.25 },
      { nx: 0.85, nz: -0.25 },
      { nx: -0.25, nz: 0.3 },
      { nx: 0.25, nz: 0.3 },
      { nx: -0.25, nz: 0.85 },
      { nx: 0.25, nz: 0.85 },
    ];
    return tPts.slice(0, Math.min(count, tPts.length));
  }
  if (shape === 'h-shape') {
    const hPts = [
      { nx: -0.85, nz: -0.85 },
      { nx: 0.85, nz: -0.85 },
      { nx: -0.85, nz: 0.0 },
      { nx: 0.85, nz: 0.0 },
      { nx: -0.85, nz: 0.85 },
      { nx: 0.85, nz: 0.85 },
      { nx: -0.5, nz: 0.0 },
      { nx: 0.5, nz: 0.0 },
    ];
    return hPts.slice(0, Math.min(count, hPts.length));
  }
  if (shape === 'l-shape') {
    const lPts: Array<{ nx: number; nz: number }> = [
      { nx: -0.82, nz: -0.82 },
      { nx: 0.0, nz: -0.82 },
      { nx: 0.82, nz: -0.82 },
      { nx: -0.82, nz: 0.82 },
      { nx: -0.04, nz: 0.82 },
      { nx: -0.04, nz: -0.04 },
      { nx: 0.82, nz: -0.04 },
      { nx: -0.82, nz: 0.0 },
    ];
    return lPts.slice(0, Math.min(count, lPts.length));
  }
  if (shape === 'cylinder') {
    return Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2;
      return { nx: Math.cos(a) * 0.86, nz: Math.sin(a) * 0.86 };
    });
  }
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 + Math.PI / 4;
    const sx = Math.cos(a) * (w > d ? 0.9 : 0.85);
    const sz = Math.sin(a) * (d > w ? 0.9 : 0.85);
    return { nx: Math.max(-0.88, Math.min(0.88, sx)), nz: Math.max(-0.88, Math.min(0.88, sz)) };
  });
}

export function computeInteriorFurnitureSpots(
  shape: BuildingShapeType,
  style: 'office' | 'residential' | 'conference' | 'lobby'
): Array<{ nx: number; nz: number; label: string }> {
  const tag =
    style === 'residential'
      ? 'Lounge Set'
      : style === 'conference'
        ? 'Board Table'
        : style === 'lobby'
          ? 'Reception & Sofa'
          : 'Workstation';
  if (shape === 'l-shape') {
    return [
      { nx: -0.45, nz: -0.45, label: tag },
      { nx: 0.45, nz: -0.45, label: tag },
      { nx: -0.45, nz: 0.45, label: tag },
    ];
  }
  if (shape === 'u-shape') {
    return [
      { nx: -0.68, nz: 0.4, label: tag },
      { nx: 0.68, nz: 0.4, label: tag },
      { nx: 0.0, nz: -0.58, label: tag },
    ];
  }
  if (shape === 't-shape') {
    return [
      { nx: -0.55, nz: -0.6, label: tag },
      { nx: 0.55, nz: -0.6, label: tag },
      { nx: 0.0, nz: 0.48, label: tag },
    ];
  }
  if (shape === 'h-shape') {
    return [
      { nx: -0.65, nz: -0.45, label: tag },
      { nx: 0.65, nz: -0.45, label: tag },
      { nx: -0.65, nz: 0.45, label: tag },
      { nx: 0.65, nz: 0.45, label: tag },
    ];
  }
  if (shape === 'y-wing') {
    return [
      { nx: 0.45, nz: 0.0, label: tag },
      { nx: -0.22, nz: 0.39, label: tag },
      { nx: -0.22, nz: -0.39, label: tag },
    ];
  }
  if (shape === 'cylinder' || shape === 'hexagon') {
    return [
      { nx: 0.36, nz: 0.36, label: tag },
      { nx: -0.36, nz: 0.36, label: tag },
      { nx: 0.36, nz: -0.36, label: tag },
      { nx: -0.36, nz: -0.36, label: tag },
    ];
  }
  return [
    { nx: -0.45, nz: -0.38, label: tag },
    { nx: 0.45, nz: -0.38, label: tag },
    { nx: -0.45, nz: 0.38, label: tag },
    { nx: 0.45, nz: 0.38, label: tag },
  ];
}

export function computeShapeBeamSpecs(
  shape: BuildingShapeType,
  hw: number,
  hd: number
): Array<{ key: string; label: string; px: number; pz: number; dx: number; dz: number }> {
  if (shape === 'l-shape') {
    return [
      {
        key: 'n',
        label: 'North Wing Girder',
        px: -hw * 0.02,
        pz: -hd * 0.52,
        dx: hw * 1.72,
        dz: 0.34,
      },
      {
        key: 'w',
        label: 'West Wing Girder',
        px: -hw * 0.48,
        pz: hd * 0.04,
        dx: 0.34,
        dz: hd * 1.66,
      },
    ];
  }
  if (shape === 'u-shape') {
    return [
      { key: 'n', label: 'North Bridge Girder', px: 0, pz: -hd * 0.6, dx: hw * 1.76, dz: 0.34 },
      {
        key: 'w',
        label: 'West Wing Girder',
        px: -hw * 0.71,
        pz: hd * 0.06,
        dx: 0.34,
        dz: hd * 1.64,
      },
      {
        key: 'e',
        label: 'East Wing Girder',
        px: hw * 0.71,
        pz: hd * 0.06,
        dx: 0.34,
        dz: hd * 1.64,
      },
    ];
  }
  if (shape === 't-shape') {
    return [
      { key: 'n', label: 'Crossbar Girder', px: 0, pz: -hd * 0.6, dx: hw * 1.76, dz: 0.34 },
      { key: 'stem', label: 'Center Stem Girder', px: 0, pz: hd * 0.35, dx: 0.34, dz: hd * 1.04 },
    ];
  }
  if (shape === 'h-shape') {
    return [
      { key: 'bridge', label: 'Central Bridge Girder', px: 0, pz: 0, dx: hw * 1.56, dz: 0.34 },
      { key: 'w', label: 'West Wing Girder', px: -hw * 0.71, pz: 0, dx: 0.34, dz: hd * 1.74 },
      { key: 'e', label: 'East Wing Girder', px: hw * 0.71, pz: 0, dx: 0.34, dz: hd * 1.74 },
    ];
  }
  if (shape === 'y-wing') {
    const r = Math.min(hw, hd);
    return [
      { key: 'east-arm', label: 'East Radial Girder', px: r * 0.38, pz: 0, dx: r * 0.72, dz: 0.32 },
      { key: 'hub-tie', label: 'Central Hub Tie Beam', px: 0, pz: 0, dx: 0.32, dz: r * 0.42 },
    ];
  }
  if (shape === 'hexagon' || shape === 'cylinder') {
    return [
      { key: 'n', label: 'North Chord Girder', px: 0, pz: -hd * 0.46, dx: hw * 1.24, dz: 0.32 },
      { key: 's', label: 'South Chord Girder', px: 0, pz: hd * 0.46, dx: hw * 1.24, dz: 0.32 },
    ];
  }
  return [
    { key: 'n', label: 'Main Girder', px: 0, pz: -hd * 0.76, dx: hw * 1.65, dz: 0.32 },
    { key: 's', label: 'Cross Girder', px: 0, pz: hd * 0.76, dx: hw * 1.65, dz: 0.32 },
  ];
}

export function computeShapeCoreAnchor(
  shape: BuildingShapeType,
  hw: number,
  hd: number
): { px: number; pz: number } {
  if (shape === 'u-shape' || shape === 't-shape') {
    return { px: 0, pz: -hd * 0.56 };
  }
  if (shape === 'l-shape') {
    return { px: -hw * 0.45, pz: -hd * 0.45 };
  }
  return { px: 0, pz: 0 };
}

export function generateBuildPreviewElements(
  draft: BuildDraftConfig,
  projId: string
): ElementItem[] {
  const out: ElementItem[] = [];
  const ironColor = IRON_GRADES[draft.ironGrade].colorHex;
  let yCursor = 0;

  draft.floors.forEach((fl, idx) => {
    const h = draft.floorHeight;
    const scale = draft.shape === 'y-wing' ? Math.max(0.55, 1.0 - idx * 0.055) : 1.0;
    const sw = draft.width * scale;
    const sd = draft.depth * scale;
    const hw = sw * 0.44;
    const hd = sd * 0.44;

    if (fl.pillars) {
      const colSpots = computeShapeColumnCoords(draft.shape, sw, sd, draft.pillarsPerFloor);
      colSpots.forEach(({ nx, nz }, i) => {
        out.push({
          id: `preview-col-${fl.floorNumber}-${i}`,
          project_id: projId,
          level_id: `lvl-${fl.floorNumber}`,
          ifc_global_id: null,
          ifc_type: 'IfcColumn',
          category: 'Columns',
          name: `L${fl.floorNumber} Pillar ${i + 1}`,
          planned_x: nx * hw,
          planned_y: yCursor + h * 0.5,
          planned_z: nz * hd,
          dim_x: 0.48,
          dim_y: h,
          dim_z: 0.48,
          properties_json: { shape: draft.shape, color_hex: draft.paintPillarHex },
        });
      });
    }

    const anchor = computeShapeCoreAnchor(draft.shape, hw, hd);
    const beamSpecs = computeShapeBeamSpecs(draft.shape, hw, hd);

    if (fl.rebar) {
      const colSpots = computeShapeColumnCoords(draft.shape, sw, sd, draft.pillarsPerFloor);
      colSpots.forEach(({ nx, nz }, i) => {
        out.push({
          id: `preview-pillar-rebar-${fl.floorNumber}-${i}`,
          project_id: projId,
          level_id: `lvl-${fl.floorNumber}`,
          ifc_global_id: null,
          ifc_type: 'IfcReinforcingBar',
          category: 'Rebar',
          name: `L${fl.floorNumber} Pillar Steel Rods ${i + 1}`,
          planned_x: nx * hw,
          planned_y: yCursor + h * 0.5,
          planned_z: nz * hd,
          dim_x: 0.64,
          dim_y: h,
          dim_z: 0.64,
          properties_json: { shape: draft.shape, color_hex: ironColor },
        });
      });
      out.push({
        id: `preview-rebar-${fl.floorNumber}`,
        project_id: projId,
        level_id: `lvl-${fl.floorNumber}`,
        ifc_global_id: null,
        ifc_type: 'IfcReinforcingBar',
        category: 'Rebar',
        name: `L${fl.floorNumber} ${IRON_GRADES[draft.ironGrade].label}`,
        planned_x: anchor.px,
        planned_y: yCursor + h * 0.5,
        planned_z: anchor.pz,
        dim_x: Math.min(2.6, sw * 0.16),
        dim_y: h * 0.94,
        dim_z: Math.min(2.6, sd * 0.16),
        properties_json: { shape: draft.shape, color_hex: ironColor },
      });
    }

    if (fl.slab) {
      if (fl.floorNumber === 1) {
        out.push({
          id: `preview-plinth-slab-${fl.floorNumber}`,
          project_id: projId,
          level_id: `lvl-${fl.floorNumber}`,
          ifc_global_id: null,
          ifc_type: 'IfcSlab',
          category: 'Slabs',
          name: `L${fl.floorNumber} Base Plinth Slab`,
          planned_x: 0,
          planned_y: 0.14,
          planned_z: 0,
          dim_x: sw,
          dim_y: 0.28,
          dim_z: sd,
          properties_json: { shape: draft.shape, color_hex: draft.paintWallHex },
        });
      }
      out.push({
        id: `preview-slab-${fl.floorNumber}`,
        project_id: projId,
        level_id: `lvl-${fl.floorNumber}`,
        ifc_global_id: null,
        ifc_type: 'IfcSlab',
        category: 'Slabs',
        name: `L${fl.floorNumber} ${CEMENT_GRADES[draft.cementGrade].label} Slab`,
        planned_x: 0,
        planned_y: yCursor + h + 0.14,
        planned_z: 0,
        dim_x: sw,
        dim_y: 0.28,
        dim_z: sd,
        properties_json: { shape: draft.shape, color_hex: draft.paintWallHex },
      });
    }

    if (fl.beams) {
      beamSpecs.forEach((bm) => {
        out.push({
          id: `preview-beam-${bm.key}-${fl.floorNumber}`,
          project_id: projId,
          level_id: `lvl-${fl.floorNumber}`,
          ifc_global_id: null,
          ifc_type: 'IfcBeam',
          category: 'Beams',
          name: `L${fl.floorNumber} ${bm.label}`,
          planned_x: bm.px,
          planned_y: yCursor + h - 0.18,
          planned_z: bm.pz,
          dim_x: bm.dx,
          dim_y: 0.36,
          dim_z: bm.dz,
          properties_json: { shape: draft.shape, color_hex: ironColor },
        });
      });
    }

    if (fl.stairs) {
      out.push({
        id: `preview-stairs-${fl.floorNumber}`,
        project_id: projId,
        level_id: `lvl-${fl.floorNumber}`,
        ifc_global_id: null,
        ifc_type: 'IfcStairFlight',
        category: 'Stairs',
        name: `L${fl.floorNumber} Interior Steps`,
        planned_x: anchor.px,
        planned_y: yCursor + h * 0.5,
        planned_z: anchor.pz,
        dim_x: Math.min(2.6, sw * 0.22),
        dim_y: h * 0.94,
        dim_z: Math.min(1.4, sd * 0.18),
        properties_json: { shape: draft.shape },
      });
    }

    if (fl.facade) {
      out.push({
        id: `preview-facade-${fl.floorNumber}`,
        project_id: projId,
        level_id: `lvl-${fl.floorNumber}`,
        ifc_global_id: null,
        ifc_type: 'IfcWindow',
        category: 'Windows',
        name: `L${fl.floorNumber} All-Sides Glass Curtain`,
        planned_x: 0,
        planned_y: yCursor + h * 0.5,
        planned_z: 0,
        dim_x: sw * 0.96,
        dim_y: h * 0.92,
        dim_z: sd * 0.96,
        properties_json: { shape: draft.shape, curtain_wall: true },
      });
    }

    if (fl.furniture) {
      const spots = computeInteriorFurnitureSpots(draft.shape, draft.furnitureStyle);
      spots.forEach((sp, sIdx) => {
        out.push({
          id: `preview-furn-${fl.floorNumber}-${sIdx}`,
          project_id: projId,
          level_id: `lvl-${fl.floorNumber}`,
          ifc_global_id: null,
          ifc_type: 'IfcFurnishingElement',
          category: 'Furniture',
          name: `L${fl.floorNumber} ${sp.label} #${sIdx + 1}`,
          planned_x: sp.nx * hw,
          planned_y: yCursor + 0.55,
          planned_z: sp.nz * hd,
          dim_x: 1.6,
          dim_y: 0.9,
          dim_z: 1.15,
          properties_json: { shape: draft.shape, furniture_style: draft.furnitureStyle },
        });
      });
    }

    yCursor += h;
  });

  return out;
}

export function buildDraftToFloorsPayload(
  draft: BuildDraftConfig
): Array<BuildFloorSpec & { slabColorHex?: string }> {
  const ironColor = IRON_GRADES[draft.ironGrade].colorHex;
  return draft.floors.map((fl, idx) => {
    const sc = draft.shape === 'y-wing' ? Math.max(0.55, 1.0 - idx * 0.055) : 1.0;
    const sw = draft.width * sc;
    const sd = draft.depth * sc;
    const cols = fl.pillars
      ? computeShapeColumnCoords(draft.shape, sw, sd, draft.pillarsPerFloor).map((c, p) => ({
          id: `c-${fl.floorNumber}-${p}`,
          name: `L${fl.floorNumber} Pillar ${p + 1}`,
          type: 'Columns',
          x: Number(c.nx.toFixed(2)),
          z: Number(c.nz.toFixed(2)),
          color_hex: draft.paintPillarHex,
        }))
      : [];
    const furn = fl.furniture
      ? computeInteriorFurnitureSpots(draft.shape, draft.furnitureStyle).map((sp, sIdx) => ({
          id: `fn-${fl.floorNumber}-${sIdx}`,
          name: `L${fl.floorNumber} ${sp.label} #${sIdx + 1}`,
          type: 'Furniture',
          x: sp.nx,
          z: sp.nz,
        }))
      : [];

    const hw = sw * 0.5;
    const hd = sd * 0.5;
    const anchor = computeShapeCoreAnchor(draft.shape, hw, hd);
    const beamSpecs = computeShapeBeamSpecs(draft.shape, hw, hd);
    const normX = (wx: number) => Number((wx / Math.max(0.5, sw * 0.42)).toFixed(3));
    const normZ = (wz: number) => Number((wz / Math.max(0.5, sd * 0.42)).toFixed(3));

    return {
      id: `fl-${fl.floorNumber}`,
      floorNumber: fl.floorNumber,
      label: fl.label,
      height: draft.floorHeight,
      scale: Number(sc.toFixed(2)),
      stage: fl.slab ? 'cured' : 'shuttering',
      slabColorHex: draft.paintWallHex,
      elements: [
        ...cols,
        ...(fl.beams
          ? beamSpecs.map((bm) => ({
              id: `b-${bm.key}-${fl.floorNumber}`,
              name: `L${fl.floorNumber} ${bm.label}`,
              type: 'Beams',
              x: normX(bm.px),
              z: normZ(bm.pz),
              dx: Number(bm.dx.toFixed(3)),
              dz: Number(bm.dz.toFixed(3)),
              color_hex: ironColor,
            }))
          : []),
        ...(fl.rebar
          ? [
              ...computeShapeColumnCoords(draft.shape, sw, sd, draft.pillarsPerFloor).map(
                (c, p) => ({
                  id: `pr-${fl.floorNumber}-${p}`,
                  name: `L${fl.floorNumber} Pillar Steel Rods ${p + 1}`,
                  type: 'Rebar',
                  x: Number(c.nx.toFixed(2)),
                  z: Number(c.nz.toFixed(2)),
                  dx: 0.64,
                  dz: 0.64,
                  color_hex: ironColor,
                })
              ),
              {
                id: `r-${fl.floorNumber}`,
                name: `L${fl.floorNumber} ${IRON_GRADES[draft.ironGrade].label}`,
                type: 'Rebar',
                x: normX(anchor.px),
                z: normZ(anchor.pz),
                dx: Number(Math.min(2.6, sw * 0.16).toFixed(3)),
                dz: Number(Math.min(2.6, sd * 0.16).toFixed(3)),
                color_hex: ironColor,
              },
            ]
          : []),
        ...(fl.stairs
          ? [
              {
                id: `st-${fl.floorNumber}`,
                name: `L${fl.floorNumber} Interior Steps`,
                type: 'Stairs',
                x: normX(anchor.px),
                z: normZ(anchor.pz),
                dx: Number(Math.min(2.6, sw * 0.22).toFixed(3)),
                dz: Number(Math.min(1.4, sd * 0.18).toFixed(3)),
              },
            ]
          : []),
        ...(fl.facade
          ? [
              {
                id: `f-${fl.floorNumber}`,
                name: `L${fl.floorNumber} All-Sides Glass Curtain`,
                type: 'Windows',
                x: 0,
                z: 0,
                curtain_wall: true,
              },
            ]
          : []),
        ...furn,
      ],
    };
  });
}
