import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Cpu,
  Download,
  FileText,
  FolderPlus,
  Hammer,
  LayoutDashboard,
  Layers,
  LogOut,
  Maximize2,
  Moon,
  Paintbrush,
  Plus,
  Ruler,
  ScanLine,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  Wrench,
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
  captureSharedViewportSnapshot,
  SharedCanvasHost,
} from '../viewer/SharedCanvasHost';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { DefectVisionView } from './DefectVisionView';
import { MaterialCostPanel } from './MaterialCostPanel';
import { ReportsView } from './ReportsView';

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
  onOpenAiInspector: () => void;
}

const SIMPLE_TABS: Array<{ id: SimpleTabId; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  { id: 'projects', label: 'Projects', icon: <Building2 className="w-3.5 h-3.5" /> },
  { id: 'build-ai', label: 'Build AI', icon: <Hammer className="w-3.5 h-3.5" /> },
  { id: 'scan-compare', label: 'Scan & Compare', icon: <ScanLine className="w-3.5 h-3.5" /> },
  { id: 'defect-vision', label: 'DefectVision', icon: <Camera className="w-3.5 h-3.5" /> },
  { id: 'reports', label: 'Reports', icon: <FileText className="w-3.5 h-3.5" /> },
];

const STATUS_BADGES: Record<string, { label: string; color: string; pill: string }> = {
  match: { label: 'Match (<=5mm)', color: '#22c55e', pill: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/35' },
  minor: { label: 'Minor (>5..25mm)', color: '#d99b26', pill: 'bg-amber-500/12 text-amber-400 border-amber-500/35' },
  critical: { label: 'Critical (>25mm)', color: '#ef4444', pill: 'bg-rose-500/12 text-rose-400 border-rose-500/35' },
  missing: { label: 'Missing', color: '#a855f7', pill: 'bg-purple-500/12 text-purple-300 border-purple-500/35' },
  uncertain: { label: 'Uncertain', color: '#94a3b8', pill: 'bg-slate-500/12 text-slate-300 border-slate-500/35' },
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
  onLoadBenchmark,
  onRunAutoAlign,
  onComputeDeviations,
  onDeleteProject,
  onUploadPhoto,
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
    setIfcUploadModalOpen,
    setScanUploadModalOpen,
    setManualAlignModalOpen,
    alignmentProgress,
    buildDraft,
    setBuildDraft,
    setBuildDraftDirty,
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
  const furnitureStyle = buildDraft.furnitureStyle;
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
  const setFurnitureStyle = (style: 'office' | 'residential' | 'conference' | 'lobby') =>
    setBuildDraft({ furnitureStyle: style });
  const setBuildFloors = (floors: BuildLayerState[]) => setBuildDraft({ floors });

  // Dashboard query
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

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-app)] text-[var(--text-main)] overflow-hidden h-full">
      {/* Precision Engineering Header Chrome (hidden during distraction-free fullscreen 3D view) */}
      {!fullscreenViewOpen && (
      <header className="shrink-0 sticky top-0 z-30 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] px-3 sm:px-5 py-2">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-[4px] bg-[var(--bg-surface)] border border-[var(--border-strong)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold tracking-tight flex items-center gap-1.5">
                <span>BuildGuard AI</span>
                {activeProject?.is_demo && (
                  <span className="px-1.5 py-0.5 text-[9px] font-mono tracking-[0.06em] bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/35 rounded-[3px]">
                    DEMO DATA
                  </span>
                )}
              </div>
              <div className="text-[10px] font-mono tracking-[0.04em] text-[var(--text-muted)]">
                BIM / FPFH
              </div>
            </div>

            <select
              aria-label="Active Project"
              value={activeProject?.id ?? ''}
              onChange={(e) => setActiveProjectId(e.target.value)}
              className="ml-1 h-7 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] px-2.5 text-xs font-medium text-[var(--text-main)] max-w-[210px] focus:outline-none focus:border-[var(--amber-border)] cad-transition"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* 6 Structured Engineering Tabs */}
          <nav className="flex flex-wrap items-center gap-0.5 bg-[var(--bg-app)] p-0.5 rounded-[4px] border border-[var(--border-thin)]">
            {SIMPLE_TABS.map((t) => {
              const active = simpleTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSimpleTab(t.id)}
                  className={`px-2.5 py-1.5 rounded-[3px] text-[11px] font-medium flex items-center gap-1.5 cad-transition cursor-pointer border ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--amber-border)] shadow-[inset_0_-2px_0_0_var(--amber-accent)] font-semibold'
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <span className={active ? 'text-[var(--amber-accent)]' : ''}>{t.icon}</span>
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Utility Actions + Switch to CAD Pro */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (simpleTab === 'build-ai') openViewport('3d-view');
                setUiMode('pro');
              }}
              className="h-7 px-2.5 rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-[11px] font-medium flex items-center gap-1.5 cad-transition cursor-pointer"
              title="Switch to full CAD Workstation with Project Browser, Section Box & Measurements"
            >
              <Wrench className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>CAD Pro</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              aria-label="Thresholds"
              className="h-7 w-7 flex items-center justify-center rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] cad-transition cursor-pointer"
              title="Deviation Threshold Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Light/Dark Theme"
              className="h-7 w-7 flex items-center justify-center rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] cad-transition cursor-pointer"
              title="Toggle Light / Dark Theme"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-700" />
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
              className="h-7 px-2 rounded-[4px] bg-[var(--bg-panel)] hover:bg-rose-950/50 hover:text-rose-300 hover:border-rose-500/40 border border-[var(--border-thin)] flex items-center gap-1.5 text-[11px] cad-transition cursor-pointer"
              title={`Signed in as ${user?.full_name} (${user?.role}) — Sign Out`}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden xl:inline font-mono text-[10px] tracking-[0.05em] uppercase">{user?.role}</span>
            </button>
          </div>
        </div>
      </header>
      )}

      {/* Main Content Host with Single Shared WebGL Renderer Behind 3D Slots */}
      <div
        ref={hostRef}
        className="relative flex-1 min-h-0 overflow-y-auto bg-[var(--bg-app)]"
      >
        <SharedCanvasHost
          project={activeProject}
          levels={levels}
          elements={activeCanvasElements}
          hostRef={hostRef}
        />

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
              className="fixed top-4 left-4 z-50 h-9 px-3.5 rounded-[4px] bg-[var(--bg-panel)]/95 hover:bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-main)] text-xs font-semibold flex items-center gap-1.5 shadow-lg cad-transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
              <span>Back</span>
            </button>
          </div>
        ) : (
        <main className="relative z-10 max-w-[1440px] w-full mx-auto px-3 sm:px-5 py-4 space-y-3">
          {alignmentProgress && (
            <div className="cad-panel-enter bg-[var(--bg-panel)] border border-[var(--accent-border)] rounded-[4px] px-3.5 py-2 flex items-center gap-3 text-xs font-mono cad-tabular">
              <span className="font-semibold text-[var(--accent)]">
                Aligning Scan ({alignmentProgress.stage}): {alignmentProgress.progress}%
              </span>
              <div className="flex-1 h-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[2px] overflow-hidden">
                <div
                  style={{ width: `${alignmentProgress.progress}%` }}
                  className="h-full bg-[var(--accent-bg)] cad-transition"
                />
              </div>
            </div>
          )}

          {/* TAB 1: DASHBOARD */}
          {simpleTab === 'dashboard' && activeProject && (
            <div className="space-y-3 cad-panel-enter">
              {/* 4 Overview Instrument Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-3.5">
                  <div className="cad-label">Active Building</div>
                  <div className="text-sm font-semibold mt-1 truncate">{activeProject.name}</div>
                  <div className="text-[11px] font-mono text-[var(--accent)] mt-1 truncate">
                    {activeProject.location || activeProject.category}
                  </div>
                </div>

                <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-3.5">
                  <div className="cad-label">Scan Deviations Checked</div>
                  <div className="text-lg font-semibold font-mono cad-tabular text-[var(--amber-accent)] mt-1">
                    {deviations.length > 0
                      ? `${(dashCounts.minor ?? 0) + (dashCounts.critical ?? 0) + (dashCounts.missing ?? 0)} Flagged`
                      : `${elements.length} Planned Parts`}
                  </div>
                  <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-1">
                    {activeProject.level_count} Floors · {activeProject.bim_model_count} BIM · {activeProject.scan_count} Scans
                  </div>
                </div>

                <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-3.5">
                  <div className="cad-label">Scan Alignment Accuracy</div>
                  <div className="text-lg font-semibold font-mono cad-tabular text-[var(--text-main)] mt-1">
                    {latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined
                      ? `${(latestRun.inlier_rmse_m * 1000).toFixed(1)} mm RMSE`
                      : 'Not aligned'}
                  </div>
                  <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-1">
                    {latestRun?.fitness !== null && latestRun?.fitness !== undefined
                      ? `ICP Fitness: ${(latestRun.fitness * 100).toFixed(1)}%`
                      : 'Open Scan & Compare to align'}
                  </div>
                </div>

                <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-3.5 flex flex-col justify-between">
                  <div className="cad-label">Quick Actions</div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <button
                      type="button"
                      onClick={() => setSimpleTab('build-ai')}
                      className="px-3 py-1.5 rounded-[4px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs cad-transition cursor-pointer"
                    >
                      Build AI
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimpleTab('scan-compare')}
                      className="px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] font-medium text-xs cad-transition cursor-pointer"
                    >
                      Scan &amp; Compare
                    </button>
                    <button
                      type="button"
                      onClick={() => setCostModalSource('active')}
                      className="px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-border)] text-[var(--amber-accent)] font-mono font-medium text-xs flex items-center gap-1 cad-transition cursor-pointer"
                    >
                      <Calculator className="w-3 h-3" /> Cost: {activeCostAnalysis.totalCostCompact}
                    </button>
                    <button
                      type="button"
                      disabled={pdfDownloadMut.isPending}
                      onClick={() => pdfDownloadMut.mutate()}
                      className="px-2.5 py-1.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)] font-mono font-medium text-xs cad-transition cursor-pointer disabled:opacity-50"
                    >
                      {pdfDownloadMut.isPending ? 'Saving...' : 'PDF'}
                    </button>
                  </div>
                </div>
              </div>

              {/* 3D Structural Twin + Site Photo & Components */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] rounded-[4px] py-1.5 px-3 border border-[var(--border-thin)]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold">
                        Live 3D Structural Twin — {activeProject.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-[3px] bg-[var(--bg-app)] border border-[var(--border-thin)] text-[11px] font-mono cad-tabular text-[var(--accent)]">
                        Size: {buildingMetrics.widthM}m × {buildingMetrics.depthM}m × {buildingMetrics.heightM}m
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          toggleBuildingDimensions();
                          setShowMeasurementsPanel((v) => !v);
                        }}
                        className={`px-2 py-1 rounded-[4px] border text-[11px] font-medium flex items-center gap-1 cad-transition cursor-pointer ${
                          showBuildingDimensions || showMeasurementsPanel
                            ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-accent)]/45'
                            : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)] hover:text-[var(--text-main)]'
                        }`}
                      >
                        <Ruler className="w-3 h-3" /> Pillar Distances
                      </button>
                      <button
                        type="button"
                        onClick={handleSave3dSnapshot}
                        className="px-2 py-1 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[11px] font-medium text-[var(--text-main)] cad-transition cursor-pointer flex items-center gap-1"
                      >
                        <Download className="w-3 h-3 text-[var(--accent)]" />
                        Save 3D PNG
                      </button>
                    </div>
                  </div>
                  <div className="h-[440px] rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                    <ThreeViewportPane
                      paneId="simple-dash-3d"
                      mode="3d"
                      styleOverride={deviations.length > 0 ? 'Deviation Heatmap' : 'Realistic'}
                      levels={levels}
                    />
                  </div>
                  {showMeasurementsPanel && (
                    <div className="cad-panel-enter bg-[var(--bg-panel)] border border-[var(--amber-accent)]/35 rounded-[4px] p-3 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[var(--amber-accent)] font-semibold flex items-center gap-1.5">
                          <Ruler className="w-3.5 h-3.5" /> Calculated Dimensions &amp; Pillar-to-Pillar Spans
                        </span>
                        <span className="font-mono cad-tabular text-[11px] text-[var(--text-muted)]">
                          W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H {buildingMetrics.heightM}m · Area {buildingMetrics.footprintAreaM2} m²
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {buildingMetrics.pillarPairs.map((pair, idx) => (
                          <div key={idx} className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {pair.fromName} → {pair.toName}
                            </div>
                            <div className="font-mono cad-tabular font-semibold text-[var(--amber-accent)]">
                              {pair.distanceM} m ({pair.distanceMm} mm)
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden flex flex-col divide-y divide-[var(--border-thin)]">
                  <div className="px-4 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="cad-section-title">Site Photo &amp; Summary</h2>
                      {canEdit && (
                        <label className="cursor-pointer bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] text-[var(--text-main)] border border-[var(--border-strong)] font-medium text-[11px] px-2.5 py-1 rounded-[4px] cad-transition">
                          Upload Photo
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f && activeProject) onUploadPhoto(activeProject.id, f);
                            }}
                          />
                        </label>
                      )}
                    </div>

                    <div className="bg-[var(--bg-app)] rounded-[4px] border border-[var(--border-thin)] overflow-hidden flex items-center justify-center h-44">
                      {activeProject.photo_path ? (
                        <img
                          src={activeProject.photo_path}
                          alt={activeProject.name}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="text-center p-4 text-xs text-[var(--text-muted)]">
                          <Building2 className="w-8 h-8 mx-auto mb-1 opacity-45" />
                          No building photo uploaded yet.
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-4 py-3 space-y-2 flex-1 min-h-0 flex flex-col bg-[var(--bg-app)]/40">
                    <div className="flex items-center justify-between">
                      <span className="cad-section-title">Building Components</span>
                      <span className="font-mono text-[10px] cad-tabular text-[var(--text-muted)]">{elements.length} parts</span>
                    </div>
                    <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                      {elements.slice(0, 60).map((el) => {
                        const dev = deviations.find((d) => d.element_id === el.id);
                        const st = dev?.status ?? 'match';
                        const badge = STATUS_BADGES[st] ?? STATUS_BADGES.uncertain;
                        return (
                          <button
                            key={el.id}
                            type="button"
                            onClick={() => {
                              setSelectedElementIds([el.id]);
                              setSimpleTab('scan-compare');
                            }}
                            className="w-full text-left bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] rounded-[4px] px-2.5 py-1.5 flex items-center justify-between gap-2 cad-transition cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate">{el.name}</div>
                              <div className="text-[10px] font-mono cad-tabular text-[var(--text-muted)]">
                                {el.category}
                                {dev?.abs_offset_mm !== null && dev?.abs_offset_mm !== undefined
                                  ? ` · ${dev.abs_offset_mm.toFixed(1)} mm`
                                  : ''}
                              </div>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded-[3px] text-[9px] font-mono font-semibold border shrink-0 ${
                                dev ? badge.pill : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)]'
                              }`}
                            >
                              {dev ? dev.status.toUpperCase() : 'PLANNED'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PROJECTS */}
          {simpleTab === 'projects' && (
            <div className="space-y-3 cad-panel-enter">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-4">
                <div>
                  <h2 className="text-sm font-semibold">Projects &amp; Structural Twins</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Choose a project to open its 3D Scan &amp; Compare workspace or annotate site defects.
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setCreateModalMode('template')}
                    className="bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs px-3.5 py-2 rounded-[4px] flex items-center gap-1.5 cad-transition cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    + New Project &amp; Photo
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {projects.map((p) => {
                  const isSelected = p.id === activeProject?.id;
                  return (
                    <div
                      key={p.id}
                      className={`bg-[var(--bg-panel)] border rounded-[6px] overflow-hidden flex flex-col justify-between cad-transition ${
                        isSelected ? 'border-[var(--accent-border)]' : 'border-[var(--border-thin)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div>
                        <div className="relative h-44 bg-[var(--bg-app)] flex items-center justify-center border-b border-[var(--border-thin)]">
                          {p.photo_path ? (
                            <img
                              src={p.photo_path}
                              alt={p.name}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <div className="text-center text-xs font-mono text-[var(--text-muted)] space-y-1">
                              <Building2 className="w-9 h-9 mx-auto opacity-45" />
                              <div>{p.structural_system.toUpperCase()} · {p.footprint_shape}</div>
                            </div>
                          )}
                          <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-[3px] text-[10px] font-mono font-medium bg-[var(--bg-panel)]/95 text-[var(--accent)] border border-[var(--border-thin)]">
                            {p.category}
                          </span>
                          {p.is_demo && (
                            <span className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-[3px] text-[9px] font-mono tracking-[0.06em] font-semibold bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/40">
                              DEMO DATA
                            </span>
                          )}
                        </div>
                        <div className="p-3.5 space-y-1">
                          <h3 className="text-sm font-semibold">{p.name}</h3>
                          <p className="text-xs text-[var(--text-muted)]">
                            {p.location || 'Fictional Site'} · <span className="font-mono cad-tabular">{p.level_count}</span> Floors · <span className="font-mono cad-tabular">{p.element_count}</span> Parts
                          </p>
                          <p className="text-[11px] font-mono cad-tabular text-[var(--text-muted)]">
                            Plot {p.plot_width}m × {p.plot_depth}m · {p.foundation_type} foundation
                          </p>
                        </div>
                      </div>

                      <div className="px-3.5 pb-3.5 pt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-thin)]">
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProjectId(p.id);
                              setSimpleTab('scan-compare');
                            }}
                            className="px-3 py-1.5 rounded-[4px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs cad-transition cursor-pointer"
                          >
                            3D Scan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProjectId(p.id);
                              setSimpleTab('defect-vision');
                            }}
                            className="px-3 py-1.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] font-medium text-xs cad-transition cursor-pointer"
                          >
                            Defects
                          </button>
                        </div>
                        {canEdit && projects.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => onDeleteProject(p.id)}
                            className="p-1.5 rounded-[4px] hover:bg-rose-500/15 text-rose-400 cad-transition cursor-pointer"
                            title="Delete Project"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: BUILD AI (Simple Interactive Builder + Live 3D WebGL) */}
          {simpleTab === 'build-ai' && activeProject && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 cad-panel-enter items-start">
              <div className="xl:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden divide-y divide-[var(--border-thin)]">
                {/* Band 1: Header */}
                <div className="px-4 pt-3.5 pb-3 flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[13.5px] font-semibold tracking-[-0.015em] text-[var(--text-main)]">
                      Build AI — Easy Floor Builder
                    </h2>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                      Adjust dimensions, add floors, toggle elements, and export to real IFC.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setBuildFloors([
                        { floorNumber: 1, label: 'Floor 1 (Ground)', height: 3.5, pillars: true, rebar: true, slab: true, beams: false, stairs: true, facade: true, furniture: false },
                      ])
                    }
                    className="h-7 px-2.5 rounded-[4px] bg-transparent hover:bg-rose-500/10 border border-[var(--border-thin)] hover:border-rose-500/40 text-rose-400 text-[11px] font-medium cad-transition shrink-0 cursor-pointer"
                  >
                    Reset 1F
                  </button>
                </div>

                {/* Band 2: Structural & Material Specs */}
                <div className="px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="cad-section-title">Structural Specifications</span>
                    <span className="font-mono text-[10px] cad-tabular text-[var(--amber-accent)]">
                      {cementGrade} · {ironGrade}
                    </span>
                  </div>

                  <div>
                    <label className="block cad-label mb-1">Scheme Name</label>
                    <input
                      value={buildName}
                      onChange={(e) => setBuildName(e.target.value)}
                      className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2.5 text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block cad-label mb-1">Building Shape</label>
                      <select
                        aria-label="Building Shape"
                        value={buildShape}
                        onChange={(e) => setBuildShape(e.target.value as BuildingShapeType)}
                        className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2 text-xs font-medium text-[var(--text-main)] focus:outline-none focus:border-[var(--amber-border)] cad-transition"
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

                    <div>
                      <label className="block cad-label mb-1">Foundation</label>
                      <select
                        aria-label="Foundation"
                        value={buildFoundation}
                        onChange={(e) => setBuildFoundation(e.target.value as typeof buildFoundation)}
                        className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2 text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                      >
                        <option value="raft">Raft / Mat</option>
                        <option value="piles">Deep Piles</option>
                        <option value="footings">Isolated Footings</option>
                      </select>
                    </div>

                    <div>
                      <label className="block cad-label mb-1">Cement Mix</label>
                      <select
                        aria-label="Cement Mix"
                        value={cementGrade}
                        onChange={(e) => {
                          const g = e.target.value as typeof cementGrade;
                          setCementGrade(g);
                          setPaintWallHex(CEMENT_GRADES[g].colorHex);
                        }}
                        className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2 text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                      >
                        <option value="M25">M25 Grey Cement</option>
                        <option value="M40">M40 Precast Concrete</option>
                        <option value="M60">M60 High-Strength White</option>
                      </select>
                    </div>

                    <div>
                      <label className="block cad-label mb-1">Iron / Steel Grade</label>
                      <select
                        aria-label="Iron Grade"
                        value={ironGrade}
                        onChange={(e) => setIronGrade(e.target.value as typeof ironGrade)}
                        className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2 text-xs text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)] cad-transition"
                      >
                        <option value="Fe500D">Fe-500D TMT Iron</option>
                        <option value="Fe550">Fe-550 High-Tensile</option>
                        <option value="ISMB">ISMB Structural Steel</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Band 3: Parametric Dimensional Sliders */}
                <div className="px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="cad-section-title">Parametric Envelope</span>
                    <span className="font-mono text-[10px] cad-tabular text-[var(--text-muted)]">
                      {buildWidth}×{buildDepth}×{totalHeightM}m
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3.5 gap-y-2.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="cad-label">Width</label>
                        <span className="text-[11px] font-mono font-medium cad-tabular text-[var(--text-main)]">{buildWidth}m</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={28}
                        step={1}
                        value={buildWidth}
                        onChange={(e) => setBuildWidth(Number(e.target.value))}
                        style={{
                          background: `linear-gradient(to right, var(--accent) ${((buildWidth - 8) / 20) * 100}%, var(--bg-surface) ${((buildWidth - 8) / 20) * 100}%)`,
                        }}
                        className="cad-slider"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="cad-label">Depth</label>
                        <span className="text-[11px] font-mono font-medium cad-tabular text-[var(--text-main)]">{buildDepth}m</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={28}
                        step={1}
                        value={buildDepth}
                        onChange={(e) => setBuildDepth(Number(e.target.value))}
                        style={{
                          background: `linear-gradient(to right, var(--accent) ${((buildDepth - 8) / 20) * 100}%, var(--bg-surface) ${((buildDepth - 8) / 20) * 100}%)`,
                        }}
                        className="cad-slider"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="cad-label">Floor Height</label>
                        <span className="text-[11px] font-mono font-medium cad-tabular text-[var(--text-main)]">{buildFloorHeight.toFixed(1)}m</span>
                      </div>
                      <input
                        type="range"
                        min={2.8}
                        max={5.0}
                        step={0.1}
                        value={buildFloorHeight}
                        onChange={(e) => setBuildFloorHeight(Number(e.target.value))}
                        style={{
                          background: `linear-gradient(to right, var(--accent) ${((buildFloorHeight - 2.8) / 2.2) * 100}%, var(--bg-surface) ${((buildFloorHeight - 2.8) / 2.2) * 100}%)`,
                        }}
                        className="cad-slider"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="cad-label">Pillars / Flr</label>
                        <span className="text-[11px] font-mono font-medium cad-tabular text-[var(--text-main)]">{buildPillarsPerFloor}</span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={12}
                        step={2}
                        value={buildPillarsPerFloor}
                        onChange={(e) => setBuildPillarsPerFloor(Number(e.target.value))}
                        style={{
                          background: `linear-gradient(to right, var(--accent) ${((buildPillarsPerFloor - 4) / 8) * 100}%, var(--bg-surface) ${((buildPillarsPerFloor - 4) / 8) * 100}%)`,
                        }}
                        className="cad-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* Band 4: Active Floor Workbench, Element Toggles & Paint Finishes */}
                <div className="px-4 py-3 space-y-3 bg-[var(--bg-app)]/55">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber-accent)] shrink-0" />
                      <span className="text-xs font-medium text-[var(--text-muted)]">Top Floor:</span>
                      <span className="text-xs font-mono font-semibold text-[var(--text-main)] truncate">
                        {activeTopFloor?.label}
                      </span>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={addBuildFloor}
                        className="h-7 px-2.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-medium text-[11px] flex items-center gap-1 cad-transition cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add Floor
                      </button>
                      <button
                        type="button"
                        onClick={removeBuildFloor}
                        className="h-7 px-2.5 rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] text-[var(--text-muted)] hover:text-[var(--text-main)] text-[11px] font-medium cad-transition cursor-pointer"
                      >
                        - Floor
                      </button>
                    </div>
                  </div>

                  {/* Structured CAD Element Selector Chips */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        ['pillars', `Pillars (${buildPillarsPerFloor})`],
                        ['rebar', 'Iron Rebar'],
                        ['slab', 'Cement Slab'],
                        ['beams', 'Steel Beams'],
                        ['stairs', 'Interior Steps'],
                        ['facade', 'All-Sides Glass'],
                        ['furniture', 'Interior Furniture'],
                      ] as const
                    ).map(([key, label]) => {
                      const on = Boolean(activeTopFloor?.[key]);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => toggleFloorLayer(key)}
                          className={`h-7 px-2 rounded-[4px] text-[11px] font-medium border flex items-center gap-1.5 text-left cad-transition cursor-pointer ${
                            on
                              ? 'bg-[var(--amber-soft)] text-[var(--text-main)] border-[var(--amber-border)]'
                              : 'bg-[var(--bg-app)]/85 text-[var(--text-dim)] border-[var(--border-thin)] hover:border-[var(--border-strong)] hover:text-[var(--text-muted)]'
                          }`}
                        >
                          <span
                            className={`w-3 h-3 rounded-[2px] shrink-0 border flex items-center justify-center cad-transition ${
                              on
                                ? 'bg-[var(--amber-accent)] border-[var(--amber-accent)] text-[#0D1014]'
                                : 'bg-transparent border-[var(--border-strong)] text-transparent'
                            }`}
                          >
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Paint Building Material Sample Chips */}
                  <div className="pt-2.5 border-t border-[var(--border-thin)] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="cad-section-title flex items-center gap-1.5">
                        <Paintbrush className="w-3 h-3 text-[var(--amber-accent)]" /> Paint Building
                      </span>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--text-muted)] cursor-pointer">
                          <span>Slab</span>
                          <input
                            type="color"
                            aria-label="Paint Slab Color"
                            value={paintWallHex}
                            onChange={(e) => setPaintWallHex(e.target.value)}
                            className="w-5 h-3.5 bg-transparent border border-[var(--border-strong)] rounded-[2px] cursor-pointer"
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--text-muted)] cursor-pointer">
                          <span>Pillar</span>
                          <input
                            type="color"
                            aria-label="Paint Pillar Color"
                            value={paintPillarHex}
                            onChange={(e) => setPaintPillarHex(e.target.value)}
                            className="w-5 h-3.5 bg-transparent border border-[var(--border-strong)] rounded-[2px] cursor-pointer"
                          />
                        </label>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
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
                            className={`px-2 py-1.5 rounded-[4px] border text-[10px] flex items-center gap-1.5 text-left cad-transition cursor-pointer ${
                              activePal
                                ? 'bg-[var(--bg-surface)] border-[var(--amber-accent)] ring-1 ring-[var(--amber-accent)]/40 text-[var(--text-main)] font-medium'
                                : 'bg-[var(--bg-panel)]/90 hover:bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-muted)]'
                            }`}
                          >
                            <span className="w-3.5 h-3.5 rounded-[2px] border border-white/20 shrink-0 overflow-hidden flex flex-col shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
                              <span className="flex-1 w-full" style={{ backgroundColor: pal.wall }} />
                              <span className="h-1 w-full opacity-90" style={{ backgroundColor: pal.pillar }} />
                            </span>
                            <span className="truncate">{pal.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Action Row: Glass + Furniture */}
                  <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[var(--border-thin)]">
                    <button
                      type="button"
                      onClick={() =>
                        applyGlassAndFurnitureToAll(
                          'facade',
                          !buildFloors.every((f) => f.facade)
                        )
                      }
                      className="h-8 px-2.5 rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-main)] cad-transition cursor-pointer"
                    >
                      {buildFloors.every((f) => f.facade) ? 'Remove All Glass' : 'Glass All Sides (All Floors)'}
                    </button>
                    <select
                      aria-label="Furniture Room Preset"
                      value={furnitureStyle}
                      onChange={(e) => {
                        setFurnitureStyle(e.target.value as typeof furnitureStyle);
                        applyGlassAndFurnitureToAll('furniture', true);
                      }}
                      className="h-8 px-2 rounded-[4px] bg-[var(--bg-panel)] border border-[var(--border-thin)] text-[11px] text-[var(--text-main)] focus:outline-none focus:border-[var(--accent-border)]"
                    >
                      <option value="office">Furniture: Office Desks</option>
                      <option value="residential">Furniture: Living Lounge</option>
                      <option value="conference">Furniture: Conference Suite</option>
                      <option value="lobby">Furniture: Cafeteria &amp; Lobby</option>
                    </select>
                  </div>
                </div>

                {/* Band 5: Summary Telemetry Strip & Primary/Secondary CTAs */}
                <div className="px-4 py-3 bg-[var(--bg-chrome)] space-y-2.5">
                  <div className="grid grid-cols-4 divide-x divide-[var(--border-thin)] text-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] py-2">
                    <div className="px-1.5">
                      <div className="cad-label">Height</div>
                      <div className="text-[11px] font-mono font-semibold cad-tabular text-[var(--text-main)] mt-0.5">
                        {buildFloors.length}F · {totalHeightM}m
                      </div>
                    </div>
                    <div className="px-1.5">
                      <div className="cad-label">Concrete</div>
                      <div className="text-[11px] font-mono font-semibold cad-tabular text-[var(--cool-metric)] mt-0.5">
                        {roughConcreteM3} m³
                      </div>
                    </div>
                    <div className="px-1.5">
                      <div className="cad-label">Steel Est.</div>
                      <div className="text-[11px] font-mono font-semibold cad-tabular text-[var(--text-main)] mt-0.5">
                        {roughSteelT} t
                      </div>
                    </div>
                    <div className="px-1.5">
                      <div className="cad-label">Cost Est.</div>
                      <div className="text-[11px] font-mono font-semibold cad-tabular text-[var(--amber-accent)] mt-0.5 truncate">
                        {buildCostAnalysis.totalCostCompact}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canEdit || buildSavePromoteMut.isPending}
                      onClick={() => buildSavePromoteMut.mutate()}
                      className="h-9 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs px-3 rounded-[5px] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] cad-transition cursor-pointer disabled:opacity-50"
                    >
                      {buildSavePromoteMut.isPending ? 'Saving & Opening 3D...' : 'Build & Open 3D View'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullscreenViewOpen(true)}
                      className="h-9 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-border)] text-[var(--amber-accent)] font-semibold text-xs px-3 rounded-[5px] flex items-center justify-center gap-1.5 cad-transition cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" /> View Fullscreen
                    </button>
                    <button
                      type="button"
                      onClick={() => setCostModalSource('build-ai')}
                      className="h-8 bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--amber-border)] text-[var(--amber-accent)] font-medium text-xs px-2.5 rounded-[5px] flex items-center justify-center gap-1.5 cad-transition cursor-pointer"
                    >
                      <Calculator className="w-3.5 h-3.5" /> Analyze Materials &amp; Cost
                    </button>
                    <button
                      type="button"
                      onClick={handleSave3dSnapshot}
                      className="h-8 bg-transparent hover:bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-main)] font-medium text-xs px-2.5 rounded-[5px] cad-transition cursor-pointer"
                    >
                      Download 3D PNG
                    </button>
                  </div>
                </div>
              </div>

              <div className="xl:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 flex flex-col gap-2">
                <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      Live 3D Preview: <strong className="font-semibold text-[var(--text-main)]">{buildName}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-[3px] bg-[var(--bg-app)] border border-[var(--border-thin)] font-mono cad-tabular text-[11px] text-[var(--text-main)]">
                      Size: {buildingMetrics.widthM}m × {buildingMetrics.depthM}m × {buildingMetrics.heightM}m ({gfaM2} m² Rough est.)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        toggleBuildingDimensions();
                        setShowMeasurementsPanel((v) => !v);
                      }}
                      className={`px-2.5 py-1 rounded-[4px] border text-[11px] font-medium flex items-center gap-1 cad-transition cursor-pointer ${
                        showBuildingDimensions || showMeasurementsPanel
                          ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-accent)]/45'
                          : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)] hover:text-[var(--text-main)]'
                      }`}
                    >
                      <Ruler className="w-3 h-3" /> Pillar Distances &amp; Sizes
                    </button>
                    <span className="cad-label hidden sm:inline">Drag to orbit</span>
                  </div>
                </div>
                <div className="h-[500px] rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                  <ThreeViewportPane
                    paneId="simple-build-3d"
                    mode="3d"
                    styleOverride="Realistic"
                    levels={levels}
                  />
                </div>
                {showMeasurementsPanel && (
                  <div className="cad-panel-enter bg-[var(--bg-panel)] border border-[var(--amber-accent)]/35 rounded-[4px] p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--amber-accent)] font-semibold flex items-center gap-1.5">
                        <Ruler className="w-3.5 h-3.5" /> Pillar-to-Pillar Distances &amp; Building Measurements
                      </span>
                      <span className="font-mono cad-tabular text-[11px] text-[var(--text-muted)]">
                        Width: {buildingMetrics.widthM}m · Depth: {buildingMetrics.depthM}m · Height: {buildingMetrics.heightM}m · Bay Range:{' '}
                        {buildingMetrics.minPillarSpacingM ?? '—'}–{buildingMetrics.maxPillarSpacingM ?? '—'} m
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
                      {buildingMetrics.pillarPairs.map((pair, idx) => (
                        <div key={idx} className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
                          <div className="text-[10px] text-[var(--text-muted)] truncate">
                            {pair.fromName} → {pair.toName}
                          </div>
                          <div className="font-mono cad-tabular font-semibold text-[var(--amber-accent)]">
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

          {/* TAB 4: SCAN & COMPARE (Guided 3-Step Workflow + Real 3D + Part Inspector) */}
          {simpleTab === 'scan-compare' && activeProject && (
            <div className="space-y-3 cad-panel-enter">
              {/* Step-by-Step Toolbar */}
              <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="cad-label px-1">
                    1. Data:
                  </span>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onLoadBenchmark()}
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--amber-accent)] cad-transition cursor-pointer disabled:opacity-50"
                  >
                    Load 5F Sample
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setIfcUploadModalOpen(true)}
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-xs font-medium flex items-center gap-1 cad-transition cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" /> BIM (.IFC)
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setScanUploadModalOpen(true)}
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-xs font-medium flex items-center gap-1 cad-transition cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" /> Scan (.PLY/.LAS)
                  </button>

                  <span className="h-4 w-px bg-[var(--border-thin)] mx-1" />
                  <span className="cad-label">
                    2. Align:
                  </span>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onRunAutoAlign()}
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] border border-[var(--accent-border)] text-xs font-medium text-[var(--accent)] flex items-center gap-1 cad-transition cursor-pointer disabled:opacity-50"
                  >
                    <Compass className="w-3.5 h-3.5" /> Auto Align (ICP)
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setManualAlignModalOpen(true)}
                    className="px-2.5 py-1 rounded-[4px] bg-[var(--bg-app)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] text-xs font-medium cad-transition cursor-pointer disabled:opacity-50"
                  >
                    3-Pt Align
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onComputeDeviations()}
                    className="px-3 py-1 rounded-[4px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs cad-transition cursor-pointer disabled:opacity-50"
                  >
                    Compute Deviations
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onOpenAiInspector}
                  className="px-3 py-1 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--accent)] border border-[var(--accent-border)] font-medium text-xs flex items-center gap-1.5 cad-transition cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5" />
                  AI Inspector
                </button>
              </div>

              {/* View Mode Pills & Floor Filter */}
              <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <select
                      aria-label="Filter by Floor"
                      value={floorFilter}
                      onChange={(e) => {
                        setFloorFilter(e.target.value);
                        const lvlIdx = levels.findIndex((l) => l.id === e.target.value);
                        if (lvlIdx >= 0) setActivePlanFloor(levels[lvlIdx].floor_number);
                      }}
                      className="bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] px-2 py-1 text-xs font-medium focus:outline-none focus:border-[var(--accent-border)]"
                    >
                      <option value="all">All Floors ({elements.length} parts)</option>
                      {levels.map((lvl) => (
                        <option key={lvl.id} value={lvl.id}>
                          {lvl.name} (+{lvl.elevation_m.toFixed(1)}m)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-0.5 bg-[var(--bg-app)] p-0.5 rounded-[4px] border border-[var(--border-thin)]">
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
                          className={`px-2.5 py-1 rounded-[3px] text-[11px] font-medium border cad-transition cursor-pointer ${
                            active
                              ? 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-strong)] shadow-[inset_0_-2px_0_0_var(--accent)] font-semibold'
                              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Color Legend */}
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                  {Object.entries(STATUS_BADGES).map(([k, s]) => (
                    <span key={k} className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: s.color }} />
                      <span className="text-[var(--text-muted)]">{s.label}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* 3D Viewport(s) + Part Inspection Panel */}
              {splitCompare ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 space-y-2">
                    <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] px-3 py-1.5 text-xs font-semibold text-[var(--accent)]">
                      Planned BIM Model ({activeProject.name})
                    </div>
                    <div className="h-[440px] rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                      <ThreeViewportPane
                        paneId="simple-split-bim"
                        mode="bim-only"
                        styleOverride="Realistic"
                        levels={levels}
                      />
                    </div>
                  </div>
                  <div className="bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 space-y-2">
                    <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] px-3 py-1.5 text-xs font-semibold text-[var(--amber-accent)]">
                      As-Built Scan &amp; Deviation Heatmap ({activePlanFloor ? `L${activePlanFloor}` : ''})
                    </div>
                    <div className="h-[440px] rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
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
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-8 bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 flex flex-col gap-2">
                    <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">
                          Interactive 3D View ({visualStyle})
                        </span>
                        <span className="px-2 py-0.5 rounded-[3px] bg-[var(--bg-app)] border border-[var(--border-thin)] font-mono cad-tabular text-[11px] text-[var(--accent)]">
                          Size: {buildingMetrics.widthM}m × {buildingMetrics.depthM}m × {buildingMetrics.heightM}m
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            toggleBuildingDimensions();
                            setShowMeasurementsPanel((v) => !v);
                          }}
                          className={`px-2 py-1 rounded-[4px] border text-[11px] font-medium flex items-center gap-1 cad-transition cursor-pointer ${
                            showBuildingDimensions || showMeasurementsPanel
                              ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-accent)]/45'
                              : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)] hover:text-[var(--text-main)]'
                          }`}
                        >
                          <Ruler className="w-3 h-3" /> Pillar Distances
                        </button>
                        <button
                          type="button"
                          onClick={handleSave3dSnapshot}
                          className="px-2 py-1 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[11px] font-medium text-[var(--text-main)] cad-transition cursor-pointer"
                        >
                          Save 3D PNG
                        </button>
                        <button
                          type="button"
                          onClick={() => setCostModalSource('active')}
                          className="px-2 py-1 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-border)] text-[var(--amber-accent)] text-[11px] font-mono flex items-center gap-1 cad-transition cursor-pointer"
                          title="Analyze Materials & Construction Cost"
                        >
                          <Calculator className="w-3 h-3" /> Cost: {activeCostAnalysis.totalCostCompact}
                        </button>
                        <button
                          type="button"
                          onClick={() => setFullscreenViewOpen(true)}
                          className="px-2 py-1 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-border)] text-[var(--amber-accent)] text-[11px] font-medium flex items-center gap-1 cad-transition cursor-pointer"
                          title="Open Fullscreen 3D Building View"
                        >
                          <Maximize2 className="w-3 h-3" /> Fullscreen
                        </button>
                      </div>
                    </div>
                    <div className="h-[460px] rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                      <ThreeViewportPane
                        paneId="simple-scan-main"
                        mode="3d"
                        levels={levels}
                      />
                    </div>
                    {showMeasurementsPanel && (
                      <div className="cad-panel-enter bg-[var(--bg-panel)] border border-[var(--amber-accent)]/35 rounded-[4px] p-3 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[var(--amber-accent)] font-semibold flex items-center gap-1.5">
                            <Ruler className="w-3.5 h-3.5" /> Pillar-to-Pillar Spans &amp; Dimensions
                          </span>
                          <span className="font-mono cad-tabular text-[11px] text-[var(--text-muted)]">
                            W {buildingMetrics.widthM}m × D {buildingMetrics.depthM}m × H {buildingMetrics.heightM}m · Range{' '}
                            {buildingMetrics.minPillarSpacingM ?? '—'}–{buildingMetrics.maxPillarSpacingM ?? '—'} m
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {buildingMetrics.pillarPairs.map((pair, idx) => (
                            <div key={idx} className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
                              <div className="text-[10px] text-[var(--text-muted)] truncate">
                                {pair.fromName} → {pair.toName}
                              </div>
                              <div className="font-mono cad-tabular font-semibold text-[var(--amber-accent)]">
                                {pair.distanceM} m ({pair.distanceMm} mm)
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Structured CAD Part Inspection Rail */}
                  <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden flex flex-col justify-between">
                    {selectedElement ? (
                      <>
                        <div className="divide-y divide-[var(--border-thin)]">
                          {/* Band 1: Active Component Selection */}
                          <div className="px-4 py-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="cad-section-title">Part Inspection</h3>
                              <span
                                className={`px-2 py-0.5 rounded-[3px] text-[10px] font-mono font-semibold border ${
                                  selectedDeviation
                                    ? (STATUS_BADGES[selectedDeviation.status] ?? STATUS_BADGES.uncertain).pill
                                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)]'
                                }`}
                              >
                                {selectedDeviation
                                  ? selectedDeviation.status.toUpperCase()
                                  : 'NOT COMPARED'}
                              </span>
                            </div>

                            <select
                              aria-label="Inspect Element"
                              value={selectedElement.id}
                              onChange={(e) => setSelectedElementIds([e.target.value])}
                              className="w-full h-8 bg-[var(--bg-app)] border border-[var(--border-strong)] rounded-[4px] px-2.5 text-xs font-medium focus:outline-none focus:border-[var(--accent-border)]"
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

                          {/* Band 2: Coordinate & Deviation Telemetry */}
                          <div className="px-4 py-3 space-y-2">
                            <div className="cad-section-title">Spatial Telemetry</div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] p-2.5 text-xs">
                              <div>
                                <div className="cad-label">Planned Position</div>
                                <div className="font-mono cad-tabular mt-0.5 text-[var(--text-main)]">
                                  {selectedElement.planned_x.toFixed(2)}, {selectedElement.planned_y.toFixed(2)}, {selectedElement.planned_z.toFixed(2)} m
                                </div>
                              </div>
                              <div>
                                <div className="cad-label">Scanned Position</div>
                                <div className="font-mono cad-tabular text-[var(--accent)] mt-0.5">
                                  {selectedDeviation &&
                                  selectedDeviation.scanned_x !== null &&
                                  selectedDeviation.scanned_y !== null &&
                                  selectedDeviation.scanned_z !== null
                                    ? `${selectedDeviation.scanned_x.toFixed(2)}, ${selectedDeviation.scanned_y.toFixed(2)}, ${selectedDeviation.scanned_z.toFixed(2)} m`
                                    : '—'}
                                </div>
                              </div>
                              <div>
                                <div className="cad-label">Deviation Offset</div>
                                <div className="font-mono font-semibold cad-tabular text-[var(--amber-accent)] mt-0.5">
                                  {selectedDeviation?.abs_offset_mm !== null &&
                                  selectedDeviation?.abs_offset_mm !== undefined
                                    ? `${selectedDeviation.signed_offset_mm !== null && selectedDeviation.signed_offset_mm >= 0 ? '+' : ''}${selectedDeviation.signed_offset_mm?.toFixed(1) ?? selectedDeviation.abs_offset_mm.toFixed(1)} mm`
                                    : 'N/A'}
                                </div>
                              </div>
                              <div>
                                <div className="cad-label">Scan Noise &amp; Cov.</div>
                                <div className="font-mono cad-tabular mt-0.5">
                                  {selectedDeviation?.scan_noise_mm !== null &&
                                  selectedDeviation?.scan_noise_mm !== undefined
                                    ? `σ=${selectedDeviation.scan_noise_mm.toFixed(1)}mm · ${Math.round(selectedDeviation.coverage_ratio * 100)}%`
                                    : '—'}
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Band 3: Engineer Review Workbench */}
                          <div className="px-4 py-3 bg-[var(--bg-app)]/50 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="cad-section-title">Engineer Sign-Off</span>
                              <span className="font-mono text-[11px] font-medium text-[var(--accent)]">
                                {currentReview ? currentReview.status : 'Pending'}
                              </span>
                            </div>
                            <input
                              value={reviewComment}
                              onChange={(e) => setReviewComment(e.target.value)}
                              disabled={!canEdit}
                              placeholder="Optional note for report..."
                              className="w-full h-8 px-2.5 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] text-xs focus:outline-none focus:border-[var(--accent-border)]"
                            />
                            <div className="grid grid-cols-3 gap-1.5">
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Verified')}
                                className="h-7 rounded-[4px] bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/35 text-xs font-medium flex items-center justify-center gap-1 cad-transition cursor-pointer disabled:opacity-45"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Verify
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Flagged')}
                                className="h-7 rounded-[4px] bg-rose-500/12 hover:bg-rose-500/20 text-rose-400 border border-rose-500/35 text-xs font-medium cad-transition cursor-pointer disabled:opacity-45"
                              >
                                Flag
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit || reviewMut.isPending}
                                onClick={() => reviewMut.mutate('Pending')}
                                className="h-7 rounded-[4px] bg-[var(--bg-panel)] hover:bg-[var(--bg-surface)] border border-[var(--border-thin)] text-xs font-medium cad-transition cursor-pointer disabled:opacity-45"
                              >
                                Pending
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Band 4: Inspector Actions Footer */}
                        <div className="px-4 py-3 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] space-y-2">
                          <button
                            type="button"
                            onClick={onOpenAiInspector}
                            className="w-full h-8 px-3 rounded-[5px] bg-transparent hover:bg-[var(--bg-surface)] border border-[var(--accent-border)] text-[var(--accent)] text-xs font-medium flex items-center justify-center gap-1.5 cad-transition cursor-pointer"
                          >
                            <Cpu className="w-3.5 h-3.5" />
                            Ask AI Inspector About This Part
                          </button>
                          <button
                            type="button"
                            disabled={!canEdit || pdfDownloadMut.isPending}
                            onClick={() => pdfDownloadMut.mutate()}
                            className="w-full h-9 px-4 rounded-[5px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] cad-transition cursor-pointer disabled:opacity-50"
                          >
                            {pdfDownloadMut.isPending
                              ? 'Generating PDF...'
                              : 'Generate & Download Audit PDF'}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="p-4 text-xs text-[var(--text-muted)]">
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
            <div className="cad-panel-enter bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden">
              <DefectVisionView
                project={activeProject}
                onOpenAiInspector={onOpenAiInspector}
              />
            </div>
          )}

          {/* TAB 6: REPORTS */}
          {simpleTab === 'reports' && activeProject && (
            <div className="space-y-3 cad-panel-enter">
              <div className="bg-transparent border border-[var(--border-thin)] rounded-[6px] p-2.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] p-3.5 flex flex-col justify-between">
                  <div>
                    <div className="cad-label text-[var(--accent)]">Selected Building 3D Capture</div>
                    <div className="text-sm font-semibold mt-1">{activeProject.name}</div>
                    <p className="text-xs font-mono cad-tabular text-[var(--text-muted)] mt-1.5">
                      Size: {buildingMetrics.widthM}m × {buildingMetrics.depthM}m × {buildingMetrics.heightM}m · Avg Pillar Span: {buildingMetrics.avgPillarSpacingM ?? '—'} m
                    </p>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    This live 3D view is automatically embedded on Page 2 of your generated Audit PDF.
                  </div>
                </div>
                <div className="lg:col-span-8 h-52 rounded-[4px] overflow-hidden border border-[var(--border-thin)] bg-transparent">
                  <ThreeViewportPane
                    paneId="simple-report-3d"
                    mode="3d"
                    styleOverride={deviations.length > 0 ? 'Deviation Heatmap' : 'Realistic'}
                    levels={levels}
                  />
                </div>
              </div>

              <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden">
                <ReportsView
                  project={activeProject}
                  levels={levels}
                  elements={elements}
                  deviations={deviations}
                />
              </div>
            </div>
          )}
        </main>
        )}

        {costModalSource && activeProject && (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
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
  );
}
