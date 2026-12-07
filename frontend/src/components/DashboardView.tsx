import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DeviationOut, ElementItem, LevelItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { MaterialCostPanel } from './MaterialCostPanel';

interface DashboardViewProps {
  project: Project;
  levels: LevelItem[];
  elements: ElementItem[];
  deviations: DeviationOut[];
}

export function DashboardView({ project, levels, elements, deviations }: DashboardViewProps) {
  const { openViewport, selectedElementIds, setSelectedElementIds } = useWorkstationStore();
  const [showCostPanel, setShowCostPanel] = useState(false);

  const costEstimate = useMemo(
    () => computeBuildingMaterialCost(elements, project, levels, { currency: 'INR' }),
    [elements, project, levels]
  );

  const dashQuery = useQuery({
    queryKey: ['dashboard', project.id],
    queryFn: () => api.getDashboard(project.id),
  });

  const dash = dashQuery.data;
  const counts = dash?.status_counts ?? {
    match: 0,
    minor: 0,
    critical: 0,
    missing: 0,
    uncertain: 0,
    uncompared: elements.length,
  };
  const devByEl = new Map(deviations.map((d) => [d.element_id, d]));

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full bg-transparent">
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-section-heading">{project.name} — Inspection dashboard</h2>
            {project.is_demo && (
              <span className="px-3 py-1 type-secondary font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] rounded-[8px]">
                Demo data
              </span>
            )}
          </div>
          <p className="type-secondary text-[var(--text-muted)] mt-1">
            Database-backed status counts, level progress, recent reviews, and live 3D preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openViewport('3d-view')}
            className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer"
          >
            Open 3D twin
          </button>
          <button
            type="button"
            onClick={() => setShowCostPanel((v) => !v)}
            className={`min-h-[40px] px-4 py-2 border rounded-[8px] type-secondary font-bold cad-transition cursor-pointer ${
              showCostPanel
                ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-border)]'
                : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]'
            }`}
          >
            Cost est: {costEstimate.totalCostCompact}
          </button>
          <button
            type="button"
            onClick={() => openViewport('reports')}
            className="min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
          >
            Audit reports
          </button>
        </div>
      </div>

      {showCostPanel && (
        <MaterialCostPanel
          project={project}
          levels={levels}
          elements={elements}
          compact
          onClose={() => setShowCostPanel(false)}
        />
      )}

      {/* Status KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-stretch">
        <KpiCard
          label="Match (<=5mm)"
          value={counts.match ?? 0}
          tone="text-emerald-800 dark:text-emerald-300"
        />
        <KpiCard
          label="Minor (>5..25)"
          value={counts.minor ?? 0}
          tone="text-[var(--amber-accent)]"
        />
        <KpiCard
          label="Critical (>25)"
          value={counts.critical ?? 0}
          tone="text-rose-800 dark:text-rose-300"
        />
        <KpiCard label="Missing" value={counts.missing ?? 0} tone="text-[var(--accent)]" />
        <KpiCard label="Uncertain" value={counts.uncertain ?? 0} tone="text-[var(--text-muted)]" />
        <KpiCard
          label="Alignment RMSE"
          value={
            dash?.latest_alignment?.rmse_mm !== null &&
            dash?.latest_alignment?.rmse_mm !== undefined
              ? `${dash.latest_alignment.rmse_mm} mm`
              : 'Not run'
          }
          tone="text-[var(--text-main)]"
        />
      </div>

      {/* 3D Thumbnail Preview + Level Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-5 bg-transparent border border-[var(--border-thin)] rounded-[12px] overflow-hidden flex flex-col h-80">
          <div className="p-3 bg-[var(--bg-surface)] border-b border-[var(--border-thin)] font-bold type-body flex items-center justify-between">
            <span>Live 3D thumbnail</span>
            {dash?.latest_alignment && (
              <span className="type-secondary text-[var(--accent)]">
                Fitness {dash.latest_alignment.fitness?.toFixed(3)}
              </span>
            )}
          </div>
          <div className="flex-1 min-h-0">
            <ThreeViewportPane
              paneId="dash-thumb-3d"
              mode="3d"
              styleOverride={deviations.length > 0 ? 'Deviation Heatmap' : 'Realistic'}
              levels={levels}
            />
          </div>
        </div>

        <div className="lg:col-span-7 stitch-card p-4 flex flex-col h-80">
          <div className="font-bold type-section-heading border-b border-[var(--border-thin)] pb-2 mb-3 flex justify-between">
            <span>Per-level progress ({dash?.level_progress.length ?? levels.length} levels)</span>
            <span className="type-secondary font-normal text-[var(--text-muted)]">
              Match vs flagged
            </span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {(dash?.level_progress ?? []).map((lp) => {
              const pct =
                lp.element_count > 0 ? Math.round((lp.match_count / lp.element_count) * 100) : 0;
              return (
                <div
                  key={lp.level_id}
                  className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 type-secondary">
                    <span className="font-bold">
                      {lp.name}{' '}
                      <span className="font-normal text-[var(--text-muted)]">
                        (+{lp.elevation_m.toFixed(1)}m · {lp.stage})
                      </span>
                    </span>
                    <span className="cad-tabular">
                      <span className="text-emerald-800 dark:text-emerald-300 font-bold">
                        {lp.match_count} match
                      </span>{' '}
                      ·{' '}
                      <span className="text-[var(--amber-accent)] font-bold">
                        {lp.flagged_count} flagged
                      </span>{' '}
                      / {lp.element_count}
                    </span>
                  </div>
                  <div className="h-2 bg-[var(--bg-surface)] rounded-[8px] overflow-hidden">
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full bg-[var(--accent-bg)] cad-transition"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Elements Table & Recent Reviews */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="stitch-card p-4 space-y-2">
          <div className="type-section-heading border-b border-[var(--border-thin)] pb-2 flex justify-between">
            <span>Elements ({elements.length})</span>
            <span className="type-secondary font-normal text-[var(--text-muted)]">
              Click to inspect
            </span>
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-thin)]">
            {elements.slice(0, 80).map((el) => {
              const dev = devByEl.get(el.id);
              return (
                <button
                  key={el.id}
                  type="button"
                  onClick={() => setSelectedElementIds([el.id])}
                  className={`w-full min-h-[40px] text-left px-3 py-2 flex items-center justify-between gap-2 rounded-[8px] cursor-pointer type-secondary ${
                    selectedElementIds.includes(el.id)
                      ? 'bg-[var(--accent-soft)] font-bold'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="truncate">{el.name}</span>
                  <span className="shrink-0 cad-tabular">
                    {dev
                      ? `${dev.status.charAt(0).toUpperCase() + dev.status.slice(1)} ${dev.abs_offset_mm !== null ? `${dev.abs_offset_mm.toFixed(1)} mm` : ''}`
                      : el.category}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="stitch-card p-4 space-y-2">
          <div className="type-section-heading border-b border-[var(--border-thin)] pb-2">
            Recent engineer reviews ({dash?.recent_reviews.length ?? 0})
          </div>
          <div className="max-h-60 overflow-y-auto space-y-2">
            {(dash?.recent_reviews ?? []).length === 0 ? (
              <div className="type-secondary text-[var(--text-muted)] py-4 text-center">
                No reviews recorded yet. Select an element and submit Pending, Flagged, or Verified
                in Properties.
              </div>
            ) : (
              dash?.recent_reviews.map((rv) => (
                <div
                  key={rv.id}
                  className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="type-body font-bold truncate">
                      {rv.element_name || rv.element_id}
                    </span>
                    <span className="px-2 py-1 type-secondary font-bold bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px]">
                      {rv.status}
                    </span>
                  </div>
                  <div className="type-secondary text-[var(--text-muted)]">
                    {rv.comment || 'No comment'}
                  </div>
                  <div className="type-secondary text-[var(--text-muted)]">
                    By {rv.reviewer_name} · {new Date(rv.updated_at).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ label, value, tone }: { label: string; value: string | number; tone: string }) {
  return (
    <div className="stitch-card p-4 flex flex-col justify-between h-full">
      <div className="type-secondary text-[var(--text-muted)] font-normal">{label}</div>
      <div className={`type-card-number mt-1 ${tone}`}>{value}</div>
    </div>
  );
}
