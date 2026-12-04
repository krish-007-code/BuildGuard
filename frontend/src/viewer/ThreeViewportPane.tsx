import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Focus, Grid3x3, Layers, Scissors, Sun, X } from 'lucide-react';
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
    toggleSectionBox,
    sectionBox,
    setSectionBox,
    showGridAndLevels,
    toggleGridAndLevels,
    activePlanFloor,
    setActivePlanFloor,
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
        className="flex-1 relative min-h-0 overflow-hidden cursor-grab active:cursor-grabbing bg-transparent"
      >
        {titleBadge && (
          <div className="absolute top-2 left-2 z-20 px-2 py-0.5 bg-[var(--bg-panel)]/90 border border-[var(--border-thin)] rounded text-[11px] font-bold">
            {titleBadge}
          </div>
        )}

        {/* Plan / Elevation Quick Switcher */}
        {mode === 'plan' && (
          <div className="absolute top-2 left-2 z-20 flex items-center gap-1 bg-[var(--bg-panel)]/95 border border-[var(--border-thin)] rounded px-2 py-1 text-[11px]">
            <Layers className="w-3.5 h-3.5 text-sky-400" />
            <span>Plan Cut:</span>
            <select
              aria-label="Floor Plan Level"
              value={activePlanFloor}
              onChange={(e) => setActivePlanFloor(Number(e.target.value))}
              className="bg-[var(--bg-app)] border border-[var(--border-thin)] rounded px-1"
            >
              {(levels.length > 0 ? levels : [{ floor_number: 1, name: 'Level 1' }]).map((l) => (
                <option key={l.floor_number} value={l.floor_number}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'elevation' && (
          <div className="absolute top-2 left-2 z-20 flex items-center gap-1 bg-[var(--bg-panel)]/95 border border-[var(--border-thin)] rounded-[4px] px-1.5 py-1 text-[11px]">
            {(['North', 'South', 'East', 'West'] as ElevationDir[]).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setActiveElevationDir(dir)}
                className={`px-1.5 py-0.5 rounded-[3px] cad-transition cursor-pointer ${
                  activeElevationDir === dir
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-semibold'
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
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-2.5 py-1 bg-[var(--bg-panel)]/95 border border-[var(--accent-border)] rounded-[4px] text-[11px] font-mono cad-tabular">
            <span>{measureText ?? `${activeTool} active — click geometry (Vertex/Edge/Face snap)`}</span>
            <button
              type="button"
              onClick={() => {
                clearPaneMeasurement(paneId);
                setActiveTool('select');
              }}
              className="hover:text-rose-400 cad-transition cursor-pointer"
              title="Exit measurement"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Section Box Face Control Popover */}
        {sectionBoxEnabled && (
          <div className="cad-panel-enter absolute bottom-2 left-2 z-20 w-64 bg-[var(--bg-panel)]/95 border border-[var(--border-strong)] rounded-[4px] p-2.5 text-[11px] space-y-1.5 shadow-lg">
            <div className="font-semibold flex items-center justify-between border-b border-[var(--border-thin)] pb-1">
              <span className="cad-label">Section Box Faces (m)</span>
              <span className="text-[10px] font-mono text-[var(--accent)]">Drag 3D / Sliders</span>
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
              <div key={k} className="flex items-center gap-1.5">
                <span className="w-10 text-[var(--text-muted)] font-mono text-[10px]">{lbl}</span>
                <input
                  type="range"
                  min={lo}
                  max={hi}
                  step={0.5}
                  value={sectionBox[k]}
                  onChange={(e) =>
                    setSectionBox({ ...sectionBox, [k]: Number(e.target.value) })
                  }
                  className="flex-1 cad-slider"
                />
                <span className="w-9 text-right font-mono cad-tabular">{sectionBox[k].toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Sun Control Popover */}
        {sunPopoverOpen && (
          <div className="cad-panel-enter absolute bottom-2 right-2 z-30 w-60 bg-[var(--bg-panel)]/95 border border-[var(--border-strong)] rounded-[4px] p-2.5 text-[11px] space-y-2 shadow-lg">
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-1">
              <span className="cad-label">Sun &amp; Location</span>
              <button
                type="button"
                onClick={() => setSunPopoverOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-main)] cad-transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div>
              <label className="block cad-label mb-0.5">Date</label>
              <input
                type="date"
                value={sunDate}
                onChange={(e) => setSunParams({ sunDate: e.target.value })}
                className="w-full bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-1.5 py-0.5 font-mono text-[11px]"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span className="cad-label">Local Time</span>
                <span className="font-mono font-semibold cad-tabular">{sunHrs}:{sunMins}</span>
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
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="block cad-label mb-0.5">Lat (°)</label>
                <input
                  type="number"
                  step="0.5"
                  value={sunLatitude}
                  onChange={(e) => setSunParams({ sunLatitude: Number(e.target.value) })}
                  className="w-full bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-1.5 py-0.5 font-mono"
                />
              </div>
              <div>
                <label className="block cad-label mb-0.5">Lon (°)</label>
                <input
                  type="number"
                  step="0.5"
                  value={sunLongitude}
                  onChange={(e) => setSunParams({ sunLongitude: Number(e.target.value) })}
                  className="w-full bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-1.5 py-0.5 font-mono"
                />
              </div>
            </div>
          </div>
        )}

        {/* Category Visibility & Transparency Overrides Popover */}
        {visibilityPopoverOpen && (
          <div className="cad-panel-enter absolute bottom-2 right-2 z-30 w-64 bg-[var(--bg-panel)]/95 border border-[var(--border-strong)] rounded-[4px] p-2.5 text-[11px] space-y-1.5 shadow-lg max-h-72 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-1">
              <span className="cad-label">Categories &amp; Transparency</span>
              <button
                type="button"
                onClick={() => setVisibilityPopoverOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-main)] cad-transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {CATEGORIES.map((cat) => {
              const hidden = hiddenCategories.includes(cat);
              const op = categoryOpacity[cat] ?? 1.0;
              return (
                <div key={cat} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={!hidden}
                    onChange={() => toggleCategoryHidden(cat)}
                    className="accent-[var(--accent-bg)]"
                  />
                  <span className="w-20 truncate">{cat}</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.1}
                    value={op}
                    onChange={(e) => setCategoryOpacity(cat, Number(e.target.value))}
                    className="flex-1 cad-slider"
                  />
                  <span className="w-8 text-right font-mono cad-tabular">{Math.round(op * 100)}%</span>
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
                ? 'border border-dashed border-amber-400 bg-amber-400/10'
                : 'border border-solid border-blue-400 bg-blue-400/12'
            }`}
          />
        )}
      </div>

      {/* Bottom View Control Bar */}
      {!minimal && (
      <div className="min-h-7 py-1 px-2 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-1.5 text-[11px] shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          <select
            aria-label="View Scale"
            value={viewScale}
            onChange={(e) => setViewScale(e.target.value)}
            className="h-5 px-1.5 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[4px] font-mono cad-tabular text-[11px] focus:outline-none focus:border-[var(--accent-border)]"
          >
            {['1:50', '1:100', '1:200', '1:500'].map((sc) => (
              <option key={sc} value={sc}>{sc}</option>
            ))}
          </select>

          <select
            aria-label="Detail Level"
            value={detailLevel}
            onChange={(e) => setDetailLevel(e.target.value as DetailLevel)}
            className="h-5 px-1.5 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[4px] text-[11px] focus:outline-none focus:border-[var(--accent-border)]"
          >
            {['Coarse', 'Medium', 'Fine'].map((dl) => (
              <option key={dl} value={dl}>{dl}</option>
            ))}
          </select>

          <select
            aria-label="Visual Style"
            value={styleOverride ?? visualStyle}
            disabled={Boolean(styleOverride)}
            onChange={(e) => setVisualStyle(e.target.value as VisualStyle)}
            className="h-5 px-1.5 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[4px] text-[11px] disabled:opacity-60 focus:outline-none focus:border-[var(--accent-border)]"
          >
            {VISUAL_STYLES.map((vs) => (
              <option key={vs} value={vs}>{vs}</option>
            ))}
          </select>

          <select
            aria-label="Background Mode"
            value={backgroundMode}
            onChange={(e) => setBackgroundMode(e.target.value as BackgroundMode)}
            className="h-5 px-1.5 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[4px] text-[11px] focus:outline-none focus:border-[var(--accent-border)]"
          >
            <option value="plain">Plain</option>
            <option value="gradient">Gradient</option>
            <option value="sky">Sky</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={toggleProjection}
            className="h-5 px-2 rounded-[4px] border border-[var(--border-thin)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] font-mono text-[11px] cad-transition cursor-pointer"
            title="Toggle Perspective / Orthographic"
          >
            {projection === 'perspective' ? 'Persp' : 'Ortho'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!sunEnabled) toggleSun();
              setSunPopoverOpen(!sunPopoverOpen);
            }}
            className={`h-5 px-2 rounded-[4px] border flex items-center gap-1 cad-transition cursor-pointer ${
              sunEnabled
                ? 'bg-[var(--accent-bg)] border-[var(--accent-bg)] text-[var(--accent-fg)] font-semibold'
                : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="Sun & Location"
          >
            <Sun className="w-3 h-3" />
            <span>Sun</span>
          </button>
          <button
            type="button"
            onClick={toggleShadows}
            className={`h-5 px-2 rounded-[4px] border cad-transition cursor-pointer ${
              shadowsEnabled
                ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-main)] font-medium'
                : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            Shadows
          </button>
          <button
            type="button"
            onClick={toggleGridAndLevels}
            className={`h-5 px-2 rounded-[4px] border flex items-center gap-1 cad-transition cursor-pointer ${
              showGridAndLevels
                ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-main)]'
                : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
            title="Toggle Grid & Levels"
          >
            <Grid3x3 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={toggleSectionBox}
            className={`h-5 px-2 rounded-[4px] border flex items-center gap-1 cad-transition cursor-pointer ${
              sectionBoxEnabled
                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)] font-medium'
                : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Scissors className="w-3 h-3" />
            <span>Section</span>
          </button>
          <button
            type="button"
            onClick={() => setVisibilityPopoverOpen(!visibilityPopoverOpen)}
            className={`h-5 px-2 rounded-[4px] border font-mono text-[10px] cad-transition cursor-pointer ${
              visibilityPopoverOpen
                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
            }`}
            title="Category Visibility & Transparency"
          >
            VG
          </button>
          <button
            type="button"
            disabled={selectedElementIds.length === 0}
            onClick={isolateSelected}
            className={`h-5 px-1.5 rounded-[4px] border flex items-center gap-1 cad-transition cursor-pointer disabled:opacity-40 ${
              isolatedElementIds.length > 0
                ? 'border-[var(--amber-accent)] text-[var(--amber-accent)] bg-[var(--amber-soft)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)]'
            }`}
            title="Isolate Selected"
          >
            <Focus className="w-3 h-3" />
          </button>
          <button
            type="button"
            disabled={selectedElementIds.length === 0}
            onClick={hideSelected}
            className="h-5 px-1.5 rounded-[4px] border border-[var(--border-thin)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center gap-1 cad-transition cursor-pointer disabled:opacity-40"
            title="Hide Selected"
          >
            <EyeOff className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={revealAllHidden}
            className={`h-5 px-1.5 rounded-[4px] border flex items-center gap-1 cad-transition cursor-pointer ${
              hiddenElementIds.length > 0 || isolatedElementIds.length > 0 || hiddenCategories.length > 0
                ? 'border-[var(--accent-border)] text-[var(--accent)] bg-[var(--accent-soft)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)]'
            }`}
            title="Reveal All Hidden"
          >
            <Eye className="w-3 h-3" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
