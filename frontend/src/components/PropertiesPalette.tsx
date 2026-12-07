import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Cpu, PanelRightOpen } from 'lucide-react';
import { api } from '../api/client';
import type { DeviationOut, ElementItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';

interface PropertiesPaletteProps {
  project: Project | null;
  selectedElement: ElementItem | null;
  selectionCount: number;
  selectedDeviation?: DeviationOut | null;
  onOpenAiInspector?: () => void;
}

export function PropertiesPalette({
  project,
  selectedElement,
  selectionCount,
  selectedDeviation,
  onOpenAiInspector,
}: PropertiesPaletteProps) {
  const qc = useQueryClient();
  const {
    user,
    notify,
    propertiesWidth,
    propertiesCollapsed,
    setPropertiesWidth,
    togglePropertiesCollapsed,
  } = useWorkstationStore();
  const [reviewComment, setReviewComment] = useState('');
  const canEdit = user?.role === 'admin' || user?.role === 'engineer';

  const reviewsQuery = useQuery({
    queryKey: ['element-reviews', project?.id, selectedElement?.id],
    queryFn: () => api.listReviews(project!.id, selectedElement!.id),
    enabled: Boolean(project?.id && selectedElement?.id),
  });

  const auditQuery = useQuery({
    queryKey: ['element-audit', project?.id, selectedElement?.id],
    queryFn: () => api.listAudit(project!.id, selectedElement!.id),
    enabled: Boolean(project?.id && selectedElement?.id),
  });

  const reviewMut = useMutation({
    mutationFn: (status: 'Pending' | 'Flagged' | 'Verified') =>
      api.submitReview({
        project_id: project!.id,
        element_id: selectedElement!.id,
        deviation_id: selectedDeviation?.id ?? null,
        status,
        comment: reviewComment.trim(),
      }),
    onSuccess: (rev) => {
      setReviewComment('');
      qc.invalidateQueries({ queryKey: ['element-reviews', project?.id, selectedElement?.id] });
      qc.invalidateQueries({ queryKey: ['element-audit', project?.id, selectedElement?.id] });
      qc.invalidateQueries({ queryKey: ['reviews', project?.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project?.id] });
      notify(`Saved review state: ${rev.status.toUpperCase()}`);
    },
  });

  const currentReview = reviewsQuery.data?.[0] ?? null;

  if (propertiesCollapsed) {
    return (
      <aside className="w-7 shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border-thin)] flex flex-col items-center py-2">
        <button
          type="button"
          onClick={togglePropertiesCollapsed}
          aria-label="Expand Properties Palette"
          className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
          title="Expand Properties Palette"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  function startResize(startX: number) {
    const baseW = propertiesWidth;
    const onMove = (ev: MouseEvent) => setPropertiesWidth(baseW - (ev.clientX - startX));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  return (
    <aside
      style={{ width: propertiesWidth }}
      className="shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border-thin)] flex flex-col relative select-none"
    >
      {/* Left resize handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={(e) => startResize(e.clientX)}
        className="absolute top-0 left-0 w-1 h-full cursor-col-resize hover:bg-[var(--accent-border)] cad-transition"
      />

      <div className="min-h-[44px] px-3 border-b border-[var(--border-thin)] bg-[var(--bg-surface)] flex items-center justify-between font-bold">
        <span className="type-body">Properties</span>
        <button
          type="button"
          onClick={togglePropertiesCollapsed}
          aria-label="Collapse Properties Palette"
          className="min-h-[40px] min-w-[40px] rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-center cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {selectedElement ? (
          <>
            <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px]">
              <div className="flex items-center justify-between gap-2">
                <div className="type-body font-bold truncate">{selectedElement.name}</div>
                {selectionCount > 1 && (
                  <span className="px-2 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] rounded-[8px]">
                    +{selectionCount - 1}
                  </span>
                )}
              </div>
              <div className="type-secondary text-[var(--text-muted)]">
                {selectedElement.category} · {selectedElement.ifc_type}
              </div>
            </div>

            <PropGroup title="Identity & geometry">
              <PropRow label="Element ID" value={selectedElement.id.slice(0, 14)} mono />
              <PropRow
                label="IFC GlobalId"
                value={selectedElement.ifc_global_id ?? 'Generated'}
                mono
              />
              <PropRow
                label="Planned pos (m)"
                value={`${selectedElement.planned_x.toFixed(2)}, ${selectedElement.planned_y.toFixed(2)}, ${selectedElement.planned_z.toFixed(2)}`}
                mono
              />
              <PropRow
                label="Dimensions (m)"
                value={`${selectedElement.dim_x.toFixed(2)} × ${selectedElement.dim_y.toFixed(2)} × ${selectedElement.dim_z.toFixed(2)}`}
                mono
              />
            </PropGroup>

            <PropGroup title="Deviation & scan coverage">
              <PropRow
                label="Scanned pos"
                value={
                  selectedDeviation &&
                  selectedDeviation.scanned_x !== null &&
                  selectedDeviation.scanned_y !== null &&
                  selectedDeviation.scanned_z !== null
                    ? `${selectedDeviation.scanned_x.toFixed(2)}, ${selectedDeviation.scanned_y.toFixed(2)}, ${selectedDeviation.scanned_z.toFixed(2)}`
                    : '—'
                }
                mono
              />
              <PropRow
                label="Variance"
                value={
                  selectedDeviation?.abs_offset_mm !== null &&
                  selectedDeviation?.abs_offset_mm !== undefined
                    ? `${selectedDeviation.signed_offset_mm !== null && selectedDeviation.signed_offset_mm >= 0 ? '+' : ''}${selectedDeviation.signed_offset_mm?.toFixed(1) ?? selectedDeviation.abs_offset_mm.toFixed(1)} mm (|${selectedDeviation.abs_offset_mm.toFixed(1)}|)`
                    : 'N/A'
                }
                mono
              />
              <PropRow
                label="Scan noise (σ)"
                value={
                  selectedDeviation?.scan_noise_mm !== null &&
                  selectedDeviation?.scan_noise_mm !== undefined
                    ? `${selectedDeviation.scan_noise_mm.toFixed(2)} mm`
                    : '—'
                }
                mono
              />
              <PropRow
                label="Coverage"
                value={
                  selectedDeviation
                    ? `${Math.round(selectedDeviation.coverage_ratio * 100)}% (${selectedDeviation.point_count_near} pts)`
                    : '—'
                }
                mono
              />
              <PropRow
                label="Status"
                value={
                  selectedDeviation
                    ? selectedDeviation.status.charAt(0).toUpperCase() +
                      selectedDeviation.status.slice(1)
                    : 'Uncompared'
                }
              />
            </PropGroup>

            <PropGroup title="Review & audit history">
              <PropRow
                label="Review state"
                value={currentReview ? currentReview.status : 'Pending'}
              />
              {project && (
                <div className="p-3 space-y-2 type-secondary">
                  <textarea
                    rows={2}
                    aria-label="Review note"
                    placeholder="Add review note..."
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    disabled={!canEdit}
                    className="w-full px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={!canEdit || reviewMut.isPending}
                      onClick={() => reviewMut.mutate('Verified')}
                      className="min-h-[40px] px-2 py-1 rounded-[8px] bg-emerald-50 text-emerald-800 dark:bg-emerald-950/75 dark:text-emerald-200 border border-emerald-700/30 dark:border-emerald-700/50 font-bold type-secondary cursor-pointer disabled:opacity-45"
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || reviewMut.isPending}
                      onClick={() => reviewMut.mutate('Flagged')}
                      className="min-h-[40px] px-2 py-1 rounded-[8px] bg-rose-50 text-rose-800 dark:bg-rose-950/75 dark:text-rose-200 border border-rose-700/30 dark:border-rose-700/50 font-bold type-secondary cursor-pointer disabled:opacity-45"
                    >
                      Flag
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || reviewMut.isPending}
                      onClick={() => reviewMut.mutate('Pending')}
                      className="min-h-[40px] px-2 py-1 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-thin)] font-bold type-secondary cursor-pointer disabled:opacity-45"
                    >
                      Pending
                    </button>
                  </div>
                  {onOpenAiInspector && (
                    <button
                      type="button"
                      onClick={onOpenAiInspector}
                      className="w-full min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-main)] border border-[var(--border-strong)] font-bold type-secondary flex items-center justify-center gap-2 cursor-pointer hover:bg-[var(--bg-hover)] cad-transition"
                    >
                      <Cpu className="w-4 h-4" />
                      AI Inspector
                    </button>
                  )}
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Element review and audit history"
                    className="space-y-1 max-h-32 overflow-y-auto pt-2 border-t border-[var(--border-thin)]"
                  >
                    {(reviewsQuery.data ?? []).map((rv) => (
                      <div key={rv.id} className="type-secondary text-[var(--text-muted)]">
                        <span className="font-bold text-[var(--text-main)]">{rv.status}</span> by{' '}
                        {rv.reviewer_name}
                        {rv.comment ? ` — ${rv.comment}` : ''}
                      </div>
                    ))}
                    {(auditQuery.data ?? []).slice(0, 5).map((au) => (
                      <div key={au.id} className="type-secondary text-[var(--text-muted)]">
                        [{au.action}] {au.user_name}
                      </div>
                    ))}
                    {(reviewsQuery.data ?? []).length === 0 &&
                      (auditQuery.data ?? []).length === 0 && (
                        <div className="type-secondary text-[var(--text-muted)]">
                          No review records yet.
                        </div>
                      )}
                  </div>
                </div>
              )}
            </PropGroup>
          </>
        ) : project ? (
          <>
            <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="type-body font-bold truncate">{project.name}</div>
                <div className="type-secondary text-[var(--text-muted)] truncate">
                  {project.location || 'No location'}
                </div>
              </div>
              {project.is_demo && (
                <span className="px-2 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] rounded-[8px] shrink-0">
                  Demo
                </span>
              )}
            </div>

            <PropGroup title="Project profile">
              <PropRow label="Category" value={project.category} />
              <PropRow label="Type tag" value={project.type_tag} />
              <PropRow label="Client" value={project.client || '—'} />
              <PropRow label="Footprint" value={project.footprint_shape} />
              <PropRow label="Foundation" value={project.foundation_type} />
              <PropRow label="Frame system" value={project.structural_system} />
              <PropRow
                label="Plot (W × D)"
                value={`${project.plot_width}m × ${project.plot_depth}m`}
                mono
              />
            </PropGroup>

            <PropGroup title="Database counts">
              <PropRow label="Levels" value={String(project.level_count)} mono />
              <PropRow label="Elements" value={String(project.element_count)} mono />
              <PropRow label="BIM models" value={String(project.bim_model_count)} mono />
              <PropRow label="3D scans" value={String(project.scan_count)} mono />
            </PropGroup>
          </>
        ) : (
          <div className="p-3 type-secondary text-[var(--text-muted)]">
            Select a project or 3D element to inspect properties.
          </div>
        )}
      </div>
    </aside>
  );
}

function PropGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border border-[var(--border-thin)] rounded-[12px] overflow-hidden">
      <div className="px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-thin)] type-body font-bold">
        {title}
      </div>
      <div className="divide-y divide-[var(--border-thin)] bg-[var(--bg-panel)]">{children}</div>
    </div>
  );
}

function PropRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="px-3 py-2 flex items-center justify-between gap-2 type-secondary">
      <span className="text-[var(--text-muted)] shrink-0">{label}</span>
      <span className={`truncate text-right ${mono ? 'cad-tabular' : ''}`}>{value}</span>
    </div>
  );
}
