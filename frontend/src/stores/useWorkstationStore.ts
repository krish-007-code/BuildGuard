import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ElementItem, User } from '../api/types';
import { DEFAULT_BUILD_DRAFT, type BuildDraftConfig } from '../viewer/buildDraftUtils';

export type RibbonTab =
  'Home' | 'Model' | 'Scan' | 'Compare' | 'Defects' | 'Build AI' | 'Reports' | 'View';

export type ViewportTabId =
  | 'dashboard'
  | 'projects'
  | '3d-view'
  | 'floor-plan'
  | 'section-view'
  | 'elevation-view'
  | 'split-compare'
  | 'defects'
  | 'build-ai'
  | 'reports';

export type VisualStyle =
  | 'Wireframe'
  | 'Hidden Line'
  | 'Shaded'
  | 'Consistent Colours'
  | 'Realistic'
  | 'Deviation Heatmap'
  | 'Point Cloud'
  | 'Overlay';

export type DetailLevel = 'Coarse' | 'Medium' | 'Fine';
export type CameraProjection = 'perspective' | 'orthographic';
export type BackgroundMode = 'plain' | 'gradient' | 'sky';
export type ActiveTool = 'select' | 'measure-distance' | 'measure-angle' | 'measure-area';
export type SnapMode = 'auto' | 'vertex' | 'edge' | 'face';
export type ElevationDir = 'North' | 'South' | 'East' | 'West';

export type UiMode = 'simple' | 'pro';
export type SimpleTabId =
  'dashboard' | 'projects' | 'build-ai' | 'scan-compare' | 'defect-vision' | 'reports';

export interface SectionBoxBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface DeviationOverlayItem {
  element_id: string;
  status: 'match' | 'minor' | 'critical' | 'missing' | 'uncertain';
  abs_offset_mm: number | null;
  signed_offset_mm: number | null;
  scan_noise_mm: number | null;
  coverage_ratio: number;
}

export interface PointCloudPreviewData {
  positions: Float32Array;
  colors: Float32Array;
  pointCount: number;
}

interface WorkstationState {
  uiMode: UiMode;
  simpleTab: SimpleTabId;
  theme: 'dark' | 'light';
  user: User | null;
  activeProjectId: string | null;
  activeRibbonTab: RibbonTab;

  browserWidth: number;
  browserCollapsed: boolean;
  propertiesWidth: number;
  propertiesCollapsed: boolean;

  openViewports: ViewportTabId[];
  activeViewport: ViewportTabId;
  splitTiled: boolean;
  secondaryViewport: ViewportTabId;

  // 3D View Controls & Environment
  viewScale: string;
  detailLevel: DetailLevel;
  visualStyle: VisualStyle;
  projection: CameraProjection;
  backgroundMode: BackgroundMode;
  sunEnabled: boolean;
  shadowsEnabled: boolean;
  ambientOcclusionEnabled: boolean;
  sunDate: string;
  sunTimeMinutes: number;
  sunLatitude: number;
  sunLongitude: number;
  showGridAndLevels: boolean;
  showBuildingDimensions: boolean;
  surroundings: { trees: boolean; land: boolean; sky: boolean };
  toggleSurroundings: (key: 'trees' | 'land' | 'sky') => void;
  setSurroundings: (patch: Partial<{ trees: boolean; land: boolean; sky: boolean }>) => void;

  // Plan / Section / Elevation parameters
  activePlanFloor: number;
  planRotationDeg: number;
  activeElevationDir: ElevationDir;
  sectionBoxEnabled: boolean;
  sectionBox: SectionBoxBounds;

  // Selection, Visibility, Transparency, Measurement
  selectedElementIds: string[];
  hoveredElementId: string | null;
  hoveredElementName: string | null;
  hiddenElementIds: string[];
  isolatedElementIds: string[];
  hiddenCategories: string[];
  categoryOpacity: Record<string, number>;
  activeTool: ActiveTool;
  snapMode: SnapMode;
  cameraCommandSeq: number;
  pendingCameraPreset: string | null;

  // Shared Build AI draft state (synced across Simple Build AI & CAD Pro)
  buildDraft: BuildDraftConfig;
  buildDraftDirty: boolean;
  buildHistoryPast: BuildDraftConfig[];
  buildHistoryFuture: BuildDraftConfig[];
  setBuildDraft: (patch: Partial<BuildDraftConfig>, markDirty?: boolean) => void;
  setBuildDraftDirty: (dirty: boolean) => void;
  undoBuildDraft: () => void;
  redoBuildDraft: () => void;

  // Live Scan / Deviation overlays + 5k/2M stress mode
  deviationMap: Record<string, DeviationOverlayItem>;
  pointCloudData: PointCloudPreviewData | null;
  pointCloudChunks: PointCloudPreviewData[];
  stressElements: ElementItem[] | null;

  statusHint: string;
  measuredFps: number | null;
  toastMessage: string | null;
  createModalMode: null | 'template' | 'scratch';
  settingsModalOpen: boolean;
  ifcUploadModalOpen: boolean;
  scanUploadModalOpen: boolean;
  manualAlignModalOpen: boolean;
  alignmentProgress: { jobId: string; stage: string; progress: number } | null;
  sunPopoverOpen: boolean;
  visibilityPopoverOpen: boolean;

  setUiMode: (mode: UiMode) => void;
  setSimpleTab: (tab: SimpleTabId) => void;
  setTheme: (t: 'dark' | 'light') => void;
  toggleTheme: () => void;
  setUser: (u: User | null) => void;
  setActiveProjectId: (id: string | null) => void;
  setRibbonTab: (tab: RibbonTab) => void;
  setBrowserWidth: (w: number) => void;
  toggleBrowserCollapsed: () => void;
  setPropertiesWidth: (w: number) => void;
  togglePropertiesCollapsed: () => void;
  openViewport: (vp: ViewportTabId) => void;
  closeViewport: (vp: ViewportTabId) => void;
  setSplitTiled: (tiled: boolean) => void;
  setSecondaryViewport: (vp: ViewportTabId) => void;

  setViewScale: (s: string) => void;
  setDetailLevel: (d: DetailLevel) => void;
  setVisualStyle: (v: VisualStyle) => void;
  setProjection: (p: CameraProjection) => void;
  toggleProjection: () => void;
  setBackgroundMode: (b: BackgroundMode) => void;
  toggleSun: () => void;
  toggleShadows: () => void;
  toggleAmbientOcclusion: () => void;
  setSunParams: (
    p: Partial<{
      sunDate: string;
      sunTimeMinutes: number;
      sunLatitude: number;
      sunLongitude: number;
    }>
  ) => void;
  toggleGridAndLevels: () => void;
  toggleBuildingDimensions: () => void;
  setActivePlanFloor: (floor: number) => void;
  setPlanRotationDeg: (deg: number) => void;
  setActiveElevationDir: (dir: ElevationDir) => void;
  toggleSectionBox: () => void;
  setSectionBox: (box: SectionBoxBounds) => void;

  setSelectedElementIds: (ids: string[]) => void;
  setHoveredElement: (id: string | null, name: string | null) => void;
  hideSelected: () => void;
  isolateSelected: () => void;
  revealAllHidden: () => void;
  toggleCategoryHidden: (cat: string) => void;
  setCategoryOpacity: (cat: string, opacity: number) => void;
  setActiveTool: (tool: ActiveTool) => void;
  setSnapMode: (mode: SnapMode) => void;
  triggerCameraPreset: (preset: string) => void;

  setDeviationMap: (map: Record<string, DeviationOverlayItem>) => void;
  setPointCloudData: (pc: PointCloudPreviewData | null) => void;
  setPointCloudChunks: (chunks: PointCloudPreviewData[]) => void;
  appendPointCloudChunk: (chunk: PointCloudPreviewData) => void;
  setStressElements: (elements: ElementItem[] | null) => void;

  setStatusHint: (hint: string) => void;
  setMeasuredFps: (fps: number) => void;
  notify: (msg: string) => void;
  setCreateModalMode: (mode: null | 'template' | 'scratch') => void;
  setSettingsModalOpen: (open: boolean) => void;
  setIfcUploadModalOpen: (open: boolean) => void;
  setScanUploadModalOpen: (open: boolean) => void;
  setManualAlignModalOpen: (open: boolean) => void;
  setAlignmentProgress: (p: { jobId: string; stage: string; progress: number } | null) => void;
  setSunPopoverOpen: (open: boolean) => void;
  setVisibilityPopoverOpen: (open: boolean) => void;
  resetPanelLayout: () => void;
}

export const DEFAULT_SECTION_BOX: SectionBoxBounds = {
  minX: -14,
  maxX: 14,
  minY: -1,
  maxY: 64,
  minZ: -14,
  maxZ: 14,
};

export const useWorkstationStore = create<WorkstationState>()(
  persist(
    (set, get) => ({
      uiMode: 'simple',
      simpleTab: 'dashboard',
      theme: 'light',
      user: null,
      activeProjectId: null,
      activeRibbonTab: 'Home',

      browserWidth: 248,
      browserCollapsed: false,
      propertiesWidth: 288,
      propertiesCollapsed: false,

      openViewports: ['dashboard', '3d-view', 'projects'],
      activeViewport: '3d-view',
      splitTiled: false,
      secondaryViewport: 'floor-plan',

      viewScale: '1:100',
      detailLevel: 'Fine',
      visualStyle: 'Realistic',
      projection: 'perspective',
      backgroundMode: 'gradient',
      sunEnabled: true,
      shadowsEnabled: true,
      ambientOcclusionEnabled: true,
      sunDate: '2026-06-21',
      sunTimeMinutes: 630,
      sunLatitude: 12.97,
      sunLongitude: 77.59,
      showGridAndLevels: true,
      showBuildingDimensions: false,
      surroundings: { trees: false, land: false, sky: false },
      toggleSurroundings: (key) =>
        set((s) => ({
          surroundings: { ...s.surroundings, [key]: !s.surroundings[key] },
        })),
      setSurroundings: (patch) =>
        set((s) => ({
          surroundings: { ...s.surroundings, ...patch },
        })),

      activePlanFloor: 1,
      planRotationDeg: 0,
      activeElevationDir: 'North',
      sectionBoxEnabled: false,
      sectionBox: DEFAULT_SECTION_BOX,

      selectedElementIds: [],
      hoveredElementId: null,
      hoveredElementName: null,
      hiddenElementIds: [],
      isolatedElementIds: [],
      hiddenCategories: [],
      categoryOpacity: {},
      activeTool: 'select',
      snapMode: 'auto',
      cameraCommandSeq: 0,
      pendingCameraPreset: null,

      buildDraft: DEFAULT_BUILD_DRAFT,
      buildDraftDirty: false,
      buildHistoryPast: [],
      buildHistoryFuture: [],
      setBuildDraft: (patch, markDirty = true) =>
        set((s) => {
          const nextDraft = { ...s.buildDraft, ...patch };
          const shouldRecord = markDirty !== false;
          return {
            buildDraft: nextDraft,
            buildDraftDirty: markDirty ? true : s.buildDraftDirty,
            buildHistoryPast: shouldRecord
              ? [...s.buildHistoryPast.slice(-29), s.buildDraft]
              : s.buildHistoryPast,
            buildHistoryFuture: shouldRecord ? [] : s.buildHistoryFuture,
          };
        }),
      setBuildDraftDirty: (buildDraftDirty) => set({ buildDraftDirty }),
      undoBuildDraft: () =>
        set((s) => {
          if (s.buildHistoryPast.length === 0) return {};
          const prev = s.buildHistoryPast[s.buildHistoryPast.length - 1];
          return {
            buildDraft: prev,
            buildDraftDirty: true,
            buildHistoryPast: s.buildHistoryPast.slice(0, -1),
            buildHistoryFuture: [s.buildDraft, ...s.buildHistoryFuture].slice(0, 30),
          };
        }),
      redoBuildDraft: () =>
        set((s) => {
          if (s.buildHistoryFuture.length === 0) return {};
          const [next, ...rest] = s.buildHistoryFuture;
          return {
            buildDraft: next,
            buildDraftDirty: true,
            buildHistoryPast: [...s.buildHistoryPast.slice(-29), s.buildDraft],
            buildHistoryFuture: rest,
          };
        }),

      deviationMap: {},
      pointCloudData: null,
      pointCloudChunks: [],
      stressElements: null,

      statusHint:
        'Orbit: Left-Drag · Pan: Right-Drag · Window Select: Shift+Drag L→R · Crossing: Shift+Drag R→L',
      measuredFps: null,
      toastMessage: null,
      createModalMode: null,
      settingsModalOpen: false,
      ifcUploadModalOpen: false,
      scanUploadModalOpen: false,
      manualAlignModalOpen: false,
      alignmentProgress: null,
      sunPopoverOpen: false,
      visibilityPopoverOpen: false,

      setUiMode: (uiMode) => set({ uiMode }),
      setSimpleTab: (simpleTab) => set({ simpleTab }),
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set({ theme: get().theme === 'dark' ? 'light' : 'dark' }),
      setUser: (user) => set({ user }),
      setActiveProjectId: (activeProjectId) =>
        set({
          activeProjectId,
          buildDraft: DEFAULT_BUILD_DRAFT,
          buildDraftDirty: false,
          buildHistoryPast: [],
          buildHistoryFuture: [],
          selectedElementIds: [],
          hiddenElementIds: [],
          isolatedElementIds: [],
          deviationMap: {},
          pointCloudData: null,
          pointCloudChunks: [],
          stressElements: null,
        }),
      setRibbonTab: (activeRibbonTab) => set({ activeRibbonTab }),
      setBrowserWidth: (browserWidth) =>
        set({ browserWidth: Math.max(180, Math.min(420, browserWidth)) }),
      toggleBrowserCollapsed: () => set({ browserCollapsed: !get().browserCollapsed }),
      setPropertiesWidth: (propertiesWidth) =>
        set({ propertiesWidth: Math.max(220, Math.min(460, propertiesWidth)) }),
      togglePropertiesCollapsed: () => set({ propertiesCollapsed: !get().propertiesCollapsed }),

      openViewport: (vp) => {
        const current = get().openViewports;
        const next = current.includes(vp) ? current : [...current, vp];
        set({ openViewports: next, activeViewport: vp });
      },

      closeViewport: (vp) => {
        const current = get().openViewports;
        if (current.length <= 1) return;
        const next = current.filter((item) => item !== vp);
        const nextActive = get().activeViewport === vp ? next[0] : get().activeViewport;
        set({ openViewports: next, activeViewport: nextActive });
      },

      setSplitTiled: (splitTiled) => set({ splitTiled }),
      setSecondaryViewport: (secondaryViewport) => set({ secondaryViewport }),
      setViewScale: (viewScale) => set({ viewScale }),
      setDetailLevel: (detailLevel) => set({ detailLevel }),
      setVisualStyle: (visualStyle) => set({ visualStyle }),
      setProjection: (projection) => set({ projection }),
      toggleProjection: () =>
        set({ projection: get().projection === 'perspective' ? 'orthographic' : 'perspective' }),
      setBackgroundMode: (backgroundMode) => set({ backgroundMode }),
      toggleSun: () => set({ sunEnabled: !get().sunEnabled }),
      toggleShadows: () => set({ shadowsEnabled: !get().shadowsEnabled }),
      toggleAmbientOcclusion: () =>
        set({ ambientOcclusionEnabled: !get().ambientOcclusionEnabled }),
      setSunParams: (p) => set((s) => ({ ...s, ...p })),
      toggleGridAndLevels: () => set({ showGridAndLevels: !get().showGridAndLevels }),
      toggleBuildingDimensions: () =>
        set({ showBuildingDimensions: !get().showBuildingDimensions }),
      setActivePlanFloor: (activePlanFloor) => set({ activePlanFloor }),
      setPlanRotationDeg: (deg) => {
        const norm = ((deg % 360) + 360) % 360;
        set({ planRotationDeg: Math.round(norm * 10) / 10 });
      },
      setActiveElevationDir: (activeElevationDir) => set({ activeElevationDir }),
      toggleSectionBox: () => set({ sectionBoxEnabled: !get().sectionBoxEnabled }),
      setSectionBox: (sectionBox) => set({ sectionBox }),

      setSelectedElementIds: (selectedElementIds) => set({ selectedElementIds }),
      setHoveredElement: (hoveredElementId, hoveredElementName) =>
        set({ hoveredElementId, hoveredElementName }),

      hideSelected: () => {
        const sel = get().selectedElementIds;
        if (sel.length === 0) return;
        const merged = Array.from(new Set([...get().hiddenElementIds, ...sel]));
        set({ hiddenElementIds: merged, selectedElementIds: [] });
      },

      isolateSelected: () => {
        const sel = get().selectedElementIds;
        if (sel.length === 0) return;
        set({ isolatedElementIds: sel });
      },

      revealAllHidden: () =>
        set({ hiddenElementIds: [], isolatedElementIds: [], hiddenCategories: [] }),

      toggleCategoryHidden: (cat) => {
        const cur = get().hiddenCategories;
        const next = cur.includes(cat) ? cur.filter((c) => c !== cat) : [...cur, cat];
        set({ hiddenCategories: next });
      },

      setCategoryOpacity: (cat, opacity) =>
        set((s) => ({
          categoryOpacity: { ...s.categoryOpacity, [cat]: Math.max(0.1, Math.min(1, opacity)) },
        })),

      setActiveTool: (activeTool) => set({ activeTool }),
      setSnapMode: (snapMode) => set({ snapMode }),
      triggerCameraPreset: (preset) =>
        set((s) => ({
          pendingCameraPreset: preset,
          cameraCommandSeq: s.cameraCommandSeq + 1,
        })),

      setDeviationMap: (deviationMap) => set({ deviationMap }),
      setPointCloudData: (pointCloudData) =>
        set({
          pointCloudData,
          pointCloudChunks: pointCloudData ? [pointCloudData] : [],
        }),
      setPointCloudChunks: (pointCloudChunks) =>
        set({
          pointCloudChunks,
          pointCloudData: pointCloudChunks[0] ?? null,
        }),
      appendPointCloudChunk: (chunk) =>
        set((s) => ({
          pointCloudChunks: [...s.pointCloudChunks, chunk],
          pointCloudData: s.pointCloudData ?? chunk,
        })),
      setStressElements: (stressElements) => set({ stressElements }),

      setStatusHint: (statusHint) => set({ statusHint }),
      setMeasuredFps: (measuredFps) => set({ measuredFps }),
      notify: (toastMessage) => set({ toastMessage }),
      setCreateModalMode: (createModalMode) => set({ createModalMode }),
      setSettingsModalOpen: (settingsModalOpen) => set({ settingsModalOpen }),
      setIfcUploadModalOpen: (ifcUploadModalOpen) => set({ ifcUploadModalOpen }),
      setScanUploadModalOpen: (scanUploadModalOpen) => set({ scanUploadModalOpen }),
      setManualAlignModalOpen: (manualAlignModalOpen) => set({ manualAlignModalOpen }),
      setAlignmentProgress: (alignmentProgress) => set({ alignmentProgress }),
      setSunPopoverOpen: (sunPopoverOpen) => set({ sunPopoverOpen }),
      setVisibilityPopoverOpen: (visibilityPopoverOpen) => set({ visibilityPopoverOpen }),
      resetPanelLayout: () =>
        set({
          browserWidth: 248,
          browserCollapsed: false,
          propertiesWidth: 288,
          propertiesCollapsed: false,
        }),
    }),
    {
      name: 'buildguard-workstation-layout-v3',
      partialize: (s) => ({
        uiMode: s.uiMode,
        simpleTab: s.simpleTab,
        theme: s.theme,
        activeProjectId: s.activeProjectId,
        browserWidth: s.browserWidth,
        browserCollapsed: s.browserCollapsed,
        propertiesWidth: s.propertiesWidth,
        propertiesCollapsed: s.propertiesCollapsed,
        openViewports: s.openViewports,
        activeViewport: s.activeViewport,
        splitTiled: s.splitTiled,
        secondaryViewport: s.secondaryViewport,
        viewScale: s.viewScale,
        detailLevel: s.detailLevel,
        visualStyle: s.visualStyle,
        backgroundMode: s.backgroundMode,
      }),
    }
  )
);
