import { useState, type FormEvent } from 'react';
import {
  Building2,
  Camera,
  ExternalLink,
  FolderPlus,
  Hammer,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { AuthorizedImage } from './AuthorizedImage';
import { ShapeBuildingIllustration } from './StitchWidgets';

interface ProjectsViewProps {
  projects: Project[];
  activeProjectId: string | null;
  onDelete: (id: string) => Promise<void>;
  onUploadPhoto: (id: string, file: File) => Promise<void>;
}

export function ProjectsView({
  projects,
  activeProjectId,
  onDelete,
  onUploadPhoto,
}: ProjectsViewProps) {
  const { user, setActiveProjectId, openViewport, setCreateModalMode } = useWorkstationStore();
  const [filter, setFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null);
  const [uploadTarget, setUploadTarget] = useState<Project | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const canEdit = user?.role === 'admin' || user?.role === 'engineer';

  const filtered = projects.filter((p) => {
    const tagOk = filter === 'All' || p.type_tag === filter;
    const q = search.trim().toLowerCase();
    const qOk =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.location.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q);
    return tagOk && qOk;
  });

  async function submitPhoto(e: FormEvent) {
    e.preventDefault();
    if (!uploadTarget || !photoFile) return;
    setBusy(true);
    try {
      await onUploadPhoto(uploadTarget.id, photoFile);
      setUploadTarget(null);
      setPhotoFile(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="@container p-4 space-y-4 overflow-y-auto h-full">
      <div className="stitch-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="type-page-title flex items-center gap-2">
            <Building2 className="w-6 h-6 text-[var(--accent)]" />
            Projects &amp; digital twins
          </h1>
          <p className="type-secondary text-[var(--text-muted)] mt-1">
            Stored in database. Seeded projects carry a Demo data badge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-1">
            {['All', 'Landmark', 'Superstructure', 'Scratch'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilter(t)}
                className={`min-h-[40px] px-3 rounded-[8px] type-secondary cursor-pointer ${
                  filter === t
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-3 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or city..."
              className="min-h-[40px] pl-9 pr-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary w-52 focus:outline-none focus:border-[var(--accent-border)]"
            />
          </div>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setCreateModalMode('scratch')}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
              >
                <Hammer className="w-4 h-4" />
                <span>+ Build from scratch</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateModalMode('template')}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] font-bold type-body flex items-center gap-2 cad-transition cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
                <span>+ New project</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 @[540px]:grid-cols-2 @[840px]:grid-cols-3 gap-4 items-stretch">
        {filtered.map((proj) => {
          const isSelected = proj.id === activeProjectId;
          return (
            <div
              key={proj.id}
              className={`stitch-card overflow-hidden flex flex-col justify-between h-full cad-transition ${
                isSelected ? 'border-[var(--border-strong)]' : ''
              }`}
            >
              <div>
                <div className="h-36 bg-[var(--bg-surface)] border-b border-[var(--border-thin)] relative flex items-end p-3 overflow-hidden">
                  {proj.photo_path ? (
                    <AuthorizedImage
                      src={proj.photo_path}
                      alt={proj.name}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0">
                      <ShapeBuildingIllustration
                        shape={proj.footprint_shape}
                        floors={proj.level_count}
                        structuralSystem={proj.structural_system}
                      />
                    </div>
                  )}
                  <div className="relative z-10 w-full flex items-start justify-between gap-2">
                    <span className="px-2 py-1 type-secondary bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] font-bold">
                      {proj.category}
                    </span>
                    <div className="flex items-center gap-2">
                      {proj.is_demo && (
                        <span className="px-2 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] rounded-[8px]">
                          Demo data
                        </span>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(proj)}
                          aria-label={`Delete ${proj.name}`}
                          className="min-h-[40px] min-w-[40px] bg-[var(--bg-panel)] hover:bg-rose-50 hover:text-rose-800 border border-[var(--border-thin)] rounded-[8px] flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-4 space-y-2">
                  <div>
                    <h3 className="type-section-heading truncate">{proj.name}</h3>
                    <p className="type-secondary text-[var(--text-muted)] truncate">
                      {proj.location || 'No site address'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-2">
                    <div>
                      <div className="type-secondary text-[var(--text-muted)]">Levels</div>
                      <div className="type-body font-bold">{proj.level_count}</div>
                    </div>
                    <div className="border-x border-[var(--border-thin)]">
                      <div className="type-secondary text-[var(--text-muted)]">Elements</div>
                      <div className="type-body font-bold text-[var(--text-main)]">
                        {proj.element_count}
                      </div>
                    </div>
                    <div>
                      <div className="type-secondary text-[var(--text-muted)]">Scans</div>
                      <div className="type-body font-bold text-[var(--text-main)]">
                        {proj.scan_count}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-4 pb-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveProjectId(proj.id);
                    openViewport('3d-view');
                  }}
                  className="flex-1 min-h-[40px] px-3 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open twin</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setUploadTarget(proj)}
                    className="min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] type-body font-bold flex items-center gap-2 cursor-pointer"
                    title="Upload site cover photo"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Photo</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[var(--bg-panel)] border border-rose-700/40 rounded-[12px] max-w-sm w-full p-4 space-y-3">
            <h3 className="type-section-heading text-rose-800">
              Delete &ldquo;{confirmDelete.name}&rdquo;?
            </h3>
            <p className="type-secondary text-[var(--text-muted)]">
              This permanently removes the project and its levels, elements, and files from the
              database.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onDelete(confirmDelete.id);
                  setConfirmDelete(null);
                }}
                className="min-h-[40px] px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold type-body rounded-[8px] cursor-pointer"
              >
                Confirm delete
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitPhoto}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] max-w-sm w-full p-4 space-y-3"
          >
            <h3 className="type-section-heading flex items-center gap-2">
              <Upload className="w-4 h-4 text-[var(--accent)]" />
              Upload cover photo — {uploadTarget.name}
            </h3>
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp"
              required
              onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
              className="w-full min-h-[40px] type-secondary border border-[var(--border-thin)] rounded-[8px] p-2 bg-[var(--bg-app)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUploadTarget(null)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !photoFile}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Uploading...' : 'Upload photo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
