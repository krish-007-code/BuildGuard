import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu, Download, FileText } from 'lucide-react';
import { ApiError, api } from '../api/client';
import type { DeviationOut, ElementItem, LevelItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { downloadAuthorizedFile, generateAndDownloadProjectPdf } from '../utils/downloadFile';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';
import { MaterialCostPanel } from './MaterialCostPanel';
import { ModelHealthPanel } from './ModelHealthPanel';

interface ReportsViewProps {
  project: Project;
  levels?: LevelItem[];
  elements: ElementItem[];
  deviations: DeviationOut[];
  onOpenAiInspector?: () => void;
}

export function ReportsView({
  project,
  levels = [],
  elements,
  deviations,
  onOpenAiInspector,
}: ReportsViewProps) {
  const qc = useQueryClient();
  const { user, notify } = useWorkstationStore();
  const [titleEdit, setTitleEdit] = useState<{ pid: string; text: string } | null>(null);
  const title =
    titleEdit?.pid === project.id ? titleEdit.text : `${project.name} — Inspection Audit`;

  const metrics = computeBuildingMeasurements(elements, project, levels);
  const counts = { match: 0, minor: 0, critical: 0, missing: 0, uncertain: 0 };
  let worstDev: DeviationOut | null = null;
  for (const d of deviations) {
    counts[d.status] = (counts[d.status] ?? 0) + 1;
    if (
      d.abs_offset_mm !== null &&
      (!worstDev || (worstDev.abs_offset_mm ?? 0) < d.abs_offset_mm)
    ) {
      worstDev = d;
    }
  }
  const healthPct =
    deviations.length > 0 ? Math.round((counts.match / deviations.length) * 100) : null;

  const [jobProgress, setJobProgress] = useState<string | null>(null);
  const [sitePdfPending, setSitePdfPending] = useState(false);
  const [pptxPending, setPptxPending] = useState(false);
  const [csvPending, setCsvPending] = useState(false);
  const [ifcDownloading, setIfcDownloading] = useState(false);

  async function handleDownloadIfc() {
    if (ifcDownloading) return;
    setIfcDownloading(true);
    try {
      const models = await api.listProjectModels(project.id);
      if (models.length === 0) {
        notify('No IFC model is available for this project yet.');
        return;
      }
      const latest = models[0];
      await downloadAuthorizedFile(
        `/api/v1/models/${latest.id}/file`,
        `${project.name.replace(/[^a-z0-9-_]+/gi, '_')}.ifc`,
        { expectedMime: 'application/octet-stream' }
      );
      notify(`Downloaded IFC model "${latest.name}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to download the IFC model.');
    } finally {
      setIfcDownloading(false);
    }
  }

  const reportsQuery = useQuery({
    queryKey: ['reports', project.id],
    queryFn: () => api.listReports(project.id),
  });

  const genMut = useMutation({
    mutationFn: async () => {
      const snap = captureSharedViewportSnapshot();
      setJobProgress('Generating multi-page PDF...');
      return generateAndDownloadProjectPdf({
        projectId: project.id,
        title,
        elementCount: elements.length,
        snapshotsB64: snap ? [snap] : [],
        onProgress: (pct, msg) => setJobProgress(`${msg} (${pct}%)`),
      });
    },
    onSuccess: (rep) => {
      setJobProgress(null);
      qc.invalidateQueries({ queryKey: ['reports', project.id] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      notify(`Generated & downloaded PDF report "${rep.title}".`);
    },
    onError: (err) => {
      setJobProgress(null);
      notify(err instanceof Error ? err.message : 'Unable to generate PDF audit report.');
    },
  });

  async function handleDownload(reportId: string, reportTitle: string) {
    try {
      await downloadAuthorizedFile(`/api/v1/reports/${reportId}/download`, `${reportTitle}.pdf`, {
        expectedMime: 'application/pdf',
      });
      notify(`Downloaded PDF "${reportTitle}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to download PDF report.');
    }
  }

  async function handleGenerateSitePdf() {
    if (sitePdfPending) return;
    setSitePdfPending(true);
    try {
      const snap = captureSharedViewportSnapshot();
      const rep = await generateAndDownloadProjectPdf({
        projectId: project.id,
        title: `${project.name} — Site Defect Inspection`,
        reportType: 'site_inspection',
        elementCount: elements.length,
        snapshotsB64: snap ? [snap] : [],
      });
      qc.invalidateQueries({ queryKey: ['reports', project.id] });
      notify(`Downloaded Site Inspection PDF "${rep.title}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate Site Inspection PDF.');
    } finally {
      setSitePdfPending(false);
    }
  }

  async function handleExportPptx() {
    if (pptxPending) return;
    setPptxPending(true);
    try {
      const snap = captureSharedViewportSnapshot();
      const blob = await api.exportProjectPptxBlob(
        project.id,
        `${project.name} — Executive Deck`,
        snap ? [snap] : []
      );
      const safeName = `${project.name.replace(/[^a-z0-9-_]+/gi, '_')}_presentation.pptx`;
      const { downloadBlobFile } = await import('../utils/downloadFile');
      downloadBlobFile(blob, safeName);
      notify(`Downloaded PPTX presentation for ${project.name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to export PPTX presentation.');
    } finally {
      setPptxPending(false);
    }
  }

  async function handleExportUnifiedCsv() {
    if (csvPending) return;
    setCsvPending(true);
    const csvName = `${project.name.replace(/[^a-z0-9-_]+/gi, '_')}_audit_export.csv`;
    try {
      await downloadAuthorizedFile(`/api/v1/reports/export/${project.id}/csv`, csvName, {
        expectedMime: 'text/csv',
      });
      notify(`Downloaded Elements, Defects & BOQ CSV for ${project.name}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        const { downloadBlobFile } = await import('../utils/downloadFile');
        const esc = (v: unknown) => {
          const s = String(v ?? '');
          const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
          return `"${safe.replace(/"/g, '""')}"`;
        };
        const devByEl = new Map(deviations.map((d) => [d.element_id, d]));
        const header = ['Section', 'Name', 'Category', 'Status', 'Offset_mm', 'Dimensions_m'].join(
          ','
        );
        const rows = elements.map((el) => {
          const dv = devByEl.get(el.id);
          return [
            'Element',
            el.name,
            el.category,
            dv?.status ?? 'planned',
            dv?.abs_offset_mm ?? '',
            `${el.dim_x}x${el.dim_y}x${el.dim_z}`,
          ]
            .map(esc)
            .join(',');
        });
        downloadBlobFile(new Blob([[header, ...rows].join('\n')], { type: 'text/csv' }), csvName);
        notify(`Downloaded Elements & Deviations CSV for ${project.name}.`);
        return;
      }
      notify(err instanceof Error ? err.message : 'Unable to export unified CSV.');
    } finally {
      setCsvPending(false);
    }
  }

  const canEdit = user?.role === 'admin' || user?.role === 'engineer';
  const shapeLabel =
    project.footprint_shape.charAt(0).toUpperCase() + project.footprint_shape.slice(1);
  const systemLabel =
    project.structural_system.charAt(0).toUpperCase() + project.structural_system.slice(1);

  return (
    <div className="p-4 sm:p-6 space-y-4 overflow-y-auto h-full bg-transparent">
      <div className="stitch-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-section-heading text-[var(--text-main)] flex items-center gap-2">
              <FileText className="w-5 h-5 text-[var(--accent)]" />
              Multi-page PDF audit reports
            </h2>
          </div>
          <p className="type-secondary text-[var(--text-muted)] mt-1">
            Creates ReportLab PDFs with live 3D views, inspected parts, defects, reviewer, and
            timestamp.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Report title"
              value={title}
              onChange={(e) => setTitleEdit({ pid: project.id, text: e.target.value })}
              className="min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary w-64 focus:outline-none focus:border-[var(--accent-border)]"
            />
            {onOpenAiInspector && (
              <button
                type="button"
                onClick={onOpenAiInspector}
                className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
              >
                <Cpu className="w-4 h-4 text-[var(--accent)]" />
                <span>AI Inspect</span>
              </button>
            )}
            <button
              type="button"
              disabled={ifcDownloading}
              onClick={() => void handleDownloadIfc()}
              className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              <Download className="w-4 h-4 text-[var(--accent)]" />
              {ifcDownloading ? 'Downloading IFC...' : 'Download .IFC'}
            </button>
            <button
              type="button"
              disabled={csvPending}
              onClick={() => void handleExportUnifiedCsv()}
              className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              <Download className="w-4 h-4 text-[var(--accent)]" />
              {csvPending ? 'Exporting CSV...' : 'Export CSV'}
            </button>
            <button
              type="button"
              disabled={pptxPending}
              onClick={() => void handleExportPptx()}
              className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              <Download className="w-4 h-4 text-[var(--accent)]" />
              {pptxPending ? 'Building PPTX...' : 'Export PPTX'}
            </button>
            <button
              type="button"
              disabled={sitePdfPending}
              onClick={() => void handleGenerateSitePdf()}
              className="min-h-[40px] px-4 py-2 bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50 flex items-center gap-2"
            >
              <FileText className="w-4 h-4 text-[var(--accent)]" />
              {sitePdfPending ? 'Generating Site PDF...' : 'Site Inspection PDF'}
            </button>
            <button
              type="button"
              disabled={genMut.isPending}
              title={
                genMut.isPending
                  ? 'PDF report generation is in progress...'
                  : 'Generate & download multi-page inspection audit PDF'
              }
              onClick={() => genMut.mutate()}
              className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
            >
              {genMut.isPending ? jobProgress || 'Generating PDF...' : 'Generate Multi-Page PDF'}
            </button>
          </div>
        )}
      </div>

      {/* Pre-export Revit-style Model Health Check */}
      <ModelHealthPanel elements={elements} levels={levels} />

      {/* Selected Building Analysis Card */}
      <div className="stitch-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-thin)] pb-2">
          <div className="type-section-heading text-[var(--text-main)]">
            Selected Building Analysis — {project.name}
          </div>
          <span className="type-secondary text-[var(--text-muted)] font-bold">
            {shapeLabel} · {systemLabel} / {project.foundation_type}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-stretch">
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Building size</div>
            <div className="type-body font-bold cad-tabular mt-1 text-[var(--text-main)]">
              {metrics.widthM} × {metrics.depthM} × {metrics.heightM} m
            </div>
          </div>
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Pillar span range</div>
            <div className="type-body font-bold cad-tabular mt-1 text-[var(--text-main)]">
              {metrics.minPillarSpacingM !== null
                ? `${metrics.minPillarSpacingM}–${metrics.maxPillarSpacingM} m`
                : 'N/A'}
            </div>
          </div>
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Compliance rate</div>
            <div className="type-body font-bold cad-tabular text-emerald-800 dark:text-emerald-300 mt-1">
              {healthPct !== null ? `${healthPct}% Match` : 'Not scanned'}
            </div>
          </div>
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Peak variance</div>
            <div className="type-body font-bold cad-tabular text-[var(--amber-accent)] mt-1">
              {worstDev?.abs_offset_mm !== null && worstDev?.abs_offset_mm !== undefined
                ? `${worstDev.abs_offset_mm.toFixed(1)} mm`
                : '—'}
            </div>
          </div>
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Critical / Missing</div>
            <div className="type-body font-bold cad-tabular text-rose-800 dark:text-rose-300 mt-1">
              {counts.critical} Crit / {counts.missing} Miss
            </div>
          </div>
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-col justify-between">
            <div className="type-secondary text-[var(--text-muted)]">Total parts</div>
            <div className="type-body font-bold cad-tabular mt-1 text-[var(--text-main)]">
              {elements.length} ({metrics.totalPillarCount} pillars)
            </div>
          </div>
        </div>

        <p className="type-secondary text-[var(--text-muted)]">
          {deviations.length > 0
            ? `Audit summary for ${project.name}: ${counts.match} of ${deviations.length} checked components meet tolerance (${healthPct}% compliance).${
                worstDev
                  ? ` Peak offset recorded on "${worstDev.element_name}" at ${worstDev.abs_offset_mm?.toFixed(1)} mm (${worstDev.status}).`
                  : ''
              }`
            : `Planned BIM summary for ${project.name}: ${elements.length} structural parts across ${metrics.floorCount} floor(s), overall footprint ${metrics.widthM} m × ${metrics.depthM} m (total height ${metrics.heightM} m). Load or align a 3D scan in Scan & Compare to attach deviation measurements.`}
        </p>
      </div>

      {/* Selected Building Material Analysis & Construction Cost Prediction */}
      <MaterialCostPanel project={project} levels={levels} elements={elements} compact />

      {/* Saved Reports List */}
      <div className="stitch-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-thin)] pb-2">
          <div className="type-section-heading text-[var(--text-main)]">
            Generated audit reports ({reportsQuery.data?.length ?? 0})
          </div>
          <span className="type-secondary text-[var(--text-muted)]">
            Constructed building specs, floor-by-floor schedule (L1, L2, L3...), furniture, and
            Verified/Flagged/Pending verdicts for all {elements.length} items are inside the PDF.
          </span>
        </div>
        {(reportsQuery.data ?? []).length === 0 ? (
          <div className="type-secondary text-[var(--text-muted)] py-3">
            No PDF reports generated yet for this project.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-thin)]">
            {reportsQuery.data?.map((rep) => (
              <div key={rep.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="type-body font-bold flex flex-wrap items-center gap-2 text-[var(--text-main)]">
                    <span>{rep.title}</span>
                  </div>
                  <div className="type-secondary text-[var(--text-muted)] mt-1">
                    Reviewer: {rep.reviewer_name} · {new Date(rep.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload(rep.id, rep.title)}
                  className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] rounded-[8px] flex items-center gap-2 type-body font-bold cad-transition cursor-pointer"
                >
                  <Download className="w-4 h-4 text-[var(--accent)]" />
                  <span>Download PDF</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
