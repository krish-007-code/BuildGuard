import { useState } from 'react';
import {
  Calculator,
  Check,
  ChevronDown,
  CloudSun,
  Cpu,
  Maximize2,
  Mountain,
  Paintbrush,
  Plus,
  Redo2,
  Ruler,
  Trees,
  Undo2,
} from 'lucide-react';
import { api } from '../../api/client';
import type { ElementItem, LevelItem } from '../../api/types';
import { ModelHealthPanel } from '../ModelHealthPanel';
import type { BuildingMeasurementsSummary } from '../../viewer/buildingMeasurements';
import {
  CEMENT_GRADES,
  PAINT_PALETTES,
  type BuildingShapeType,
  type BuildLayerState,
} from '../../viewer/buildDraftUtils';
import type { BuildingCostAnalysis } from '../../viewer/materialCostEstimator';
import { ThreeViewportPane } from '../../viewer/ThreeViewportPane';

interface WorkstationBuildAiTabProps {
  projectId?: string;
  levels: LevelItem[];
  canEdit: boolean;
  buildName: string;
  buildShape: BuildingShapeType;
  buildWidth: number;
  buildDepth: number;
  buildFloorHeight: number;
  buildPillarsPerFloor: number;
  buildFoundation: 'raft' | 'piles' | 'footings';
  cementGrade: 'M25' | 'M40' | 'M60';
  ironGrade: 'Fe500D' | 'Fe550' | 'ISMB';
  paintWallHex: string;
  paintPillarHex: string;
  buildFloors: BuildLayerState[];
  totalHeightM: string;
  gfaM2: number;
  roughConcreteM3: number;
  roughSteelT: number;
  buildCostAnalysis: BuildingCostAnalysis;
  buildingMetrics: BuildingMeasurementsSummary;
  previewElements?: ElementItem[];
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  surroundings: { trees: boolean; land: boolean; sky: boolean };
  surroundingsOpen: boolean;
  showBuildingDimensions: boolean;
  showMeasurementsPanel: boolean;
  savePending: boolean;
  onSetBuildName: (name: string) => void;
  onSetBuildShape: (shape: BuildingShapeType) => void;
  onSetBuildWidth: (width: number) => void;
  onSetBuildDepth: (depth: number) => void;
  onSetBuildFloorHeight: (height: number) => void;
  onSetBuildPillarsPerFloor: (count: number) => void;
  onSetBuildFoundation: (foundation: 'raft' | 'piles' | 'footings') => void;
  onSetCementGrade: (grade: 'M25' | 'M40' | 'M60') => void;
  onSetIronGrade: (grade: 'Fe500D' | 'Fe550' | 'ISMB') => void;
  onSetPaintWallHex: (hex: string) => void;
  onSetPaintPillarHex: (hex: string) => void;
  onResetFloors: () => void;
  onAddFloor: () => void;
  onRemoveFloor: () => void;
  onToggleFloorLayer: (
    layer: 'pillars' | 'rebar' | 'slab' | 'beams' | 'stairs' | 'facade' | 'furniture'
  ) => void;
  onApplyAllLayers: (kind: 'facade' | 'furniture', enabled: boolean) => void;
  onToggleSurroundingsOpen: () => void;
  onToggleSurroundingsOption: (key: 'trees' | 'land' | 'sky') => void;
  onSaveAndPromote: () => void;
  onOpenFullscreen: () => void;
  onOpenCostModal: () => void;
  onSave3dSnapshot: () => void;
  onToggleDimensions: () => void;
}

export function WorkstationBuildAiTab({
  projectId,
  levels,
  canEdit,
  buildName,
  buildShape,
  buildWidth,
  buildDepth,
  buildFloorHeight,
  buildPillarsPerFloor,
  buildFoundation,
  cementGrade,
  ironGrade,
  paintWallHex,
  paintPillarHex,
  buildFloors,
  totalHeightM,
  gfaM2,
  roughConcreteM3,
  roughSteelT,
  buildCostAnalysis,
  buildingMetrics,
  previewElements = [],
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  surroundings,
  surroundingsOpen,
  showBuildingDimensions,
  showMeasurementsPanel,
  savePending,
  onSetBuildName,
  onSetBuildShape,
  onSetBuildWidth,
  onSetBuildDepth,
  onSetBuildFloorHeight,
  onSetBuildPillarsPerFloor,
  onSetBuildFoundation,
  onSetCementGrade,
  onSetIronGrade,
  onSetPaintWallHex,
  onSetPaintPillarHex,
  onResetFloors,
  onAddFloor,
  onRemoveFloor,
  onToggleFloorLayer,
  onApplyAllLayers,
  onToggleSurroundingsOpen,
  onToggleSurroundingsOption,
  onSaveAndPromote,
  onOpenFullscreen,
  onOpenCostModal,
  onSave3dSnapshot,
  onToggleDimensions,
}: WorkstationBuildAiTabProps) {
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiStreaming, setAiStreaming] = useState(false);

  async function handleBuildAiQuestion() {
    const q = aiPrompt.trim();
    if (!q || !projectId || aiStreaming) return;
    setAiStreaming(true);
    setAiAnswer('');
    try {
      await api.streamAiChat({ project_id: projectId, question: q }, (delta) =>
        setAiAnswer((prev) => (prev ?? '') + delta)
      );
      setAiPrompt('');
    } catch (err) {
      setAiAnswer(err instanceof Error ? err.message : 'Unable to ask Build AI right now.');
    } finally {
      setAiStreaming(false);
    }
  }
  const activeTopFloor = buildFloors[buildFloors.length - 1];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100vh-112px)] lg:min-h-[580px] gap-4 cad-panel-enter items-stretch">
      <div className="lg:col-span-5 stitch-card overflow-hidden flex flex-col lg:h-full min-w-0">
        {/* Band 1: Pinned Header */}
        <div className="shrink-0 p-3 border-b border-[var(--border-thin)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="type-section-heading text-[var(--text-main)] truncate">
              Build AI — Easy floor builder
            </h1>
            <p className="type-secondary text-[var(--text-muted)]">
              Adjust specs on the left and inspect 3D live.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onUndo && (
              <button
                type="button"
                aria-label="Undo Build AI edit"
                disabled={!canUndo}
                onClick={onUndo}
                title={canUndo ? 'Undo last Build AI edit' : 'Nothing to undo'}
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-[8px] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Undo2 className="w-4 h-4" />
              </button>
            )}
            {onRedo && (
              <button
                type="button"
                aria-label="Redo Build AI edit"
                disabled={!canRedo}
                onClick={onRedo}
                title={canRedo ? 'Redo Build AI edit' : 'Nothing to redo'}
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-[8px] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onResetFloors}
              className="min-h-[40px] px-3 rounded-[8px] bg-transparent hover:bg-rose-50 dark:hover:bg-rose-950/60 border border-[var(--border-thin)] hover:border-rose-700/40 text-rose-800 dark:text-rose-300 type-secondary font-bold cad-transition shrink-0 cursor-pointer"
            >
              Reset 1F
            </button>
          </div>
        </div>

        {/* Scrollable Middle Workbench Controls */}
        <div
          tabIndex={0}
          role="region"
          aria-label="Building specification controls"
          className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-thin)]"
        >
          {/* Band 2: Structural & Material Specs */}
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-bold text-[var(--text-main)]">Specifications</span>
              <span className="type-secondary cad-tabular text-[var(--text-muted)] font-bold">
                {cementGrade} · {ironGrade}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="build-scheme-name"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Scheme name
                </label>
                <input
                  id="build-scheme-name"
                  value={buildName}
                  onChange={(e) => onSetBuildName(e.target.value)}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-3 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                />
              </div>

              <div>
                <label
                  htmlFor="build-shape-select"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Building shape
                </label>
                <select
                  id="build-shape-select"
                  aria-label="Building Shape"
                  value={buildShape}
                  onChange={(e) => onSetBuildShape(e.target.value as BuildingShapeType)}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-3 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                >
                  <option value="rectangle">Rectangular Frame</option>
                  <option value="l-shape">L-Shape Wing</option>
                  <option value="u-shape">U-Shape Courtyard</option>
                  <option value="t-shape">T-Shape Tower</option>
                  <option value="h-shape">H-Shape Twin Wing</option>
                  <option value="hexagon">Hexagonal Prism</option>
                  <option value="y-wing">Y-Wing Stepped Tower</option>
                  <option value="cylinder">Cylindrical Tower</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label
                  htmlFor="build-foundation-select"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Foundation
                </label>
                <select
                  id="build-foundation-select"
                  aria-label="Foundation"
                  value={buildFoundation}
                  onChange={(e) =>
                    onSetBuildFoundation(e.target.value as 'raft' | 'piles' | 'footings')
                  }
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                >
                  <option value="raft">Raft / Mat</option>
                  <option value="piles">Deep Piles</option>
                  <option value="footings">Isolated Footings</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="build-cement-select"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Cement mix
                </label>
                <select
                  id="build-cement-select"
                  aria-label="Cement Mix"
                  value={cementGrade}
                  onChange={(e) => {
                    const g = e.target.value as 'M25' | 'M40' | 'M60';
                    onSetCementGrade(g);
                    onSetPaintWallHex(CEMENT_GRADES[g].colorHex);
                  }}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                >
                  <option value="M25">M25 Grey Cement</option>
                  <option value="M40">M40 Precast Concrete</option>
                  <option value="M60">M60 High-Strength White</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="build-iron-select"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Iron / Steel grade
                </label>
                <select
                  id="build-iron-select"
                  aria-label="Iron Grade"
                  value={ironGrade}
                  onChange={(e) => onSetIronGrade(e.target.value as 'Fe500D' | 'Fe550' | 'ISMB')}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                >
                  <option value="Fe500D">Fe-500D TMT Iron</option>
                  <option value="Fe550">Fe-550 High-Tensile</option>
                  <option value="ISMB">ISMB Structural Steel</option>
                </select>
              </div>
            </div>
          </div>

          {/* Band 3: Parametric Dimensional Sliders */}
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-bold text-[var(--text-main)]">Dimensions</span>
              <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                {buildWidth} × {buildDepth} × {totalHeightM} m
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="build-width-range"
                    className="type-secondary text-[var(--text-muted)]"
                  >
                    Width
                  </label>
                  <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                    {buildWidth} m
                  </span>
                </div>
                <input
                  id="build-width-range"
                  type="range"
                  min={8}
                  max={28}
                  step={1}
                  value={buildWidth}
                  onChange={(e) => onSetBuildWidth(Number(e.target.value))}
                  className="cad-slider"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="build-depth-range"
                    className="type-secondary text-[var(--text-muted)]"
                  >
                    Depth
                  </label>
                  <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                    {buildDepth} m
                  </span>
                </div>
                <input
                  id="build-depth-range"
                  type="range"
                  min={8}
                  max={28}
                  step={1}
                  value={buildDepth}
                  onChange={(e) => onSetBuildDepth(Number(e.target.value))}
                  className="cad-slider"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="build-height-range"
                    className="type-secondary text-[var(--text-muted)]"
                  >
                    Floor height
                  </label>
                  <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                    {buildFloorHeight.toFixed(1)} m
                  </span>
                </div>
                <input
                  id="build-height-range"
                  type="range"
                  min={2.8}
                  max={5.0}
                  step={0.1}
                  value={buildFloorHeight}
                  onChange={(e) => onSetBuildFloorHeight(Number(e.target.value))}
                  className="cad-slider"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="build-pillars-range"
                    className="type-secondary text-[var(--text-muted)]"
                  >
                    Pillars / floor
                  </label>
                  <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                    {buildPillarsPerFloor}
                  </span>
                </div>
                <input
                  id="build-pillars-range"
                  type="range"
                  min={4}
                  max={12}
                  step={2}
                  value={buildPillarsPerFloor}
                  onChange={(e) => onSetBuildPillarsPerFloor(Number(e.target.value))}
                  className="cad-slider"
                />
              </div>
            </div>
          </div>

          {/* Band 4: Active Floor Workbench, Element Toggles & Paint Finishes */}
          <div className="p-3 space-y-2 bg-[var(--bg-surface)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-[8px] bg-[var(--accent-bg)] shrink-0" />
                <span className="type-secondary text-[var(--text-muted)]">Top floor:</span>
                <span className="type-secondary font-bold text-[var(--text-main)] truncate">
                  {activeTopFloor?.label}
                </span>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onAddFloor}
                  className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-secondary flex items-center gap-1 cad-transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Add floor
                </button>
                <button
                  type="button"
                  onClick={onRemoveFloor}
                  className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold cad-transition cursor-pointer"
                >
                  - Floor
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(
                [
                  ['pillars', `Pillars (${buildPillarsPerFloor})`],
                  ['rebar', 'Steel rods (pillars)'],
                  ['slab', 'Cement slab'],
                  ['beams', 'Steel beams'],
                  ['stairs', 'Interior steps'],
                  ['facade', 'All-sides glass'],
                  ['furniture', 'Interior furniture'],
                ] as const
              ).map(([key, label]) => {
                const on = Boolean(activeTopFloor?.[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onToggleFloorLayer(key)}
                    className={`min-h-[40px] px-3 py-1 rounded-[8px] type-secondary font-bold border flex items-center gap-2 text-left cad-transition cursor-pointer ${
                      on
                        ? 'bg-[var(--accent-soft)] text-[var(--text-main)] border-[var(--accent-border)]'
                        : 'bg-[var(--bg-panel)] text-[var(--text-muted)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-[8px] shrink-0 border flex items-center justify-center cad-transition ${
                        on
                          ? 'bg-[var(--accent-bg)] border-[var(--accent-border)] text-[var(--accent-fg)]'
                          : 'bg-transparent border-[var(--border-strong)] text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[var(--border-thin)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-body font-bold text-[var(--text-main)] flex items-center gap-2">
                  <Paintbrush className="w-4 h-4 text-[var(--accent)]" /> Paint building
                </span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 type-secondary text-[var(--text-muted)] cursor-pointer">
                    <span>Slab</span>
                    <input
                      type="color"
                      aria-label="Paint Slab Color"
                      value={paintWallHex}
                      onChange={(e) => onSetPaintWallHex(e.target.value)}
                      className="w-8 h-6 bg-transparent border border-[var(--border-strong)] rounded-[8px] cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-2 type-secondary text-[var(--text-muted)] cursor-pointer">
                    <span>Pillar</span>
                    <input
                      type="color"
                      aria-label="Paint Pillar Color"
                      value={paintPillarHex}
                      onChange={(e) => onSetPaintPillarHex(e.target.value)}
                      className="w-8 h-6 bg-transparent border border-[var(--border-strong)] rounded-[8px] cursor-pointer"
                    />
                  </label>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PAINT_PALETTES.map((pal) => {
                  const activePal = paintWallHex.toLowerCase() === pal.wall.toLowerCase();
                  return (
                    <button
                      key={pal.name}
                      type="button"
                      onClick={() => {
                        onSetPaintWallHex(pal.wall);
                        onSetPaintPillarHex(pal.pillar);
                      }}
                      className={`min-h-[40px] px-2 py-1 rounded-[8px] border type-secondary flex items-center gap-2 text-left cad-transition cursor-pointer ${
                        activePal
                          ? 'bg-[var(--bg-panel)] border-[var(--border-strong)] text-[var(--text-main)] font-bold'
                          : 'bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border-[var(--border-thin)] text-[var(--text-muted)]'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-[8px] border border-[var(--border-strong)] shrink-0 overflow-hidden flex flex-col">
                        <span className="flex-1 w-full" style={{ backgroundColor: pal.wall }} />
                        <span className="h-1 w-full" style={{ backgroundColor: pal.pillar }} />
                      </span>
                      <span className="truncate">{pal.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-thin)] space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onApplyAllLayers('facade', !buildFloors.every((f) => f.facade))}
                  className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)] cad-transition cursor-pointer"
                >
                  {buildFloors.every((f) => f.facade) ? 'Remove all glass' : 'Glass all sides'}
                </button>

                <button
                  type="button"
                  aria-label="Surroundings Options"
                  aria-expanded={surroundingsOpen}
                  onClick={onToggleSurroundingsOpen}
                  className={`w-full min-h-[40px] px-3 rounded-[8px] border type-secondary font-bold flex items-center justify-between gap-2 cad-transition cursor-pointer ${
                    surroundings.trees || surroundings.land || surroundings.sky || surroundingsOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                      : 'bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] border-[var(--border-thin)]'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Trees className="w-4 h-4 shrink-0" />
                    <span>
                      Surroundings
                      {(() => {
                        const n = [surroundings.trees, surroundings.land, surroundings.sky].filter(
                          Boolean
                        ).length;
                        return n > 0 ? ` (${n})` : '';
                      })()}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 transition-transform ${
                      surroundingsOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {surroundingsOpen && (
                <div className="grid grid-cols-3 gap-2 p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-strong)] cad-panel-enter">
                  {(
                    [
                      {
                        key: 'trees',
                        label: 'Trees',
                        icon: <Trees className="w-4 h-4 shrink-0" />,
                      },
                      {
                        key: 'land',
                        label: 'Land',
                        icon: <Mountain className="w-4 h-4 shrink-0" />,
                      },
                      { key: 'sky', label: 'Sky', icon: <CloudSun className="w-4 h-4 shrink-0" /> },
                    ] as const
                  ).map((opt) => {
                    const activeOpt = surroundings[opt.key];
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={activeOpt}
                        onClick={() => onToggleSurroundingsOption(opt.key)}
                        className={`min-h-[40px] px-2 py-1 rounded-[8px] border flex items-center justify-center gap-1 type-secondary cad-transition cursor-pointer ${
                          activeOpt
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)] font-bold'
                            : 'bg-[var(--bg-app)] text-[var(--text-main)] border-[var(--border-thin)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {opt.icon}
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Band 5: Pinned Bottom Telemetry & CTAs */}
        <div className="shrink-0 p-3 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-thin)] text-left sm:text-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-2">
            <div className="px-2 py-1">
              <div className="type-secondary text-[var(--text-muted)]">Height</div>
              <div className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                {previewElements.length > 0 ? `${buildFloors.length}F · ${totalHeightM}m` : '—'}
              </div>
            </div>
            <div className="px-2 py-1">
              <div className="type-secondary text-[var(--text-muted)]">Concrete</div>
              <div className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                {roughConcreteM3} m³
              </div>
            </div>
            <div className="px-2 py-1">
              <div className="type-secondary text-[var(--text-muted)]">Steel est.</div>
              <div className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                {roughSteelT} t
              </div>
            </div>
            <div className="px-2 py-1">
              <div className="type-secondary text-[var(--text-muted)]">Cost est.</div>
              <div className="type-secondary font-bold cad-tabular text-[var(--text-main)] truncate">
                {buildCostAnalysis.totalCostCompact}
              </div>
            </div>
          </div>

          {previewElements.length > 0 && (
            <ModelHealthPanel elements={previewElements} levels={levels} compact />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!canEdit || savePending}
              onClick={onSaveAndPromote}
              title={
                !canEdit
                  ? 'Sign in as Engineer/Admin or clone starter project to save building edits'
                  : savePending
                    ? 'Saving building model to database...'
                    : 'Save parametric BIM model and open 3D view'
              }
              className="min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body px-3 py-1 rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
            >
              {savePending ? 'Saving and opening 3D...' : 'Build & Open 3D View'}
            </button>
            <button
              type="button"
              onClick={onOpenFullscreen}
              className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body px-3 py-1 rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" /> View fullscreen
            </button>
            <button
              type="button"
              onClick={onOpenCostModal}
              className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-secondary px-3 py-1 rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer"
            >
              <Calculator className="w-4 h-4" /> Analyze materials &amp; cost
            </button>
            <button
              type="button"
              onClick={onSave3dSnapshot}
              className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-secondary px-3 py-1 rounded-[8px] cad-transition cursor-pointer"
            >
              Download 3D PNG
            </button>
          </div>
        </div>
      </div>

      {/* Right Column: Live 3D Building Preview */}
      <div className="lg:col-span-7 bg-transparent border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-col gap-3 lg:h-full min-w-0">
        <div className="shrink-0 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="type-section-heading text-[var(--text-main)] truncate">
              Live 3D preview: {buildName}
            </span>
            <span className="px-3 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular type-secondary text-[var(--text-main)]">
              {previewElements.length > 0
                ? `${buildingMetrics.widthM} m × ${buildingMetrics.depthM} m × ${buildingMetrics.heightM} m (${gfaM2} m²)`
                : 'Empty plot — tick options on left'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDimensions}
              className={`min-h-[40px] px-3 py-2 rounded-[8px] border type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer ${
                showBuildingDimensions || showMeasurementsPanel
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                  : 'bg-[var(--bg-panel)] text-[var(--text-main)] border-[var(--border-thin)]'
              }`}
            >
              <Ruler className="w-4 h-4" /> Pillar distances
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-[380px] lg:min-h-0 rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
          <ThreeViewportPane
            paneId="simple-build-3d"
            mode="3d"
            styleOverride="Realistic"
            levels={levels}
          />
        </div>
        {showMeasurementsPanel && (
          <div
            tabIndex={0}
            role="region"
            aria-label="Pillar-to-pillar distances"
            className="shrink-0 max-h-40 overflow-y-auto cad-panel-enter bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="type-body text-[var(--text-main)] font-bold flex items-center gap-2">
                <Ruler className="w-4 h-4" /> Pillar-to-pillar distances
              </span>
              <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                {buildingMetrics.widthM > 0
                  ? `Width: ${buildingMetrics.widthM}m · Depth: ${buildingMetrics.depthM}m · Height: ${buildingMetrics.heightM}m · Bay: ${buildingMetrics.minPillarSpacingM ?? '—'}–${buildingMetrics.maxPillarSpacingM ?? '—'} m`
                  : 'Width: — · Depth: — · Height: — · Bay: —'}
              </span>
            </div>
            {buildingMetrics.pillarPairs.length === 0 ? (
              <div className="type-secondary text-[var(--text-muted)] py-1">
                Tick Pillars to compute pillar-to-pillar distances.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {buildingMetrics.pillarPairs.map((pair, idx) => (
                  <div
                    key={idx}
                    className="p-2 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px]"
                  >
                    <div className="type-secondary text-[var(--text-muted)] truncate">
                      {pair.fromName} → {pair.toName}
                    </div>
                    <div className="type-secondary cad-tabular font-bold text-[var(--text-main)]">
                      {pair.distanceM} m ({pair.distanceMm} mm)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {projectId && (
          <div className="shrink-0 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 space-y-2">
            <div className="flex items-center gap-2 type-secondary font-bold text-[var(--text-main)]">
              <Cpu className="w-4 h-4 text-[var(--accent)]" />
              <span>Build AI Structural Assistant</span>
            </div>
            <div className="flex gap-2">
              <input
                aria-label="Ask Build AI about floors or cost"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && aiPrompt.trim() && !aiStreaming) {
                    void handleBuildAiQuestion();
                  }
                }}
                placeholder="Ask about slab concrete, spans, or footing sizing..."
                className="flex-1 min-h-[36px] px-2.5 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)] type-secondary"
              />
              <button
                type="button"
                disabled={aiStreaming || !aiPrompt.trim()}
                onClick={() => void handleBuildAiQuestion()}
                className="min-h-[36px] px-3 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] type-secondary font-bold cursor-pointer disabled:opacity-50"
              >
                {aiStreaming ? 'Thinking...' : 'Ask AI'}
              </button>
            </div>
            {aiAnswer !== null && (
              <div className="p-2 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-thin)] type-secondary whitespace-pre-wrap text-[var(--text-main)] max-h-28 overflow-y-auto">
                {aiAnswer || 'Streaming response...'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
