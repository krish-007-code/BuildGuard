import { memo } from 'react';
import {
  Calculator,
  Camera,
  Download,
  FileText,
  Hammer,
  Layers,
  Maximize2,
  Minus,
  Plus,
  Ruler,
  ScanLine,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AlignmentRunOut,
  DeviationOut,
  ElementItem,
  LevelItem,
  PhotoToBimResult,
  Project,
} from '../../api/types';
import type { SimpleTabId } from '../../stores/useWorkstationStore';
import type { BuildingMeasurementsSummary } from '../../viewer/buildingMeasurements';
import type { BuildingCostAnalysis } from '../../viewer/materialCostEstimator';
import { applyPanePreset, zoomPane } from '../../viewer/SharedCanvasHost';
import { ThreeViewportPane } from '../../viewer/ThreeViewportPane';
import { AuthorizedImage } from '../AuthorizedImage';
import { ShapeBuildingIllustration } from '../ShapeBuildingIllustration';
import {
  BudgetUtilizationCard,
  DonutProgressWidget,
  ProjectAnalyticsChart,
  RadarCoverageWidget,
} from '../StitchWidgets';
import { STATUS_BADGES } from './WorkstationConstants';

interface WorkstationDashboardTabProps {
  activeProject: Project;
  levels: LevelItem[];
  elements: ElementItem[];
  deviations: DeviationOut[];
  latestRun: AlignmentRunOut | null;
  dashCounts: {
    match?: number;
    minor?: number;
    critical?: number;
    missing?: number;
    uncertain?: number;
  };
  completionPct: number;
  coveragePct: number;
  budgetUtilPct: number;
  spentCompact: string;
  scanPtsLabel: string;
  rmseMm: number;
  canEdit: boolean;
  activeCostAnalysis: BuildingCostAnalysis;
  buildingMetrics: BuildingMeasurementsSummary;
  pdfPending: boolean;
  photoBimPending?: boolean;
  photoBimError?: string | null;
  photoAnalysis?: PhotoToBimResult | null;
  photoScaleFloorHeight?: string;
  photoExternalAiConsent?: boolean;
  onSetPhotoScaleFloorHeight?: (val: string) => void;
  onSetPhotoExternalAiConsent?: (next: boolean) => void;
  showBuildingDimensions: boolean;
  showMeasurementsPanel: boolean;
  dashStyleMode: 'Realistic' | 'Deviation Heatmap';
  activeCameraPreset: 'Iso' | 'Top' | 'Left' | 'Front';
  onSetSimpleTab: (tab: SimpleTabId) => void;
  onOpenCostModal: () => void;
  onDownloadPdf: () => void;
  onReconstructFromPhoto?: (file: File) => void;
  onToggleBuildingDimensions: () => void;
  onToggleMeasurementsPanel: () => void;
  onSave3dSnapshot: () => void;
  onSetActiveCameraPreset: (preset: 'Iso' | 'Top' | 'Left' | 'Front') => void;
  onToggleDashStyleMode: () => void;
  onOpenFullscreen: () => void;
  onUploadPhoto: (id: string, file: File) => Promise<void>;
  onDeletePhoto?: (id: string) => Promise<void>;
  onSelectElementAndCompare: (elementId: string) => void;
}

export const WorkstationDashboardTab = memo(function WorkstationDashboardTab({
  activeProject,
  levels,
  elements,
  deviations,
  latestRun,
  dashCounts,
  completionPct,
  coveragePct,
  budgetUtilPct,
  spentCompact,
  scanPtsLabel,
  rmseMm,
  canEdit,
  activeCostAnalysis,
  buildingMetrics,
  pdfPending,
  photoBimPending = false,
  photoBimError = null,
  photoAnalysis = null,
  photoScaleFloorHeight = '3.2',
  photoExternalAiConsent = false,
  onSetPhotoScaleFloorHeight,
  onSetPhotoExternalAiConsent,
  showBuildingDimensions,
  showMeasurementsPanel,
  dashStyleMode,
  activeCameraPreset,
  onSetSimpleTab,
  onOpenCostModal,
  onDownloadPdf,
  onReconstructFromPhoto,
  onToggleBuildingDimensions,
  onToggleMeasurementsPanel,
  onSave3dSnapshot,
  onSetActiveCameraPreset,
  onToggleDashStyleMode,
  onOpenFullscreen,
  onUploadPhoto,
  onDeletePhoto,
  onSelectElementAndCompare,
}: WorkstationDashboardTabProps) {
  const flaggedCount =
    (dashCounts.minor ?? 0) + (dashCounts.critical ?? 0) + (dashCounts.missing ?? 0);
  const hasScanTelemetry =
    activeProject.scan_count > 0 || Boolean(latestRun) || deviations.length > 0;
  const rmseDisplay =
    (latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined) ||
    (activeProject.rms_error_mm !== null && activeProject.rms_error_mm !== undefined)
      ? `±${rmseMm.toFixed(1)} mm`
      : 'No scan aligned';

  return (
    <div className="space-y-4 cad-panel-enter">
      {/* Overview Title & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="type-page-title text-[var(--text-main)]">Construction Overview</h1>
            {(activeProject.is_sample || activeProject.is_demo) && (
              <span className="px-2.5 py-0.5 rounded-[8px] type-secondary font-bold bg-[var(--bg-panel)] text-[var(--text-muted)] border border-[var(--border-thin)]">
                Sample project
              </span>
            )}
          </div>
          <p className="type-secondary text-[var(--text-muted)] mt-1">{activeProject.name}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && onReconstructFromPhoto && (
            <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] px-2 py-1">
              <label className="min-h-[36px] px-3 py-1 rounded-[6px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer">
                <Camera className="w-4 h-4 text-[var(--accent)]" />
                <span>{photoBimPending ? 'Analyzing Photo...' : 'Photo -> 3D BIM'}</span>
                <input
                  aria-label="Upload construction photo for 3D BIM cost and defect analysis"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  disabled={photoBimPending}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onReconstructFromPhoto(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              {onSetPhotoScaleFloorHeight && (
                <label className="flex items-center gap-1 type-secondary text-[var(--text-muted)]">
                  <span>Floor (m)</span>
                  <input
                    aria-label="Known typical floor height in meters"
                    type="number"
                    min={2.4}
                    max={6.0}
                    step={0.1}
                    value={photoScaleFloorHeight}
                    onChange={(e) => onSetPhotoScaleFloorHeight(e.target.value)}
                    className="w-16 min-h-[32px] px-1.5 rounded-[6px] border border-[var(--border-thin)] bg-[var(--bg-panel)] text-[var(--text-main)] cad-tabular"
                  />
                </label>
              )}
              {onSetPhotoExternalAiConsent && (
                <label className="flex items-center gap-1 type-secondary text-[var(--text-muted)] cursor-pointer">
                  <input
                    aria-label="Allow external Gemini AI photo analysis"
                    type="checkbox"
                    checked={photoExternalAiConsent}
                    onChange={(e) => onSetPhotoExternalAiConsent(e.target.checked)}
                  />
                  <span>Gemini AI consent</span>
                </label>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => onSetSimpleTab('build-ai')}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
          >
            <Hammer className="w-4 h-4" /> Build AI
          </button>
          <button
            type="button"
            onClick={() => onSetSimpleTab('scan-compare')}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
          >
            <ScanLine className="w-4 h-4 text-[var(--text-main)]" /> Scan &amp; Compare
          </button>
          <button
            type="button"
            onClick={onOpenCostModal}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
          >
            <Calculator className="w-4 h-4" /> Cost: {activeCostAnalysis.totalCostCompact}
          </button>
          <button
            type="button"
            disabled={pdfPending}
            onClick={onDownloadPdf}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4 text-[var(--text-muted)]" />
            <span>{pdfPending ? 'Saving...' : 'PDF'}</span>
          </button>
        </div>
      </div>

      {photoBimPending && (
        <div
          role="progressbar"
          aria-label="Analyzing site photo for 3D BIM reconstruction"
          aria-busy="true"
          className="stitch-card border border-[var(--accent-border)] bg-[var(--bg-panel)] px-4 py-3 type-secondary font-bold text-[var(--text-main)]"
        >
          Reconstructing 3D BIM, conceptual BOQ cost range, and defect candidates...
        </div>
      )}

      {photoBimError && !photoBimPending && (
        <div
          role="alert"
          className="stitch-card border border-rose-700/40 bg-rose-50 text-rose-800 dark:bg-rose-950/75 dark:text-rose-200 px-4 py-3 type-secondary font-bold"
        >
          {photoBimError}
        </div>
      )}

      {photoAnalysis && photoAnalysis.project.id === activeProject.id && (
        <div
          role="region"
          aria-label="Photo to 3D BIM Reconstruction Summary"
          className="stitch-card border border-[var(--accent-border)] bg-[var(--bg-panel)] p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="type-section-heading text-[var(--text-main)]">
                Photo BIM Reconstruction ({photoAnalysis.floors}F{' '}
                {photoAnalysis.footprint_shape.toUpperCase()} ·{' '}
                {photoAnalysis.structural_system.toUpperCase()})
              </span>
              <span className="px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)] type-secondary font-bold">
                {photoAnalysis.analysis_mode === 'gemini_vision'
                  ? 'Gemini Vision + BOQ'
                  : 'OpenCV Photogrammetry + BOQ'}
              </span>
              <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold">
                {photoAnalysis.scale_status === 'calibrated' ? 'Calibrated' : 'Unscaled'} ·{' '}
                {Math.round((photoAnalysis.confidence ?? 0.5) * 100)}% conf
              </span>
            </div>
            <p className="type-secondary text-[var(--text-muted)]">
              {photoAnalysis.accuracy_note ?? photoAnalysis.summary}
            </p>
            <p className="type-secondary cad-tabular text-[var(--text-main)] font-bold">
              {photoAnalysis.cost_label ?? 'Conceptual estimate (screening only), approx +/-30%'}: ₹
              {(
                (photoAnalysis.estimated_cost_inr_low ?? photoAnalysis.estimated_cost_inr * 0.7) /
                1e5
              ).toFixed(1)}
              –
              {(
                (photoAnalysis.estimated_cost_inr_high ?? photoAnalysis.estimated_cost_inr * 1.3) /
                1e5
              ).toFixed(1)}{' '}
              L ($
              {(
                photoAnalysis.estimated_cost_usd_low ??
                Math.round(photoAnalysis.estimated_cost_usd * 0.7)
              ).toLocaleString()}
              –$
              {(
                photoAnalysis.estimated_cost_usd_high ??
                Math.round(photoAnalysis.estimated_cost_usd * 1.3)
              ).toLocaleString()}
              ) · Concrete {photoAnalysis.concrete_m3} m³ · Steel {photoAnalysis.steel_tonnes} t ·{' '}
              {photoAnalysis.defects.length === 0
                ? '0 candidate defects detected'
                : `${photoAnalysis.defects.length} candidate area(s) for human review`}
            </p>
            <p className="type-secondary text-[var(--text-muted)] italic">
              Not a substitute for a licensed structural/civil engineer&apos;s survey.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenCostModal}
              className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold cursor-pointer"
            >
              Cost Breakdown
            </button>
            <button
              type="button"
              onClick={() => onSetSimpleTab('defect-vision')}
              className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] type-secondary font-bold cursor-pointer"
            >
              Review {photoAnalysis.defects.length} Candidate(s)
            </button>
          </div>
        </div>
      )}

      {flaggedCount > 0 && (
        <div
          role="status"
          className="stitch-card border border-[var(--amber-border)] bg-[var(--amber-soft)] p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="type-body font-bold text-[var(--amber-accent)]">
            {flaggedCount} scan {flaggedCount === 1 ? 'deviation' : 'deviations'} flagged. Review
            them before the next stage.
          </span>
          <button
            type="button"
            onClick={() => onSetSimpleTab('scan-compare')}
            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[#9A3412] hover:bg-[#7C2D12] text-white font-bold type-body cad-transition cursor-pointer shrink-0"
          >
            Review issues
          </button>
        </div>
      )}

      {/* 4 Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <div className="stitch-card p-4 flex flex-col justify-between gap-2 h-full">
          <div className="type-secondary text-[var(--text-muted)]">Active building</div>
          <div className="type-section-heading text-[var(--text-main)] truncate">
            {activeProject.name}
          </div>
          <div className="type-secondary text-[var(--text-muted)] truncate">
            {activeProject.location || activeProject.category}
          </div>
        </div>

        <div className="stitch-card p-4 flex items-center justify-between gap-3 h-full">
          <div className="min-w-0 flex flex-col justify-between gap-2">
            <div className="type-secondary text-[var(--text-muted)]">Deviations flagged</div>
            <div className="type-card-number text-[var(--text-main)] truncate">
              {deviations.length > 0 ? `${flaggedCount}` : '0'}
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)] truncate">
              {deviations.length > 0
                ? `${activeProject.level_count} floors · ${activeProject.bim_model_count} BIM · ${activeProject.scan_count} scans`
                : `No scan compared · ${elements.length} BIM parts`}
            </div>
          </div>
          <DonutProgressWidget percent={completionPct} size={56} />
        </div>

        <div className="stitch-card p-4 flex items-center justify-between gap-3 h-full">
          <div className="min-w-0 flex flex-col justify-between gap-2">
            <div className="type-secondary text-[var(--text-muted)]">Alignment error (RMSE)</div>
            <div className="type-card-number text-[var(--text-main)] truncate">
              {latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined
                ? `${(latestRun.inlier_rmse_m * 1000).toFixed(1)} mm`
                : 'Not aligned'}
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)] truncate">
              {latestRun?.fitness !== null && latestRun?.fitness !== undefined
                ? `ICP fitness ${(latestRun.fitness * 100).toFixed(1)}%`
                : 'Open Scan & Compare'}
            </div>
          </div>
          <RadarCoverageWidget percent={coveragePct} size={56} />
        </div>

        <BudgetUtilizationCard
          utilizationPct={budgetUtilPct}
          totalCostCompact={activeCostAnalysis.totalCostCompact}
          spentCompact={spentCompact}
          onClick={onOpenCostModal}
        />
      </div>

      {/* Main 3D Structural Twin + Site Photo & Components */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-col gap-3">
          <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="type-section-heading text-[var(--text-main)]">
                Live 3D structural twin
              </h2>
              <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                {buildingMetrics.widthM} m × {buildingMetrics.depthM} m × {buildingMetrics.heightM}{' '}
                m · {scanPtsLabel} · {rmseDisplay}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onToggleBuildingDimensions();
                  onToggleMeasurementsPanel();
                }}
                className={`min-h-[40px] px-3 py-2 rounded-[8px] border type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer ${
                  showBuildingDimensions || showMeasurementsPanel
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]'
                    : 'bg-[var(--bg-panel)] text-[var(--text-main)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
                }`}
              >
                <Ruler className="w-4 h-4" /> Pillar distances
              </button>
              <button
                type="button"
                onClick={onSave3dSnapshot}
                className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)] cad-transition cursor-pointer flex items-center gap-2"
              >
                <Download className="w-4 h-4" />
                Save 3D PNG
              </button>
            </div>
          </div>

          <div className="relative h-[460px] rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
            <ThreeViewportPane
              paneId="simple-dash-3d"
              mode="3d"
              styleOverride={dashStyleMode}
              levels={levels}
              minimal
            />

            <div className="pointer-events-none absolute top-3 left-3 z-20 inline-flex items-center gap-2 px-3 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)]">
              <span className="w-2 h-2 rounded-[8px] bg-[var(--accent)]" />
              <span>{hasScanTelemetry ? 'Live scan' : '3D BIM twin'}</span>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
              <div className="pointer-events-auto flex flex-wrap items-center gap-1 p-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                {(
                  [
                    { label: '3D', preset: 'Iso' },
                    { label: 'Top', preset: 'Top' },
                    { label: 'Side', preset: 'Left' },
                    { label: 'Front', preset: 'Front' },
                  ] as const
                ).map((cam) => {
                  const activeCam = activeCameraPreset === cam.preset;
                  return (
                    <button
                      key={cam.label}
                      type="button"
                      onClick={() => {
                        onSetActiveCameraPreset(cam.preset);
                        applyPanePreset('simple-dash-3d', cam.preset);
                      }}
                      className={`min-h-[40px] px-3 rounded-[8px] type-secondary cad-transition cursor-pointer ${
                        activeCam
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                          : 'text-[var(--text-main)] hover:bg-[var(--bg-hover)] font-normal'
                      }`}
                    >
                      {cam.label}
                    </button>
                  );
                })}
              </div>

              <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                <button
                  type="button"
                  aria-label="Zoom In 3D"
                  title="Zoom in"
                  onClick={() => zoomPane('simple-dash-3d', 0.82)}
                  className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center text-[var(--text-main)] hover:bg-[var(--bg-hover)] cad-transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Zoom Out 3D"
                  title="Zoom out"
                  onClick={() => zoomPane('simple-dash-3d', 1.22)}
                  className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center text-[var(--text-main)] hover:bg-[var(--bg-hover)] cad-transition cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Toggle Heatmap Overlay"
                  title={
                    dashStyleMode === 'Realistic'
                      ? 'Switch to deviation heatmap'
                      : 'Switch to clean completed view'
                  }
                  onClick={onToggleDashStyleMode}
                  className={`min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center cad-transition cursor-pointer ${
                    dashStyleMode === 'Deviation Heatmap'
                      ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Layers className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="View Fullscreen"
                  title="View fullscreen"
                  onClick={onOpenFullscreen}
                  className="min-h-[40px] min-w-[40px] rounded-[8px] flex items-center justify-center text-[var(--text-main)] hover:bg-[var(--bg-hover)] cad-transition cursor-pointer"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {showMeasurementsPanel && (
            <div className="cad-panel-enter bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-body text-[var(--text-main)] font-bold flex items-center gap-2">
                  <Ruler className="w-4 h-4" /> Dimensions and pillar spans
                </span>
                <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                  W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H{' '}
                  {buildingMetrics.heightM}m · Area {buildingMetrics.footprintAreaM2} m²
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

        {/* Right 4 Cols: Site Photo + Components */}
        <div className="lg:col-span-4 stitch-card overflow-hidden flex flex-col divide-y divide-[var(--border-thin)]">
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="type-section-heading text-[var(--text-main)]">
                Site photo &amp; summary
              </h2>
              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-secondary px-3 py-2 rounded-[8px] flex items-center gap-2 cad-transition">
                    <Upload className="w-4 h-4" />
                    <span>{activeProject.photo_path ? 'Change photo' : 'Add photo'}</span>
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f && activeProject) void onUploadPhoto(activeProject.id, f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {activeProject.photo_path && onDeletePhoto && (
                    <button
                      type="button"
                      aria-label="Remove Photo"
                      onClick={() => void onDeletePhoto(activeProject.id)}
                      className="min-h-[40px] bg-[var(--bg-surface)] hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-[var(--border-thin)] hover:border-rose-700/40 font-bold type-secondary px-3 py-2 rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="bg-[var(--bg-surface)] rounded-[12px] border border-[var(--border-thin)] overflow-hidden flex items-center justify-center h-40">
              {activeProject.photo_path ? (
                <AuthorizedImage
                  src={activeProject.photo_path}
                  alt={activeProject.name}
                  className="w-full h-full object-contain"
                />
              ) : (
                <ShapeBuildingIllustration
                  shape={activeProject.footprint_shape}
                  floors={activeProject.level_count}
                  structuralSystem={activeProject.structural_system}
                />
              )}
            </div>
          </div>

          <div className="p-4 space-y-3 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <span className="type-section-heading text-[var(--text-main)]">
                Building components
              </span>
              <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                {elements.length} parts
              </span>
            </div>
            <div className="relative flex-1 min-h-[260px]">
              <div
                tabIndex={0}
                role="region"
                aria-label="Building components list"
                className="lg:absolute lg:inset-0 max-h-72 lg:max-h-none space-y-2 overflow-y-auto pr-1"
              >
                {elements.slice(0, 150).map((el) => {
                  const dev = deviations.find((d) => d.element_id === el.id);
                  const st = dev?.status ?? 'match';
                  const badge = STATUS_BADGES[st] ?? STATUS_BADGES.uncertain;
                  const statusLabel = dev
                    ? dev.status.charAt(0).toUpperCase() + dev.status.slice(1)
                    : 'Planned';
                  return (
                    <button
                      key={el.id}
                      type="button"
                      onClick={() => onSelectElementAndCompare(el.id)}
                      className="w-full min-h-[44px] text-left bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] rounded-[8px] px-3 py-2 flex items-center justify-between gap-2 cad-transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="type-body font-bold truncate text-[var(--text-main)]">
                          {el.name}
                        </div>
                        <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                          {el.category}
                          {dev?.abs_offset_mm !== null && dev?.abs_offset_mm !== undefined
                            ? ` · ${dev.abs_offset_mm.toFixed(1)} mm`
                            : ''}
                        </div>
                      </div>
                      <span
                        className={`px-3 py-1 rounded-[8px] type-secondary font-bold border shrink-0 ${
                          dev
                            ? badge.pill
                            : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Analytics Row */}
      <div>
        <ProjectAnalyticsChart
          trend={activeProject.trend_4d_json ?? [16, 26, 36, 48, 59, completionPct]}
        />
      </div>
    </div>
  );
});
