import { FolderPlus, Trash2 } from 'lucide-react';
import type { Project } from '../../api/types';
import { AuthorizedImage } from '../AuthorizedImage';
import { ShapeBuildingIllustration } from '../ShapeBuildingIllustration';

interface WorkstationProjectsTabProps {
  projects: Project[];
  activeProjectId?: string;
  canEdit: boolean;
  isDemoUser?: boolean;
  onOpenNewProjectModal: () => void;
  onSelectProjectTab: (projectId: string, tab: 'scan-compare' | 'defect-vision') => void;
  onDeleteProject: (id: string) => Promise<void>;
  onDeletePhoto?: (id: string) => Promise<void>;
}

export function WorkstationProjectsTab({
  projects,
  activeProjectId,
  canEdit,
  isDemoUser = false,
  onOpenNewProjectModal,
  onSelectProjectTab,
  onDeleteProject,
  onDeletePhoto,
}: WorkstationProjectsTabProps) {
  return (
    <div className="space-y-4 cad-panel-enter">
      <div className="stitch-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h1 className="type-page-title text-[var(--text-main)]">
            Projects &amp; structural twins
          </h1>
          <p className="type-body text-[var(--text-muted)] mt-1">
            Choose a project to open its 3D Scan &amp; Compare workspace or annotate site defects.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={onOpenNewProjectModal}
            className="min-h-[40px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body px-4 py-2 rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />+ New project &amp; photo
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
        {projects.map((p) => {
          const isSelected = p.id === activeProjectId;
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
                      <AuthorizedImage
                        src={p.photo_path}
                        alt={p.name}
                        className="w-full h-full object-contain"
                      />
                      {canEdit && onDeletePhoto && (
                        <button
                          type="button"
                          onClick={() => void onDeletePhoto(p.id)}
                          className="min-h-[40px] absolute bottom-2 right-2 px-3 py-1 rounded-[8px] type-secondary font-bold bg-[var(--bg-panel)] hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-700/30 flex items-center gap-1 cad-transition cursor-pointer"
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
                  <h2 className="type-section-heading text-[var(--text-main)]">{p.name}</h2>
                  <p className="type-secondary text-[var(--text-muted)]">
                    {p.location || 'Fictional site'} ·{' '}
                    <span className="cad-tabular">{p.level_count}</span> floors ·{' '}
                    <span className="cad-tabular">{p.element_count}</span> parts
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
                    onClick={() => onSelectProjectTab(p.id, 'scan-compare')}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body cad-transition cursor-pointer"
                  >
                    3D Scan
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectProjectTab(p.id, 'defect-vision')}
                    className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] font-bold type-body text-[var(--text-main)] cad-transition cursor-pointer"
                  >
                    Defects
                  </button>
                </div>
                {canEdit && projects.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Delete ${p.name}`}
                    disabled={isDemoUser && p.is_demo}
                    onClick={() => onDeleteProject(p.id)}
                    className="min-h-[40px] min-w-[40px] p-2 rounded-[8px] hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-800 dark:text-rose-300 flex items-center justify-center cad-transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    title={
                      isDemoUser && p.is_demo
                        ? 'Shared demo showcase projects cannot be deleted in demo mode'
                        : 'Delete project'
                    }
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
  );
}
