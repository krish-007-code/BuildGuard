import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudSun,
  Cpu,
  Download,
  FileText,
  FolderPlus,
  Hammer,
  LayoutDashboard,
  Layers,
  LogOut,
  Maximize2,
  Menu,
  Minus,
  Moon,
  Mountain,
  Paintbrush,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Ruler,
  ScanLine,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Trees,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import type {
  AlignmentRunOut,
  DeviationOut,
  ElementItem,
  Project,
  ProjectTree,
} from '../api/types';
import {
  useWorkstationStore,
  type SimpleTabId,
  type VisualStyle,
} from '../stores/useWorkstationStore';
import {
  buildDraftToFloorsPayload,
  CEMENT_GRADES,
  generateBuildPreviewElements,
  IRON_GRADES,
  PAINT_PALETTES,
  type BuildingShapeType,
  type BuildLayerState,
} from '../viewer/buildDraftUtils';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import {
  applyPanePreset,
  captureSharedViewportSnapshot,
  SharedCanvasHost,
  zoomPane,
} from '../viewer/SharedCanvasHost';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { DefectVisionView } from './DefectVisionView';
import { MaterialCostPanel } from './MaterialCostPanel';
import { ReportsView } from './ReportsView';
import {
  BudgetUtilizationCard,
  DonutProgressWidget,
  ProjectAnalyticsChart,
  RadarCoverageWidget,
  ShapeBuildingIllustration,
} from './StitchWidgets';

interface SimpleWorkstationProps {
  projects: Project[];
  activeProject: Project | null;
  tree: ProjectTree | undefined;
  elements: ElementItem[];
  deviations: DeviationOut[];
  latestRun: AlignmentRunOut | null;
  onLoadBenchmark: () => Promise<void> | void;
  onRunAutoAlign: () => Promise<void> | void;
  onComputeDeviations: () => Promise<void> | void;
  onDeleteProject: (id: string) => Promise<void>;
  onUploadPhoto: (id: string, file: File) => Promise<void>;
  onDeletePhoto?: (id: string) => Promise<void>;
  onOpenAiInspector: () => void;
}

const SIMPLE_TABS: Array<{ id: SimpleTabId; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'projects', label: 'Projects', icon: <Building2 className="w-4 h-4" /> },
  { id: 'build-ai', label: 'Build AI', icon: <Hammer className="w-4 h-4" /> },
  { id: 'scan-compare', label: 'Scan & Compare', icon: <ScanLine className="w-4 h-4" /> },
  { id: 'defect-vision', label: 'DefectVision', icon: <Camera className="w-4 h-4" /> },
  { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
];

const STATUS_BADGES: Record<string, { label: string; color: string; pill: string }> = {
  match: { label: 'Match (<=5mm)', color: '#166534', pill: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-700/30' },
  minor: { label: 'Minor (>5..25mm)', color: '#9A3412', pill: 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-border)]' },
  critical: { label: 'Critical (>25mm)', color: '#991B1B', pill: 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border-rose-700/30' },
  missing: { label: 'Missing', color: '#7A4200', pill: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]' },
  uncertain: { label: 'Uncertain', color: '#57544C', pill: 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]' },
};

const VIEW_MODE_PRESETS: Array<{ label: string; style: VisualStyle; split?: boolean }> = [
  { label: 'Overlay', style: 'Overlay' },
  { label: 'Split', style: 'Deviation Heatmap', split: true },
  { label: 'Heatmap', style: 'Deviation Heatmap' },
  { label: 'BIM', style: 'Realistic' },
  { label: '3D Scan', style: 'Point Cloud' },
  { label: 'Wireframe', style: 'Wireframe' },
];

export function SimpleWorkstation({
  projects,
  activeProject,
  tree,
  elements,
  deviations,
  latestRun,
  onLoadBenchmark: _onLoadBenchmark,
  onRunAutoAlign: _onRunAutoAlign,
  onComputeDeviations: _onComputeDeviations,
  onDeleteProject,
  onUploadPhoto,
  onDeletePhoto,
  onOpenAiInspector,
}: SimpleWorkstationProps) {
  const qc = useQueryClient();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const {
    theme,
    toggleTheme,
    user,
    setUser,
    simpleTab,
    setSimpleTab,
    setUiMode,
    setActiveProjectId,
    selectedElementIds,
    setSelectedElementIds,
    visualStyle,
    setVisualStyle,
    showBuildingDimensions,
    toggleBuildingDimensions,
    activePlanFloor,
    setActivePlanFloor,
    setCreateModalMode,
    setSettingsModalOpen,
    alignmentProgress,
    buildDraft,
    setBuildDraft,
    setBuildDraftDirty,
    surroundings,
    toggleSurroundings,
    openViewport,
    notify,
  } = useWorkstationStore();

  const canEdit = user?.role === 'admin' || user?.role === 'engineer';
  const levels = useMemo(() => tree?.levels ?? [], [tree?.levels]);
  const [splitCompare, setSplitCompare] = useState(false);
  const [floorFilter, setFloorFilter] = useState<string>('all');
  const [reviewComment, setReviewComment] = useState('');
  const [showMeasurementsPanel, setShowMeasurementsPanel] = useState(false);
  const [fullscreenViewOpen, setFullscreenViewOpen] = useState(false);
  const [costModalSource, setCostModalSource] = useState<'active' | 'build-ai' | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [surroundingsOpen, setSurroundingsOpen] = useState(false);
  const [activeCameraPreset, setActiveCameraPreset] = useState<'Iso' | 'Top' | 'Left' | 'Front'>('Iso');
  const [dashStyleMode, setDashStyleMode] = useState<'Realistic' | 'Deviation Heatmap'>('Realistic');

  useEffect(() => {
    if (!fullscreenViewOpen && !costModalSource) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreenViewOpen(false);
        setCostModalSource(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenViewOpen, costModalSource]);

  // Build AI state synced via store so CAD Pro sees constructed designs live
  const buildName = buildDraft.name;
  const buildShape = buildDraft.shape;
  const buildWidth = buildDraft.width;
  const buildDepth = buildDraft.depth;
  const buildFloorHeight = buildDraft.floorHeight;
  const buildPillarsPerFloor = buildDraft.pillarsPerFloor;
  const buildFoundation = buildDraft.foundation;
  const cementGrade = buildDraft.cementGrade;
  const ironGrade = buildDraft.ironGrade;
  const paintWallHex = buildDraft.paintWallHex;
  const paintPillarHex = buildDraft.paintPillarHex;
  const buildFloors = buildDraft.floors;

  const setBuildName = (name: string) => setBuildDraft({ name });
  const setBuildShape = (shape: BuildingShapeType) => setBuildDraft({ shape });
  const setBuildWidth = (width: number) => setBuildDraft({ width });
  const setBuildDepth = (depth: number) => setBuildDraft({ depth });
  const setBuildFloorHeight = (floorHeight: number) => setBuildDraft({ floorHeight });
  const setBuildPillarsPerFloor = (pillarsPerFloor: number) => setBuildDraft({ pillarsPerFloor });
  const setBuildFoundation = (foundation: 'raft' | 'piles' | 'footings') => setBuildDraft({ foundation });
  const setCementGrade = (grade: 'M25' | 'M40' | 'M60') => setBuildDraft({ cementGrade: grade });
  const setIronGrade = (grade: 'Fe500D' | 'Fe550' | 'ISMB') => setBuildDraft({ ironGrade: grade });
  const setPaintWallHex = (hex: string) => setBuildDraft({ paintWallHex: hex });
  const setPaintPillarHex = (hex: string) => setBuildDraft({ paintPillarHex: hex });
  const setBuildFloors = (floors: BuildLayerState[]) => setBuildDraft({ floors });

  // Dashboard summary telemetry query
  const dashQuery = useQuery({
    queryKey: ['dashboard', activeProject?.id],
    queryFn: () => api.getDashboard(activeProject!.id),
    enabled: Boolean(activeProject?.id),
  });

  // Live 3D preview elements generated from Build AI sliders/toggles/paint when Build AI tab is active
  const buildPreviewElements = useMemo<ElementItem[]>(
    () => generateBuildPreviewElements(buildDraft, activeProject?.id ?? 'preview'),
    [buildDraft, activeProject?.id]
  );

  // Filter elements when Floor filter is picked on Scan & Compare
  const filteredScanElements = useMemo(() => {
    if (floorFilter === 'all') return elements;
    return elements.filter((el) => el.level_id === floorFilter);
  }, [elements, floorFilter]);

  const activeCanvasElements =
    simpleTab === 'build-ai' ? buildPreviewElements : filteredScanElements;
  const buildingMetrics = useMemo(
    () => computeBuildingMeasurements(activeCanvasElements, activeProject, levels),
    [activeCanvasElements, activeProject, levels]
  );

  const activeCostAnalysis = useMemo(
    () => computeBuildingMaterialCost(elements, activeProject, levels, { currency: 'INR' }),
    [elements, activeProject, levels]
  );

  const buildCostAnalysis = useMemo(
    () =>
      computeBuildingMaterialCost(buildPreviewElements, activeProject, levels, {
        currency: 'INR',
        cementGrade,
        ironGrade,
        foundation: buildFoundation,
        shape: buildShape,
      }),
    [buildPreviewElements, activeProject, levels, cementGrade, ironGrade, buildFoundation, buildShape]
  );

  const selectedElement =
    elements.find((e) => e.id === selectedElementIds[0]) ?? elements[0] ?? null;
  const selectedDeviation =
    deviations.find((d) => d.element_id === selectedElement?.id) ?? null;

  const elementReviewsQuery = useQuery({
    queryKey: ['element-reviews', activeProject?.id, selectedElement?.id],
    queryFn: () => api.listReviews(activeProject!.id, selectedElement!.id),
    enabled: Boolean(activeProject?.id && selectedElement?.id),
  });

  const reviewMut = useMutation({
    mutationFn: (status: 'Pending' | 'Flagged' | 'Verified') =>
      api.submitReview({
        project_id: activeProject!.id,
        element_id: selectedElement!.id,
        deviation_id: selectedDeviation?.id ?? null,
        status,
        comment: reviewComment.trim(),
      }),
    onSuccess: (rv) => {
      setReviewComment('');
      qc.invalidateQueries({ queryKey: ['element-reviews', activeProject?.id, selectedElement?.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', activeProject?.id] });
      notify(`Saved review: ${rv.status}`);
    },
  });

  const buildSavePromoteMut = useMutation({
    mutationFn: async () => {
      if (!activeProject) throw new Error('Select a project first');
      const floorsPayload = buildDraftToFloorsPayload(buildDraft);

      const saved = await api.saveBuildDesign({
        project_id: activeProject.id,
        name: buildName,
        footprint_shape: buildShape,
        foundation_type: buildFoundation,
        structural_system: 'rcc',
        plot_width: buildWidth,
        plot_depth: buildDepth,
        floors_json: floorsPayload,
      });
      await api.promoteBuildDesign(saved.id);
      return saved;
    },
    onSuccess: (saved) => {
      setBuildDraftDirty(false);
      setFloorFilter('all');
      setSplitCompare(false);
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['project-scans', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['alignment-runs', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['deviations', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['build-designs', activeProject?.id] });
      setVisualStyle('Realistic');
      setSimpleTab('scan-compare');
      notify(`Saved & exported "${saved.name}" as real IFC BIM with matched LiDAR scan!`);
    },
  });

  const pdfDownloadMut = useMutation({
    mutationFn: async () => {
      if (!activeProject) throw new Error('No active project');
      const snap = captureSharedViewportSnapshot();
      const rep = await api.generateReport(
        activeProject.id,
        `${activeProject.name} — Inspection Audit`,
        snap ? [snap] : []
      );
      const blob = await api.downloadReportBlob(rep.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${rep.title}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      qc.invalidateQueries({ queryKey: ['reports', activeProject.id] });
      return rep;
    },
    onSuccess: (rep) => {
      notify(`Downloaded PDF report: ${rep.title}`);
    },
  });

  function handleSave3dSnapshot() {
    const dataUrl = captureSharedViewportSnapshot();
    if (!dataUrl) {
      notify('Open a 3D tab first to capture snapshot.');
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(activeProject?.name ?? 'buildguard').replace(/\s+/g, '_')}_3d.png`;
    a.click();
    notify('Saved 3D viewport PNG snapshot.');
  }

  function addBuildFloor() {
    const n = buildFloors.length + 1;
    const prev = buildFloors[buildFloors.length - 1];
    setBuildFloors([
      ...buildFloors,
      {
        floorNumber: n,
        label: `Floor ${n}`,
        height: buildFloorHeight,
        pillars: true,
        rebar: true,
        slab: true,
        beams: true,
        stairs: prev?.stairs ?? true,
        facade: prev?.facade ?? true,
        furniture: prev?.furniture ?? false,
      },
    ]);
  }

  function removeBuildFloor() {
    if (buildFloors.length <= 1) return;
    setBuildFloors(buildFloors.slice(0, -1));
  }

  function toggleFloorLayer(
    layer: 'pillars' | 'rebar' | 'slab' | 'beams' | 'stairs' | 'facade' | 'furniture'
  ) {
    const lastIdx = buildFloors.length - 1;
    setBuildFloors(
      buildFloors.map((fl, i) => (i === lastIdx ? { ...fl, [layer]: !fl[layer] } : fl))
    );
  }

  function applyGlassAndFurnitureToAll(kind: 'facade' | 'furniture', enabled: boolean) {
    setBuildFloors(buildFloors.map((fl) => ({ ...fl, [kind]: enabled })));
  }

  const dashCounts = dashQuery.data?.status_counts ?? {
    match: 0,
    minor: 0,
    critical: 0,
    missing: 0,
    uncertain: 0,
  };
  const totalHeightM = (buildFloors.length * buildFloorHeight).toFixed(1);
  const gfaM2 = Math.round(buildWidth * buildDepth * buildFloors.length);
  const roughConcreteM3 = Math.round(
    (gfaM2 * 0.28 + buildFloors.length * buildPillarsPerFloor * 0.9) * CEMENT_GRADES[cementGrade].factor
  );
  const roughSteelT = Math.round(roughConcreteM3 * 0.115 * IRON_GRADES[ironGrade].factor);

  const activeTopFloor = buildFloors[buildFloors.length - 1];
  const currentReview = elementReviewsQuery.data?.[0] ?? null;

  // Derived Stitch Overview telemetry from stored DB & LiDAR runs
  const totalChecked =
    (dashCounts.match ?? 0) +
    (dashCounts.minor ?? 0) +
    (dashCounts.critical ?? 0) +
    (dashCounts.missing ?? 0) +
    (dashCounts.uncertain ?? 0);
  const completionPct =
    totalChecked > 0
      ? Math.max(
          Math.round(((dashCounts.match ?? 0) / totalChecked) * 100),
          Math.round(activeProject?.progress_4d ?? 0)
        )
      : Math.round(activeProject?.progress_4d ?? 72);

  const avgScanCoverage =
    deviations.length > 0
      ? Math.round(
          (deviations.reduce((acc, d) => acc + (d.coverage_ratio ?? 0), 0) / deviations.length) * 100
        )
      : latestRun?.fitness !== null && latestRun?.fitness !== undefined
      ? Math.round(latestRun.fitness * 100)
      : Math.round(activeProject?.health_score ?? 86);
  const coveragePct = Math.max(0, Math.min(100, avgScanCoverage));

  const budgetUtilPct = useMemo(() => {
    if (!elements.length) return 63;
    const verifiedRatio = deviations.length > 0 ? completionPct : Math.round(activeProject?.progress_4d ?? 63);
    return Math.max(18, Math.min(96, Math.round(verifiedRatio * 0.88 + 6)));
  }, [elements.length, deviations.length, completionPct, activeProject?.progress_4d]);

  const spentNumeric = Math.round((activeCostAnalysis.totalCostNumeric || 0) * (budgetUtilPct / 100));
  const spentCompact =
    spentNumeric >= 1e7
      ? `₹${(spentNumeric / 1e7).toFixed(2)} Cr`
      : `₹${(spentNumeric / 1e5).toFixed(1)} L`;

  const totalScanPoints = useMemo(
    () => (tree?.scans ?? []).reduce((acc, s) => acc + (s.point_count ?? 0), 0),
    [tree?.scans]
  );
  const scanPtsLabel =
    totalScanPoints >= 1_000_000
      ? `${(totalScanPoints / 1_000_000).toFixed(1)}M pts`
      : totalScanPoints >= 1000
      ? `${(totalScanPoints / 1000).toFixed(1)}k pts`
      : `${Math.max(elements.length * 420, 1240).toLocaleString()} pts`;
  const rmseMm =
    latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined
      ? latestRun.inlier_rmse_m * 1000
      : activeProject?.rms_error_mm ?? 2.1;

  const sidebarContent = (isDrawer: boolean) => (
    <div className="flex flex-col h-full justify-between stitch-sidebar select-none">
      <div className="p-4 space-y-4">
        {/* Brand Block */}
        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-[8px] bg-[#232420] border border-[#34352F] flex items-center justify-center text-[#F7CE1E] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            {(!sidebarCollapsed || isDrawer) && (
              <div className="min-w-0">
                <div className="type-section-heading text-white truncate">
                  BuildGuard AI
                </div>
                <div className="type-secondary text-[#D1CFC7] truncate">
                  BIM × LiDAR Workstation
                </div>
              </div>
            )}
          </div>
          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close Navigation"
              className="min-h-[40px] min-w-[40px] p-2 rounded-[8px] text-[var(--sidebar-text)] hover:text-white hover:bg-[var(--sidebar-hover)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Primary 6 Engineering Tabs */}
        <nav aria-label="Primary Navigation" className="space-y-2">
          {SIMPLE_TABS.map((t) => {
            const active = simpleTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSimpleTab(t.id);
                  if (isDrawer) setMobileNavOpen(false);
                }}
                title={t.label}
                className={`w-full min-h-[44px] flex items-center gap-3 px-4 py-2 rounded-[8px] type-body cad-transition cursor-pointer ${
                  active
                    ? 'stitch-nav-active'
                    : 'font-normal text-[var(--sidebar-text)] hover:text-white hover:bg-[var(--sidebar-hover)]'
                }`}
              >
                <span className="shrink-0">{t.icon}</span>
                {(!sidebarCollapsed || isDrawer) && <span className="truncate">{t.label}</span>}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen flex bg-[var(--bg-app)] text-[var(--text-main)] overflow-hidden">
      {/* Desktop Collapsible Left Sidebar */}
      {!fullscreenViewOpen && (
        <aside
          className={`hidden md:block shrink-0 transition-all duration-150 ${
            sidebarCollapsed ? 'w-[76px]' : 'w-[256px]'
          }`}
        >
          {sidebarContent(false)}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileNavOpen && !fullscreenViewOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 md:hidden flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <aside className="w-[272px] h-full cad-panel-enter">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Right Shell Column: Top Header + Canvas Host */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {!fullscreenViewOpen && (
          <header className="shrink-0 z-30 min-h-[56px] px-4 sm:px-6 py-2 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                aria-label="Open Navigation Menu"
                onClick={() => setMobileNavOpen(true)}
                className="md:hidden min-h-[40px] min-w-[40px] rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] flex items-center justify-center text-[var(--text-main)] cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>

              <button
                type="button"
                aria-label="Toggle Sidebar"
                onClick={() => setSidebarCollapsed((v) => !v)}
                className="hidden md:flex min-h-[40px] min-w-[40px] rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] items-center justify-center text-[var(--text-main)] cad-transition cursor-pointer"
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>

              <span className="hidden sm:inline-flex items-center gap-2 type-secondary text-[var(--text-muted)]">
                <span className="w-2 h-2 rounded-[8px] bg-[var(--accent)]" />
                <span>BIM / FPFH</span>
              </span>

              {activeProject?.is_demo && (
                <span className="hidden sm:inline-flex whitespace-nowrap shrink-0 px-3 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] rounded-[8px]">
                  Demo data
                </span>
              )}
            </div>

            {/* Right Header Utility Controls */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="min-h-[40px] px-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] flex items-center gap-2 cad-transition min-w-0">
                <Building2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <select
                  aria-label="Active Project"
                  value={activeProject?.id ?? ''}
                  onChange={(e) => setActiveProjectId(e.target.value)}
                  className="min-h-[38px] bg-transparent type-secondary font-bold text-[var(--text-main)] max-w-[120px] sm:max-w-[200px] focus:outline-none cursor-pointer"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[var(--bg-panel)] text-[var(--text-main)]">
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (simpleTab === 'build-ai') openViewport('3d-view');
                  setUiMode('pro');
                }}
                className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-body font-bold flex items-center gap-2 cad-transition cursor-pointer"
                title="Switch to full CAD Workstation with Project Browser, Section Box & Measurements"
              >
                <Wrench className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">CAD Pro</span>
              </button>

              <button
                type="button"
                onClick={() => setSettingsModalOpen(true)}
                aria-label="Thresholds"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] cad-transition cursor-pointer"
                title="Deviation threshold settings"
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle Light/Dark Theme"
                className="min-h-[40px] min-w-[40px] rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center justify-center cad-transition cursor-pointer"
                title="Toggle light or dark theme"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-[var(--accent)]" />
                ) : (
                  <Moon className="w-4 h-4 text-[var(--text-main)]" />
                )}
              </button>

              <button
                type="button"
                aria-label="Sign Out"
                onClick={() => {
                  setStoredToken(null);
                  qc.clear();
                  setUser(null);
                }}
                className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-rose-50 hover:text-rose-800 hover:border-rose-700/40 border border-[var(--border-thin)] flex items-center gap-2 type-secondary font-bold cad-transition cursor-pointer"
                title={`Signed in as ${user?.full_name} (${user?.role}) — Sign Out`}
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden xl:inline">
                  {user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : 'User'}
                </span>
              </button>
            </div>
          </header>
        )}

      {/* Main Content Host with Single Shared WebGL Renderer Behind 3D Slots */}
      <div className="relative flex-1 min-h-0 stitch-blueprint-bg">
        <SharedCanvasHost
          project={activeProject}
          levels={levels}
          elements={activeCanvasElements}
          hostRef={hostRef}
        />

        <div
          ref={hostRef}
          className="relative z-10 w-full h-full overflow-y-auto"
        >

        {fullscreenViewOpen ? (
          <div className="fixed inset-0 z-40 bg-transparent">
            <ThreeViewportPane
              paneId="simple-fullscreen-3d"
              mode="3d"
              styleOverride={simpleTab === 'build-ai' ? 'Realistic' : visualStyle}
              levels={levels}
              minimal
            />
            <button
              type="button"
              onClick={() => setFullscreenViewOpen(false)}
              className="fixed top-4 left-4 z-50 min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-main)] type-body font-bold flex items-center gap-2 cad-transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[var(--accent)]" />
              <span>Back</span>
            </button>
          </div>
        ) : (
        <main className="relative z-10 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
          {alignmentProgress && (
            <div className="cad-panel-enter stitch-card p-4 flex items-center gap-3 type-secondary cad-tabular">
              <span className="font-bold text-[var(--accent)]">
                Aligning scan ({alignmentProgress.stage}): {alignmentProgress.progress}%
              </span>
              <div className="flex-1 h-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] overflow-hidden">
                <div
                  style={{ width: `${alignmentProgress.progress}%` }}
                  className="h-full bg-[var(--accent-bg)] cad-transition"
                />
              </div>
            </div>
          )}

          {/* TAB 1: DASHBOARD */}
          {simpleTab === 'dashboard' && activeProject && (
            <div className="space-y-4 cad-panel-enter">
              {/* Overview Title & Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="type-page-title text-[var(--text-main)]">
                    Construction Overview
                  </h1>
                  <p className="type-secondary text-[var(--text-muted)] mt-1">
                    {activeProject.name}{activeProject.is_demo ? ' · Demo data' : ''}
                  </p>
                </div>

                {/* 4 Quick Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSimpleTab('build-ai')}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
                  >
                    <Hammer className="w-4 h-4" /> Build AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimpleTab('scan-compare')}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
                  >
                    <ScanLine className="w-4 h-4 text-[var(--text-main)]" /> Scan &amp; Compare
                  </button>
                  <button
                    type="button"
                    onClick={() => setCostModalSource('active')}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
                  >
                    <Calculator className="w-4 h-4" /> Cost: {activeCostAnalysis.totalCostCompact}
                  </button>
                  <button
                    type="button"
                    disabled={pdfDownloadMut.isPending}
                    onClick={() => pdfDownloadMut.mutate()}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
                  >
                    <FileText className="w-4 h-4 text-[var(--text-muted)]" />
                    <span>{pdfDownloadMut.isPending ? 'Saving...' : 'PDF'}</span>
                  </button>
                </div>
              </div>

              {(() => {
                const flaggedCount =
                  (dashCounts.minor ?? 0) + (dashCounts.critical ?? 0) + (dashCounts.missing ?? 0);
                if (flaggedCount <= 0) return null;
                return (
                  <div className="stitch-card border border-[var(--amber-border)] bg-[var(--amber-soft)] p-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="type-body font-bold text-[var(--amber-accent)]">
                      {flaggedCount} scan {flaggedCount === 1 ? 'deviation' : 'deviations'} flagged. Review them before the next stage.
                    </span>
                    <button
                      type="button"
                      onClick={() => setSimpleTab('scan-compare')}
                      className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[#9A3412] hover:bg-[#7C2D12] text-white font-bold type-body cad-transition cursor-pointer shrink-0"
                    >
                      Review issues
                    </button>
                  </div>
                );
              })()}

              {/* 4 Overview Cards (equal heights, left-aligned) */}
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
                    <div className="type-secondary text-[var(--text-muted)]">
                      Deviations flagged
                    </div>
                    <div className="type-card-number text-[var(--text-main)] truncate">
                      {deviations.length > 0
                        ? `${(dashCounts.minor ?? 0) + (dashCounts.critical ?? 0) + (dashCounts.missing ?? 0)}`
                        : `${elements.length}`}
                    </div>
                    <div className="type-secondary cad-tabular text-[var(--text-muted)] truncate">
                      {activeProject.level_count} floors · {activeProject.bim_model_count} BIM · {activeProject.scan_count} scans
                    </div>
                  </div>
                  <DonutProgressWidget percent={completionPct} size={56} />
                </div>

                <div className="stitch-card p-4 flex items-center justify-between gap-3 h-full">
                  <div className="min-w-0 flex flex-col justify-between gap-2">
                    <div className="type-secondary text-[var(--text-muted)]">
                      Alignment error (RMSE)
                    </div>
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
                  onClick={() => setCostModalSource('active')}
                />
              </div>

              {/* Main 3D Structural Twin + Site Photo & Components */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-col gap-3">
                  <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="type-section-heading text-[var(--text-main)]">
                        Live 3D structural twin
                      </div>
                      <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                        {buildingMetrics.widthM} m × {buildingMetrics.depthM} m × {buildingMetrics.heightM} m · {scanPtsLabel} · ±{rmseMm.toFixed(1)} mm
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          toggleBuildingDimensions();
                          setShowMeasurementsPanel((v) => !v);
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
                        onClick={handleSave3dSnapshot}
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

                    {/* Top-Left Live Scan Pill */}
                    <div className="pointer-events-none absolute top-3 left-3 z-20 inline-flex items-center gap-2 px-3 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)]">
                      <span className="w-2 h-2 rounded-[8px] bg-[var(--accent)]" />
                      <span>Live scan</span>
                    </div>

                    {/* Bottom Overlay Controls (wrap neatly without overlapping on mobile) */}
                    <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
                      <div className="pointer-events-auto flex flex-wrap items-center gap-1 p-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        {([
                          { label: '3D', preset: 'Iso' },
                          { label: 'Top', preset: 'Top' },
                          { label: 'Side', preset: 'Left' },
                          { label: 'Front', preset: 'Front' },
                        ] as const).map((cam) => {
                          const activeCam = activeCameraPreset === cam.preset;
                          return (
                            <button
                              key={cam.label}
                              type="button"
                              onClick={() => {
                                setActiveCameraPreset(cam.preset);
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
                          title={dashStyleMode === 'Realistic' ? 'Switch to deviation heatmap' : 'Switch to clean completed view'}
                          onClick={() =>
                            setDashStyleMode((m) => (m === 'Realistic' ? 'Deviation Heatmap' : 'Realistic'))
                          }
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
                          onClick={() => setFullscreenViewOpen(true)}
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
                          W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H {buildingMetrics.heightM}m · Area {buildingMetrics.footprintAreaM2} m²
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {buildingMetrics.pillarPairs.map((pair, idx) => (
                          <div key={idx} className="p-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px]">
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

                {/* Right 4 Cols: Site Photo (Add / Remove) + Components */}
                <div className="lg:col-span-4 stitch-card overflow-hidden flex flex-col divide-y divide-[var(--border-thin)]">
                  <div className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="type-section-heading text-[var(--text-main)]">Site photo &amp; summary</h2>
                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="cursor-pointer min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-secondary px-3 py-2 rounded-[8px] flex items-center gap-2 cad-transition">
                            <Upload className="w-4 h-4" />
                            <span>{activeProject.photo_path ? 'Change photo' : 'Add photo'}</span>
                            <input
                              type="file"
                              accept=".png,.jpg,.jpeg,.webp"
                              className="hidden"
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
                              className="min-h-[40px] bg-[var(--bg-surface)] hover:bg-rose-50 text-rose-800 border border-[var(--border-thin)] hover:border-rose-700/40 font-bold type-secondary px-3 py-2 rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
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
                        <img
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
                      <span className="type-section-heading text-[var(--text-main)]">Building components</span>
                      <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                        {elements.length} parts
                      </span>
                    </div>
                    <div className="relative flex-1 min-h-[260px]">
                      <div className="lg:absolute lg:inset-0 max-h-72 lg:max-h-none space-y-2 overflow-y-auto pr-1">
                      {elements.slice(0, 60).map((el) => {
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
                            onClick={() => {
                              setSelectedElementIds([el.id]);
                              setSimpleTab('scan-compare');
                            }}
                            className="w-full min-h-[44px] text-left bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] rounded-[8px] px-3 py-2 flex items-center justify-between gap-2 cad-transition cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="type-body font-bold truncate text-[var(--text-main)]">{el.name}</div>
                              <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                                {el.category}
                                {dev?.abs_offset_mm !== null && dev?.abs_offset_mm !== undefined
                                  ? ` · ${dev.abs_offset_mm.toFixed(1)} mm`
                                  : ''}
                              </div>
                            </div>
                            <span
                              className={`px-3 py-1 rounded-[8px] type-secondary font-bold border shrink-0 ${
                                dev ? badge.pill : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]'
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

              {/* Bottom Analytics Row: Full-width Planned vs Actual Chart */}
              <div>
                <ProjectAnalyticsChart
                  trend={activeProject.trend_4d_json ?? [16, 26, 36, 48, 59, completionPct]}
                />
              </div>
            </div>
          )}

          {/* TAB 2: PROJECTS */}
          {simpleTab === 'projects' && (
            <div className="space-y-4 cad-panel-enter">
              <div className="stitch-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="type-page-title text-[var(--text-main)]">Projects &amp; structural twins</h2>
                  <p className="type-body text-[var(--text-muted)] mt-1">
                    Choose a project to open its 3D Scan &amp; Compare workspace or annotate site defects.
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setCreateModalMode('template')}
                    className="min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body px-4 py-2 rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4" />
                    + New project &amp; photo
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
                {projects.map((p) => {
                  const isSelected = p.id === activeProject?.id;
                  return (
                    <div
                      key={p.id}
                      className={`stitch-card overflow-hidden flex flex-col justify-between h-full cad-transition ${
                        isSelected ? 'border-[var(--border-strong)]' : ''
                      }`}
                    >
                      <div>
                        <div className="relative h-44 bg-[var(--bg-surface)] flex items-center justify-center border-b border-[var(--border-thin)] overflow-hidden">
                          {p.photo_path ? (
                            <>
                              <img
                                src={p.photo_path}
                                alt={p.name}
                                className="w-full h-full object-contain"
                              />
                              {canEdit && onDeletePhoto && (
                                <button
                                  type="button"
                                  onClick={() => void onDeletePhoto(p.id)}
                                  className="min-h-[40px] absolute bottom-2 right-2 px-3 py-1 rounded-[8px] type-secondary font-bold bg-[var(--bg-panel)] hover:bg-rose-50 text-rose-800 border border-rose-700/30 flex items-center gap-1 cad-transition cursor-pointer"
                                  title="Remove uploaded photo and show shape model"
                                >
                                  <Trash2 className="w-4 h-4" /> Remove photo
                                </button>
                              )}
                            </>
                          ) : (
                            <ShapeBuildingIllustration
                              shape={p.footprint_shape}
                              floors={p.level_count}
                              structuralSystem={p.structural_system}
                            />
                          )}
                          <span className="absolute top-2 left-2 px-3 py-1 rounded-[8px] type-secondary font-bold bg-[var(--bg-panel)] text-[var(--text-main)] border border-[var(--border-thin)]">
                            {p.category}
                          </span>
                          {p.is_demo && (
                            <span className="absolute top-2 right-2 px-3 py-1 rounded-[8px] type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">
                              Demo data
                            </span>
                          )}
                        </div>
                        <div className="p-4 space-y-1">
                          <h3 className="type-section-heading text-[var(--text-main)]">{p.name}</h3>
                          <p className="type-secondary text-[var(--text-muted)]">
                            {p.location || 'Fictional site'} · <span className="cad-tabular">{p.level_count}</span> floors · <span className="cad-tabular">{p.element_count}</span> parts
                          </p>
                          <p className="type-secondary cad-tabular text-[var(--text-muted)]">
                            Plot {p.plot_width}m × {p.plot_depth}m · {p.foundation_type} foundation
                          </p>
                        </div>
                      </div>

                      <div className="px-4 pb-4 pt-3 flex items-center justify-between gap-2 border-t border-[var(--border-thin)]">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProjectId(p.id);
                              setSimpleTab('scan-compare');
                            }}
                            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body cad-transition cursor-pointer"
                          >
                            3D Scan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProjectId(p.id);
                              setSimpleTab('defect-vision');
                            }}
                            className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] font-bold type-body text-[var(--text-main)] cad-transition cursor-pointer"
                          >
                            Defects
                          </button>
                        </div>
                        {canEdit && projects.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => onDeleteProject(p.id)}
                            className="min-h-[40px] min-w-[40px] p-2 rounded-[8px] hover:bg-rose-50 text-rose-800 flex items-center justify-center cad-transition cursor-pointer"
                            title="Delete project"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: BUILD AI (Single-Frame Split Studio: Left Controls, Right 3D Animation) */}
          {simpleTab === 'build-ai' && activeProject && (
            <div className="grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100vh-112px)] lg:min-h-[580px] gap-4 cad-panel-enter items-stretch">
              <div className="lg:col-span-5 stitch-card overflow-hidden flex flex-col lg:h-full min-w-0">
                {/* Band 1: Pinned Header */}
                <div className="shrink-0 p-3 border-b border-[var(--border-thin)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="type-section-heading text-[var(--text-main)] truncate">
                      Build AI — Easy floor builder
                    </h2>
                    <p className="type-secondary text-[var(--text-muted)]">
                      Adjust specs on the left and inspect 3D live.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setBuildFloors([
                        { floorNumber: 1, label: 'Floor 1 (Ground)', height: 3.5, pillars: true, rebar: true, slab: true, beams: false, stairs: true, facade: true, furniture: false },
                      ])
                    }
                    className="min-h-[40px] px-3 rounded-[8px] bg-transparent hover:bg-rose-50 border border-[var(--border-thin)] hover:border-rose-700/40 text-rose-800 type-secondary font-bold cad-transition shrink-0 cursor-pointer"
                  >
                    Reset 1F
                  </button>
                </div>

                {/* Scrollable Middle Workbench Controls (stays within the single viewport frame) */}
                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-thin)]">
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
                        <label className="block type-secondary text-[var(--text-muted)] mb-1">Scheme name</label>
                        <input
                          value={buildName}
                          onChange={(e) => setBuildName(e.target.value)}
                          className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-3 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                        />
                      </div>

                      <div>
                        <label className="block type-secondary text-[var(--text-muted)] mb-1">Building shape</label>
                        <select
                          aria-label="Building Shape"
                          value={buildShape}
                          onChange={(e) => setBuildShape(e.target.value as BuildingShapeType)}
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
                        <label className="block type-secondary text-[var(--text-muted)] mb-1">Foundation</label>
                        <select
                          aria-label="Foundation"
                          value={buildFoundation}
                          onChange={(e) => setBuildFoundation(e.target.value as typeof buildFoundation)}
                          className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                        >
                          <option value="raft">Raft / Mat</option>
                          <option value="piles">Deep Piles</option>
                          <option value="footings">Isolated Footings</option>
                        </select>
                      </div>

                      <div>
                        <label className="block type-secondary text-[var(--text-muted)] mb-1">Cement mix</label>
                        <select
                          aria-label="Cement Mix"
                          value={cementGrade}
                          onChange={(e) => {
                            const g = e.target.value as typeof cementGrade;
                            setCementGrade(g);
                            setPaintWallHex(CEMENT_GRADES[g].colorHex);
                          }}
                          className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] px-2 type-secondary text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                        >
                          <option value="M25">M25 Grey Cement</option>
                          <option value="M40">M40 Precast Concrete</option>
                          <option value="M60">M60 High-Strength White</option>
                        </select>
                      </div>

                      <div>
                        <label className="block type-secondary text-[var(--text-muted)] mb-1">Iron / Steel grade</label>
                        <select
                          aria-label="Iron Grade"
                          value={ironGrade}
                          onChange={(e) => setIronGrade(e.target.value as typeof ironGrade)}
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
                          <label className="type-secondary text-[var(--text-muted)]">Width</label>
                          <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">{buildWidth} m</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={28}
                          step={1}
                          value={buildWidth}
                          onChange={(e) => setBuildWidth(Number(e.target.value))}
                          className="cad-slider"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="type-secondary text-[var(--text-muted)]">Depth</label>
                          <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">{buildDepth} m</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={28}
                          step={1}
                          value={buildDepth}
                          onChange={(e) => setBuildDepth(Number(e.target.value))}
                          className="cad-slider"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="type-secondary text-[var(--text-muted)]">Floor height</label>
                          <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">{buildFloorHeight.toFixed(1)} m</span>
                        </div>
                        <input
                          type="range"
                          min={2.8}
                          max={5.0}
                          step={0.1}
                          value={buildFloorHeight}
                          onChange={(e) => setBuildFloorHeight(Number(e.target.value))}
                          className="cad-slider"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="type-secondary text-[var(--text-muted)]">Pillars / floor</label>
                          <span className="type-secondary font-bold cad-tabular text-[var(--text-main)]">{buildPillarsPerFloor}</span>
                        </div>
                        <input
                          type="range"
                          min={4}
                          max={12}
                          step={2}
                          value={buildPillarsPerFloor}
                          onChange={(e) => setBuildPillarsPerFloor(Number(e.target.value))}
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
                          onClick={addBuildFloor}
                          className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-secondary flex items-center gap-1 cad-transition cursor-pointer"
                        >
                          <Plus className="w-4 h-4" /> Add floor
                        </button>
                        <button
                          type="button"
                          onClick={removeBuildFloor}
                          className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold cad-transition cursor-pointer"
                        >
                          - Floor
                        </button>
                      </div>
                    </div>

                    {/* Element Selector Chips */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          ['pillars', `Pillars (${buildPillarsPerFloor})`],
                          ['rebar', 'Iron rebar'],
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
                            onClick={() => toggleFloorLayer(key)}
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

                    {/* Paint Building Material Sample Chips */}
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
                              onChange={(e) => setPaintWallHex(e.target.value)}
                              className="w-8 h-6 bg-transparent border border-[var(--border-strong)] rounded-[8px] cursor-pointer"
                            />
                          </label>
                          <label className="flex items-center gap-2 type-secondary text-[var(--text-muted)] cursor-pointer">
                            <span>Pillar</span>
                            <input
                              type="color"
                              aria-label="Paint Pillar Color"
                              value={paintPillarHex}
                              onChange={(e) => setPaintPillarHex(e.target.value)}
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
                                setPaintWallHex(pal.wall);
                                setPaintPillarHex(pal.pillar);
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

                    {/* Action Row: Glass + Surroundings (Trees / Land / Sky) */}
                    <div className="pt-2 border-t border-[var(--border-thin)] space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            applyGlassAndFurnitureToAll(
                              'facade',
                              !buildFloors.every((f) => f.facade)
                            )
                          }
                          className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)] cad-transition cursor-pointer"
                        >
                          {buildFloors.every((f) => f.facade) ? 'Remove all glass' : 'Glass all sides'}
                        </button>

                        <button
                          type="button"
                          aria-label="Surroundings Options"
                          aria-expanded={surroundingsOpen}
                          onClick={() => setSurroundingsOpen((v) => !v)}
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
                                const n = [surroundings.trees, surroundings.land, surroundings.sky].filter(Boolean).length;
                                return n > 0 ? ` (${n})` : '';
                              })()}
                            </span>
                          </span>
                          <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${surroundingsOpen ? 'rotate-180' : ''}`} />
                        </button>
                      </div>

                      {surroundingsOpen && (
                        <div className="grid grid-cols-3 gap-2 p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-strong)] cad-panel-enter">
                          {([
                            { key: 'trees', label: 'Trees', icon: <Trees className="w-4 h-4 shrink-0" /> },
                            { key: 'land', label: 'Land', icon: <Mountain className="w-4 h-4 shrink-0" /> },
                            { key: 'sky', label: 'Sky', icon: <CloudSun className="w-4 h-4 shrink-0" /> },
                          ] as const).map((opt) => {
                            const activeOpt = surroundings[opt.key];
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => toggleSurroundings(opt.key)}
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

                {/* Band 5: Pinned Bottom Telemetry & Primary/Secondary CTAs */}
                <div className="shrink-0 p-3 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-thin)] text-left sm:text-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-2">
                    <div className="px-2 py-1">
                      <div className="type-secondary text-[var(--text-muted)]">Height</div>
                      <div className="type-secondary font-bold cad-tabular text-[var(--text-main)]">
                        {buildFloors.length}F · {totalHeightM}m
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

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canEdit || buildSavePromoteMut.isPending}
                      onClick={() => buildSavePromoteMut.mutate()}
                      className="min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body px-3 py-1 rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
                    >
                      {buildSavePromoteMut.isPending ? 'Saving and opening 3D...' : 'Build & Open 3D View'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullscreenViewOpen(true)}
                      className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body px-3 py-1 rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer"
                    >
                      <Maximize2 className="w-4 h-4" /> View fullscreen
                    </button>
                    <button
                      type="button"
                      onClick={() => setCostModalSource('build-ai')}
                      className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-secondary px-3 py-1 rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer"
                    >
                      <Calculator className="w-4 h-4" /> Analyze materials &amp; cost
                    </button>
                    <button
                      type="button"
                      onClick={handleSave3dSnapshot}
                      className="min-h-[40px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-secondary px-3 py-1 rounded-[8px] cad-transition cursor-pointer"
                    >
                      Download 3D PNG
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Column: Full-Height Live 3D Building Animation Preview */}
              <div className="lg:col-span-7 bg-transparent border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-col gap-3 lg:h-full min-w-0">
                <div className="shrink-0 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="type-section-heading text-[var(--text-main)] truncate">
                      Live 3D preview: {buildName}
                    </span>
                    <span className="px-3 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular type-secondary text-[var(--text-main)]">
                      {buildingMetrics.widthM} m × {buildingMetrics.depthM} m × {buildingMetrics.heightM} m ({gfaM2} m²)
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        toggleBuildingDimensions();
                        setShowMeasurementsPanel((v) => !v);
                      }}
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
                  <div className="shrink-0 max-h-40 overflow-y-auto cad-panel-enter bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="type-body text-[var(--text-main)] font-bold flex items-center gap-2">
                        <Ruler className="w-4 h-4" /> Pillar-to-pillar distances
                      </span>
                      <span className="type-secondary cad-tabular text-[var(--text-muted)]">
                        Width: {buildingMetrics.widthM}m · Depth: {buildingMetrics.depthM}m · Height: {buildingMetrics.heightM}m · Bay: {buildingMetrics.minPillarSpacingM ?? '—'}–{buildingMetrics.maxPillarSpacingM ?? '—'} m
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                      {buildingMetrics.pillarPairs.map((pair, idx) => (
                        <div key={idx} className="p-2 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px]">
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
            </div>
          )}

          {/* TAB 4: SCAN & COMPARE */}
          {simpleTab === 'scan-compare' && activeProject && (
            <div className="space-y-4 cad-panel-enter">
              {/* View Mode Pills, Floor Filter & Color Legend */}
              <div className="stitch-card p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[var(--accent)]" />
                    <select
                      aria-label="Filter by Floor"
                      value={floorFilter}
                      onChange={(e) => {
                        setFloorFilter(e.target.value);
                        const lvlIdx = levels.findIndex((l) => l.id === e.target.value);
                        if (lvlIdx >= 0) setActivePlanFloor(levels[lvlIdx].floor_number);
                      }}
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
                          onClick={() => {
                            setSplitCompare(Boolean(preset.split));
                            setVisualStyle(preset.style);
                          }}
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

                {/* Color Legend & AI Inspector */}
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
                          {buildingMetrics.widthM} m × {buildingMetrics.depthM} m × {buildingMetrics.heightM} m
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            toggleBuildingDimensions();
                            setShowMeasurementsPanel((v) => !v);
                          }}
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
                          onClick={handleSave3dSnapshot}
                          className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] type-secondary font-bold text-[var(--text-main)] cad-transition cursor-pointer"
                        >
                          Save 3D PNG
                        </button>
                        <button
                          type="button"
                          onClick={() => setCostModalSource('active')}
                          className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer"
                          title="Analyze materials and construction cost"
                        >
                          <Calculator className="w-4 h-4" /> Cost: {activeCostAnalysis.totalCostCompact}
                        </button>
                        <button
                          type="button"
                          onClick={() => setFullscreenViewOpen(true)}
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
                        mode="3d"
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
                            W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H {buildingMetrics.heightM}m · Range{' '}
                            {buildingMetrics.minPillarSpacingM ?? '—'}–{buildingMetrics.maxPillarSpacingM ?? '—'} m
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {buildingMetrics.pillarPairs.map((pair, idx) => (
                            <div key={idx} className="p-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px]">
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
                              <h3 className="type-section-heading text-[var(--text-main)]">Part inspection</h3>
                              <span
                                className={`px-3 py-1 rounded-[8px] type-secondary font-bold border ${
                                  selectedDeviation
                                    ? (STATUS_BADGES[selectedDeviation.status] ?? STATUS_BADGES.uncertain).pill
                                    : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]'
                                }`}
                              >
                                {selectedDeviation
                                  ? selectedDeviation.status.charAt(0).toUpperCase() + selectedDeviation.status.slice(1)
                                  : 'Not compared'}
                              </span>
                            </div>

                            <select
                              aria-label="Inspect Element"
                              value={selectedElement.id}
                              onChange={(e) => setSelectedElementIds([e.target.value])}
                              className="w-full min-h-[40px] bg-[var(--bg-app)] border border-[var(--border-strong)] rounded-[8px] px-3 type-secondary font-bold focus:outline-none focus:border-[var(--accent-border)]"
                            >
                              {elements.map((el) => {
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
                            <div className="type-section-heading text-[var(--text-main)]">Spatial telemetry</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-3 type-secondary">
                              <div>
                                <div className="text-[var(--text-muted)]">Planned position</div>
                                <div className="cad-tabular font-bold mt-1 text-[var(--text-main)]">
                                  {selectedElement.planned_x.toFixed(2)}, {selectedElement.planned_y.toFixed(2)}, {selectedElement.planned_z.toFixed(2)} m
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
                              <span className="type-section-heading text-[var(--text-main)]">Engineer sign-off</span>
                              <span className="type-secondary font-bold text-[var(--text-main)]">
                                {currentReview ? currentReview.status : 'Pending'}
                              </span>
                            </div>
                            <input
                              value={reviewComment}
                              onChange={(e) => setReviewComment(e.target.value)}
                              disabled={!canEdit}
                              placeholder="Optional note for report..."
                              className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
                            />
                            <div className="grid grid-cols-3 gap-2">
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Verified')}
                                className="min-h-[40px] px-2 rounded-[8px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-700/30 type-secondary font-bold flex items-center justify-center gap-1 cad-transition cursor-pointer disabled:opacity-45"
                              >
                                <CheckCircle2 className="w-4 h-4" /> Verify
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Flagged')}
                                className="min-h-[40px] px-2 rounded-[8px] bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-700/30 type-secondary font-bold cad-transition cursor-pointer disabled:opacity-45"
                              >
                                Flag
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Pending')}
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
                            disabled={!canEdit || pdfDownloadMut.isPending}
                            onClick={() => pdfDownloadMut.mutate()}
                            className="w-full min-h-[40px] px-4 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body cad-transition cursor-pointer disabled:opacity-50"
                          >
                            {pdfDownloadMut.isPending
                              ? 'Generating PDF...'
                              : 'Generate & download audit PDF'}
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
          )}

          {/* TAB 5: DEFECTVISION */}
          {simpleTab === 'defect-vision' && activeProject && (
            <div className="cad-panel-enter bg-transparent overflow-hidden">
              <DefectVisionView
                project={activeProject}
                onOpenAiInspector={onOpenAiInspector}
              />
            </div>
          )}

          {/* TAB 6: REPORTS */}
          {simpleTab === 'reports' && activeProject && (
            <div className="space-y-4 cad-panel-enter">
              <div className="bg-transparent border border-[var(--border-thin)] rounded-[12px] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-col justify-between gap-2">
                  <div>
                    <div className="type-secondary text-[var(--text-muted)]">Selected building 3D capture</div>
                    <div className="type-section-heading text-[var(--text-main)] mt-1">{activeProject.name}</div>
                    <p className="type-secondary cad-tabular text-[var(--text-muted)] mt-2">
                      Size: {buildingMetrics.widthM} m × {buildingMetrics.depthM} m × {buildingMetrics.heightM} m · Avg pillar span: {buildingMetrics.avgPillarSpacingM ?? '—'} m
                    </p>
                  </div>
                  <div className="type-secondary text-[var(--text-muted)]">
                    This live 3D view is included on Page 2 of your generated audit PDF.
                  </div>
                </div>
                <div className="lg:col-span-8 h-56 rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                  <ThreeViewportPane
                    paneId="simple-report-3d"
                    mode="3d"
                    styleOverride={deviations.length > 0 ? 'Deviation Heatmap' : 'Realistic'}
                    levels={levels}
                  />
                </div>
              </div>

              <div className="bg-transparent">
                <ReportsView
                  project={activeProject}
                  levels={levels}
                  elements={elements}
                  deviations={deviations}
                  onOpenAiInspector={onOpenAiInspector}
                />
              </div>
            </div>
          )}
        </main>
        )}

        {costModalSource && activeProject && (
          <div
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setCostModalSource(null);
            }}
          >
            <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto cad-panel-enter">
              <MaterialCostPanel
                project={activeProject}
                levels={levels}
                elements={costModalSource === 'build-ai' ? buildPreviewElements : elements}
                buildingTitle={costModalSource === 'build-ai' ? buildName : activeProject.name}
                estimatorOverrides={
                  costModalSource === 'build-ai'
                    ? {
                        cementGrade,
                        ironGrade,
                        foundation: buildFoundation,
                        shape: buildShape,
                      }
                    : undefined
                }
                onClose={() => setCostModalSource(null)}
              />
            </div>
          </div>
        )}
        </div>
      </div>
      </div>
    </div>
  );
}
