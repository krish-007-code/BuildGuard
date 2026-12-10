import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Camera,
  Download,
  FolderPlus,
  Hammer,
  HelpCircle,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AlignmentRunOut,
  DeviationOut,
  ElementItem,
  PhotoToBimResult,
  Project,
  ProjectTree,
  UserRole,
} from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import {
  downloadBlobFile,
  downloadDataUrlAsPng,
  downloadAuthorizedFile,
  generateAndDownloadProjectPdf,
} from '../utils/downloadFile';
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
import { useDialogAccessibility } from '../utils/dialogAccessibility';
import { ErrorBoundary } from './ErrorBoundary';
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
    setScanUploadModalOpen,
    alignmentProgress,
    buildDraft,
    buildHistoryPast,
    buildHistoryFuture,
    setBuildDraft,
    setBuildDraftDirty,
    undoBuildDraft,
    redoBuildDraft,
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
  const costDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(Boolean(costModalSource), () => setCostModalSource(null), costDialogRef);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [surroundingsOpen, setSurroundingsOpen] = useState(false);
  const [activeCameraPreset, setActiveCameraPreset] = useState<'Iso' | 'Top' | 'Left' | 'Front'>(
    'Iso'
  );
  const [dashStyleMode, setDashStyleMode] = useState<'Realistic' | 'Deviation Heatmap'>(
    'Realistic'
  );
  const [photoAnalysis, setPhotoAnalysis] = useState<PhotoToBimResult | null>(null);
  const [ifcDownloading, setIfcDownloading] = useState(false);
  const [adminUsersOpen, setAdminUsersOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const adminUsersDialogRef = useRef<HTMLDivElement>(null);
  const tourDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(adminUsersOpen, () => setAdminUsersOpen(false), adminUsersDialogRef);
  useDialogAccessibility(tourOpen, () => setTourOpen(false), tourDialogRef);
  const adminUsersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api.adminListUsers(),
    enabled: adminUsersOpen && user?.role === 'admin',
  });
  const adminUpdateMut = useMutation({
    mutationFn: ({
      userId,
      role,
      is_active,
    }: {
      userId: string;
      role?: UserRole;
      is_active?: boolean;
    }) => api.adminUpdateUser(userId, { role, is_active }),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      notify(`Updated ${updated.full_name} (${updated.role}).`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to update user.');
    },
  });
  const [verifyOtpCode, setVerifyOtpCode] = useState('');
  const [verifyOtpDevHint, setVerifyOtpDevHint] = useState<string | null>(null);
  const [verifyPending, setVerifyPending] = useState(false);
  const [photoScaleFloorHeight, setPhotoScaleFloorHeight] = useState<string>('3.2');
  const [photoExternalAiConsent, setPhotoExternalAiConsent] = useState<boolean>(
    Boolean(user?.external_ai_consent)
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

  async function handleDownloadIfc() {
    if (!activeProject || ifcDownloading) return;
    setIfcDownloading(true);
    try {
      const models = await api.listProjectModels(activeProject.id);
      if (models.length === 0) {
        notify('No IFC model is available for this project yet.');
        return;
      }
      const latest = models[0];
      await downloadAuthorizedFile(
        `/api/v1/models/${latest.id}/file`,
        `${activeProject.name.replace(/[^a-z0-9-_]+/gi, '_')}.ifc`,
        { expectedMime: 'application/octet-stream' }
      );
      notify(`Downloaded IFC model "${latest.name}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to download the IFC model.');
    } finally {
      setIfcDownloading(false);
    }
  }

  const dashQuery = useQuery({
    queryKey: ['dashboard', activeProject?.id],
    queryFn: () => api.getDashboard(activeProject!.id),
    enabled: Boolean(activeProject?.id),
  });

  const projectSettingsQuery = useQuery({
    queryKey: ['settings', activeProject?.id],
    queryFn: () => api.getSettings(activeProject?.id),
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
    onSuccess: async (saved) => {
      await Promise.all([
        qc.refetchQueries({ queryKey: ['project-tree', saved.project_id] }),
        qc.refetchQueries({ queryKey: ['project-elements', saved.project_id] }),
        qc.invalidateQueries({ queryKey: ['projects'] }),
        qc.invalidateQueries({ queryKey: ['project-scans', saved.project_id] }),
        qc.invalidateQueries({ queryKey: ['alignment-runs', saved.project_id] }),
        qc.invalidateQueries({ queryKey: ['deviations', saved.project_id] }),
        qc.invalidateQueries({ queryKey: ['dashboard', saved.project_id] }),
        qc.invalidateQueries({ queryKey: ['build-designs', saved.project_id] }),
      ]);
      useWorkstationStore.setState({
        sectionBoxEnabled: false,
        hiddenCategories: [],
        hiddenElementIds: [],
        isolatedElementIds: [],
      });
      setBuildDraftDirty(false);
      setFloorFilter('all');
      setSplitCompare(false);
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

  const photoToBimMut = useMutation({
    mutationFn: (file: File) => {
      const parsedFloorH = Number(photoScaleFloorHeight);
      const validFloorH =
        Number.isFinite(parsedFloorH) && parsedFloorH >= 2.4 && parsedFloorH <= 6.0
          ? parsedFloorH
          : undefined;
      return api.createProjectFromPhoto(file, {
        knownFloorHeightM: validFloorH,
        externalAiConsent: photoExternalAiConsent,
      });
    },
    onSuccess: (res) => {
      setPhotoAnalysis(res);
      setBuildDraftDirty(false);
      qc.setQueryData<Project[]>(['projects'], (prev) =>
        prev ? [res.project, ...prev.filter((p) => p.id !== res.project.id)] : [res.project]
      );
      setActiveProjectId(res.project.id);
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', res.project.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', res.project.id] });
      qc.invalidateQueries({ queryKey: ['photos', res.project.id] });
      setSimpleTab('dashboard');
      notify(
        `Built 3D BIM (${res.floors}F ${res.footprint_shape}), est. ₹${(res.estimated_cost_inr / 1e5).toFixed(1)} L, ${res.defects.length} defect(s).`
      );
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to analyze construction photo.');
    },
  });

  const pdfDownloadMut = useMutation({
    mutationFn: async () => {
      if (!activeProject) throw new Error('No active project');
      const snap = captureSharedViewportSnapshot();
      const rep = await generateAndDownloadProjectPdf({
        projectId: activeProject.id,
        title: `${activeProject.name} — Inspection Audit`,
        elementCount: elements.length || activeProject.element_count,
        snapshotsB64: snap ? [snap] : [],
      });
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
    const isSample = Boolean(activeProject?.is_sample || activeProject?.is_demo);
    const filename = `${(activeProject?.name ?? 'buildguard').replace(/\s+/g, '_')}_3d.png`;
    if (!isSample) {
      try {
        downloadDataUrlAsPng(dataUrl, filename);
        notify('Saved 3D viewport PNG snapshot.');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to save PNG snapshot.');
      }
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        ctx.fillStyle = 'rgba(20, 21, 19, 0.85)';
        ctx.fillRect(12, img.height - 42, Math.min(img.width - 24, 340), 30);
        ctx.fillStyle = '#F7CE1E';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText('Sample data, not a real measurement', 22, img.height - 22);
      }
      canvas.toBlob((blob) => {
        if (blob) {
          downloadBlobFile(blob, filename);
          notify('Saved 3D viewport PNG snapshot.');
        } else {
          downloadDataUrlAsPng(canvas.toDataURL('image/png'), filename);
          notify('Saved 3D viewport PNG snapshot.');
        }
      }, 'image/png');
    };
    img.src = dataUrl;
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
        : totalScanPoints > 0
          ? `${totalScanPoints.toLocaleString()} pts`
          : `${elements.length} BIM parts`;
  const rmseMm =
    latestRun?.inlier_rmse_m !== null && latestRun?.inlier_rmse_m !== undefined
      ? latestRun.inlier_rmse_m * 1000
      : (activeProject?.rms_error_mm ?? 0);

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
                disabled={!activeProject || ifcDownloading}
                onClick={() => void handleDownloadIfc()}
                className="min-h-[40px] px-3 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-body font-bold flex items-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
                title="Download the latest IFC model"
              >
                <Download className="w-4 h-4 text-[var(--accent)]" />
                <span className="hidden lg:inline">
                  {ifcDownloading ? 'Downloading...' : 'Download .IFC'}
                </span>
              </button>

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
                onClick={() => setTourOpen(true)}
                aria-label="Quick Start Guide"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] cad-transition cursor-pointer"
                title="Workflow guide & keyboard shortcuts"
              >
                <HelpCircle className="w-4 h-4 text-[var(--accent)]" />
              </button>

              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setAdminUsersOpen(true)}
                  aria-label="Manage Users"
                  className="min-h-[40px] px-3 flex items-center gap-1.5 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] type-secondary font-bold cad-transition cursor-pointer"
                  title="Admin: Manage users & roles"
                >
                  <Users className="w-4 h-4 text-[var(--accent)]" />
                  <span className="hidden xl:inline">Users</span>
                </button>
              )}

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
                {user && user.email_verified === false && (
                  <div
                    role="status"
                    className="stitch-card border border-[var(--accent-border)] bg-[var(--bg-panel)] p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="type-secondary text-[var(--text-main)]">
                      <strong>Verify your email</strong> to unlock AI inspection and Photo-to-BIM
                      reconstruction.
                      {verifyOtpDevHint && (
                        <span className="ml-2 text-[var(--accent)] font-bold">
                          Dev OTP: {verifyOtpDevHint}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={verifyPending}
                        onClick={async () => {
                          setVerifyPending(true);
                          try {
                            const r = await api.requestEmailOtp(user.email, 'verify_email');
                            setVerifyOtpDevHint(r.dev_otp ?? null);
                            notify(r.message);
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : 'Unable to send verification OTP.'
                            );
                          } finally {
                            setVerifyPending(false);
                          }
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] type-secondary font-bold cursor-pointer"
                      >
                        Send OTP
                      </button>
                      <input
                        aria-label="Email verification OTP code"
                        value={verifyOtpCode}
                        onChange={(e) => setVerifyOtpCode(e.target.value)}
                        placeholder="6-digit OTP"
                        className="w-28 min-h-[36px] px-2 rounded-[8px] border border-[var(--border-thin)] bg-[var(--bg-app)] type-secondary"
                      />
                      <button
                        type="button"
                        disabled={verifyPending || !verifyOtpCode.trim()}
                        onClick={async () => {
                          setVerifyPending(true);
                          try {
                            const updatedUser = await api.verifyEmailOtp(
                              user.email,
                              verifyOtpCode.trim()
                            );
                            setUser(updatedUser);
                            setVerifyOtpCode('');
                            notify('Email verified!');
                          } catch (err) {
                            notify(
                              err instanceof Error ? err.message : 'Invalid verification code.'
                            );
                          } finally {
                            setVerifyPending(false);
                          }
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-[8px] bg-[var(--accent-bg)] text-[var(--accent-fg)] type-secondary font-bold cursor-pointer disabled:opacity-50"
                      >
                        Verify
                      </button>
                    </div>
                  </div>
                )}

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
                  <ErrorBoundary viewName="Construction Overview Dashboard" compact>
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
                      photoBimPending={photoToBimMut.isPending}
                      photoBimError={
                        photoToBimMut.isError
                          ? photoToBimMut.error instanceof Error
                            ? photoToBimMut.error.message
                            : 'Unable to analyze construction photo.'
                          : null
                      }
                      photoAnalysis={photoAnalysis}
                      photoScaleFloorHeight={photoScaleFloorHeight}
                      photoExternalAiConsent={photoExternalAiConsent}
                      onSetPhotoScaleFloorHeight={setPhotoScaleFloorHeight}
                      onSetPhotoExternalAiConsent={(next) => {
                        setPhotoExternalAiConsent(next);
                        void api
                          .updatePrivacyConsent(next)
                          .then(setUser)
                          .catch(() => {});
                      }}
                      showBuildingDimensions={showBuildingDimensions}
                      showMeasurementsPanel={showMeasurementsPanel}
                      dashStyleMode={dashStyleMode}
                      activeCameraPreset={activeCameraPreset}
                      onSetSimpleTab={setSimpleTab}
                      onOpenCostModal={() => setCostModalSource('active')}
                      onDownloadPdf={() => pdfDownloadMut.mutate()}
                      onReconstructFromPhoto={(f) => photoToBimMut.mutate(f)}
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
                  </ErrorBoundary>
                )}

                {simpleTab === 'projects' && (
                  <ErrorBoundary viewName="Projects & Twins" compact>
                    <WorkstationProjectsTab
                      projects={projects}
                      activeProjectId={activeProject?.id}
                      canEdit={canEdit}
                      isAdmin={user?.role === 'admin'}
                      photoBimPending={photoToBimMut.isPending}
                      onOpenNewProjectModal={() => setCreateModalMode('template')}
                      onReconstructFromPhoto={(f) => photoToBimMut.mutate(f)}
                      onCloneProject={async (id) => {
                        try {
                          const cloned = await api.cloneProject(id);
                          qc.setQueryData<Project[]>(['projects'], (prev) =>
                            prev ? [cloned, ...prev.filter((p) => p.id !== cloned.id)] : [cloned]
                          );
                          setActiveProjectId(cloned.id);
                          setSimpleTab('dashboard');
                          qc.invalidateQueries({ queryKey: ['projects'] });
                          notify(`Cloned to your workspace: ${cloned.name}`);
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Unable to clone project.');
                        }
                      }}
                      onSelectProjectTab={(id, tab) => {
                        setActiveProjectId(id);
                        setSimpleTab(tab);
                      }}
                      onDeleteProject={onDeleteProject}
                      onDeletePhoto={onDeletePhoto}
                    />
                  </ErrorBoundary>
                )}

                {!activeProject && simpleTab !== 'projects' && (
                  <div className="stitch-card p-8 text-center space-y-4">
                    <h1 className="type-page-title text-[var(--text-main)]">No projects yet</h1>
                    <p className="type-body text-[var(--text-muted)] max-w-xl mx-auto">
                      Create your first project, design a building in Build AI, or upload a real
                      construction photo to reconstruct its 3D BIM model, estimate cost, and detect
                      defects.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-xl mx-auto text-left">
                      <div className="p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)]">
                        <div className="type-secondary text-[var(--text-muted)]">
                          Deviations flagged
                        </div>
                        <div className="type-card-number text-[var(--text-main)]">0</div>
                      </div>
                      <div className="p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)]">
                        <div className="type-secondary text-[var(--text-muted)]">
                          Alignment RMSE
                        </div>
                        <div className="type-card-number text-[var(--text-main)]">Not run</div>
                      </div>
                      <div className="p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)]">
                        <div className="type-secondary text-[var(--text-muted)]">Budget est.</div>
                        <div className="type-card-number text-[var(--text-main)]">₹0</div>
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() => setCreateModalMode('template')}
                          className="min-h-[44px] px-5 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center gap-2 cursor-pointer"
                        >
                          <FolderPlus className="w-4 h-4" />
                          <span>Create Project</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreateModalMode('scratch')}
                          className="min-h-[44px] px-5 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cursor-pointer"
                        >
                          <Hammer className="w-4 h-4" />
                          <span>Build from Scratch</span>
                        </button>
                        <label className="min-h-[44px] px-5 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body flex items-center gap-2 cursor-pointer">
                          <Camera className="w-4 h-4 text-[var(--accent)]" />
                          <span>
                            {photoToBimMut.isPending
                              ? 'Analyzing Photo...'
                              : 'Upload Photo -> 3D BIM + Cost'}
                          </span>
                          <input
                            aria-label="Upload building photo from empty state"
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            disabled={photoToBimMut.isPending}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) photoToBimMut.mutate(f);
                              e.currentTarget.value = '';
                            }}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {simpleTab === 'build-ai' && activeProject && (
                  <ErrorBoundary viewName="Build AI Parametric Workbench" compact>
                    <WorkstationBuildAiTab
                      projectId={activeProject.id}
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
                      previewElements={buildPreviewElements}
                      canUndo={buildHistoryPast.length > 0}
                      canRedo={buildHistoryFuture.length > 0}
                      onUndo={undoBuildDraft}
                      onRedo={redoBuildDraft}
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
                  </ErrorBoundary>
                )}

                {simpleTab === 'scan-compare' && activeProject && (
                  <ErrorBoundary viewName="Scan & Compare View" compact>
                    <WorkstationScanCompareTab
                      activeProject={activeProject}
                      levels={levels}
                      elements={filteredScanElements}
                      deviations={deviations}
                      latestRun={latestRun}
                      floorFilter={floorFilter}
                      splitCompare={splitCompare}
                      visualStyle={visualStyle}
                      activePlanFloor={activePlanFloor}
                      matchThresholdMm={projectSettingsQuery.data?.match_threshold_mm ?? 5}
                      minorThresholdMm={projectSettingsQuery.data?.minor_threshold_mm ?? 25}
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
                      onRunScanCompare={() => {
                        if (activeProject.scan_count > 0) {
                          void _onRunAutoAlign();
                        } else {
                          setScanUploadModalOpen(true);
                        }
                      }}
                      onUpdateTolerances={(matchMm, minorMm) => {
                        void api
                          .updateSettings(
                            { match_threshold_mm: matchMm, minor_threshold_mm: minorMm },
                            activeProject.id
                          )
                          .then(async () => {
                            qc.invalidateQueries({ queryKey: ['settings'] });
                            if (latestRun?.id) {
                              await api.computeDeviations(latestRun.id);
                              qc.invalidateQueries({ queryKey: ['deviations', activeProject.id] });
                              qc.invalidateQueries({ queryKey: ['dashboard', activeProject.id] });
                            }
                            notify(
                              `Updated tolerances: Match <= ${matchMm} mm, Minor <= ${minorMm} mm.`
                            );
                          })
                          .catch((err) => {
                            notify(
                              err instanceof Error
                                ? err.message
                                : 'Unable to save tolerance preset.'
                            );
                          });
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
                    />
                  </ErrorBoundary>
                )}

                {simpleTab === 'defect-vision' && activeProject && (
                  <ErrorBoundary viewName="DefectVision Inspector" compact>
                    <div className="cad-panel-enter bg-transparent overflow-hidden">
                      <Suspense fallback={<PanelLoader label="Loading DefectVision..." />}>
                        <DefectVisionView
                          project={activeProject}
                          onOpenAiInspector={onOpenAiInspector}
                        />
                      </Suspense>
                    </div>
                  </ErrorBoundary>
                )}

                {simpleTab === 'reports' && activeProject && (
                  <ErrorBoundary viewName="Reports & Audit Export" compact>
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
                            styleOverride={
                              deviations.length > 0 ? 'Deviation Heatmap' : 'Realistic'
                            }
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
                  </ErrorBoundary>
                )}
              </main>
            )}

            {adminUsersOpen && user?.role === 'admin' && (
              <div
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setAdminUsersOpen(false);
                }}
              >
                <div
                  ref={adminUsersDialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Admin User Management"
                  className="w-full max-w-2xl stitch-card p-5 space-y-4 bg-[var(--bg-panel)] max-h-[85vh] overflow-y-auto"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
                    <h2 className="type-section-heading text-[var(--text-main)] flex items-center gap-2">
                      <Users className="w-5 h-5 text-[var(--accent)]" />
                      <span>Workspace User Administration</span>
                    </h2>
                    <button
                      type="button"
                      aria-label="Close User Management"
                      onClick={() => setAdminUsersOpen(false)}
                      className="min-h-[36px] min-w-[36px] rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {adminUsersQuery.isPending ? (
                    <div className="type-secondary text-[var(--text-muted)] py-4">
                      Loading workspace accounts...
                    </div>
                  ) : adminUsersQuery.isError ? (
                    <div className="type-secondary text-rose-700 py-4">
                      Unable to load workspace users right now.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-thin)]">
                      {(adminUsersQuery.data ?? []).map((u) => (
                        <div
                          key={u.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="type-body font-bold text-[var(--text-main)]">
                              {u.full_name}
                            </div>
                            <div className="type-secondary text-[var(--text-muted)]">{u.email}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Role for ${u.email}`}
                              value={u.role}
                              disabled={u.id === user.id || adminUpdateMut.isPending}
                              onChange={(e) =>
                                adminUpdateMut.mutate({
                                  userId: u.id,
                                  role: e.target.value as UserRole,
                                })
                              }
                              className="min-h-[36px] px-2 rounded-[8px] border border-[var(--border-thin)] bg-[var(--bg-app)] type-secondary"
                            >
                              <option value="viewer">Viewer</option>
                              <option value="engineer">Engineer</option>
                              <option value="admin">Admin</option>
                            </select>
                            <button
                              type="button"
                              disabled={u.id === user.id || adminUpdateMut.isPending}
                              onClick={() =>
                                adminUpdateMut.mutate({ userId: u.id, is_active: !u.is_active })
                              }
                              className={`min-h-[36px] px-3 rounded-[8px] border type-secondary font-bold cursor-pointer disabled:opacity-40 ${
                                u.is_active
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-700/30 dark:bg-emerald-950/60 dark:text-emerald-200'
                                  : 'bg-rose-50 text-rose-800 border-rose-700/40 dark:bg-rose-950/60 dark:text-rose-200'
                              }`}
                            >
                              {u.is_active ? 'Active' : 'Disabled'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tourOpen && (
              <div
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setTourOpen(false);
                }}
              >
                <div
                  ref={tourDialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="BuildGuard AI Quick Start Tour"
                  className="w-full max-w-lg stitch-card p-6 space-y-4 bg-[var(--bg-panel)]"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
                    <h2 className="type-section-heading text-[var(--text-main)] flex items-center gap-2">
                      <HelpCircle className="w-5 h-5 text-[var(--accent)]" />
                      <span>Quick-Start Guide &amp; Shortcuts</span>
                    </h2>
                    <button
                      type="button"
                      aria-label="Close Quick Start Tour"
                      onClick={() => setTourOpen(false)}
                      className="min-h-[36px] min-w-[36px] rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <ol className="space-y-2 type-secondary text-[var(--text-main)] list-decimal pl-5">
                    <li>
                      <strong>Upload House / Building Photo:</strong> Use{' '}
                      <em>Photo -&gt; 3D BIM</em> on Dashboard or DefectVision to reconstruct a 3D
                      building, conceptual BOQ cost, and numbered defect candidates.
                    </li>
                    <li>
                      <strong>Inspect &amp; Edit 3D Model:</strong> Orbit, zoom, inspect roof slabs
                      &amp; columns, or customize floors &amp; materials in <em>Build AI</em>.
                    </li>
                    <li>
                      <strong>Verify Defects &amp; Ask AI Inspector:</strong> Confirm/Reject defect
                      areas, assign engineers, and stream Q&amp;A with <em>AI Inspector</em>.
                    </li>
                    <li>
                      <strong>Download Reports:</strong> Export Multi-page PDF, Site Inspection PDF,
                      PPTX deck, .IFC BIM, or CSV in <em>Reports</em>.
                    </li>
                  </ol>
                  <div className="p-3 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-thin)] type-secondary text-[var(--text-muted)]">
                    <strong>Keyboard Shortcuts:</strong> <code>1–4</code> camera presets (Iso / Top
                    / Left / Front), <code>Esc</code> close drawers/dialogs,{' '}
                    <code>Ctrl+Z / Ctrl+Y</code> undo/redo in Build AI.
                  </div>
                </div>
              </div>
            )}

            {costModalSource && activeProject && (
              <div
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setCostModalSource(null);
                }}
              >
                <div
                  ref={costDialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Material and Cost Breakdown"
                  className="w-full max-w-5xl max-h-[90vh] overflow-y-auto cad-panel-enter"
                >
                  <ErrorBoundary
                    viewName="Material Cost Breakdown"
                    compact
                    onReset={() => setCostModalSource(null)}
                  >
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
                  </ErrorBoundary>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
