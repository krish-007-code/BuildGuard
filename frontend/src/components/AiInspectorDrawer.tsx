import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Download,
  FileText,
  Layers,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ElementItem,
  InspectionUserContext,
  PersonaRole,
  Project,
  RiskPriority,
  SiteStage,
  StrictnessMode,
} from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';

interface AiInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  selectedElement: ElementItem | null;
}

const VERDICT_BADGE: Record<'Verified' | 'Flagged' | 'Pending', string> = {
  Verified:
    'bg-emerald-50 text-emerald-800 border-emerald-700/30 dark:bg-emerald-950/75 dark:text-emerald-200 dark:border-emerald-700/50',
  Flagged: 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-border)]',
  Pending: 'bg-[var(--bg-panel)] text-[var(--text-main)] border-[var(--border-thin)]',
};

const DEFAULT_CONTEXT: InspectionUserContext = {
  persona: 'structural_engineer',
  site_stage: 'framing',
  priority_risk: 'balanced',
  strictness: 'standard',
};

export function AiInspectorDrawer({
  open,
  onClose,
  project,
  selectedElement,
}: AiInspectorDrawerProps) {
  const qc = useQueryClient();
  const { user, notify } = useWorkstationStore();
  const canEdit = user?.role === 'admin' || user?.role === 'engineer';
  const [question, setQuestion] = useState('');
  const [downloadedTitle, setDownloadedTitle] = useState<string | null>(null);
  const [expandedFloors, setExpandedFloors] = useState<Record<string, boolean>>({});
  const [context, setContext] = useState<InspectionUserContext>(DEFAULT_CONTEXT);
  const abortRef = useRef<AbortController | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const diagMut = useMutation({
    mutationFn: ({
      qOverride,
      ctxOverride,
      runAudit = true,
    }: {
      qOverride?: string;
      ctxOverride?: InspectionUserContext;
      runAudit?: boolean;
    }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      return api.diagnoseAi(
        project.id,
        selectedElement?.id ?? null,
        (qOverride ?? question).trim() || undefined,
        runAudit,
        ctxOverride ?? context,
        ctrl.signal
      );
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['reviews', project.id] });
      qc.invalidateQueries({ queryKey: ['element-reviews', project.id, selectedElement?.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project.id] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      const firstFloor = res.floor_reports?.[0]?.floor_code;
      if (firstFloor) {
        setExpandedFloors((prev) =>
          Object.keys(prev).length === 0 ? { [firstFloor]: true } : prev
        );
      }
    },
  });

  const applyVerdictMut = useMutation({
    mutationFn: (status: 'Verified' | 'Flagged' | 'Pending') =>
      api.submitReview({
        project_id: project.id,
        element_id: selectedElement!.id,
        status,
        comment: diagMut.data?.decision_reason ?? `AI Inspector verdict: ${status}`,
      }),
    onSuccess: (rv) => {
      qc.invalidateQueries({ queryKey: ['element-reviews', project.id, selectedElement?.id] });
      qc.invalidateQueries({ queryKey: ['reviews', project.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project.id] });
      notify(`Saved AI Inspector decision: ${rv.status}`);
    },
  });

  const pdfMut = useMutation({
    mutationFn: async () => {
      const verdict = diagMut.data?.decision ?? 'Inspection';
      const snap = captureSharedViewportSnapshot();
      const repTitle = `${project.name} — AI Inspector (${verdict})`;
      const rep = await api.generateReport(project.id, repTitle, snap ? [snap] : []);
      const blob = await api.downloadReportBlob(rep.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${rep.title}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      qc.invalidateQueries({ queryKey: ['reports', project.id] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      return rep;
    },
    onSuccess: (rep) => {
      setDownloadedTitle(rep.title);
      notify(`Generated & downloaded PDF report: ${rep.title}`);
    },
  });

  useEffect(() => {
    if (!open) return;
    setDownloadedTitle(null);
    setExpandedFloors({});
    diagMut.mutate({ qOverride: '', runAudit: true });
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id, selectedElement?.id]);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
        prevFocus.focus();
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  const updateContext = (patch: Partial<InspectionUserContext>) => {
    const next = { ...context, ...patch };
    setContext(next);
    diagMut.mutate({ ctxOverride: next, runAudit: false });
  };

  const decision = diagMut.data?.decision ?? 'Pending';
  const verdictStyles =
    decision === 'Verified'
      ? {
          wrap: 'bg-emerald-50 border-emerald-700/30 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
          icon: <CheckCircle2 className="w-5 h-5 shrink-0" />,
          label: 'Verified',
        }
      : decision === 'Flagged'
        ? {
            wrap: 'bg-[var(--amber-soft)] border-[var(--amber-border)] text-[var(--amber-accent)]',
            icon: <AlertTriangle className="w-5 h-5 shrink-0" />,
            label: 'Flagged',
          }
        : {
            wrap: 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]',
            icon: <Clock className="w-5 h-5 shrink-0" />,
            label: 'Pending',
          };

  const verdictCounts = diagMut.data?.verdict_counts;
  const floors = diagMut.data?.floor_reports ?? [];
  const bDetails = diagMut.data?.building_details;
  const ranked = diagMut.data?.ranked_decisions ?? [];
  const guardrails = diagMut.data?.guardrail_notes ?? [];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-inspector-title"
        aria-busy={diagMut.isPending}
        className="w-full max-w-lg bg-[var(--bg-panel)] border-l border-[var(--border-thin)] h-full p-6 flex flex-col gap-4 overflow-hidden cad-panel-enter"
      >
        <div
          tabIndex={0}
          role="region"
          aria-label="AI Inspector inspection content"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-2 space-y-4"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-3 gap-2">
            <div>
              <h2
                id="ai-inspector-title"
                className="type-section-heading flex items-center gap-2 text-[var(--text-main)]"
              >
                <Cpu className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
                <span>AI construction inspector</span>
              </h2>
              <p className="type-secondary text-[var(--text-muted)] mt-1">
                Context-aware engine inspects each floor (L1, L2, L3...), furniture, and structural
                item.
              </p>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close AI Inspector"
              className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Active Inspection Target */}
          <div className="p-4 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px]">
            <div className="type-secondary text-[var(--text-muted)]">
              Inspecting selected building
            </div>
            <div className="type-body font-bold text-[var(--text-main)] mt-1">
              {bDetails ? bDetails.building_name : project.name}
            </div>
            <div className="type-secondary text-[var(--text-muted)] mt-1">
              {bDetails
                ? `${bDetails.floor_count} floors (L1–L${Math.max(1, bDetails.floor_count)}) · ${bDetails.total_elements} items (${bDetails.furniture_count} furniture) · ${bDetails.plot_width_m}×${bDetails.plot_depth_m}×${bDetails.total_height_m} m`
                : `${project.level_count} floors · ${project.element_count} parts · ${project.scan_count} scans`}
            </div>
          </div>

          {/* Interactive User Context Selector (Role, Stage, Risk, Strictness) */}
          <fieldset className="p-4 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] space-y-3">
            <legend className="type-secondary font-bold text-[var(--text-main)] px-1 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              <span>Inspection context</span>
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ai-ctx-persona"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Role focus
                </label>
                <select
                  id="ai-ctx-persona"
                  value={context.persona}
                  onChange={(e) => updateContext({ persona: e.target.value as PersonaRole })}
                  className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                >
                  <option value="structural_engineer">Structural Engineer</option>
                  <option value="interior_qa">Interior &amp; Furniture QA</option>
                  <option value="project_manager">Project Manager</option>
                  <option value="safety_auditor">Safety Auditor</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="ai-ctx-stage"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Site stage
                </label>
                <select
                  id="ai-ctx-stage"
                  value={context.site_stage}
                  onChange={(e) => updateContext({ site_stage: e.target.value as SiteStage })}
                  className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                >
                  <option value="foundation">Foundation</option>
                  <option value="framing">Framing &amp; Core</option>
                  <option value="mep_fitout">MEP &amp; Fit-out</option>
                  <option value="handover">Handover</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="ai-ctx-risk"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Risk priority
                </label>
                <select
                  id="ai-ctx-risk"
                  value={context.priority_risk}
                  onChange={(e) => updateContext({ priority_risk: e.target.value as RiskPriority })}
                  className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                >
                  <option value="balanced">Balanced</option>
                  <option value="safety">Safety First</option>
                  <option value="schedule">Schedule Unblock</option>
                  <option value="cost">Cost Impact</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="ai-ctx-strict"
                  className="block type-secondary text-[var(--text-muted)] mb-1"
                >
                  Tolerance mode
                </label>
                <select
                  id="ai-ctx-strict"
                  value={context.strictness}
                  onChange={(e) => updateContext({ strictness: e.target.value as StrictnessMode })}
                  className="w-full min-h-[40px] px-3 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                >
                  <option value="standard">Standard (5mm)</option>
                  <option value="strict">Strict (3mm)</option>
                  <option value="lenient">Lenient (10mm)</option>
                </select>
              </div>
            </div>
          </fieldset>

          {/* Live Region for Results, Errors, and Loading */}
          <div aria-live="polite" className="space-y-3">
            {diagMut.isError && (
              <div
                role="alert"
                className="p-4 rounded-[12px] border border-rose-700/40 bg-rose-50 text-rose-800 dark:bg-rose-950/75 dark:text-rose-200 type-secondary"
              >
                Unable to complete AI inspection right now. Please try again.
              </div>
            )}

            {diagMut.isPending ? (
              <div className="p-4 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-thin)] type-secondary text-[var(--text-muted)] flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <span>Inspecting each floor (L1, L2, L3...), furniture, and context rules...</span>
              </div>
            ) : diagMut.data ? (
              <div className="space-y-3">
                <div className={`p-4 rounded-[12px] border space-y-3 ${verdictStyles.wrap}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 type-section-heading">
                      {verdictStyles.icon}
                      <span>Decision: {verdictStyles.label}</span>
                    </div>
                    <span className="type-secondary font-bold">{diagMut.data.badge}</span>
                  </div>
                  {diagMut.data.decision_reason && (
                    <p className="type-secondary text-[var(--text-main)]">
                      {diagMut.data.decision_reason}
                    </p>
                  )}
                  {guardrails.length > 0 && (
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--amber-border)] type-secondary text-[var(--amber-accent)]">
                      {guardrails.join(' ')}
                    </div>
                  )}

                  {verdictCounts && (
                    <div className="grid grid-cols-3 gap-2 text-center type-secondary">
                      <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        <div className="text-[var(--text-muted)]">Verified</div>
                        <div className="font-bold text-emerald-800 dark:text-emerald-300">
                          {verdictCounts.Verified}
                        </div>
                      </div>
                      <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        <div className="text-[var(--text-muted)]">Flagged</div>
                        <div className="font-bold text-rose-800 dark:text-rose-300">
                          {verdictCounts.Flagged}
                        </div>
                      </div>
                      <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        <div className="text-[var(--text-muted)]">Pending</div>
                        <div className="font-bold text-[var(--amber-accent)]">
                          {verdictCounts.Pending}
                        </div>
                      </div>
                    </div>
                  )}

                  {canEdit && selectedElement && (
                    <button
                      type="button"
                      disabled={applyVerdictMut.isPending}
                      onClick={() => applyVerdictMut.mutate(decision)}
                      className="w-full mt-1 min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] type-body font-bold cad-transition cursor-pointer disabled:opacity-50"
                    >
                      {applyVerdictMut.isPending
                        ? 'Saving decision...'
                        : `Save "${decision}" decision to log`}
                    </button>
                  )}
                </div>

                {/* Ranked Decisions & "Why" Factor Breakdown */}
                {ranked.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="type-body font-bold text-[var(--text-main)]">
                        Ranked decisions &amp; why
                      </span>
                      <span className="type-secondary text-[var(--text-muted)]">
                        Top {Math.min(3, ranked.length)}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {ranked.slice(0, 3).map((rec) => (
                        <div
                          key={`${rec.rank}-${rec.code}-${rec.title}`}
                          className="p-3 rounded-[12px] border border-[var(--border-thin)] bg-[var(--bg-surface)] space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="type-secondary font-bold text-[var(--text-main)]">
                              #{rec.rank} · {rec.title}
                            </div>
                            <span
                              className={`px-2 py-1 rounded-[8px] border type-secondary font-bold shrink-0 ${VERDICT_BADGE[rec.verdict]}`}
                            >
                              {rec.verdict} · {rec.score}
                            </span>
                          </div>
                          <p className="type-secondary text-[var(--text-main)]">
                            <strong>Why:</strong> {rec.why}
                          </p>
                          <p className="type-secondary text-[var(--text-muted)]">
                            <strong>Next:</strong> {rec.next_action}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {rec.factors.map((f) => (
                              <span
                                key={f.factor}
                                className="px-2 py-1 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)] type-secondary text-[var(--text-muted)]"
                              >
                                {f.factor}: ×{f.weight}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Floor-by-Floor Verification Breakdown (L1, L2, L3...) */}
                {floors.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="type-body font-bold text-[var(--text-main)] flex items-center gap-2">
                        <Layers className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                        <span>Floor-by-floor verification ({floors.length})</span>
                      </span>
                      <span className="type-secondary text-[var(--text-muted)]">
                        Saved to PDF report
                      </span>
                    </div>
                    <div
                      role="region"
                      aria-label="Floor-by-floor verification list"
                      className="space-y-2 pr-1"
                    >
                      {floors.map((fl) => {
                        const isOpen = Boolean(expandedFloors[fl.floor_code]);
                        return (
                          <div
                            key={fl.floor_code}
                            className="rounded-[12px] border border-[var(--border-thin)] bg-[var(--bg-surface)] overflow-hidden"
                          >
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setExpandedFloors((prev) => ({
                                  ...prev,
                                  [fl.floor_code]: !prev[fl.floor_code],
                                }))
                              }
                              className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)] cad-transition cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="type-secondary font-bold text-[var(--text-main)] truncate">
                                  {fl.floor_label}
                                </div>
                                <div className="type-secondary text-[var(--text-muted)]">
                                  {fl.total_items} items ({fl.furniture_count} furniture) ·{' '}
                                  {fl.verified_count}V / {fl.flagged_count}F / {fl.pending_count}P
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-2 py-1 rounded-[8px] border type-secondary font-bold ${VERDICT_BADGE[fl.status]}`}
                                >
                                  {fl.status}
                                </span>
                                <ChevronDown
                                  className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${
                                    isOpen ? 'rotate-180' : ''
                                  }`}
                                  aria-hidden="true"
                                />
                              </div>
                            </button>
                            {isOpen && (
                              <div
                                role="region"
                                aria-label={`${fl.floor_label} items`}
                                className="border-t border-[var(--border-thin)] bg-[var(--bg-panel)] divide-y divide-[var(--border-thin)]"
                              >
                                {fl.items.map((it) => (
                                  <div
                                    key={it.element_id}
                                    className="px-3 py-2 flex items-start justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <div className="type-secondary font-bold text-[var(--text-main)] truncate">
                                        {it.name}
                                        {it.category === 'Furniture'
                                          ? ' · Furniture'
                                          : ` · ${it.category}`}
                                      </div>
                                      <div className="type-secondary text-[var(--text-muted)]">
                                        {it.note}
                                      </div>
                                    </div>
                                    <span
                                      className={`px-2 py-1 rounded-[8px] border type-secondary font-bold shrink-0 ${VERDICT_BADGE[it.status]}`}
                                    >
                                      {it.status}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Grounded Explanation */}
                <div className="p-4 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] type-secondary text-[var(--text-main)]">
                  {diagMut.data.explanation}
                </div>
              </div>
            ) : null}
          </div>

          {/* Optional Question Re-Analysis */}
          <div className="space-y-2 pt-3 border-t border-[var(--border-thin)]">
            <label
              htmlFor="ai-question-input"
              className="block type-secondary text-[var(--text-muted)]"
            >
              Ask specific inspection question (optional)
            </label>
            <div className="flex gap-2">
              <input
                id="ai-question-input"
                value={question}
                maxLength={500}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !diagMut.isPending) {
                    diagMut.mutate({ qOverride: question, runAudit: false });
                  }
                }}
                placeholder="Explain variance and next check"
                className="flex-1 min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
              />
              <button
                type="button"
                disabled={diagMut.isPending}
                onClick={() => diagMut.mutate({ qOverride: question, runAudit: false })}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                Ask
              </button>
            </div>
          </div>
        </div>

        {/* Sticky Footer: PDF Export & Close always reachable without scroll traps */}
        <div className="shrink-0 pt-3 border-t border-[var(--border-thin)] space-y-2 bg-[var(--bg-panel)]">
          <button
            type="button"
            disabled={pdfMut.isPending}
            onClick={() => pdfMut.mutate()}
            className="w-full min-h-[44px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>
              {pdfMut.isPending ? 'Generating PDF report...' : 'Generate & download AI report PDF'}
            </span>
          </button>

          {downloadedTitle && (
            <div className="p-2.5 rounded-[8px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] type-secondary flex items-center gap-2">
              <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate font-bold">Downloaded: {downloadedTitle}.pdf</span>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] px-4 py-2 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[8px] type-body font-bold cad-transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
