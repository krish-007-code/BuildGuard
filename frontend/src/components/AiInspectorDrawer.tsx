import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileText,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { ElementItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';

interface AiInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  selectedElement: ElementItem | null;
}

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

  const diagMut = useMutation({
    mutationFn: (qOverride?: string) =>
      api.diagnoseAi(
        project.id,
        selectedElement?.id ?? null,
        (qOverride ?? question).trim() || undefined
      ),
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

  // Automatically read construction data & compute Verified / Pending / Flagged on drawer open
  useEffect(() => {
    if (!open) return;
    setDownloadedTitle(null);
    diagMut.mutate('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id, selectedElement?.id]);

  if (!open) return null;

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

  const counts = diagMut.data?.summary_counts;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-[var(--bg-panel)] border-l border-[var(--border-thin)] h-full p-6 flex flex-col justify-between gap-4 overflow-y-auto cad-panel-enter">
        <div className="space-y-4">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-3 gap-2">
            <div>
              <h3 className="type-section-heading flex items-center gap-2 text-[var(--text-main)]">
                <Cpu className="w-5 h-5 text-[var(--accent)]" />
                AI construction inspector
              </h3>
              <p className="type-secondary text-[var(--text-muted)] mt-1">
                Reads scan telemetry, computes decision, and creates audit PDF.
              </p>
            </div>
            <button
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
              Inspecting construction target
            </div>
            <div className="type-body font-bold text-[var(--text-main)] mt-1">
              {selectedElement ? selectedElement.name : project.name}
            </div>
            <div className="type-secondary text-[var(--text-muted)] mt-1">
              {selectedElement
                ? `${project.name} · ${selectedElement.category} (${selectedElement.ifc_type})`
                : `${project.level_count} floors · ${project.element_count} parts · ${project.scan_count} scans`}
            </div>
          </div>

          {/* Automatic Verdict Card: Verified / Pending / Flagged */}
          {diagMut.isPending ? (
            <div className="p-4 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-thin)] type-secondary text-[var(--text-muted)] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <span>Reading stored measurements and determining verdict...</span>
            </div>
          ) : diagMut.data ? (
            <div className="space-y-3">
              <div className={`p-4 rounded-[12px] border space-y-3 ${verdictStyles.wrap}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 type-section-heading">
                    {verdictStyles.icon}
                    <span>Decision: {verdictStyles.label}</span>
                  </div>
                  <span className="type-secondary font-bold">
                    {diagMut.data.mode === 'gemini' ? 'Gemini AI' : 'Auto check'}
                  </span>
                </div>
                {diagMut.data.decision_reason && (
                  <p className="type-secondary text-[var(--text-main)]">
                    {diagMut.data.decision_reason}
                  </p>
                )}

                {counts && (
                  <div className="grid grid-cols-5 gap-2 pt-1 text-center type-secondary">
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                      <div className="text-[var(--text-muted)]">Match</div>
                      <div className="font-bold text-emerald-800 dark:text-emerald-300">
                        {counts.match ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                      <div className="text-[var(--text-muted)]">Minor</div>
                      <div className="font-bold text-[var(--amber-accent)]">
                        {counts.minor ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                      <div className="text-[var(--text-muted)]">Crit</div>
                      <div className="font-bold text-rose-800 dark:text-rose-300">
                        {counts.critical ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                      <div className="text-[var(--text-muted)]">Miss</div>
                      <div className="font-bold text-[var(--text-main)]">
                        {counts.missing ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-[8px] bg-[var(--bg-panel)] border border-[var(--border-thin)]">
                      <div className="text-[var(--text-muted)]">Uncert</div>
                      <div className="font-bold text-[var(--text-muted)]">
                        {counts.uncertain ?? 0}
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

              {/* Generate & Download AI Report PDF */}
              <button
                type="button"
                disabled={pdfMut.isPending}
                onClick={() => pdfMut.mutate()}
                className="w-full min-h-[44px] px-4 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>
                  {pdfMut.isPending
                    ? 'Generating PDF report...'
                    : 'Generate & download AI report PDF'}
                </span>
              </button>

              {downloadedTitle && (
                <div className="p-3 rounded-[8px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] type-secondary flex items-center gap-2">
                  <FileText className="w-4 h-4 shrink-0" />
                  <span className="truncate font-bold">Downloaded: {downloadedTitle}.pdf</span>
                </div>
              )}

              {/* Grounded Explanation */}
              <div className="p-4 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[12px] type-secondary text-[var(--text-main)]">
                {diagMut.data.explanation}
              </div>
            </div>
          ) : null}

          {/* Optional Question Re-Analysis */}
          <div className="space-y-2 pt-3 border-t border-[var(--border-thin)]">
            <label className="block type-secondary text-[var(--text-muted)]">
              Ask specific inspection question (optional)
            </label>
            <div className="flex gap-2">
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Explain variance and next check"
                className="flex-1 min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-secondary focus:outline-none focus:border-[var(--accent-border)]"
              />
              <button
                type="button"
                disabled={diagMut.isPending}
                onClick={() => diagMut.mutate(question)}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                Ask
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[40px] px-4 py-2 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[8px] type-body font-bold cad-transition cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  );
}
