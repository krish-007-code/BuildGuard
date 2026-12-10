import { memo, useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Cpu,
  Layers,
  Maximize2,
  Play,
  Ruler,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AlignmentRunOut,
  DeviationOut,
  ElementItem,
  LevelItem,
  Project,
  ReviewOut,
} from '../../api/types';
import type { VisualStyle } from '../../stores/useWorkstationStore';
import type { BuildingMeasurementsSummary } from '../../viewer/buildingMeasurements';
import type { BuildingCostAnalysis } from '../../viewer/materialCostEstimator';
import { ThreeViewportPane } from '../../viewer/ThreeViewportPane';
import { STATUS_BADGES, VIEW_MODE_PRESETS } from './WorkstationConstants';

type DeviationStatusKey = 'match' | 'minor' | 'critical' | 'missing' | 'uncertain';

const STATUS_LEGEND: Record<DeviationStatusKey, string> = {
  match: 'Within strict match tolerance',
  minor: 'Minor geometric variance',
  critical: 'Exceeds structural tolerance',
  missing: '0% LiDAR surface coverage',
  uncertain: 'Low reflectance or occluded',
};

interface WorkstationScanCompareTabProps {
  activeProject: Project;
  levels: LevelItem[];
  elements: ElementItem[];
  deviations: DeviationOut[];
  latestRun: AlignmentRunOut | null;
  floorFilter: string;
  splitCompare: boolean;
  visualStyle: VisualStyle;
  activePlanFloor: number | null;
  matchThresholdMm: number;
  minorThresholdMm: number;
  buildingMetrics: BuildingMeasurementsSummary;
  activeCostAnalysis: BuildingCostAnalysis;
  showBuildingDimensions: boolean;
  showMeasurementsPanel: boolean;
  selectedElement: ElementItem | null;
  selectedDeviation: DeviationOut | null;
  currentReview: ReviewOut | null;
  reviewComment: string;
  canEdit: boolean;
  reviewPending: boolean;
  pdfPending: boolean;
  onFilterFloor: (levelId: string) => void;
  onSelectPreset: (style: VisualStyle, split: boolean) => void;
  onRunScanCompare: () => void;
  onUpdateTolerances: (matchMm: number, minorMm: number) => void;
  onOpenAiInspector: () => void;
  onToggleDimensions: () => void;
  onSave3dSnapshot: () => void;
  onOpenCostModal: () => void;
  onOpenFullscreen: () => void;
  onSelectElement: (elementId: string) => void;
  onChangeReviewComment: (comment: string) => void;
  onSubmitReview: (status: 'Pending' | 'Flagged' | 'Verified') => void;
  onDownloadPdf: () => void;
}

export const WorkstationScanCompareTab = memo(function WorkstationScanCompareTab({
  activeProject,
  levels,
  elements,
  deviations,
  latestRun,
  floorFilter,
  splitCompare,
  visualStyle,
  activePlanFloor,
  matchThresholdMm,
  minorThresholdMm,
  buildingMetrics,
  activeCostAnalysis,
  showBuildingDimensions,
  showMeasurementsPanel,
  selectedElement,
  selectedDeviation,
  currentReview,
  reviewComment,
  canEdit,
  reviewPending,
  pdfPending,
  onFilterFloor,
  onSelectPreset,
  onRunScanCompare,
  onUpdateTolerances,
  onOpenAiInspector,
  onToggleDimensions,
  onSave3dSnapshot,
  onOpenCostModal,
  onOpenFullscreen,
  onSelectElement,
  onChangeReviewComment,
  onSubmitReview,
  onDownloadPdf,
}: WorkstationScanCompareTabProps) {
  const [statusFilter, setStatusFilter] = useState<DeviationStatusKey | null>(null);
  const [viewProjectionMode, setViewProjectionMode] = useState<'3d' | 'plan'>('3d');
  const [tolDraft, setTolDraft] = useState<{ pid: string; match: string; minor: string } | null>(
    null
  );

  const editMatch = tolDraft?.pid === activeProject.id ? tolDraft.match : String(matchThresholdMm);
  const editMinor = tolDraft?.pid === activeProject.id ? tolDraft.minor : String(minorThresholdMm);

  const statusBreakdown = useMemo(() => {
    const counts: Record<DeviationStatusKey, number> = {
      match: 0,
      minor: 0,
      critical: 0,
      missing: 0,
      uncertain: 0,
    };
    for (const d of deviations) {
      const k = d.status as DeviationStatusKey;
      if (k in counts) counts[k] += 1;
    }
    const total = Math.max(1, deviations.length);
    return (Object.keys(counts) as DeviationStatusKey[]).map((key) => ({
      key,
      count: counts[key],
      pct: Math.round((counts[key] / total) * 100),
      badge: STATUS_BADGES[key] ?? STATUS_BADGES.uncertain,
      legend: STATUS_LEGEND[key],
    }));
  }, [deviations]);

  const filteredElements = useMemo(() => {
    if (!statusFilter) return elements;
    const matchedIds = new Set(
      deviations.filter((d) => d.status === statusFilter).map((d) => d.element_id)
    );
    return elements.filter((el) => matchedIds.has(el.id));
  }, [elements, deviations, statusFilter]);

  const rmseMm =
    latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined
      ? latestRun.inlier_rmse_m * 1000
      : null;
  const rmseQuality =
    rmseMm === null ? null : rmseMm <= 5.0 ? 'Good' : rmseMm <= 15.0 ? 'Fair' : 'Poor';
  return (
    <div className="space-y-4 cad-panel-enter">
      {/* View Mode Pills, Floor Filter & Color Legend */}
      <div className="stitch-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[var(--accent)]" />
            <select
              aria-label="Filter by Floor"
              value={floorFilter}
              onChange={(e) => onFilterFloor(e.target.value)}
              className="min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-3 type-secondary font-bold focus:outline-none focus:border-[var(--accent-border)]"
            >
              <option value="all">All floors ({elements.length} parts)</option>
              {levels.map((lvl) => (
                <option key={lvl.id} value={lvl.id}>
                  {lvl.name} (+{lvl.elevation_m.toFixed(1)}m)
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-[var(--bg-app)] p-1 rounded-[8px] border border-[var(--border-thin)]">
            {VIEW_MODE_PRESETS.map((preset) => {
              const active =
                (preset.split && splitCompare) ||
                (!preset.split && !splitCompare && visualStyle === preset.style);
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectPreset(preset.style, Boolean(preset.split))}
                  className={`min-h-[40px] px-3 py-1 rounded-[8px] type-secondary border cad-transition cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)] font-bold'
                      : 'border-transparent text-[var(--text-main)] hover:bg-[var(--bg-hover)] font-normal'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 type-secondary">
          {Object.entries(STATUS_BADGES).map(([k, s]) => (
            <span key={k} className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-[8px]" style={{ backgroundColor: s.color }} />
              <span className="text-[var(--text-muted)]">{s.label}</span>
            </span>
          ))}
          <button
            type="button"
            onClick={onOpenAiInspector}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
          >
            <Cpu className="w-4 h-4" />
            AI Inspector
          </button>
        </div>
      </div>

      {/* Scan Comparison Metrics, Clickable Filter Tiles, Tolerance Presets & Alignment RMSE */}
      <div className="stitch-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="type-section-heading text-[var(--text-main)]">
              Scan comparison &amp; tolerances
            </span>
            <div className="px-3 py-1 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)] type-secondary cad-tabular flex items-center gap-2">
              <span className="text-[var(--text-muted)]">Alignment RMSE:</span>
              <span className="font-bold text-[var(--text-main)]">
                {rmseMm !== null ? `${rmseMm.toFixed(1)} mm` : 'Not aligned'}
              </span>
              {rmseQuality && (
                <span
                  className={`px-2 py-0.5 rounded-[6px] font-bold border ${
                    rmseQuality === 'Good'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-700/30 dark:bg-emerald-950/75 dark:text-emerald-200'
                      : rmseQuality === 'Fair'
                        ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-border)]'
                        : 'bg-rose-50 text-rose-800 border-rose-700/40 dark:bg-rose-950/75 dark:text-rose-200'
                  }`}
                >
                  {rmseQuality}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 type-secondary">
            <SlidersHorizontal className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            {(
              [
                { label: 'Strict 3mm', match: 3, minor: 15 },
                { label: 'Standard 5mm', match: 5, minor: 25 },
                { label: 'Relaxed 10mm', match: 10, minor: 35 },
              ] as const
            ).map((preset) => {
              const isPresetActive =
                Math.abs(matchThresholdMm - preset.match) < 0.05 &&
                Math.abs(minorThresholdMm - preset.minor) < 0.05;
              return (
                <button
                  key={preset.label}
                  type="button"
                  disabled={!canEdit}
                  title={
                    !canEdit
                      ? 'Clone sample or sign in as Engineer/Admin to change tolerances'
                      : `Apply ${preset.label} tolerance preset`
                  }
                  onClick={() => {
                    setTolDraft(null);
                    onUpdateTolerances(preset.match, preset.minor);
                  }}
                  className={`min-h-[34px] px-2.5 py-1 rounded-[8px] border font-bold cursor-pointer disabled:opacity-50 ${
                    isPresetActive
                      ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)]'
                      : 'bg-[var(--bg-app)] text-[var(--text-main)] border-[var(--border-thin)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              <span>Match</span>
              <input
                aria-label="Match tolerance mm"
                type="number"
                min={0.5}
                max={50}
                step={0.5}
                disabled={!canEdit}
                value={editMatch}
                onChange={(e) =>
                  setTolDraft({ pid: activeProject.id, match: e.target.value, minor: editMinor })
                }
                className="w-16 min-h-[34px] px-1.5 rounded-[6px] bg-[var(--bg-app)] border border-[var(--border-thin)] text-[var(--text-main)] cad-tabular"
              />
            </label>
            <label className="flex items-center gap-1 text-[var(--text-muted)]">
              <span>Minor</span>
              <input
                aria-label="Minor tolerance mm"
                type="number"
                min={1}
                max={200}
                step={1}
                disabled={!canEdit}
                value={editMinor}
                onChange={(e) =>
                  setTolDraft({ pid: activeProject.id, match: editMatch, minor: e.target.value })
                }
                className="w-16 min-h-[34px] px-1.5 rounded-[6px] bg-[var(--bg-app)] border border-[var(--border-thin)] text-[var(--text-main)] cad-tabular"
              />
            </label>
            <button
              type="button"
              disabled={!canEdit}
              title={
                !canEdit
                  ? 'Clone sample or sign in as Engineer/Admin to change tolerances'
                  : 'Apply custom tolerance thresholds (mm)'
              }
              onClick={() => {
                const m = Number(editMatch);
                const mn = Number(editMinor);
                if (Number.isFinite(m) && Number.isFinite(mn) && mn > m) {
                  onUpdateTolerances(m, mn);
                }
              }}
              className="min-h-[34px] px-2.5 py-1 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] font-bold text-[var(--text-main)] cursor-pointer disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </div>

        {deviations.length === 0 ? (
          <div className="p-4 rounded-[12px] bg-[var(--bg-app)] border border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="type-body font-bold text-[var(--text-main)]">
                Run scan comparison to see results
              </div>
              <div className="type-secondary text-[var(--text-muted)]">
                Upload or align a site point cloud against this BIM to classify Match, Minor,
                Critical, Missing, and Uncertain elements.
              </div>
            </div>
            <button
              type="button"
              onClick={onRunScanCompare}
              className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-secondary flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              Run Scan Comparison
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Stacked Bar */}
            <div
              role="img"
              aria-label="Deviation breakdown stacked bar"
              className="h-3 w-full rounded-[8px] overflow-hidden flex bg-[var(--bg-app)] border border-[var(--border-thin)]"
            >
              {statusBreakdown.map((item) =>
                item.count > 0 ? (
                  <div
                    key={item.key}
                    style={{
                      width: `${(item.count / deviations.length) * 100}%`,
                      backgroundColor: item.badge.color,
                    }}
                    title={`${item.badge.label}: ${item.count} (${item.pct}%)`}
                  />
                ) : null
              )}
            </div>

            {/* 5 Clickable Status Filter Tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {statusBreakdown.map((item) => {
                const active = statusFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      const next = active ? null : item.key;
                      setStatusFilter(next);
                      if (next) {
                        const firstMatch = deviations.find((d) => d.status === next);
                        if (firstMatch) onSelectElement(firstMatch.element_id);
                      }
                    }}
                    className={`p-2.5 rounded-[8px] border text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-thin)] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 type-secondary font-bold text-[var(--text-main)]">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.badge.color }}
                        />
                        <span className="capitalize">{item.key}</span>
                      </span>
                      <span className="cad-tabular">
                        {item.count} ({item.pct}%)
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-1 truncate">
                      {item.legend}
                    </div>
                  </button>
                );
              })}
            </div>

            {statusFilter && (
              <div className="flex items-center justify-between gap-2 type-secondary">
                <span className="text-[var(--text-muted)]">
                  Filtering list to <strong className="capitalize">{statusFilter}</strong> (
                  {filteredElements.length} parts)
                </span>
                <button
                  type="button"
                  onClick={() => setStatusFilter(null)}
                  className="underline font-bold text-[var(--accent)] cursor-pointer"
                >
                  Clear status filter
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3D Viewport(s) + Part Inspection Panel */}
      {splitCompare ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-transparent border border-[var(--border-thin)] rounded-[12px] p-3 space-y-2">
            <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] px-3 py-2 type-section-heading text-[var(--text-main)]">
              Planned BIM model ({activeProject.name})
            </div>
            <div className="h-[460px] rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
              <ThreeViewportPane
                paneId="simple-split-bim"
                mode="bim-only"
                styleOverride="Realistic"
                levels={levels}
              />
            </div>
          </div>
          <div className="bg-transparent border border-[var(--border-thin)] rounded-[12px] p-3 space-y-2">
            <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] px-3 py-2 type-section-heading text-[var(--text-main)]">
              As-built scan &amp; deviation heatmap ({activePlanFloor ? `L${activePlanFloor}` : ''})
            </div>
            <div className="h-[460px] rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
              <ThreeViewportPane
                paneId="simple-split-scan"
                mode="scan-only"
                styleOverride="Deviation Heatmap"
                levels={levels}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-col gap-3">
            <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="type-section-heading text-[var(--text-main)]">
                  Interactive 3D view ({visualStyle})
                </span>
                <span className="px-3 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular type-secondary text-[var(--text-main)]">
                  {buildingMetrics.widthM} m × {buildingMetrics.depthM} m ×{' '}
                  {buildingMetrics.heightM} m
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={viewProjectionMode === 'plan'}
                  onClick={() => setViewProjectionMode((m) => (m === '3d' ? 'plan' : '3d'))}
                  className={`min-h-[40px] px-3 py-2 rounded-[8px] border type-secondary font-bold flex items-center gap-1.5 cad-transition cursor-pointer ${
                    viewProjectionMode === 'plan'
                      ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)]'
                      : 'bg-[var(--bg-panel)] text-[var(--text-main)] border-[var(--border-thin)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {viewProjectionMode === 'plan' ? '2D Floor Plan' : '2D / 3D Orbit'}
                </button>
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
                <button
                  type="button"
                  onClick={onSave3dSnapshot}
                  className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)] cad-transition cursor-pointer"
                >
                  Save 3D PNG
                </button>
                <button
                  type="button"
                  onClick={onOpenCostModal}
                  className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer"
                  title="Analyze materials and construction cost"
                >
                  <Calculator className="w-4 h-4" /> Cost: {activeCostAnalysis.totalCostCompact}
                </button>
                <button
                  type="button"
                  onClick={onOpenFullscreen}
                  className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer"
                  title="Open fullscreen 3D building view"
                >
                  <Maximize2 className="w-4 h-4" /> Fullscreen
                </button>
              </div>
            </div>
            <div className="h-[460px] rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
              <ThreeViewportPane
                paneId="simple-scan-main"
                mode={viewProjectionMode}
                styleOverride={viewProjectionMode === 'plan' ? 'Hidden Line' : undefined}
                levels={levels}
              />
            </div>
            {showMeasurementsPanel && (
              <div className="cad-panel-enter bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="type-body text-[var(--text-main)] font-bold flex items-center gap-2">
                    <Ruler className="w-4 h-4" /> Pillar-to-pillar spans
                  </span>
                  <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                    W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H{' '}
                    {buildingMetrics.heightM}m · Range {buildingMetrics.minPillarSpacingM ?? '—'}–
                    {buildingMetrics.maxPillarSpacingM ?? '—'} m
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {buildingMetrics.pillarPairs.map((pair, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px]"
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
              </div>
            )}
          </div>

          {/* Structured Part Inspection Rail */}
          <div className="lg:col-span-4 stitch-card overflow-hidden flex flex-col justify-between">
            {selectedElement ? (
              <>
                <div className="divide-y divide-[var(--border-thin)]">
                  <div className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="type-section-heading text-[var(--text-main)]">
                        Part inspection
                      </h2>
                      <span
                        className={`px-3 py-1 rounded-[8px] type-secondary font-bold border ${
                          selectedDeviation
                            ? (STATUS_BADGES[selectedDeviation.status] ?? STATUS_BADGES.uncertain)
                                .pill
                            : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]'
                        }`}
                      >
                        {selectedDeviation
                          ? selectedDeviation.status.charAt(0).toUpperCase() +
                            selectedDeviation.status.slice(1)
                          : 'Not compared'}
                      </span>
                    </div>

                    <select
                      aria-label="Inspect Element"
                      value={selectedElement.id}
                      onChange={(e) => onSelectElement(e.target.value)}
                      className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-strong)] rounded-[8px] px-3 type-secondary font-bold focus:outline-none focus:border-[var(--accent-border)]"
                    >
                      {(filteredElements.length > 0 ? filteredElements : elements).map((el) => {
                        const d = deviations.find((x) => x.element_id === el.id);
                        return (
                          <option key={el.id} value={el.id}>
                            {el.name}
                            {d?.abs_offset_mm !== null && d?.abs_offset_mm !== undefined
                              ? ` (${d.abs_offset_mm.toFixed(1)} mm)`
                              : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="p-4 space-y-2">
                    <div className="type-section-heading text-[var(--text-main)]">
                      Spatial telemetry
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-3 type-secondary">
                      <div>
                        <div className="text-[var(--text-muted)]">Planned position</div>
                        <div className="cad-tabular font-bold mt-1 text-[var(--text-main)]">
                          {selectedElement.planned_x.toFixed(2)},{' '}
                          {selectedElement.planned_y.toFixed(2)},{' '}
                          {selectedElement.planned_z.toFixed(2)} m
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Scanned position</div>
                        <div className="cad-tabular font-bold text-[var(--text-main)] mt-1">
                          {selectedDeviation &&
                          selectedDeviation.scanned_x !== null &&
                          selectedDeviation.scanned_y !== null &&
                          selectedDeviation.scanned_z !== null
                            ? `${selectedDeviation.scanned_x.toFixed(2)}, ${selectedDeviation.scanned_y.toFixed(2)}, ${selectedDeviation.scanned_z.toFixed(2)} m`
                            : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Deviation offset</div>
                        <div className="font-bold cad-tabular text-[var(--amber-accent)] mt-1">
                          {selectedDeviation?.abs_offset_mm !== null &&
                          selectedDeviation?.abs_offset_mm !== undefined
                            ? `${selectedDeviation.signed_offset_mm !== null && selectedDeviation.signed_offset_mm >= 0 ? '+' : ''}${selectedDeviation.signed_offset_mm?.toFixed(1) ?? selectedDeviation.abs_offset_mm.toFixed(1)} mm`
                            : 'N/A'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">Scan noise and cov.</div>
                        <div className="cad-tabular font-bold mt-1 text-[var(--text-main)]">
                          {selectedDeviation?.scan_noise_mm !== null &&
                          selectedDeviation?.scan_noise_mm !== undefined
                            ? `σ=${selectedDeviation.scan_noise_mm.toFixed(1)} mm · ${Math.round(selectedDeviation.coverage_ratio * 100)}%`
                            : '—'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 bg-[var(--bg-surface)] space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="type-section-heading text-[var(--text-main)]">
                        Engineer sign-off
                      </span>
                      <span className="type-secondary font-bold text-[var(--text-main)]">
                        {currentReview ? currentReview.status : 'Pending'}
                      </span>
                    </div>
                    <input
                      aria-label="Review note"
                      value={reviewComment}
                      onChange={(e) => onChangeReviewComment(e.target.value)}
                      disabled={!canEdit}
                      placeholder="Optional note for report..."
                      className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={!canEdit || reviewPending}
                        title={
                          !canEdit
                            ? 'Sign in as Engineer/Admin or clone sample to submit sign-off'
                            : 'Verify selected element'
                        }
                        onClick={() => onSubmitReview('Verified')}
                        className="min-h-[40px] px-2 rounded-[8px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 dark:bg-emerald-950/75 dark:hover:bg-emerald-900 dark:text-emerald-200 border border-emerald-700/30 dark:border-emerald-700/50 type-secondary font-bold flex items-center justify-center gap-1 cad-transition cursor-pointer disabled:opacity-45"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Verify
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit || reviewPending}
                        title={
                          !canEdit
                            ? 'Sign in as Engineer/Admin or clone sample to submit sign-off'
                            : 'Flag selected element'
                        }
                        onClick={() => onSubmitReview('Flagged')}
                        className="min-h-[40px] px-2 rounded-[8px] bg-rose-50 hover:bg-rose-100 text-rose-800 dark:bg-rose-950/75 dark:hover:bg-rose-900 dark:text-rose-200 border border-rose-700/30 dark:border-rose-700/50 type-secondary font-bold cad-transition cursor-pointer disabled:opacity-45"
                      >
                        Flag
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit || reviewPending}
                        title={
                          !canEdit
                            ? 'Sign in as Engineer/Admin or clone sample to submit sign-off'
                            : 'Reset selected element review to Pending'
                        }
                        onClick={() => onSubmitReview('Pending')}
                        className="min-h-[40px] px-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold cad-transition cursor-pointer disabled:opacity-45"
                      >
                        Pending
                      </button>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] space-y-2">
                  <button
                    type="button"
                    onClick={onOpenAiInspector}
                    className="w-full min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] type-body font-bold flex items-center justify-center gap-2 cad-transition cursor-pointer"
                  >
                    <Cpu className="w-4 h-4" />
                    Ask AI Inspector
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit || pdfPending}
                    title={
                      !canEdit
                        ? 'Sign in as Engineer/Admin or clone sample to generate audit PDF'
                        : pdfPending
                          ? 'Generating multi-page audit PDF...'
                          : 'Generate & download multi-page inspection audit PDF'
                    }
                    onClick={onDownloadPdf}
                    className="w-full min-h-[40px] px-4 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body cad-transition cursor-pointer disabled:opacity-50"
                  >
                    {pdfPending ? 'Generating PDF...' : 'Generate & download audit PDF'}
                  </button>
                </div>
              </>
            ) : (
              <div className="p-4 type-body text-[var(--text-muted)]">
                No elements loaded yet for this project.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
