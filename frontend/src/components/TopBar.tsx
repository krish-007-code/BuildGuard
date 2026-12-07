import {
  Box,
  Building2,
  Camera,
  Columns2,
  Compass,
  Cpu,
  FileText,
  FolderPlus,
  Gauge,
  GitCompare,
  Hammer,
  Layers,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Moon,
  RotateCcw,
  Ruler,
  ScanLine,
  Scissors,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Triangle,
  Upload,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { Project } from '../api/types';
import { setStoredToken } from '../api/client';
import {
  useWorkstationStore,
  type RibbonTab,
  type SnapMode,
} from '../stores/useWorkstationStore';

const RIBBON_TABS: RibbonTab[] = [
  'Home',
  'Model',
  'Scan',
  'Compare',
  'Defects',
  'Build AI',
  'Reports',
  'View',
];

interface TopBarProps {
  projects: Project[];
  activeProject: Project | null;
  onLoadBenchmark?: () => void;
  onRunAutoAlign?: () => void;
  onComputeDeviations?: () => void;
  onOpenAiInspector?: () => void;
  onToggleStressBenchmark?: () => void;
  stressActive?: boolean;
}

export function TopBar({
  projects,
  activeProject,
  onLoadBenchmark,
  onRunAutoAlign,
  onComputeDeviations,
  onOpenAiInspector,
  onToggleStressBenchmark,
  stressActive,
}: TopBarProps) {
  const qc = useQueryClient();
  const {
    theme,
    toggleTheme,
    user,
    setUser,
    activeRibbonTab,
    setRibbonTab,
    setActiveProjectId,
    openViewport,
    splitTiled,
    setSplitTiled,
    setCreateModalMode,
    setSettingsModalOpen,
    setIfcUploadModalOpen,
    setScanUploadModalOpen,
    setManualAlignModalOpen,
    toggleSectionBox,
    sectionBoxEnabled,
    triggerCameraPreset,
    activeTool,
    setActiveTool,
    snapMode,
    setSnapMode,
    projection,
    toggleProjection,
    resetPanelLayout,
    setUiMode,
  } = useWorkstationStore();

  const canEdit = user?.role === 'admin' || user?.role === 'engineer';

  return (
    <header className="shrink-0 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)]">
      {/* Quick Access Toolbar */}
      <div className="min-h-[48px] px-3 py-1 flex flex-wrap items-center justify-between border-b border-[var(--border-thin)] gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => openViewport('dashboard')}
            className="min-h-[40px] flex items-center gap-2 px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="BuildGuard AI Home"
          >
            <span className="h-8 w-8 rounded-[8px] bg-[#141513] border border-[#262723] text-[#F7CE1E] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <span className="font-bold type-body">BuildGuard AI</span>
          </button>

          <select
            aria-label="Active Project Switcher"
            value={activeProject?.id ?? ''}
            onChange={(e) => setActiveProjectId(e.target.value)}
            className="min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold max-w-[240px] truncate focus:outline-none focus:border-[var(--accent-border)]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {activeProject?.is_demo && (
            <span
              title="Seeded fictional project for demonstration"
              className="px-2 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] rounded-[8px]"
            >
              Demo data
            </span>
          )}

          <button
            type="button"
            disabled={!canEdit}
            onClick={() => setCreateModalMode('scratch')}
            className="min-h-[40px] px-3 flex items-center gap-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold cad-transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            title="Build a building from scratch"
          >
            <FolderPlus className="w-4 h-4 text-[var(--accent)]" />
            <span className="hidden md:inline">Build from scratch</span>
          </button>

          <button
            type="button"
            aria-label="Fit 3D view"
            onClick={() => triggerCameraPreset('Iso')}
            className="min-h-[40px] min-w-[40px] px-3 flex items-center justify-center bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] cad-transition cursor-pointer"
            title="Fit 3D view"
          >
            <Maximize2 className="w-4 h-4 text-[var(--accent)]" />
          </button>

          <button
            type="button"
            aria-label="Reset docked panel layout"
            onClick={resetPanelLayout}
            className="min-h-[40px] min-w-[40px] px-3 flex items-center justify-center hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] cad-transition cursor-pointer"
            title="Reset docked panel layout"
          >
            <RotateCcw className="w-4 h-4 text-[var(--text-muted)]" />
          </button>

          <button
            type="button"
            onClick={() => setSplitTiled(!splitTiled)}
            className={`min-h-[40px] px-3 flex items-center gap-2 border rounded-[8px] type-secondary font-bold cad-transition cursor-pointer ${
              splitTiled
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)]'
                : 'bg-[var(--bg-panel)] border-[var(--border-thin)] hover:bg-[var(--bg-hover)]'
            }`}
            title="Tile viewports side by side"
          >
            <Columns2 className="w-4 h-4" />
            <span className="hidden sm:inline">Split view</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setUiMode('simple')}
            className="min-h-[40px] px-3 flex items-center gap-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] rounded-[8px] type-body font-bold cad-transition cursor-pointer"
            title="Switch to clean 6-tab Simple View"
          >
            <LayoutDashboard className="w-4 h-4" />
            <span className="hidden sm:inline">Simple UI</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className="min-h-[40px] px-3 flex items-center gap-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold cursor-pointer"
            title="Deviation threshold settings"
          >
            <Settings className="w-4 h-4" />
            <span className="hidden sm:inline">Thresholds</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Light/Dark Theme"
            className="min-h-[40px] px-3 flex items-center gap-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[var(--accent)]" />
            ) : (
              <Moon className="w-4 h-4 text-[var(--text-main)]" />
            )}
            <span className="hidden sm:inline capitalize">{theme}</span>
          </button>

          <div className="min-h-[40px] px-3 flex items-center gap-2 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary">
            <span className="font-bold truncate max-w-[130px]">{user?.full_name}</span>
            <span className="px-2 py-0.5 type-secondary bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px]">
              {user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : 'User'}
            </span>
          </div>

          <button
            type="button"
            aria-label="Sign Out"
            onClick={() => {
              setStoredToken(null);
              qc.clear();
              setUser(null);
            }}
            className="min-h-[40px] min-w-[40px] px-3 flex items-center justify-center bg-[var(--bg-panel)] hover:bg-rose-50 dark:hover:bg-rose-950/60 hover:text-rose-800 dark:hover:text-rose-300 border border-[var(--border-thin)] rounded-[8px] cursor-pointer"
            title="Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Ribbon Tab Strip */}
      <div className="min-h-[44px] px-3 py-1 flex items-center gap-1 border-b border-[var(--border-thin)] bg-[var(--bg-chrome)] overflow-x-auto">
        {RIBBON_TABS.map((tab) => {
          const active = activeRibbonTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setRibbonTab(tab)}
              className={`min-h-[40px] px-3 type-secondary rounded-[8px] border transition cursor-pointer ${
                active
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)] font-bold'
                  : 'bg-transparent text-[var(--text-muted)] border-transparent hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {tab}
            </button>
          );
        })}
      </div>

      {/* Ribbon Command Strip */}
      <div className="h-12 px-2 flex items-center gap-2 bg-[var(--bg-panel)] overflow-x-auto">
        {activeRibbonTab === 'Home' && (
          <>
            <RibbonBtn
              icon={<LayoutDashboard className="w-4 h-4 text-[var(--accent)]" />}
              label="Dashboard"
              onClick={() => openViewport('dashboard')}
            />
            <RibbonBtn
              icon={<Building2 className="w-4 h-4 text-sky-400" />}
              label="Projects"
              onClick={() => openViewport('projects')}
            />
            <RibbonSep />
            <RibbonBtn
              icon={<FolderPlus className="w-4 h-4 text-[var(--accent)]" />}
              label="New Project"
              disabled={!canEdit}
              onClick={() => setCreateModalMode('template')}
            />
            <RibbonBtn
              icon={<Hammer className="w-4 h-4 text-amber-400" />}
              label="Scratch Build"
              disabled={!canEdit}
              onClick={() => setCreateModalMode('scratch')}
            />
            <RibbonSep />
            <RibbonBtn
              icon={<SlidersHorizontal className="w-4 h-4" />}
              label="Thresholds"
              onClick={() => setSettingsModalOpen(true)}
            />
          </>
        )}

        {activeRibbonTab === 'Model' && (
          <>
            <RibbonBtn
              icon={<Upload className="w-4 h-4 text-sky-400" />}
              label="Import IFC"
              disabled={!canEdit}
              onClick={() => setIfcUploadModalOpen(true)}
            />
            <RibbonBtn
              icon={<Box className="w-4 h-4 text-[var(--accent)]" />}
              label="3D View"
              onClick={() => openViewport('3d-view')}
            />
            <RibbonBtn
              icon={<Layers className="w-4 h-4" />}
              label="Floor Plan"
              onClick={() => openViewport('floor-plan')}
            />
            <RibbonBtn
              icon={<Scissors className="w-4 h-4 text-cyan-400" />}
              label="Section A-A"
              onClick={() => openViewport('section-view')}
            />
            <RibbonBtn
              icon={<Compass className="w-4 h-4" />}
              label="Elevations"
              onClick={() => openViewport('elevation-view')}
            />
          </>
        )}

        {activeRibbonTab === 'Scan' && (
          <>
            <RibbonBtn
              icon={<ScanLine className="w-4 h-4 text-cyan-400" />}
              label="Upload Scan"
              disabled={!canEdit}
              onClick={() => setScanUploadModalOpen(true)}
            />
            <RibbonBtn
              icon={<Building2 className="w-4 h-4 text-amber-400" />}
              label="Load 5F Benchmark"
              disabled={!canEdit}
              onClick={() => onLoadBenchmark?.()}
            />
            <RibbonSep />
            <RibbonBtn
              icon={<Compass className="w-4 h-4 text-[var(--accent)]" />}
              label="FPFH + ICP"
              disabled={!canEdit}
              onClick={() => onRunAutoAlign?.()}
            />
            <RibbonBtn
              icon={<Ruler className="w-4 h-4 text-sky-400" />}
              label="3-Pt Align"
              disabled={!canEdit}
              onClick={() => setManualAlignModalOpen(true)}
            />
          </>
        )}

        {activeRibbonTab === 'Compare' && (
          <>
            <RibbonBtn
              icon={<GitCompare className="w-4 h-4 text-[var(--accent)]" />}
              label="Split Compare"
              onClick={() => openViewport('split-compare')}
            />
            <RibbonBtn
              icon={<Cpu className="w-4 h-4 text-[var(--amber-accent)]" />}
              label="Compute Dev"
              disabled={!canEdit}
              onClick={() => onComputeDeviations?.()}
            />
            <RibbonSep />
            <RibbonBtn
              icon={<Ruler className="w-4 h-4 text-yellow-400" />}
              label="Distance"
              active={activeTool === 'measure-distance'}
              onClick={() => {
                openViewport('3d-view');
                setActiveTool(activeTool === 'measure-distance' ? 'select' : 'measure-distance');
              }}
            />
            <RibbonBtn
              icon={<Triangle className="w-4 h-4 text-yellow-400" />}
              label="Angle"
              active={activeTool === 'measure-angle'}
              onClick={() => {
                openViewport('3d-view');
                setActiveTool(activeTool === 'measure-angle' ? 'select' : 'measure-angle');
              }}
            />
            <RibbonBtn
              icon={<Box className="w-4 h-4 text-yellow-400" />}
              label="Area"
              active={activeTool === 'measure-area'}
              onClick={() => {
                openViewport('3d-view');
                setActiveTool(activeTool === 'measure-area' ? 'select' : 'measure-area');
              }}
            />
            <div className="flex items-center gap-2 px-2 type-secondary">
              <span className="text-[var(--text-muted)]">Snap:</span>
              <select
                aria-label="Snap Mode"
                value={snapMode}
                onChange={(e) => setSnapMode(e.target.value as SnapMode)}
                className="min-h-[40px] px-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px]"
              >
                <option value="auto">Auto</option>
                <option value="vertex">Vertex</option>
                <option value="edge">Edge</option>
                <option value="face">Face</option>
              </select>
            </div>
          </>
        )}

        {activeRibbonTab === 'Defects' && (
          <>
            <RibbonBtn
              icon={<Camera className="w-4 h-4 text-rose-400" />}
              label="DefectVision"
              onClick={() => openViewport('defects')}
            />
            <RibbonBtn
              icon={<Cpu className="w-4 h-4 text-[var(--amber-accent)]" />}
              label="AI Inspector"
              onClick={() => onOpenAiInspector?.()}
            />
          </>
        )}

        {activeRibbonTab === 'Build AI' && (
          <>
            <RibbonBtn
              icon={<Hammer className="w-4 h-4 text-[var(--accent)]" />}
              label="Floor Studio"
              onClick={() => openViewport('build-ai')}
            />
            <RibbonBtn
              icon={<FolderPlus className="w-4 h-4 text-amber-400" />}
              label="Scratch Wizard"
              disabled={!canEdit}
              onClick={() => setCreateModalMode('scratch')}
            />
          </>
        )}

        {activeRibbonTab === 'Reports' && (
          <RibbonBtn
            icon={<FileText className="w-4 h-4 text-[var(--accent)]" />}
            label="Audit Reports"
            onClick={() => openViewport('reports')}
          />
        )}

        {activeRibbonTab === 'View' && (
          <>
            <RibbonBtn
              icon={<Columns2 className="w-4 h-4 text-[var(--accent)]" />}
              label={splitTiled ? 'Single View' : 'Tile Split'}
              onClick={() => setSplitTiled(!splitTiled)}
            />
            <RibbonBtn
              icon={<Scissors className="w-4 h-4" />}
              label="Section Box"
              active={sectionBoxEnabled}
              onClick={() => {
                openViewport('3d-view');
                toggleSectionBox();
              }}
            />
            <RibbonBtn
              icon={<Box className="w-4 h-4" />}
              label={projection === 'perspective' ? 'Orthographic' : 'Perspective'}
              onClick={() => {
                openViewport('3d-view');
                toggleProjection();
              }}
            />
            <RibbonBtn
              icon={<Maximize2 className="w-4 h-4" />}
              label="Zoom Fit"
              onClick={() => {
                openViewport('3d-view');
                triggerCameraPreset('Iso');
              }}
            />
            <RibbonSep />
            <RibbonBtn
              icon={<Gauge className="w-4 h-4 text-amber-400" />}
              label={stressActive ? 'Reset 5k/2M Test' : '5k / 2M Perf Test'}
              active={stressActive}
              onClick={() => onToggleStressBenchmark?.()}
            />
          </>
        )}
      </div>
    </header>
  );
}

function RibbonBtn({
  icon,
  label,
  badge,
  active,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  badge?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-h-[40px] px-3 py-1 flex items-center gap-2 rounded-[8px] border type-secondary font-bold shrink-0 cad-transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
        active
          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-transparent hover:border-[var(--border-thin)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      {icon}
      <span>{label}</span>
      {badge && (
        <span className="px-2 py-0.5 type-secondary bg-[var(--bg-surface)] border border-[var(--border-thin)] text-[var(--text-muted)] rounded-[8px]">
          {badge}
        </span>
      )}
    </button>
  );
}

function RibbonSep() {
  return <span className="h-7 w-px bg-[var(--border-thin)] shrink-0" />;
}
