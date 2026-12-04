import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText } from 'lucide-react';
import { api } from '../api/client';
import type { DeviationOut, ElementItem, LevelItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';
import { MaterialCostPanel } from './MaterialCostPanel';

interface ReportsViewProps {
  project: Project;
  levels?: LevelItem[];
  elements: ElementItem[];
  deviations: DeviationOut[];
}

export function ReportsView({ project, levels = [], elements, deviations }: ReportsViewProps) {
  const qc = useQueryClient();
  const { user, notify } = useWorkstationStore();
  const [titleEdit, setTitleEdit] = useState<{ pid: string; text: string } | null>(null);
  const title = titleEdit?.pid === project.id ? titleEdit.text : `${project.name} — Inspection Audit`;

  const metrics = computeBuildingMeasurements(elements, project, levels);
  const counts = { match: 0, minor: 0, critical: 0, missing: 0, uncertain: 0 };
  let worstDev: DeviationOut | null = null;
  for (const d of deviations) {
    counts[d.status] = (counts[d.status] ?? 0) + 1;
    if (d.abs_offset_mm !== null && (!worstDev || (worstDev.abs_offset_mm ?? 0) < d.abs_offset_mm)) {
      worstDev = d;
    }
  }
  const healthPct =
    deviations.length > 0 ? Math.round((counts.match / deviations.length) * 100) : null;

  const reportsQuery = useQuery({
    queryKey: ['reports', project.id],
    queryFn: () => api.listReports(project.id),
  });

  const reviewsQuery = useQuery({
    queryKey: ['reviews', project.id],
    queryFn: () => api.listReviews(project.id),
  });

  const genMut = useMutation({
    mutationFn: async () => {
      const snap = captureSharedViewportSnapshot();
      return api.generateReport(project.id, title, snap ? [snap] : []);
    },
    onSuccess: (rep) => {
      qc.invalidateQueries({ queryKey: ['reports', project.id] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      notify(`Generated PDF report "${rep.title}".`);
    },
  });

  async function handleDownload(reportId: string, reportTitle: string) {
    const blob = await api.downloadReportBlob(reportId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${reportTitle}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const canEdit = user?.role === 'admin' || user?.role === 'engineer';
  const devByEl = new Map(deviations.map((d) => [d.element_id, d]));
  const revByEl = new Map((reviewsQuery.data ?? []).map((r) => [r.element_id, r]));

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full bg-[var(--bg-app)]">
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-[var(--accent)]" />
              Multi-Page PDF Audit Reports
            </h2>
            {project.is_demo && (
              <span className="px-1.5 py-0.5 text-[9px] font-mono tracking-[0.06em] font-semibold bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/35 rounded-[3px]">
                DEMO DATA
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Generates ReportLab PDFs with live 3D snapshots, deviation &amp; noise schedule, defects, reviewer, and timestamp.
          </p>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2">
            <input
              value={title}
              onChange={(e) => setTitleEdit({ pid: project.id, text: e.target.value })}
              className="px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs w-56 focus:outline-none focus:border-[var(--accent-border)]"
            />
            <button
              type="button"
              disabled={genMut.isPending}
              onClick={() => genMut.mutate()}
              className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
            >
              {genMut.isPending ? 'Generating PDF...' : 'Generate Multi-Page PDF'}
            </button>
          </div>
        )}
      </div>

      {/* Selected Building Analysis Card */}
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-thin)] pb-1.5">
          <div className="font-semibold text-[13px]">
            Selected Building Analysis — {project.name}
          </div>
          <span className="text-[11px] font-mono text-[var(--accent)]">
            {project.footprint_shape.toUpperCase()} · {project.structural_system.toUpperCase()} / {project.foundation_type}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Building Size (W × D × H)</div>
            <div className="font-mono font-semibold cad-tabular mt-0.5">
              {metrics.widthM}m × {metrics.depthM}m × {metrics.heightM}m
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Pillar Span Range</div>
            <div className="font-mono font-semibold cad-tabular mt-0.5">
              {metrics.minPillarSpacingM !== null
                ? `${metrics.minPillarSpacingM}–${metrics.maxPillarSpacingM} m`
                : 'N/A'}
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Compliance Rate</div>
            <div className="font-mono font-semibold cad-tabular text-emerald-400 mt-0.5">
              {healthPct !== null ? `${healthPct}% Match` : 'Not scanned'}
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Peak Variance</div>
            <div className="font-mono font-semibold cad-tabular text-[var(--amber-accent)] mt-0.5">
              {worstDev?.abs_offset_mm !== null && worstDev?.abs_offset_mm !== undefined
                ? `${worstDev.abs_offset_mm.toFixed(1)} mm`
                : '—'}
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Critical / Missing</div>
            <div className="font-mono font-semibold cad-tabular text-rose-400 mt-0.5">
              {counts.critical} Crit / {counts.missing} Miss
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Total Parts</div>
            <div className="font-mono font-semibold cad-tabular mt-0.5">
              {elements.length} ({metrics.totalPillarCount} pillars)
            </div>
          </div>
        </div>

        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {deviations.length > 0
            ? `Audit summary for ${project.name}: ${counts.match} of ${deviations.length} checked components meet tolerance (${healthPct}% compliance).${
                worstDev ? ` Peak offset recorded on "${worstDev.element_name}" at ${worstDev.abs_offset_mm?.toFixed(1)} mm (${worstDev.status.toUpperCase()}).` : ''
              }`
            : `Planned BIM summary for ${project.name}: ${elements.length} structural parts across ${metrics.floorCount} floor(s), overall footprint ${metrics.widthM}m × ${metrics.depthM}m (total height ${metrics.heightM}m). Load or align a 3D scan in Scan & Compare to attach deviation measurements.`}
        </p>
      </div>

      {/* Selected Building Material Analysis & Construction Cost Prediction */}
      <MaterialCostPanel
        project={project}
        levels={levels}
        elements={elements}
        compact
      />

      {/* Saved Reports List */}
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 space-y-2">
        <div className="font-bold border-b border-[var(--border-thin)] pb-1.5">
          Generated Audit Reports ({reportsQuery.data?.length ?? 0})
        </div>
        {(reportsQuery.data ?? []).length === 0 ? (
          <div className="text-xs text-[var(--text-muted)] py-3">
            No PDF reports generated yet for this project.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-thin)]">
            {reportsQuery.data?.map((rep) => (
              <div key={rep.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold flex items-center gap-2">
                    <span>{rep.title}</span>
                    {rep.is_demo && (
                      <span className="px-1 py-0 text-[9px] font-mono bg-amber-500/15 text-amber-400 rounded">
                        DEMO DATA
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] font-mono">
                    Reviewer: {rep.reviewer_name} · {new Date(rep.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload(rep.id, rep.title)}
                  className="px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>Download PDF</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Full Deviation & Review Table */}
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 overflow-x-auto">
        <div className="font-bold mb-2">Element Deviation &amp; Review Schedule ({elements.length})</div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--border-thin)] text-[10px] uppercase text-[var(--text-muted)]">
              <th className="py-1.5 px-2">Element</th>
              <th className="py-1.5 px-2">Category</th>
              <th className="py-1.5 px-2">Offset (mm)</th>
              <th className="py-1.5 px-2">Scan Noise (σ)</th>
              <th className="py-1.5 px-2">Coverage</th>
              <th className="py-1.5 px-2">Status</th>
              <th className="py-1.5 px-2">Review</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-thin)]">
            {elements.slice(0, 100).map((el) => {
              const d = devByEl.get(el.id);
              const r = revByEl.get(el.id);
              return (
                <tr key={el.id} className="hover:bg-[var(--bg-hover)]/50">
                  <td className="py-1.5 px-2 font-medium">{el.name}</td>
                  <td className="py-1.5 px-2 text-[var(--text-muted)]">{el.category}</td>
                  <td className="py-1.5 px-2 font-mono">
                    {d && d.abs_offset_mm !== null ? `${d.abs_offset_mm.toFixed(1)} mm` : '—'}
                  </td>
                  <td className="py-1.5 px-2 font-mono">
                    {d && d.scan_noise_mm !== null ? `${d.scan_noise_mm.toFixed(2)} mm` : '—'}
                  </td>
                  <td className="py-1.5 px-2 font-mono">
                    {d ? `${Math.round(d.coverage_ratio * 100)}%` : '—'}
                  </td>
                  <td className="py-1.5 px-2 font-mono uppercase">{d?.status ?? 'uncompared'}</td>
                  <td className="py-1.5 px-2">{r?.status ?? 'Pending'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
