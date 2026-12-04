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

export function DashboardView({
  project,
  levels,
  elements,
  deviations,
}: DashboardViewProps) {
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
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold">{project.name} — Inspection Dashboard</h2>
            {project.is_demo && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-amber-500/15 text-amber-400 border border-amber-500/40 rounded">
                DEMO DATA
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            100% database-backed status counts, level progress, recent reviews, and live 3D twin preview.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => openViewport('3d-view')}
            className="px-2.5 py-1 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer"
          >
            Open 3D Twin
          </button>
          <button
            type="button"
            onClick={() => setShowCostPanel((v) => !v)}
            className={`px-2.5 py-1 border rounded-[4px] font-mono text-[11px] cad-transition cursor-pointer ${
              showCostPanel
                ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-accent)]/45 font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--amber-accent)] border-[var(--border-thin)] hover:border-[var(--amber-border)]'
            }`}
          >
            Cost Est: {costEstimate.totalCostCompact}
          </button>
          <button
            type="button"
            onClick={() => openViewport('reports')}
            className="px-2.5 py-1 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded cursor-pointer"
          >
            Audit Reports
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
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <KpiCard label="Match (<=5mm)" value={counts.match ?? 0} tone="text-emerald-400" />
        <KpiCard label="Minor (>5..25)" value={counts.minor ?? 0} tone="text-amber-400" />
        <KpiCard label="Critical (>25)" value={counts.critical ?? 0} tone="text-rose-400" />
        <KpiCard label="Missing" value={counts.missing ?? 0} tone="text-purple-400" />
        <KpiCard label="Uncertain" value={counts.uncertain ?? 0} tone="text-slate-400" />
        <KpiCard
          label="Alignment RMSE"
          value={
            dash?.latest_alignment?.rmse_mm !== null && dash?.latest_alignment?.rmse_mm !== undefined
              ? `${dash.latest_alignment.rmse_mm} mm`
              : 'Not run'
          }
          tone="text-cyan-400"
        />
      </div>

      {/* 3D Thumbnail Preview + Level Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 bg-transparent border border-[var(--border-thin)] rounded overflow-hidden flex flex-col h-72">
          <div className="px-2.5 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-thin)] font-bold flex items-center justify-between">
            <span>Live 3D Thumbnail</span>
            {dash?.latest_alignment && (
              <span className="font-mono text-[10px] text-[var(--accent)]">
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

        <div className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 flex flex-col h-72">
          <div className="font-bold border-b border-[var(--border-thin)] pb-1.5 mb-2 flex justify-between">
            <span>Per-Level Progress ({dash?.level_progress.length ?? levels.length} Levels)</span>
            <span className="text-[11px] text-[var(--text-muted)]">Match vs Flagged</span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {(dash?.level_progress ?? []).map((lp) => {
              const pct =
                lp.element_count > 0 ? Math.round((lp.match_count / lp.element_count) * 100) : 0;
              return (
                <div
                  key={lp.level_id}
                  className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">
                      {lp.name}{' '}
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        (+{lp.elevation_m.toFixed(1)}m · {lp.stage})
                      </span>
                    </span>
                    <span className="font-mono text-[11px]">
                      <span className="text-emerald-400">{lp.match_count} match</span> ·{' '}
                      <span className="text-amber-400">{lp.flagged_count} flagged</span> /{' '}
                      {lp.element_count}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[var(--bg-surface)] rounded-[2px] overflow-hidden">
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
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 space-y-2">
          <div className="font-bold border-b border-[var(--border-thin)] pb-1.5 flex justify-between">
            <span>Elements ({elements.length})</span>
            <span className="text-[11px] text-[var(--text-muted)]">Click to inspect &amp; review</span>
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-thin)]">
            {elements.slice(0, 80).map((el) => {
              const dev = devByEl.get(el.id);
              return (
                <button
                  key={el.id}
                  type="button"
                  onClick={() => setSelectedElementIds([el.id])}
                  className={`w-full text-left px-2 py-1.5 flex items-center justify-between gap-2 cursor-pointer ${
                    selectedElementIds.includes(el.id)
                      ? 'bg-[var(--selection)]/20 font-semibold'
                      : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="truncate">{el.name}</span>
                  <span className="font-mono text-[11px] shrink-0">
                    {dev
                      ? `${dev.status.toUpperCase()} ${dev.abs_offset_mm !== null ? `${dev.abs_offset_mm.toFixed(1)}mm` : ''}`
                      : el.category}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 space-y-2">
          <div className="font-bold border-b border-[var(--border-thin)] pb-1.5">
            Recent Engineer Reviews ({dash?.recent_reviews.length ?? 0})
          </div>
          <div className="max-h-60 overflow-y-auto space-y-1.5">
            {(dash?.recent_reviews ?? []).length === 0 ? (
              <div className="text-[11px] text-[var(--text-muted)] py-4 text-center">
                No reviews recorded yet. Select an element and submit Pending / Flagged / Verified in Properties.
              </div>
            ) : (
              dash?.recent_reviews.map((rv) => (
                <div
                  key={rv.id}
                  className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded space-y-0.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold truncate">{rv.element_name || rv.element_id}</span>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded">
                      {rv.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">{rv.comment || 'No comment'}</div>
                  <div className="text-[10px] font-mono text-[var(--text-muted)]">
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
    <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold">{label}</div>
      <div className={`text-lg font-bold font-mono mt-0.5 ${tone}`}>{value}</div>
    </div>
  );
}
