import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Download,
  FileText,
  Layers,
  MessageSquare,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useDialogAccessibility } from '../utils/dialogAccessibility';
import type {
  AiDiagnoseOut,
  AiFloorReport,
  ElementItem,
  InspectionUserContext,
  PersonaRole,
  Project,
  RiskPriority,
  SiteStage,
  StrictnessMode,
} from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { generateAndDownloadProjectPdf } from '../utils/downloadFile';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';

interface AiInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  selectedElement: ElementItem | null;
}

type SignOffStatus = 'Verified' | 'Flagged' | 'Pending';

const VERDICT_BADGE: Record<SignOffStatus, string> = {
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

function recomputeDiagnosisOptimistic(
  prev: AiDiagnoseOut,
  elementId: string,
  status: SignOffStatus,
  note: string,
  reviewerName: string
): AiDiagnoseOut {
  const stampedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  let totalVerified = 0;
  let totalFlagged = 0;
  let totalPending = 0;
  const nextFloors = (prev.floor_reports ?? []).map((fl) => {
    let changed = false;
    const nextItems = fl.items.map((it) => {
      if (it.element_id !== elementId) return it;
      changed = true;
      return {
        ...it,
        status,
        source: 'Engineer',
        note: note || `Engineer sign-off: ${status}`,
        signed_off_by: reviewerName,
        signed_off_at: stampedAt,
      };
    });
    const fVer = nextItems.filter((i) => i.status === 'Verified').length;
    const fFlg = nextItems.filter((i) => i.status === 'Flagged').length;
    const fPnd = nextItems.filter((i) => i.status === 'Pending').length;
    totalVerified += fVer;
    totalFlagged += fFlg;
    totalPending += fPnd;
    if (!changed) return fl;
    return {
      ...fl,
      verified_count: fVer,
      flagged_count: fFlg,
      pending_count: fPnd,
      status: (fFlg > 0 ? 'Flagged' : fPnd > 0 ? 'Pending' : 'Verified') as SignOffStatus,
      items: nextItems,
    };
  });
  // If project had floor items, sum from updated floors; else adjust top counts safely
  const hasFloors = nextFloors.length > 0;
  const nextCounts = hasFloors
    ? { Verified: totalVerified, Flagged: totalFlagged, Pending: totalPending }
    : prev.verdict_counts;
  const nextDecision: SignOffStatus =
    (nextCounts?.Flagged ?? 0) > 0
      ? 'Flagged'
      : (nextCounts?.Pending ?? 0) > 0
        ? 'Pending'
        : 'Verified';
  return {
    ...prev,
    decision: nextDecision,
    verdict_counts: nextCounts,
    floor_reports: nextFloors,
  };
}

interface FloorSectionCardProps {
  floor: AiFloorReport;
  isOpen: boolean;
  canEdit: boolean;
  pendingElementId: string | null;
  signOffNotes: Record<string, string>;
  onToggleFloor: (floorCode: string) => void;
  onChangeNote: (elementId: string, note: string) => void;
  onSignOffItem: (elementId: string, status: SignOffStatus) => void;
}

const FloorSectionCard = memo(function FloorSectionCard({
  floor,
  isOpen,
  canEdit,
  pendingElementId,
  signOffNotes,
  onToggleFloor,
  onChangeNote,
  onSignOffItem,
}: FloorSectionCardProps) {
  return (
    <div className="rounded-[12px] border border-[var(--border-thin)] bg-[var(--bg-surface)] overflow-hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => onToggleFloor(floor.floor_code)}
        className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
      >
        <div className="min-w-0">
          <div className="type-secondary font-bold text-[var(--text-main)] truncate">
            {floor.floor_label}
          </div>
          <div className="type-secondary text-[var(--text-muted)]">
            {floor.total_items} items ({floor.furniture_count} furniture) · {floor.verified_count}V
            / {floor.flagged_count}F / {floor.pending_count}P
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2 py-1 rounded-[8px] border type-secondary font-bold ${VERDICT_BADGE[floor.status]}`}
          >
            {floor.status}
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
          aria-label={`${floor.floor_label} items`}
          className="border-t border-[var(--border-thin)] bg-[var(--bg-panel)] divide-y divide-[var(--border-thin)]"
        >
          {floor.items.map((it) => {
            const noteVal = signOffNotes[it.element_id] ?? '';
            const busy = pendingElementId === it.element_id;
            return (
              <div key={it.element_id} className="px-3 py-2.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="type-secondary font-bold text-[var(--text-main)] truncate">
                      {it.name}
                      {it.category === 'Furniture' ? ' · Furniture' : ` · ${it.category}`}
                    </div>
                    <div className="type-secondary text-[var(--text-muted)]">{it.note}</div>
                    {it.signed_off_by && (
                      <div className="type-secondary text-[var(--text-muted)] mt-0.5">
                        Signed off by {it.signed_off_by}
                        {it.signed_off_at ? ` (${it.signed_off_at})` : ''}
                      </div>
                    )}
                  </div>
                  <span
                    className={`px-2 py-1 rounded-[8px] border type-secondary font-bold shrink-0 ${VERDICT_BADGE[it.status]}`}
                  >
                    {it.status}
                  </span>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={noteVal}
                      onChange={(e) => onChangeNote(it.element_id, e.target.value)}
                      placeholder="Optional sign-off note..."
                      aria-label={`Sign-off note for ${it.name}`}
                      maxLength={300}
                      className="flex-1 min-w-[130px] min-h-[32px] px-2 py-1 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                    />
                    {(['Verify', 'Flag', 'Pending'] as const).map((label) => {
                      const targetStatus: SignOffStatus =
                        label === 'Verify' ? 'Verified' : label === 'Flag' ? 'Flagged' : 'Pending';
                      const active = it.status === targetStatus && it.source === 'Engineer';
                      return (
                        <button
                          key={label}
                          type="button"
                          disabled={busy}
                          aria-label={`${label} ${it.name}`}
                          onClick={() => onSignOffItem(it.element_id, targetStatus)}
                          className={`min-h-[32px] px-2.5 py-1 rounded-[8px] border type-secondary font-bold cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)]'
                              : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] border-[var(--border-thin)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

export const AiInspectorDrawer = memo(function AiInspectorDrawer({
  open,
  onClose,
  project,
  selectedElement,
}: AiInspectorDrawerProps) {
  const qc = useQueryClient();
  const user = useWorkstationStore((s) => s.user);
  const notify = useWorkstationStore((s) => s.notify);
  const canEdit = user?.role === 'admin' || user?.role === 'engineer';
  const [question, setQuestion] = useState('');
  const [downloadedTitle, setDownloadedTitle] = useState<string | null>(null);
  const [expandedFloors, setExpandedFloors] = useState<Record<string, boolean>>({});
  const [signOffNotes, setSignOffNotes] = useState<Record<string, string>>({});
  const [pendingElementId, setPendingElementId] = useState<string | null>(null);
  const [liveDiagnosis, setLiveDiagnosis] = useState<AiDiagnoseOut | null>(null);
  const [context, setContext] = useState<InspectionUserContext>(DEFAULT_CONTEXT);
  const [streamingReply, setStreamingReply] = useState<string>('');
  const [streamingActive, setStreamingActive] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [lastAskedQuestion, setLastAskedQuestion] = useState<string>('');
  const [streamMetaNote, setStreamMetaNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const drawerDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(open, onClose, drawerDialogRef);

  const historyQuery = useQuery({
    queryKey: ['ai-chat-history', project.id],
    queryFn: () => api.listAiHistory(project.id),
    enabled: open && Boolean(project.id),
    refetchOnWindowFocus: false,
  });

  const handleAskStream = useCallback(
    async (rawQ: string) => {
      const q = rawQ.trim();
      if (!q || streamingActive) return;
      streamAbortRef.current?.abort();
      const ctrl = new AbortController();
      streamAbortRef.current = ctrl;
      setLastAskedQuestion(q);
      setStreamError(null);
      setStreamingReply('');
      setStreamingActive(true);
      setQuestion('');
      try {
        const meta = await api.streamAiChat(
          {
            project_id: project.id,
            element_id: selectedElement?.id ?? null,
            question: q,
            context,
          },
          (delta) => {
            setStreamingReply((prev) => prev + delta);
          },
          ctrl.signal
        );
        if (meta.fallback_reason) {
          setStreamMetaNote(meta.fallback_reason);
        } else {
          setStreamMetaNote(null);
        }
        await qc.invalidateQueries({ queryKey: ['ai-chat-history', project.id] });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setStreamError(
          err instanceof Error ? err.message : 'Unable to stream AI Inspector response.'
        );
      } finally {
        setStreamingActive(false);
        setStreamingReply('');
      }
    },
    [context, project.id, qc, selectedElement?.id, streamingActive]
  );

  const clearHistoryMut = useMutation({
    mutationFn: () => api.clearAiHistory(project.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ai-chat-history', project.id] });
      notify('Cleared saved AI Inspector conversation history.');
    },
  });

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
      setLiveDiagnosis(res);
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

  const signOffMut = useMutation({
    mutationFn: async (vars: { elementId: string; status: SignOffStatus; comment: string }) => {
      setPendingElementId(vars.elementId);
      return api.submitReview({
        project_id: project.id,
        element_id: vars.elementId,
        status: vars.status,
        comment: vars.comment,
      });
    },
    onMutate: async (vars) => {
      const snapshot = liveDiagnosis;
      if (liveDiagnosis) {
        setLiveDiagnosis(
          recomputeDiagnosisOptimistic(
            liveDiagnosis,
            vars.elementId,
            vars.status,
            vars.comment,
            user?.full_name || 'Engineer'
          )
        );
      }
      return { snapshot };
    },
    onSuccess: (rv, vars) => {
      setPendingElementId(null);
      setSignOffNotes((prev) => ({ ...prev, [vars.elementId]: '' }));
      qc.invalidateQueries({ queryKey: ['element-reviews', project.id, vars.elementId] });
      qc.invalidateQueries({ queryKey: ['reviews', project.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project.id] });
      notify(`Saved Engineer sign-off (${rv.status}) for ${rv.element_name || 'element'}`);
    },
    onError: (err, _vars, ctx) => {
      setPendingElementId(null);
      if (ctx?.snapshot) {
        setLiveDiagnosis(ctx.snapshot);
      }
      notify(err instanceof Error ? err.message : 'Unable to save engineer sign-off.');
    },
  });

  const pdfMut = useMutation({
    mutationFn: async () => {
      const verdict = liveDiagnosis?.decision ?? diagMut.data?.decision ?? 'Inspection';
      const snap = captureSharedViewportSnapshot();
      const repTitle = `${project.name} — AI Inspector (${verdict})`;
      const rep = await generateAndDownloadProjectPdf({
        projectId: project.id,
        title: repTitle,
        elementCount: bDetails?.total_elements ?? project.element_count,
        snapshotsB64: snap ? [snap] : [],
      });
      qc.invalidateQueries({ queryKey: ['reports', project.id] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      return rep;
    },
    onSuccess: (rep) => {
      setDownloadedTitle(rep.title);
      notify(`Generated & downloaded PDF report: ${rep.title}`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to download AI Inspector PDF.');
    },
  });

  const handleToggleFloor = useCallback((floorCode: string) => {
    setExpandedFloors((prev) => ({
      ...prev,
      [floorCode]: !prev[floorCode],
    }));
  }, []);

  const handleChangeSignOffNote = useCallback((elementId: string, note: string) => {
    setSignOffNotes((prev) => ({ ...prev, [elementId]: note }));
  }, []);

  const handleSignOffItem = useCallback(
    (elementId: string, status: SignOffStatus) => {
      const customNote = (signOffNotes[elementId] ?? '').trim();
      signOffMut.mutate({
        elementId,
        status,
        comment: customNote || `Engineer sign-off: ${status}`,
      });
    },
    [signOffMut, signOffNotes]
  );

  useEffect(() => {
    if (!open) return;
    setDownloadedTitle(null);
    setLiveDiagnosis(null);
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
    return () => {
      if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
        prevFocus.focus();
      }
    };
  }, [open, onClose]);

  const diagnosis = liveDiagnosis ?? diagMut.data ?? null;
  const verdictCounts = diagnosis?.verdict_counts;
  const floors = useMemo(() => diagnosis?.floor_reports ?? [], [diagnosis?.floor_reports]);
  const bDetails = diagnosis?.building_details;
  const ranked = useMemo(() => diagnosis?.ranked_decisions ?? [], [diagnosis?.ranked_decisions]);
  const guardrails = useMemo(() => diagnosis?.guardrail_notes ?? [], [diagnosis?.guardrail_notes]);

  if (!open) return null;

  const updateContext = (patch: Partial<InspectionUserContext>) => {
    const next = { ...context, ...patch };
    setContext(next);
    diagMut.mutate({ ctxOverride: next, runAudit: false });
  };

  const decision = diagnosis?.decision ?? 'Pending';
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

  const primarySignOffTargetId = selectedElement?.id ?? floors[0]?.items[0]?.element_id ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={drawerDialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-inspector-title"
        aria-busy={diagMut.isPending}
        className="w-full max-w-lg bg-[var(--bg-panel)] border-l border-[var(--border-thin)] h-full p-6 flex flex-col gap-4 overflow-hidden will-change-transform"
      >
        <div
          tabIndex={0}
          role="region"
          aria-label="AI Inspector inspection content"
          style={{ overscrollBehavior: 'contain' }}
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
                className="p-4 rounded-[12px] border border-rose-700/40 bg-rose-50 text-rose-800 dark:bg-rose-950/75 dark:text-rose-200 type-secondary flex items-center justify-between gap-2"
              >
                <span>Unable to complete AI inspection right now.</span>
                <button
                  type="button"
                  onClick={() => diagMut.mutate({ qOverride: '', runAudit: true })}
                  className="min-h-[32px] px-3 rounded-[8px] border border-rose-700/40 bg-white/80 dark:bg-black/30 font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {diagMut.isPending && !diagnosis ? (
              <div className="p-4 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-thin)] type-secondary text-[var(--text-muted)] flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <span>Inspecting each floor (L1, L2, L3...), furniture, and context rules...</span>
              </div>
            ) : diagnosis ? (
              <div className="space-y-3">
                <div className={`p-4 rounded-[12px] border space-y-3 ${verdictStyles.wrap}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 type-section-heading">
                      {verdictStyles.icon}
                      <span>Decision: {verdictStyles.label}</span>
                    </div>
                    <span className="type-secondary font-bold">{diagnosis.badge}</span>
                  </div>
                  {diagnosis.decision_reason && (
                    <p className="type-secondary text-[var(--text-main)]">
                      {diagnosis.decision_reason}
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
                        <div
                          data-testid="ai-verdict-verified-count"
                          className="font-bold text-emerald-800 dark:text-emerald-300"
                        >
                          {verdictCounts.Verified}
                        </div>
                      </div>
                      <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        <div className="text-[var(--text-muted)]">Flagged</div>
                        <div
                          data-testid="ai-verdict-flagged-count"
                          className="font-bold text-rose-800 dark:text-rose-300"
                        >
                          {verdictCounts.Flagged}
                        </div>
                      </div>
                      <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                        <div className="text-[var(--text-muted)]">Pending</div>
                        <div
                          data-testid="ai-verdict-pending-count"
                          className="font-bold text-[var(--amber-accent)]"
                        >
                          {verdictCounts.Pending}
                        </div>
                      </div>
                    </div>
                  )}

                  {canEdit && primarySignOffTargetId && (
                    <div className="pt-1 space-y-2">
                      <div className="type-secondary font-bold text-[var(--text-main)]">
                        Engineer sign-off (
                        {selectedElement?.name ?? floors[0]?.items[0]?.name ?? 'Primary element'})
                      </div>
                      <input
                        type="text"
                        value={signOffNotes[primarySignOffTargetId] ?? ''}
                        onChange={(e) =>
                          handleChangeSignOffNote(primarySignOffTargetId, e.target.value)
                        }
                        placeholder="Optional engineer sign-off note..."
                        aria-label="Primary engineer sign-off note"
                        maxLength={300}
                        className="w-full min-h-[36px] px-3 py-1.5 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                      />
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { label: 'Verify', status: 'Verified' },
                            { label: 'Flag', status: 'Flagged' },
                            { label: 'Pending', status: 'Pending' },
                          ] as const
                        ).map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            disabled={signOffMut.isPending}
                            onClick={() => handleSignOffItem(primarySignOffTargetId, btn.status)}
                            className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] type-secondary font-bold cursor-pointer disabled:opacity-50"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>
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
                      {floors.map((fl) => (
                        <FloorSectionCard
                          key={fl.floor_code}
                          floor={fl}
                          isOpen={Boolean(expandedFloors[fl.floor_code])}
                          canEdit={canEdit}
                          pendingElementId={pendingElementId}
                          signOffNotes={signOffNotes}
                          onToggleFloor={handleToggleFloor}
                          onChangeNote={handleChangeSignOffNote}
                          onSignOffItem={handleSignOffItem}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Grounded Explanation */}
                <div className="p-4 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] type-secondary text-[var(--text-main)]">
                  {diagnosis.explanation}
                </div>
              </div>
            ) : null}
          </div>

          {/* Optional Streaming Q&A + Persisted Chat History */}
          <div className="space-y-3 pt-3 border-t border-[var(--border-thin)]">
            <div className="flex items-center justify-between">
              <span className="type-secondary font-bold text-[var(--text-main)] flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                <span>AI Inspector Chat History</span>
              </span>
              {canEdit && (historyQuery.data?.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => clearHistoryMut.mutate()}
                  className="type-secondary text-[var(--text-muted)] hover:text-rose-700 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {streamMetaNote && (
              <div className="px-3 py-1.5 rounded-[8px] bg-[var(--amber-soft)] border border-[var(--amber-border)] text-[var(--amber-accent)] type-secondary">
                {streamMetaNote}
              </div>
            )}

            {(historyQuery.data?.length ?? 0) > 0 || streamingActive ? (
              <div className="space-y-2 max-h-56 overflow-y-auto p-2 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-thin)]">
                {(historyQuery.data ?? []).map((msg) => (
                  <div
                    key={msg.id}
                    className={`p-2.5 rounded-[8px] type-secondary whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-[var(--bg-panel)] border border-[var(--border-thin)] text-[var(--text-main)] font-bold'
                        : 'bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--text-main)]'
                    }`}
                  >
                    <div className="text-[11px] uppercase tracking-wide text-[var(--text-muted)] mb-1">
                      {msg.role === 'user' ? 'Engineer Question' : 'AI Inspector'}
                    </div>
                    {msg.content}
                  </div>
                ))}
                {streamingActive && (
                  <div className="p-2.5 rounded-[8px] type-secondary whitespace-pre-wrap bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--text-main)]">
                    <div className="text-[11px] uppercase tracking-wide text-[var(--text-muted)] mb-1">
                      AI Inspector (streaming...)
                    </div>
                    {streamingReply || 'Analyzing project context...'}
                  </div>
                )}
              </div>
            ) : (
              <div className="type-secondary text-[var(--text-muted)]">
                Ask about cracks, tolerances, deviations, remedial fixes, or cost summary.
              </div>
            )}

            {streamError && (
              <div
                role="alert"
                className="p-2.5 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary flex items-center justify-between gap-2"
              >
                <span>{streamError}</span>
                {lastAskedQuestion && (
                  <button
                    type="button"
                    onClick={() => void handleAskStream(lastAskedQuestion)}
                    className="px-2.5 py-1 rounded border border-rose-700/40 font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" /> Retry
                  </button>
                )}
              </div>
            )}

            <label
              htmlFor="ai-question-input"
              className="block type-secondary text-[var(--text-muted)]"
            >
              Ask specific inspection question (streaming)
            </label>
            <div className="flex gap-2">
              <input
                id="ai-question-input"
                value={question}
                maxLength={500}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !streamingActive && question.trim()) {
                    void handleAskStream(question);
                  }
                }}
                placeholder="Explain variance and next check"
                className="flex-1 min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
              />
              <button
                type="button"
                disabled={streamingActive || !question.trim()}
                onClick={() => void handleAskStream(question)}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {streamingActive ? '...' : 'Ask'}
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
});
