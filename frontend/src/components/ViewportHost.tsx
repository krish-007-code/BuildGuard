import { useRef } from 'react';
import { X } from 'lucide-react';
import type { DeviationOut, ElementItem, Project, ProjectTree } from '../api/types';
import {
  useWorkstationStore,
  type ViewportTabId,
} from '../stores/useWorkstationStore';
import { SharedCanvasHost } from '../viewer/SharedCanvasHost';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { BuildAiView } from './BuildAiView';
import { DashboardView } from './DashboardView';
import { DefectVisionView } from './DefectVisionView';
import { ProjectsView } from './ProjectsView';
import { ReportsView } from './ReportsView';

const TAB_LABELS: Record<ViewportTabId, string> = {
  dashboard: 'Dashboard (Home)',
  projects: 'Projects',
  '3d-view': '{3D} Structural Twin',
  'floor-plan': 'Floor Plan',
  'section-view': 'Section A-A',
  'elevation-view': 'Elevation',
  'split-compare': 'Split: BIM | Scan',
  defects: 'DefectVision',
  'build-ai': 'Build AI Studio',
  reports: 'Audit Reports',
};

interface ViewportHostProps {
  projects: Project[];
  activeProject: Project | null;
  tree: ProjectTree | undefined;
  elements: ElementItem[];
  deviations: DeviationOut[];
  onDeleteProject: (id: string) => Promise<void>;
  onUploadPhoto: (id: string, file: File) => Promise<void>;
  onOpenAiInspector: () => void;
}

export function ViewportHost({
  projects,
  activeProject,
  tree,
  elements,
  deviations,
  onDeleteProject,
  onUploadPhoto,
  onOpenAiInspector,
}: ViewportHostProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const {
    theme,
    backgroundMode,
    openViewports,
    activeViewport,
    openViewport,
    closeViewport,
    splitTiled,
    secondaryViewport,
    setSecondaryViewport,
  } = useWorkstationStore();

  const hostBgClass =
    backgroundMode === 'gradient'
      ? theme === 'dark'
        ? 'bg-gradient-to-b from-[#0f172a] via-[#13203b] to-[#090e1a]'
        : 'bg-gradient-to-b from-[#bae6fd] via-[#e2e8f0] to-[#f8fafc]'
      : 'bg-[var(--bg-app)]';

  const levels = tree?.levels ?? [];

  function renderPane(vpId: ViewportTabId, slotSuffix: string) {
    if (vpId === 'projects') {
      return (
        <ProjectsView
          projects={projects}
          activeProjectId={activeProject?.id ?? null}
          onDelete={onDeleteProject}
          onUploadPhoto={onUploadPhoto}
        />
      );
    }

    if (vpId === 'dashboard') {
      if (!activeProject) {
        return (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">
            Create or select a project to view its inspection dashboard.
          </div>
        );
      }
      return (
        <DashboardView
          project={activeProject}
          levels={levels}
          elements={elements}
          deviations={deviations}
        />
      );
    }

    if (vpId === '3d-view') {
      return <ThreeViewportPane paneId={`3d-${slotSuffix}`} mode="3d" levels={levels} />;
    }
    if (vpId === 'floor-plan') {
      return (
        <ThreeViewportPane
          paneId={`plan-${slotSuffix}`}
          mode="plan"
          styleOverride="Hidden Line"
          levels={levels}
        />
      );
    }
    if (vpId === 'section-view') {
      return (
        <ThreeViewportPane
          paneId={`section-${slotSuffix}`}
          mode="section"
          styleOverride="Shaded"
          titleBadge="Section A-A"
          levels={levels}
        />
      );
    }
    if (vpId === 'elevation-view') {
      return (
        <ThreeViewportPane
          paneId={`elev-${slotSuffix}`}
          mode="elevation"
          styleOverride="Hidden Line"
          levels={levels}
        />
      );
    }
    if (vpId === 'split-compare') {
      return (
        <div className="h-full w-full grid grid-cols-2 divide-x divide-[var(--border-thin)]">
          <ThreeViewportPane
            paneId={`split-bim-${slotSuffix}`}
            mode="bim-only"
            styleOverride="Realistic"
            titleBadge="Planned BIM"
            levels={levels}
          />
          <ThreeViewportPane
            paneId={`split-scan-${slotSuffix}`}
            mode="scan-only"
            styleOverride="Deviation Heatmap"
            titleBadge="As-Built Scan & Heatmap"
            levels={levels}
          />
        </div>
      );
    }

    if (!activeProject) {
      return (
        <div className="p-6 text-center text-xs text-[var(--text-muted)]">
          Select a project first.
        </div>
      );
    }

    if (vpId === 'defects') {
      return (
        <DefectVisionView
          project={activeProject}
          onOpenAiInspector={onOpenAiInspector}
        />
      );
    }
    if (vpId === 'build-ai') {
      return <BuildAiView project={activeProject} />;
    }
    return (
      <ReportsView
        project={activeProject}
        elements={elements}
        deviations={deviations}
      />
    );
  }

  return (
    <main className="flex-1 min-w-0 bg-[var(--bg-app)] flex flex-col overflow-hidden">
      {/* Viewport Tab Bar */}
      <div className="h-7 px-1.5 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {openViewports.map((vp) => {
            const active = vp === activeViewport;
            return (
              <div
                key={vp}
                className={`h-6 px-2 flex items-center gap-1.5 rounded-t border-t border-x text-xs cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-app)] border-[var(--border-thin)] font-semibold -mb-px pb-px'
                    : 'bg-[var(--bg-surface)]/60 border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                <button type="button" onClick={() => openViewport(vp)} className="cursor-pointer whitespace-nowrap">
                  {TAB_LABELS[vp]}
                </button>
                {openViewports.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Close ${TAB_LABELS[vp]}`}
                    onClick={() => closeViewport(vp)}
                    className="hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {splitTiled && (
          <div className="flex items-center gap-1 text-[11px] shrink-0">
            <span className="text-[var(--text-muted)]">Right Tile:</span>
            <select
              aria-label="Secondary Tiled Viewport"
              value={secondaryViewport}
              onChange={(e) => setSecondaryViewport(e.target.value as ViewportTabId)}
              className="h-5 px-1 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded"
            >
              {(Object.keys(TAB_LABELS) as ViewportTabId[]).map((vp) => (
                <option key={vp} value={vp}>
                  {TAB_LABELS[vp]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Shared Single-Renderer Viewport Host */}
      <div
        ref={hostRef}
        className={`relative flex-1 min-h-0 ${hostBgClass} ${
          splitTiled ? 'grid grid-cols-2 divide-x divide-[var(--border-thin)]' : 'flex flex-col'
        }`}
      >
        <SharedCanvasHost
          project={activeProject}
          levels={levels}
          elements={elements}
          hostRef={hostRef}
        />

        <div className="relative z-10 min-h-0 min-w-0 flex-1 overflow-hidden">
          {renderPane(activeViewport, 'primary')}
        </div>
        {splitTiled && (
          <div className="relative z-10 min-h-0 min-w-0 flex-1 overflow-hidden">
            {renderPane(secondaryViewport, 'secondary')}
          </div>
        )}
      </div>
    </main>
  );
}
