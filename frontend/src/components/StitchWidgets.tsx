import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AtSign,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import type {
  AlignmentRunOut,
  AuditEntryOut,
  DashboardSummary,
  DeviationOut,
  ProjectTree,
} from '../api/types';

/* ── Forest Green Architectural SVG Donut Ring ──────────────── */
export function DonutProgressWidget({
  percent,
  size = 60,
}: {
  percent: number;
  size?: number;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const strokeWidth = 6.5;
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ - (clamped / 100) * circ;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0 overflow-visible"
      aria-label={`${clamped}% progress`}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--border-thin)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={dashOffset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
    </svg>
  );
}

/* ── Pentagon Radar Coverage Polygon Gauge ──────────────────── */
export function RadarCoverageWidget({
  percent,
  size = 56,
}: {
  percent: number;
  size?: number;
}) {
  const clamped = Math.max(15, Math.min(100, Math.round(percent)));
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size / 2 - 5;

  const pentagonPoints = (radiusScale: number, weights?: number[]) => {
    const pts: string[] = [];
    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const w = weights ? weights[i] : 1;
      const r = outerR * radiusScale * w;
      pts.push(`${(cx + r * Math.cos(ang)).toFixed(1)},${(cy + r * Math.sin(ang)).toFixed(1)}`);
    }
    return pts.join(' ');
  };

  const baseWeights = [0.85, 0.92, 0.72, 0.68, 0.88].map(
    (w) => 0.35 + ((clamped / 100) * 0.65) * w
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-label={`${clamped}% scan coverage`}
    >
      <polygon
        points={pentagonPoints(1)}
        fill="var(--bg-surface)"
        stroke="var(--border-thin)"
        strokeWidth="1.2"
      />
      <polygon
        points={pentagonPoints(0.65)}
        fill="none"
        stroke="var(--border-thin)"
        strokeWidth="1"
      />
      <polygon
        points={pentagonPoints(1, baseWeights)}
        fill="var(--accent-soft)"
        stroke="var(--accent)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* ── Horizontal Progress Bar Budget Utilization Card ────────── */
export function BudgetUtilizationCard({
  utilizationPct,
  totalCostCompact,
  spentCompact,
  onClick,
}: {
  utilizationPct: number;
  totalCostCompact: string;
  spentCompact: string;
  onClick: () => void;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(utilizationPct)));
  return (
    <button
      type="button"
      onClick={onClick}
      className="stitch-card w-full h-full min-h-[40px] text-left p-4 flex flex-col justify-between gap-2 cursor-pointer group"
      title="Open Material Analysis & BOQ Cost Estimator"
    >
      <div className="w-full flex flex-wrap items-baseline justify-between gap-2">
        <span className="type-secondary text-[var(--text-muted)]">Budget utilization</span>
        <span className="type-secondary cad-tabular text-[var(--text-muted)]">
          of {totalCostCompact}
        </span>
      </div>

      <div className="w-full flex flex-wrap items-baseline justify-between gap-2">
        <span className="type-card-number text-[var(--text-main)]">
          {clamped}%
        </span>
        <span className="type-secondary cad-tabular text-[var(--text-muted)]">
          {spentCompact} est.
        </span>
      </div>

      <div className="h-2 w-full rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-thin)] overflow-hidden">
        <div
          className="h-full rounded-[8px] bg-[var(--accent-bg)] group-hover:bg-[var(--accent-bg-hover)] transition-all duration-200"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </button>
  );
}

/* ── Planned vs Actual Completion Chart ────────── */
export function ProjectAnalyticsChart({
  trend,
  title = 'Project analytics',
  subtitle = 'Planned vs actual completion (Jan-Jun)',
}: {
  trend: number[];
  title?: string;
  subtitle?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    const raw = trend.length >= 2 ? trend.slice(0, 6) : [16, 26, 36, 48, 59, 65];
    const defaultLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
    return raw.map((val, i) => {
      const actual = Math.max(0, Math.min(100, Math.round(val)));
      const planned = Math.max(5, Math.min(98, Math.round(actual - 2 + (i % 2 === 0 ? 1 : -1))));
      return {
        label: defaultLabels[i] ?? `S${i + 1}`,
        actual,
        planned,
      };
    });
  }, [trend]);

  const W = 640;
  const H = 220;
  const padL = 52;
  const padR = 32;
  const padT = 36;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const coords = series.map((pt, idx) => {
    const x = padL + (idx / Math.max(1, series.length - 1)) * innerW;
    const yActual = padT + ((100 - pt.actual) / 100) * innerH;
    const yPlanned = padT + ((100 - pt.planned) / 100) * innerH;
    return { ...pt, x, yActual, yPlanned };
  });

  const actualPath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yActual.toFixed(1)}`)
    .join(' ');

  const plannedPath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yPlanned.toFixed(1)}`)
    .join(' ');

  const areaPath = `${actualPath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const focusCoord =
    hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <div className="stitch-card p-4 flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="type-section-heading text-[var(--text-main)]">
            {title}
          </h3>
          <p className="type-secondary text-[var(--text-muted)] mt-1">{subtitle}</p>
        </div>
        <div className="flex items-center gap-4 type-secondary text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-2">
            <span className="w-3 border-t border-dashed border-[var(--text-dim)]" />
            <span>Planned</span>
          </span>
          <span className="inline-flex items-center gap-2 text-[var(--text-main)]">
            <span className="w-3 border-t-2 border-[var(--accent)]" />
            <span>Actual</span>
          </span>
        </div>
      </div>

      <div className="relative w-full overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[210px] overflow-visible select-none">
          {/* Horizontal Y gridlines */}
          {[0, 25, 50, 75, 100].map((pct) => {
            const y = padT + ((100 - pct) / 100) * innerH;
            return (
              <g key={pct}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="var(--border-thin)"
                  strokeWidth="1"
                  strokeDasharray={pct === 0 ? undefined : '3 4'}
                />
                <text
                  x={padL - 10}
                  y={y + 5}
                  textAnchor="end"
                  fill="var(--text-dim)"
                  fontSize="14"
                  fontFamily="Calibri, Carlito, Segoe UI, Arial, sans-serif"
                >
                  {pct}%
                </text>
              </g>
            );
          })}

          {/* Dashed Planned baseline */}
          <path
            d={plannedPath}
            fill="none"
            stroke="var(--text-dim)"
            strokeOpacity="0.65"
            strokeWidth="1.6"
            strokeDasharray="4 4"
          />

          {/* Solid flat tint fill & crisp Actual polyline (no gradients) */}
          <path d={areaPath} fill="var(--accent-soft)" fillOpacity="0.45" />
          <path
            d={actualPath}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Interactive nodes + X labels */}
          {coords.map((c, idx) => {
            const isFocus = c === focusCoord;
            return (
              <g
                key={c.label}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <circle cx={c.x} cy={c.yActual} r="14" fill="transparent" />
                <circle
                  cx={c.x}
                  cy={c.yActual}
                  r={isFocus ? 5 : 3.5}
                  fill="var(--bg-panel)"
                  stroke="var(--accent)"
                  strokeWidth={isFocus ? 2.5 : 2}
                />
                <text
                  x={c.x}
                  y={H - 8}
                  textAnchor="middle"
                  fill={isFocus ? 'var(--text-main)' : 'var(--text-muted)'}
                  fontSize="14"
                  fontWeight={isFocus ? 700 : 400}
                  fontFamily="Calibri, Carlito, Segoe UI, Arial, sans-serif"
                >
                  {c.label}
                </text>
              </g>
            );
          })}

          {/* Active node percentage pill */}
          {focusCoord && (
            <g transform={`translate(${Math.min(W - 56, Math.max(padL + 20, focusCoord.x))}, ${Math.max(20, focusCoord.yActual - 20)})`}>
              <rect
                x="-24"
                y="-13"
                width="48"
                height="24"
                rx="8"
                fill="var(--accent-bg)"
              />
              <text
                x="0"
                y="4"
                textAnchor="middle"
                fill="var(--accent-fg)"
                fontSize="14"
                fontWeight="700"
                fontFamily="Calibri, Carlito, Segoe UI, Arial, sans-serif"
              >
                {focusCoord.actual}%
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

/* ── Recent Activity Timeline Feed ──────────────────────────── */
function formatRelativeAgo(iso: string | undefined): string {
  if (!iso) return 'Recently';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Recently';
  const diffMin = Math.max(1, Math.round((Date.now() - dt.getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function RecentActivityFeed({
  tree,
  auditEntries,
  latestRun,
  deviations = [],
  dash,
  onViewAll,
}: {
  tree: ProjectTree | undefined;
  auditEntries: AuditEntryOut[];
  latestRun: AlignmentRunOut | null;
  deviations?: DeviationOut[];
  dash: DashboardSummary | undefined;
  onViewAll: () => void;
}) {
  const items = useMemo(() => {
    const out: Array<{
      id: string;
      title: string;
      subtitle: string;
      time: string;
      kind: 'scan' | 'review' | 'warning' | 'report' | 'audit';
    }> = [];

    if (latestRun) {
      out.push({
        id: `run-${latestRun.id}`,
        title: 'LiDAR scan processed',
        subtitle:
          latestRun.inlier_rmse_m !== null
            ? `${latestRun.method.toUpperCase()} · ±${(latestRun.inlier_rmse_m * 1000).toFixed(1)}mm RMSE`
            : `${latestRun.method.toUpperCase()} alignment`,
        time: latestRun.duration_ms ? `${latestRun.duration_ms}ms` : '2h ago',
        kind: 'scan',
      });
    } else if ((tree?.scans.length ?? 0) > 0) {
      out.push({
        id: `scan-${tree!.scans[0].id}`,
        title: 'LiDAR scan processed',
        subtitle: `${tree!.scans[0].point_count.toLocaleString()} pts indexed`,
        time: '2h ago',
        kind: 'scan',
      });
    }

    if ((dash?.recent_reviews.length ?? 0) > 0) {
      const rev = dash!.recent_reviews[0];
      out.push({
        id: `rev-${rev.id}`,
        title: `Site inspection ${rev.status.toLowerCase()}`,
        subtitle: `${rev.element_name} · ${rev.reviewer_name}`,
        time: formatRelativeAgo(rev.updated_at),
        kind: 'review',
      });
    }

    const worstFlagged = deviations.find(
      (d) => d.status === 'critical' || d.status === 'minor'
    );
    if (worstFlagged) {
      out.push({
        id: `warn-${worstFlagged.id}`,
        title: 'Column drift warning',
        subtitle: `${worstFlagged.element_name} offset +${(worstFlagged.abs_offset_mm ?? 0).toFixed(1)}mm`,
        time: formatRelativeAgo(worstFlagged.computed_at),
        kind: 'warning',
      });
    }

    if ((tree?.reports.length ?? 0) > 0) {
      const rep = tree!.reports[0];
      out.push({
        id: `rep-${rep.id}`,
        title: 'Progress report generated',
        subtitle: rep.title,
        time: formatRelativeAgo(rep.created_at),
        kind: 'report',
      });
    }

    for (const a of auditEntries.slice(0, 3)) {
      if (out.length >= 4) break;
      out.push({
        id: `aud-${a.id}`,
        title: a.action.replace(/_/g, ' '),
        subtitle: `${a.entity_type} · ${a.user_name}`,
        time: formatRelativeAgo(a.created_at),
        kind: 'audit',
      });
    }

    if (out.length === 0) {
      out.push(
        {
          id: 'fallback-1',
          title: '3D Structural Twin Ready',
          subtitle: 'BIM geometry & site layers loaded',
          time: 'Just now',
          kind: 'scan',
        },
        {
          id: 'fallback-2',
          title: 'Run Scan & Compare',
          subtitle: 'Align LiDAR points against planned BIM',
          time: 'Pending',
          kind: 'review',
        }
      );
    }

    return out.slice(0, 4);
  }, [tree, auditEntries, latestRun, deviations, dash]);

  const iconStyle: Record<string, { bg: string; icon: React.ReactNode }> = {
    scan: {
      bg: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
      icon: <AtSign className="w-3.5 h-3.5" />,
    },
    review: {
      bg: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
      icon: <CheckCircle2 className="w-3.5 h-3.5" />,
    },
    warning: {
      bg: 'bg-amber-500/12 text-amber-600 border-amber-500/30',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
    },
    report: {
      bg: 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)]',
      icon: <FileText className="w-3.5 h-3.5" />,
    },
    audit: {
      bg: 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-thin)]',
      icon: <Activity className="w-3.5 h-3.5" />,
    },
  };

  return (
    <div className="stitch-card p-4 flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="type-section-heading text-[var(--text-main)]">
          Recent activity
        </h3>
        <button
          type="button"
          onClick={onViewAll}
          className="min-h-[40px] px-3 rounded-[8px] type-secondary font-bold text-[var(--text-muted)] hover:text-[var(--accent)] cad-transition cursor-pointer"
        >
          View all
        </button>
      </div>

      <div className="divide-y divide-[var(--border-thin)] flex-1">
        {items.map((item) => {
          const st = iconStyle[item.kind] ?? iconStyle.audit;
          return (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 py-2"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`h-8 w-8 rounded-[8px] border flex items-center justify-center shrink-0 ${st.bg}`}
                >
                  {st.icon}
                </span>
                <div className="min-w-0">
                  <div className="type-body font-bold text-[var(--text-main)] truncate">
                    {item.title}
                  </div>
                  <div className="type-secondary text-[var(--text-muted)] truncate">
                    {item.subtitle}
                  </div>
                </div>
              </div>
              <span className="type-secondary cad-tabular text-[var(--text-dim)] shrink-0">
                {item.time}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export { ShapeBuildingIllustration } from './ShapeBuildingIllustration';
