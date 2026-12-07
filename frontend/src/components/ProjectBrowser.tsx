import { useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  PanelLeftOpen,
  ScanLine,
  View,
} from 'lucide-react';
import type { Project, ProjectTree } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';

interface ProjectBrowserProps {
  projects: Project[];
  tree: ProjectTree | undefined;
}

export function ProjectBrowser({ projects, tree }: ProjectBrowserProps) {
  const {
    browserWidth,
    browserCollapsed,
    setBrowserWidth,
    toggleBrowserCollapsed,
    activeProjectId,
    setActiveProjectId,
    openViewport,
    setActivePlanFloor,
    setActiveElevationDir,
    setStatusHint,
  } = useWorkstationStore();

  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    projects: true,
    levels: true,
    views3d: true,
    plans: true,
    sections: false,
    elevations: false,
    scans: true,
    reports: true,
  });

  const toggle = (k: string) => setExpanded((prev) => ({ ...prev, [k]: !prev[k] }));

  if (browserCollapsed) {
    return (
      <aside className="w-7 shrink-0 bg-[var(--bg-panel)] border-r border-[var(--border-thin)] flex flex-col items-center py-2">
        <button
          type="button"
          onClick={toggleBrowserCollapsed}
          aria-label="Expand Project Browser"
          className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
          title="Expand Project Browser"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  function startResize(startX: number) {
    const baseW = browserWidth;
    const onMove = (ev: MouseEvent) => setBrowserWidth(baseW + (ev.clientX - startX));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  return (
    <aside
      style={{ width: browserWidth }}
      className="shrink-0 bg-[var(--bg-panel)] border-r border-[var(--border-thin)] flex flex-col relative select-none"
    >
      <div className="min-h-[44px] px-3 border-b border-[var(--border-thin)] bg-[var(--bg-surface)] flex items-center justify-between font-bold">
        <span className="type-body">Project browser</span>
        <button
          type="button"
          onClick={toggleBrowserCollapsed}
          aria-label="Collapse Project Browser"
          className="min-h-[40px] min-w-[40px] rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-center cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {/* Projects */}
        <TreeSection
          title={`Projects (${projects.length})`}
          open={expanded.projects}
          onToggle={() => toggle('projects')}
          icon={<FolderOpen className="w-4 h-4 text-[var(--accent)]" />}
        >
          {projects.map((p) => {
            const active = p.id === activeProjectId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setActiveProjectId(p.id);
                  setStatusHint(`Switched active project to ${p.name}`);
                }}
                className={`w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] flex items-center justify-between gap-2 type-secondary cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--text-main)] font-bold border border-[var(--accent-border)]'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-muted)]'
                }`}
              >
                <span className="truncate">{p.name}</span>
                {p.is_demo && (
                  <span className="type-secondary px-2 py-0.5 bg-[var(--accent-soft)] text-[var(--accent)] rounded-[8px] shrink-0">
                    Demo
                  </span>
                )}
              </button>
            );
          })}
        </TreeSection>

        {/* Levels */}
        <TreeSection
          title={`Levels (${tree?.levels.length ?? 0})`}
          open={expanded.levels}
          onToggle={() => toggle('levels')}
          icon={<Layers className="w-4 h-4 text-[var(--accent)]" />}
        >
          {(tree?.levels ?? []).length === 0 ? (
            <div className="px-2 py-1 type-secondary text-[var(--text-muted)]">No levels yet</div>
          ) : (
            tree?.levels.map((lvl) => (
              <button
                key={lvl.id}
                type="button"
                onClick={() => {
                  setActivePlanFloor(lvl.floor_number);
                  openViewport('floor-plan');
                  setStatusHint(`Focused ${lvl.name} (+${lvl.elevation_m.toFixed(2)} m)`);
                }}
                className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-between type-secondary cursor-pointer"
              >
                <span className="truncate">{lvl.name}</span>
                <span className="cad-tabular text-[var(--text-muted)]">
                  +{lvl.elevation_m.toFixed(1)} m
                </span>
              </button>
            ))
          )}
        </TreeSection>

        {/* 3D Views */}
        <TreeSection
          title="3D views"
          open={expanded.views3d}
          onToggle={() => toggle('views3d')}
          icon={<Box className="w-4 h-4 text-[var(--accent)]" />}
        >
          <button
            type="button"
            onClick={() => openViewport('3d-view')}
            className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer"
          >
            {`{3D}`} structural twin
          </button>
          <button
            type="button"
            onClick={() => openViewport('split-compare')}
            className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer"
          >
            Split: BIM vs as-built
          </button>
        </TreeSection>

        {/* Floor Plans */}
        <TreeSection
          title="Floor plans"
          open={expanded.plans}
          onToggle={() => toggle('plans')}
          icon={<View className="w-4 h-4 text-[var(--accent)]" />}
        >
          {(tree?.levels ?? []).slice(0, 8).map((lvl) => (
            <button
              key={`plan-${lvl.id}`}
              type="button"
              onClick={() => {
                setActivePlanFloor(lvl.floor_number);
                openViewport('floor-plan');
              }}
              className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer truncate"
            >
              Plan — {lvl.name}
            </button>
          ))}
        </TreeSection>

        {/* Sections & Elevations */}
        <TreeSection
          title="Sections"
          open={expanded.sections}
          onToggle={() => toggle('sections')}
          icon={<View className="w-4 h-4" />}
        >
          <button
            type="button"
            onClick={() => openViewport('section-view')}
            className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer"
          >
            Section A-A
          </button>
        </TreeSection>

        <TreeSection
          title="Elevations"
          open={expanded.elevations}
          onToggle={() => toggle('elevations')}
          icon={<View className="w-4 h-4" />}
        >
          {(['North', 'South', 'East', 'West'] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => {
                setActiveElevationDir(dir);
                openViewport('elevation-view');
              }}
              className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer"
            >
              {dir} elevation
            </button>
          ))}
        </TreeSection>

        {/* Scans */}
        <TreeSection
          title={`Scans (${tree?.scans.length ?? 0})`}
          open={expanded.scans}
          onToggle={() => toggle('scans')}
          icon={<ScanLine className="w-4 h-4 text-[var(--accent)]" />}
        >
          {(tree?.scans ?? []).length === 0 ? (
            <div className="px-2 py-1 type-secondary text-[var(--text-muted)]">
              No scans uploaded
            </div>
          ) : (
            tree?.scans.map((sc) => (
              <div key={sc.id} className="px-2 py-1 type-secondary truncate">
                {sc.name} ({sc.point_count.toLocaleString()} pts)
              </div>
            ))
          )}
        </TreeSection>

        {/* Reports */}
        <TreeSection
          title={`Reports (${tree?.reports.length ?? 0})`}
          open={expanded.reports}
          onToggle={() => toggle('reports')}
          icon={<FileText className="w-4 h-4 text-[var(--amber-accent)]" />}
        >
          {(tree?.reports ?? []).length === 0 ? (
            <div className="px-2 py-1 type-secondary text-[var(--text-muted)]">
              No PDF reports yet
            </div>
          ) : (
            tree?.reports.map((rp) => (
              <button
                key={rp.id}
                type="button"
                onClick={() => openViewport('reports')}
                className="w-full min-h-[40px] text-left px-3 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary cursor-pointer truncate"
              >
                {rp.title}
              </button>
            ))
          )}
        </TreeSection>
      </div>

      {/* Right resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={(e) => startResize(e.clientX)}
        className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[var(--accent-border)] cad-transition"
      />
    </aside>
  );
}

function TreeSection({
  title,
  open,
  onToggle,
  icon,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="w-full min-h-[40px] flex items-center gap-2 px-2 py-1 rounded-[8px] hover:bg-[var(--bg-hover)] type-secondary font-bold cursor-pointer"
      >
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        {icon}
        <span className="truncate">{title}</span>
      </button>
      {open && <div className="pl-4 mt-1 space-y-1">{children}</div>}
    </div>
  );
}
