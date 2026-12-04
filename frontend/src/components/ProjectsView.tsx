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
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-bold flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-[var(--accent)]" />
            Projects &amp; Building Digital Twins
          </h1>
          <p className="text-[11px] text-[var(--text-muted)]">
            Stored in SQLite/PostgreSQL. Seeded projects carry a DEMO DATA badge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded p-0.5">
            {['All', 'Landmark', 'Superstructure', 'Scratch'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilter(t)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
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
            <Search className="w-3.5 h-3.5 absolute left-2 top-1.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or city..."
              className="pl-7 pr-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs w-44 focus:outline-none focus:border-[var(--accent-border)]"
            />
          </div>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setCreateModalMode('scratch')}
                className="px-2.5 py-1 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] flex items-center gap-1 cad-transition cursor-pointer"
              >
                <Hammer className="w-3.5 h-3.5" />
                <span>+ Build From Scratch</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateModalMode('template')}
                className="px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[4px] font-medium flex items-center gap-1 cad-transition cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>+ New Project</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 @[540px]:grid-cols-2 @[840px]:grid-cols-3 gap-3">
        {filtered.map((proj) => {
          const isSelected = proj.id === activeProjectId;
          return (
            <div
              key={proj.id}
              className={`bg-[var(--bg-panel)] border rounded-[4px] overflow-hidden flex flex-col justify-between cad-transition ${
                isSelected ? 'border-[var(--accent-border)]' : 'border-[var(--border-thin)]'
              }`}
            >
              <div>
                <div className="h-28 bg-[var(--bg-surface)] border-b border-[var(--border-thin)] relative flex items-end p-2.5">
                  {proj.photo_path ? (
                    <img
                      src={proj.photo_path}
                      alt={proj.name}
                      className="absolute inset-0 w-full h-full object-cover opacity-75"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)]/30">
                      <Building2 className="w-10 h-10" />
                    </div>
                  )}
                  <div className="relative z-10 w-full flex items-start justify-between gap-2">
                    <span className="px-1.5 py-0.5 text-[10px] bg-[var(--bg-app)]/90 border border-[var(--border-thin)] rounded font-medium">
                      {proj.category}
                    </span>
                    <div className="flex items-center gap-1">
                      {proj.is_demo && (
                        <span className="px-1.5 py-0.5 text-[9px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded">
                          DEMO DATA
                        </span>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(proj)}
                          aria-label={`Delete ${proj.name}`}
                          className="p-1 bg-[var(--bg-app)]/90 hover:bg-rose-950 hover:text-rose-300 border border-[var(--border-thin)] rounded cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-3 space-y-2">
                  <div>
                    <h3 className="font-bold text-sm truncate">{proj.name}</h3>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {proj.location || 'No site address'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded p-1.5">
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">LEVELS</div>
                      <div className="font-mono font-bold">{proj.level_count}</div>
                    </div>
                    <div className="border-x border-[var(--border-thin)]">
                      <div className="text-[10px] text-[var(--text-muted)]">ELEMENTS</div>
                      <div className="font-mono font-bold text-sky-400">{proj.element_count}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">SCANS</div>
                      <div className="font-mono font-bold text-cyan-400">{proj.scan_count}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-3 pb-3 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveProjectId(proj.id);
                    openViewport('3d-view');
                  }}
                  className="flex-1 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] flex items-center justify-center gap-1 cad-transition cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Twin</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setUploadTarget(proj)}
                    className="px-2.5 py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded flex items-center gap-1 cursor-pointer"
                    title="Upload site cover photo"
                  >
                    <Camera className="w-3 h-3" />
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
          <div className="bg-[var(--bg-panel)] border border-rose-500/50 rounded max-w-sm w-full p-4 space-y-3">
            <h3 className="font-bold text-sm text-rose-400">Delete &ldquo;{confirmDelete.name}&rdquo;?</h3>
            <p className="text-xs text-[var(--text-muted)]">
              This permanently removes the project and its levels, elements, and files from the database.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onDelete(confirmDelete.id);
                  setConfirmDelete(null);
                }}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {uploadTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitPhoto}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded max-w-sm w-full p-4 space-y-3"
          >
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-[var(--accent)]" />
              Upload Cover Photo — {uploadTarget.name}
            </h3>
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp"
              required
              onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs border border-[var(--border-thin)] rounded p-1.5 bg-[var(--bg-app)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUploadTarget(null)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !photoFile}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Uploading...' : 'Upload Photo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
