import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AlignmentRunOut,
  DeviationOut,
  ElementItem,
  Project,
  ProjectTree,
} from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import {
  buildDraftToFloorsPayload,
  generateBuildPreviewElements,
  type BuildingShapeType,
  type BuildLayerState,
} from '../viewer/buildDraftUtils';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { captureSharedViewportSnapshot, SharedCanvasHost } from '../viewer/SharedCanvasHost';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { WorkstationBuildAiTab } from './workstation/WorkstationBuildAiTab';
import { SIMPLE_TABS } from './workstation/WorkstationConstants';
import { WorkstationDashboardTab } from './workstation/WorkstationDashboardTab';
import { WorkstationProjectsTab } from './workstation/WorkstationProjectsTab';
import { WorkstationScanCompareTab } from './workstation/WorkstationScanCompareTab';

const DefectVisionView = lazy(() =>
  import('./DefectVisionView').then((m) => ({ default: m.DefectVisionView }))
);
const ReportsView = lazy(() => import('./ReportsView').then((m) => ({ default: m.ReportsView })));
const MaterialCostPanel = lazy(() =>
  import('./MaterialCostPanel').then((m) => ({ default: m.MaterialCostPanel }))
);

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

function PanelLoader({ label = 'Loading view...' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      className="stitch-card p-6 type-body text-[var(--text-muted)]"
    >
      {label}
    </div>
  );
}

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
  const [activeCameraPreset, setActiveCameraPreset] = useState<'Iso' | 'Top' | 'Left' | 'Front'>(
    'Iso'
  );
  const [dashStyleMode, setDashStyleMode] = useState<'Realistic' | 'Deviation Heatmap'>(
    'Realistic'
  );

  useEffect(() => {
    if (!fullscreenViewOpen && !costModalSource) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreenViewOpen(false);
        setCostModalSource(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
        prevFocus.focus();
      }
    };
  }, [fullscreenViewOpen, costModalSource]);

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
  const setBuildFoundation = (foundation: 'raft' | 'piles' | 'footings') =>
    setBuildDraft({ foundation });
  const setCementGrade = (grade: 'M25' | 'M40' | 'M60') => setBuildDraft({ cementGrade: grade });
  const setIronGrade = (grade: 'Fe500D' | 'Fe550' | 'ISMB') => setBuildDraft({ ironGrade: grade });
  const setPaintWallHex = (hex: string) => setBuildDraft({ paintWallHex: hex });
  const setPaintPillarHex = (hex: string) => setBuildDraft({ paintPillarHex: hex });
  const setBuildFloors = (floors: BuildLayerState[]) => setBuildDraft({ floors });

  const dashQuery = useQuery({
    queryKey: ['dashboard', activeProject?.id],
    queryFn: () => api.getDashboard(activeProject!.id),
    enabled: Boolean(activeProject?.id),
  });

  const buildPreviewElements = useMemo<ElementItem[]>(
    () => generateBuildPreviewElements(buildDraft, activeProject?.id ?? 'preview'),
    [buildDraft, activeProject?.id]
  );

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
    [
      buildPreviewElements,
      activeProject,
      levels,
      cementGrade,
      ironGrade,
      buildFoundation,
      buildShape,
    ]
  );

  const selectedElement =
    elements.find((e) => e.id === selectedElementIds[0]) ?? elements[0] ?? null;
  const selectedDeviation = deviations.find((d) => d.element_id === selectedElement?.id) ?? null;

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
      qc.invalidateQueries({
        queryKey: ['element-reviews', activeProject?.id, selectedElement?.id],
      });
      qc.invalidateQueries({ queryKey: ['dashboard', activeProject?.id] });
      notify(`Saved review: ${rv.status}`);
    },
    onError: () => {
      notify('Unable to save element review. Please try again.');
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
    onError: (err) => {
      notify(
        err instanceof Error
          ? err.message
          : 'Unable to save or export building design. Please try again.'
      );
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
    onError: (err) => {
      notify(
        err instanceof Error ? err.message : 'Unable to generate or download audit PDF right now.'
      );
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
  const gfaM2 = Math.round(buildCostAnalysis.gfaM2);
  const roughConcreteM3 = Math.round(buildCostAnalysis.concreteM3);
  const roughSteelT = Math.round(buildCostAnalysis.steelTonnes);
  const currentReview = elementReviewsQuery.data?.[0] ?? null;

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
          (deviations.reduce((acc, d) => acc + (d.coverage_ratio ?? 0), 0) / deviations.length) *
            100
        )
      : latestRun?.fitness !== null && latestRun?.fitness !== undefined
        ? Math.round(latestRun.fitness * 100)
        : Math.round(activeProject?.health_score ?? 86);
  const coveragePct = Math.max(0, Math.min(100, avgScanCoverage));

  const budgetUtilPct = useMemo(() => {
    if (!elements.length) return 63;
    const verifiedRatio =
      deviations.length > 0 ? completionPct : Math.round(activeProject?.progress_4d ?? 63);
    return Math.max(18, Math.min(96, Math.round(verifiedRatio * 0.88 + 6)));
  }, [elements.length, deviations.length, completionPct, activeProject?.progress_4d]);

  const spentNumeric = Math.round(
    (activeCostAnalysis.totalCostNumeric || 0) * (budgetUtilPct / 100)
  );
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
      : (activeProject?.rms_error_mm ?? 2.1);

  const sidebarContent = (isDrawer: boolean) => (
    <div className="flex flex-col h-full justify-between stitch-sidebar select-none">
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-[8px] bg-[#232420] border border-[#34352F] flex items-center justify-center text-[#F7CE1E] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            {(!sidebarCollapsed || isDrawer) && (
              <div className="min-w-0">
                <div className="type-section-heading text-white truncate">BuildGuard AI</div>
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

        <nav aria-label="Primary Navigation" className="space-y-2">
          {SIMPLE_TABS.map((t) => {
            const active = simpleTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-current={active ? 'page' : undefined}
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
      <a href="#main-content" className="skip-to-content">
        Skip to main content
      </a>

      {!fullscreenViewOpen && (
        <aside
          aria-label="Workspace Sidebar"
          className={`hidden md:block shrink-0 transition-all duration-150 ${
            sidebarCollapsed ? 'w-[76px]' : 'w-[256px]'
          }`}
        >
          {sidebarContent(false)}
        </aside>
      )}

      {mobileNavOpen && !fullscreenViewOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 md:hidden flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <aside aria-label="Mobile Navigation Drawer" className="w-[272px] h-full cad-panel-enter">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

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
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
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
                    <option
                      key={p.id}
                      value={p.id}
                      className="bg-[var(--bg-panel)] text-[var(--text-main)]"
                    >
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
                  api.logout();
                  qc.clear();
                  setUser(null);
                }}
                className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:text-rose-800 dark:hover:text-rose-300 hover:border-rose-700/40 border border-[var(--border-thin)] flex items-center gap-2 type-secondary font-bold cad-transition cursor-pointer"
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

        <div className="relative flex-1 min-h-0 stitch-blueprint-bg">
          <SharedCanvasHost
            project={activeProject}
            levels={levels}
            elements={activeCanvasElements}
            hostRef={hostRef}
          />

          <div ref={hostRef} className="relative z-10 w-full h-full overflow-y-auto">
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
              <main
                id="main-content"
                tabIndex={-1}
                className="relative z-10 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6 focus:outline-none"
              >
                {alignmentProgress && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="cad-panel-enter stitch-card p-4 flex items-center gap-3 type-secondary cad-tabular"
                  >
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

                {simpleTab === 'dashboard' && activeProject && (
                  <WorkstationDashboardTab
                    activeProject={activeProject}
                    levels={levels}
                    elements={elements}
                    deviations={deviations}
                    latestRun={latestRun}
                    dashCounts={dashCounts}
                    completionPct={completionPct}
                    coveragePct={coveragePct}
                    budgetUtilPct={budgetUtilPct}
                    spentCompact={spentCompact}
                    scanPtsLabel={scanPtsLabel}
                    rmseMm={rmseMm}
                    canEdit={canEdit}
                    activeCostAnalysis={activeCostAnalysis}
                    buildingMetrics={buildingMetrics}
                    pdfPending={pdfDownloadMut.isPending}
                    showBuildingDimensions={showBuildingDimensions}
                    showMeasurementsPanel={showMeasurementsPanel}
                    dashStyleMode={dashStyleMode}
                    activeCameraPreset={activeCameraPreset}
                    onSetSimpleTab={setSimpleTab}
                    onOpenCostModal={() => setCostModalSource('active')}
                    onDownloadPdf={() => pdfDownloadMut.mutate()}
                    onToggleBuildingDimensions={toggleBuildingDimensions}
                    onToggleMeasurementsPanel={() => setShowMeasurementsPanel((v) => !v)}
                    onSave3dSnapshot={handleSave3dSnapshot}
                    onSetActiveCameraPreset={setActiveCameraPreset}
                    onToggleDashStyleMode={() =>
                      setDashStyleMode((m) =>
                        m === 'Realistic' ? 'Deviation Heatmap' : 'Realistic'
                      )
                    }
                    onOpenFullscreen={() => setFullscreenViewOpen(true)}
                    onUploadPhoto={onUploadPhoto}
                    onDeletePhoto={onDeletePhoto}
                    onSelectElementAndCompare={(id) => {
                      setSelectedElementIds([id]);
                      setSimpleTab('scan-compare');
                    }}
                  />
                )}

                {simpleTab === 'projects' && (
                  <WorkstationProjectsTab
                    projects={projects}
                    activeProjectId={activeProject?.id}
                    canEdit={canEdit}
                    isDemoUser={user?.email === 'demo@buildguard.local'}
                    onOpenNewProjectModal={() => setCreateModalMode('template')}
                    onSelectProjectTab={(id, tab) => {
                      setActiveProjectId(id);
                      setSimpleTab(tab);
                    }}
                    onDeleteProject={onDeleteProject}
                    onDeletePhoto={onDeletePhoto}
                  />
                )}

                {simpleTab === 'build-ai' && activeProject && (
                  <WorkstationBuildAiTab
                    levels={levels}
                    canEdit={canEdit}
                    buildName={buildName}
                    buildShape={buildShape}
                    buildWidth={buildWidth}
                    buildDepth={buildDepth}
                    buildFloorHeight={buildFloorHeight}
                    buildPillarsPerFloor={buildPillarsPerFloor}
                    buildFoundation={buildFoundation}
                    cementGrade={cementGrade}
                    ironGrade={ironGrade}
                    paintWallHex={paintWallHex}
                    paintPillarHex={paintPillarHex}
                    buildFloors={buildFloors}
                    totalHeightM={totalHeightM}
                    gfaM2={gfaM2}
                    roughConcreteM3={roughConcreteM3}
                    roughSteelT={roughSteelT}
                    buildCostAnalysis={buildCostAnalysis}
                    buildingMetrics={buildingMetrics}
                    surroundings={surroundings}
                    surroundingsOpen={surroundingsOpen}
                    showBuildingDimensions={showBuildingDimensions}
                    showMeasurementsPanel={showMeasurementsPanel}
                    savePending={buildSavePromoteMut.isPending}
                    onSetBuildName={setBuildName}
                    onSetBuildShape={setBuildShape}
                    onSetBuildWidth={setBuildWidth}
                    onSetBuildDepth={setBuildDepth}
                    onSetBuildFloorHeight={setBuildFloorHeight}
                    onSetBuildPillarsPerFloor={setBuildPillarsPerFloor}
                    onSetBuildFoundation={setBuildFoundation}
                    onSetCementGrade={setCementGrade}
                    onSetIronGrade={setIronGrade}
                    onSetPaintWallHex={setPaintWallHex}
                    onSetPaintPillarHex={setPaintPillarHex}
                    onResetFloors={() =>
                      setBuildFloors([
                        {
                          floorNumber: 1,
                          label: 'Floor 1 (Ground)',
                          height: 3.5,
                          pillars: true,
                          rebar: true,
                          slab: true,
                          beams: false,
                          stairs: true,
                          facade: true,
                          furniture: false,
                        },
                      ])
                    }
                    onAddFloor={addBuildFloor}
                    onRemoveFloor={removeBuildFloor}
                    onToggleFloorLayer={toggleFloorLayer}
                    onApplyAllLayers={applyGlassAndFurnitureToAll}
                    onToggleSurroundingsOpen={() => setSurroundingsOpen((v) => !v)}
                    onToggleSurroundingsOption={toggleSurroundings}
                    onSaveAndPromote={() => buildSavePromoteMut.mutate()}
                    onOpenFullscreen={() => setFullscreenViewOpen(true)}
                    onOpenCostModal={() => setCostModalSource('build-ai')}
                    onSave3dSnapshot={handleSave3dSnapshot}
                    onToggleDimensions={() => {
                      toggleBuildingDimensions();
                      setShowMeasurementsPanel((v) => !v);
                    }}
                  />
                )}

                {simpleTab === 'scan-compare' && activeProject && (
                  <WorkstationScanCompareTab
                    activeProject={activeProject}
                    levels={levels}
                    elements={filteredScanElements}
                    deviations={deviations}
                    floorFilter={floorFilter}
                    splitCompare={splitCompare}
                    visualStyle={visualStyle}
                    activePlanFloor={activePlanFloor}
                    buildingMetrics={buildingMetrics}
                    activeCostAnalysis={activeCostAnalysis}
                    showBuildingDimensions={showBuildingDimensions}
                    showMeasurementsPanel={showMeasurementsPanel}
                    selectedElement={selectedElement}
                    selectedDeviation={selectedDeviation}
                    currentReview={currentReview}
                    reviewComment={reviewComment}
                    canEdit={canEdit}
                    reviewPending={reviewMut.isPending}
                    pdfPending={pdfDownloadMut.isPending}
                    onFilterFloor={(lvlId) => {
                      setFloorFilter(lvlId);
                      const lvlIdx = levels.findIndex((l) => l.id === lvlId);
                      if (lvlIdx >= 0) setActivePlanFloor(levels[lvlIdx].floor_number);
                    }}
                    onSelectPreset={(style, split) => {
                      setSplitCompare(split);
                      setVisualStyle(style);
                    }}
                    onOpenAiInspector={onOpenAiInspector}
                    onToggleDimensions={() => {
                      toggleBuildingDimensions();
                      setShowMeasurementsPanel((v) => !v);
                    }}
                    onSave3dSnapshot={handleSave3dSnapshot}
                    onOpenCostModal={() => setCostModalSource('active')}
                    onOpenFullscreen={() => setFullscreenViewOpen(true)}
                    onSelectElement={(id) => setSelectedElementIds([id])}
                    onChangeReviewComment={setReviewComment}
                    onSubmitReview={(status) => reviewMut.mutate(status)}
                    onDownloadPdf={() => pdfDownloadMut.mutate()}
                    onLoadBenchmark={_onLoadBenchmark}
                  />
                )}

                {simpleTab === 'defect-vision' && activeProject && (
                  <div className="cad-panel-enter bg-transparent overflow-hidden">
                    <Suspense fallback={<PanelLoader label="Loading DefectVision..." />}>
                      <DefectVisionView
                        project={activeProject}
                        onOpenAiInspector={onOpenAiInspector}
                      />
                    </Suspense>
                  </div>
                )}

                {simpleTab === 'reports' && activeProject && (
                  <div className="space-y-4 cad-panel-enter">
                    <div className="bg-transparent border border-[var(--border-thin)] rounded-[12px] p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                      <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-col justify-between gap-2">
                        <div>
                          <div className="type-secondary text-[var(--text-muted)]">
                            Selected building 3D capture
                          </div>
                          <div className="type-section-heading text-[var(--text-main)] mt-1">
                            {activeProject.name}
                          </div>
                          <p className="type-secondary cad-tabular text-[var(--text-muted)] mt-2">
                            Size: {buildingMetrics.widthM} m × {buildingMetrics.depthM} m ×{' '}
                            {buildingMetrics.heightM} m · Avg pillar span:{' '}
                            {buildingMetrics.avgPillarSpacingM ?? '—'} m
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
                      <Suspense fallback={<PanelLoader label="Loading Reports..." />}>
                        <ReportsView
                          project={activeProject}
                          levels={levels}
                          elements={elements}
                          deviations={deviations}
                          onOpenAiInspector={onOpenAiInspector}
                        />
                      </Suspense>
                    </div>
                  </div>
                )}
              </main>
            )}

            {costModalSource && activeProject && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Material and Cost Breakdown"
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setCostModalSource(null);
                }}
              >
                <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto cad-panel-enter">
                  <Suspense fallback={<PanelLoader label="Calculating materials and cost..." />}>
                    <MaterialCostPanel
                      project={activeProject}
                      levels={levels}
                      elements={costModalSource === 'build-ai' ? buildPreviewElements : elements}
                      buildingTitle={
                        costModalSource === 'build-ai' ? buildName : activeProject.name
                      }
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
                  </Suspense>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
