import { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Eye,
  EyeOff,
  Focus,
  Grid3x3,
  Layers,
  RotateCcw,
  RotateCw,
  Sun,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LevelItem } from '../api/types';
import {
  useWorkstationStore,
  type BackgroundMode,
  type DetailLevel,
  type ElevationDir,
  type VisualStyle,
} from '../stores/useWorkstationStore';
import {
  applyPanePreset,
  clearPaneMeasurement,
  registerViewportPane,
  zoomPane,
} from './SharedCanvasHost';
import { ViewCube } from './ViewCube';

const VISUAL_STYLES: VisualStyle[] = [
  'Wireframe',
  'Hidden Line',
  'Shaded',
  'Consistent Colours',
  'Realistic',
  'Deviation Heatmap',
  'Point Cloud',
  'Overlay',
];

const CATEGORIES = [
  'Columns',
  'Beams',
  'Slabs',
  'Walls',
  'Doors',
  'Windows',
  'Stairs',
  'MEP Sleeves',
  'Rebar',
];

interface ThreeViewportPaneProps {
  paneId: string;
  mode: '3d' | 'plan' | 'section' | 'elevation' | 'bim-only' | 'scan-only';
  styleOverride?: VisualStyle;
  titleBadge?: string;
  levels: LevelItem[];
  minimal?: boolean;
}

export function ThreeViewportPane({
  paneId,
  mode,
  styleOverride,
  titleBadge,
  levels,
  minimal = false,
}: ThreeViewportPaneProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [cubeYaw, setCubeYaw] = useState(0.72);
  const [cubePitch, setCubePitch] = useState(0.52);
  const [measureText, setMeasureText] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
    crossing: boolean;
  } | null>(null);

  const {
    viewScale,
    setViewScale,
    detailLevel,
    setDetailLevel,
    visualStyle,
    setVisualStyle,
    projection,
    toggleProjection,
    backgroundMode,
    setBackgroundMode,
    sunEnabled,
    toggleSun,
    shadowsEnabled,
    toggleShadows,
    sunDate,
    sunTimeMinutes,
    sunLatitude,
    sunLongitude,
    setSunParams,
    sunPopoverOpen,
    setSunPopoverOpen,
    visibilityPopoverOpen,
    setVisibilityPopoverOpen,
    sectionBoxEnabled,
    sectionBox,
    setSectionBox,
    showGridAndLevels,
    toggleGridAndLevels,
    activePlanFloor,
    setActivePlanFloor,
    planRotationDeg,
    setPlanRotationDeg,
    activeElevationDir,
    setActiveElevationDir,
    selectedElementIds,
    hiddenElementIds,
    isolatedElementIds,
    hiddenCategories,
    categoryOpacity,
    toggleCategoryHidden,
    setCategoryOpacity,
    hideSelected,
    isolateSelected,
    revealAllHidden,
    activeTool,
    setActiveTool,
  } = useWorkstationStore();

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    return registerViewportPane({
      paneId,
      element: el,
      mode,
      styleOverride,
      onCameraOrientation: (yaw, pitch) => {
        setCubeYaw(yaw);
        setCubePitch(pitch);
      },
      onMeasureReadout: (txt) => setMeasureText(txt),
      onMarqueeRect: (r) => setMarquee(r),
    });
  }, [paneId, mode, styleOverride]);

  const sunHrs = String(Math.floor(sunTimeMinutes / 60)).padStart(2, '0');
  const sunMins = String(sunTimeMinutes % 60).padStart(2, '0');

  return (
    <div className="h-full w-full flex flex-col relative">
      {/* Interactive 3D Viewport Surface (transparent over SharedCanvasHost) */}
      <div
        ref={surfaceRef}
        role="region"
        aria-label={`Interactive 3D structural viewport (${mode}${styleOverride ? `, ${styleOverride}` : ''})`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === '1') applyPanePreset(paneId, 'Iso');
          else if (e.key === '2') applyPanePreset(paneId, 'Top');
          else if (e.key === '3') applyPanePreset(paneId, 'Left');
          else if (e.key === '4') applyPanePreset(paneId, 'Front');
        }}
        className="flex-1 relative min-h-0 overflow-hidden cursor-grab active:cursor-grabbing bg-transparent"
      >
        <span className="sr-only">
          3D BIM and LiDAR structural viewport ({mode}, {levels.length} floor levels). Press 1 for
          Isometric, 2 for Top, 3 for Left, or 4 for Front camera view.
        </span>
        {titleBadge && (
          <div className="absolute top-2 left-2 z-20 px-3 py-1 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold">
            {titleBadge}
          </div>
        )}

        {/* Plan / Elevation Quick Switcher + 2D Rotation / Zoom / North Arrow */}
        {mode === 'plan' && (
          <>
            <div className="absolute top-2 left-2 z-20 flex flex-wrap items-center gap-1.5 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] px-2.5 py-1.5 type-secondary">
              <Layers className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              <select
                aria-label="Floor Plan Level"
                value={activePlanFloor}
                onChange={(e) => setActivePlanFloor(Number(e.target.value))}
                className="min-h-[34px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[6px] px-2 type-secondary"
              >
                {(levels.length > 0 ? levels : [{ floor_number: 1, name: 'Level 1' }]).map((l) => (
                  <option key={l.floor_number} value={l.floor_number}>
                    {l.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Rotate floor plan left 90 degrees"
                title="Rotate left 90°"
                onClick={() => setPlanRotationDeg(planRotationDeg - 90)}
                className="min-h-[34px] px-2 rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center gap-1 font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>-90°</span>
              </button>
              <button
                type="button"
                aria-label="Rotate floor plan right 90 degrees"
                title="Rotate right 90°"
                onClick={() => setPlanRotationDeg(planRotationDeg + 90)}
                className="min-h-[34px] px-2 rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center gap-1 font-bold cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>+90°</span>
              </button>
              <label className="flex items-center gap-1.5 px-1">
                <span className="sr-only">Floor plan free rotation</span>
                <input
                  aria-label="Floor plan rotation angle"
                  type="range"
                  min={0}
                  max={360}
                  step={1}
                  value={Math.round(planRotationDeg)}
                  onChange={(e) => setPlanRotationDeg(Number(e.target.value))}
                  className="w-20"
                />
                <span
                  data-testid="plan-rotation-readout"
                  className="cad-tabular font-bold w-10 text-right"
                >
                  {Math.round(planRotationDeg)}°
                </span>
              </label>
              <button
                type="button"
                aria-label="Zoom in floor plan"
                title="Zoom in"
                onClick={() => zoomPane(paneId, 0.8)}
                className="min-h-[34px] min-w-[34px] rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center justify-center cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Zoom out floor plan"
                title="Zoom out"
                onClick={() => zoomPane(paneId, 1.25)}
                className="min-h-[34px] min-w-[34px] rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center justify-center cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset floor plan view"
                onClick={() => {
                  setPlanRotationDeg(0);
                  applyPanePreset(paneId, 'Top');
                }}
                className="min-h-[34px] px-2 rounded-[6px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] font-bold cursor-pointer"
              >
                Reset
              </button>
            </div>

            {/* Rotating North Arrow with upright "N" text label */}
            <div
              role="img"
              aria-label={`North direction indicator rotated ${Math.round(planRotationDeg)} degrees`}
              className="pointer-events-none absolute top-2 right-2 z-20 flex flex-col items-center justify-center px-2.5 py-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] type-secondary"
            >
              <span className="font-bold text-[var(--accent)] leading-none mb-1">N</span>
              <Compass
                className="w-5 h-5 text-[var(--text-main)] transition-transform duration-150"
                style={{ transform: `rotate(${planRotationDeg}deg)` }}
                aria-hidden="true"
              />
              <span className="cad-tabular text-[10px] text-[var(--text-muted)] mt-0.5">
                {Math.round(planRotationDeg)}°
              </span>
            </div>
          </>
        )}

        {mode === 'elevation' && (
          <div className="absolute top-2 left-2 z-20 flex flex-wrap items-center gap-1 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] p-1 type-secondary">
            {(['North', 'South', 'East', 'West'] as ElevationDir[]).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setActiveElevationDir(dir)}
                className={`min-h-[40px] px-3 py-1 rounded-[8px] cad-transition cursor-pointer ${
                  activeElevationDir === dir
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]'
                }`}
              >
                {dir}
              </button>
            ))}
          </div>
        )}

        {/* ViewCube */}
        {!minimal && (mode === '3d' || mode === 'bim-only' || mode === 'scan-only') && (
          <ViewCube
            yawRad={cubeYaw}
            pitchRad={cubePitch}
            onSelectPreset={(preset) => applyPanePreset(paneId, preset)}
          />
        )}

        {/* Measurement Readout Pill */}
        {!minimal && (activeTool !== 'select' || measureText) && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-2 bg-[var(--bg-panel)] border border-[var(--accent-border)] rounded-[8px] type-secondary cad-tabular">
            <span>
              {measureText ?? `${activeTool} active — click geometry (vertex, edge, face)`}
            </span>
            <button
              type="button"
              onClick={() => {
                clearPaneMeasurement(paneId);
                setActiveTool('select');
              }}
              className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center hover:text-rose-700 cad-transition cursor-pointer"
              title="Exit measurement"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Section Box Face Control Popover */}
        {sectionBoxEnabled && (
          <div className="cad-panel-enter absolute bottom-2 left-2 z-20 w-72 bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-[12px] p-3 type-secondary space-y-2">
            <div className="font-bold flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <span className="type-secondary font-bold text-[var(--text-main)]">
                Section box faces (m)
              </span>
              <span className="type-secondary text-[var(--accent)]">Drag 3D / Sliders</span>
            </div>
            {(
              [
                ['maxX', 'Max X', -25, 25],
                ['minX', 'Min X', -25, 25],
                ['maxY', 'Top Y', 0, 60],
                ['minY', 'Bot Y', -2, 30],
                ['maxZ', 'Max Z', -25, 25],
                ['minZ', 'Min Z', -25, 25],
              ] as const
            ).map(([k, lbl, lo, hi]) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-14 text-[var(--text-muted)] type-secondary">{lbl}</span>
                <input
                  type="range"
                  min={lo}
                  max={hi}
                  step={0.5}
                  value={sectionBox[k]}
                  onChange={(e) => setSectionBox({ ...sectionBox, [k]: Number(e.target.value) })}
                  className="flex-1 cad-slider"
                />
                <span className="w-12 text-right cad-tabular type-secondary">
                  {sectionBox[k].toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Sun Control Popover */}
        {!minimal && sunPopoverOpen && (
          <div className="cad-panel-enter absolute bottom-2 right-2 z-30 w-72 bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-[12px] p-3 type-secondary space-y-2">
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <span className="type-secondary font-bold text-[var(--text-main)]">
                Sun &amp; location
              </span>
              <button
                type="button"
                onClick={() => setSunPopoverOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] cad-transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">Date</label>
              <input
                type="date"
                value={sunDate}
                onChange={(e) => setSunParams({ sunDate: e.target.value })}
                className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-3 py-1 type-secondary"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span className="type-secondary text-[var(--text-muted)]">Local time</span>
                <span className="font-bold cad-tabular">
                  {sunHrs}:{sunMins}
                </span>
              </div>
              <input
                type="range"
                min={300}
                max={1200}
                step={15}
                value={sunTimeMinutes}
                onChange={(e) => setSunParams({ sunTimeMinutes: Number(e.target.value) })}
                className="w-full cad-slider"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Lat (°)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={sunLatitude}
                  onChange={(e) => setSunParams({ sunLatitude: Number(e.target.value) })}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 py-1 type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Lon (°)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={sunLongitude}
                  onChange={(e) => setSunParams({ sunLongitude: Number(e.target.value) })}
                  className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 py-1 type-secondary"
                />
              </div>
            </div>
          </div>
        )}

        {/* Category Visibility & Transparency Overrides Popover */}
        {visibilityPopoverOpen && (
          <div className="cad-panel-enter absolute bottom-2 right-2 z-30 w-72 bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-[12px] p-3 type-secondary space-y-2 max-h-72 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <span className="type-secondary font-bold text-[var(--text-main)]">
                Categories &amp; transparency
              </span>
              <button
                type="button"
                onClick={() => setVisibilityPopoverOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] cad-transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {CATEGORIES.map((cat) => {
              const hidden = hiddenCategories.includes(cat);
              const op = categoryOpacity[cat] ?? 1.0;
              return (
                <div key={cat} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!hidden}
                    onChange={() => toggleCategoryHidden(cat)}
                    className="accent-[var(--accent-bg)]"
                  />
                  <span className="w-24 truncate">{cat}</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.1}
                    value={op}
                    onChange={(e) => setCategoryOpacity(cat, Number(e.target.value))}
                    className="flex-1 cad-slider"
                  />
                  <span className="w-10 text-right cad-tabular">{Math.round(op * 100)}%</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Window / Crossing Marquee Box */}
        {marquee && (
          <div
            style={{
              left: marquee.x,
              top: marquee.y,
              width: marquee.w,
              height: marquee.h,
            }}
            className={`pointer-events-none absolute z-30 ${
              marquee.crossing
                ? 'border border-dashed border-amber-700 bg-amber-500/10'
                : 'border border-solid border-amber-700 bg-amber-500/10'
            }`}
          />
        )}
      </div>

      {/* Bottom View Control Bar */}
      {!minimal && (
        <div className="p-2 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2 type-secondary shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="View Scale"
              value={viewScale}
              onChange={(e) => setViewScale(e.target.value)}
              className="min-h-[40px] px-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] cad-tabular type-secondary focus:outline-none focus:border-[var(--accent-border)]"
            >
              {['1:50', '1:100', '1:200', '1:500'].map((sc) => (
                <option key={sc} value={sc}>
                  {sc}
                </option>
              ))}
            </select>

            <select
              aria-label="Detail Level"
              value={detailLevel}
              onChange={(e) => setDetailLevel(e.target.value as DetailLevel)}
              className="min-h-[40px] px-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
            >
              {['Coarse', 'Medium', 'Fine'].map((dl) => (
                <option key={dl} value={dl}>
                  {dl}
                </option>
              ))}
            </select>

            <select
              aria-label="Visual Style"
              value={styleOverride ?? visualStyle}
              disabled={Boolean(styleOverride)}
              onChange={(e) => setVisualStyle(e.target.value as VisualStyle)}
              className="min-h-[40px] px-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary disabled:opacity-60 focus:outline-none focus:border-[var(--accent-border)]"
            >
              {VISUAL_STYLES.map((vs) => (
                <option key={vs} value={vs}>
                  {vs}
                </option>
              ))}
            </select>

            <select
              aria-label="Background Mode"
              value={backgroundMode}
              onChange={(e) => setBackgroundMode(e.target.value as BackgroundMode)}
              className="min-h-[40px] px-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
            >
              <option value="plain">Plain</option>
              <option value="gradient">Tinted</option>
              <option value="sky">Sky</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleProjection}
              className="min-h-[40px] px-3 rounded-[8px] border border-[var(--border-thin)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] type-secondary cad-transition cursor-pointer"
              title="Toggle perspective or orthographic"
            >
              {projection === 'perspective' ? 'Persp' : 'Ortho'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!sunEnabled) toggleSun();
                setSunPopoverOpen(!sunPopoverOpen);
              }}
              className={`min-h-[40px] px-3 rounded-[8px] border flex items-center gap-1 cad-transition cursor-pointer type-secondary ${
                sunEnabled
                  ? 'bg-[var(--accent-bg)] border-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                  : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
              title="Sun & location"
            >
              <Sun className="w-4 h-4" />
              <span>Sun</span>
            </button>
            <button
              type="button"
              onClick={toggleShadows}
              className={`min-h-[40px] px-3 rounded-[8px] border cad-transition cursor-pointer type-secondary ${
                shadowsEnabled
                  ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-main)] font-bold'
                  : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              Shadows
            </button>
            <button
              type="button"
              onClick={toggleGridAndLevels}
              className={`min-h-[40px] min-w-[40px] px-2 rounded-[8px] border flex items-center justify-center cad-transition cursor-pointer ${
                showGridAndLevels
                  ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-main)]'
                  : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
              title="Toggle grid and levels"
            >
              <Grid3x3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setVisibilityPopoverOpen(!visibilityPopoverOpen)}
              className={`min-h-[40px] px-3 rounded-[8px] border type-secondary font-bold cad-transition cursor-pointer ${
                visibilityPopoverOpen
                  ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
              }`}
              title="Category visibility and transparency"
            >
              Layers
            </button>
            <button
              type="button"
              disabled={selectedElementIds.length === 0}
              onClick={isolateSelected}
              className={`min-h-[40px] min-w-[40px] px-2 rounded-[8px] border flex items-center justify-center cad-transition cursor-pointer disabled:opacity-40 ${
                isolatedElementIds.length > 0
                  ? 'border-[var(--amber-accent)] text-[var(--amber-accent)] bg-[var(--amber-soft)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)]'
              }`}
              title={
                selectedElementIds.length === 0
                  ? 'Select an element in the 3D view first to isolate'
                  : 'Isolate selected'
              }
            >
              <Focus className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={selectedElementIds.length === 0}
              onClick={hideSelected}
              className="min-h-[40px] min-w-[40px] px-2 rounded-[8px] border border-[var(--border-thin)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center justify-center cad-transition cursor-pointer disabled:opacity-40"
              title={
                selectedElementIds.length === 0
                  ? 'Select an element in the 3D view first to hide'
                  : 'Hide selected'
              }
            >
              <EyeOff className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={revealAllHidden}
              className={`min-h-[40px] min-w-[40px] px-2 rounded-[8px] border flex items-center justify-center cad-transition cursor-pointer ${
                hiddenElementIds.length > 0 ||
                isolatedElementIds.length > 0 ||
                hiddenCategories.length > 0
                  ? 'border-[var(--accent-border)] text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)]'
              }`}
              title="Reveal all hidden"
            >
              <Eye className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
