import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { ElementItem, LevelItem } from '../api/types';
import { analyzeModelHealth } from '../utils/modelHealthCheck';

interface ModelHealthPanelProps {
  elements: ElementItem[];
  levels: LevelItem[];
  compact?: boolean;
}

export const ModelHealthPanel = memo(function ModelHealthPanel({
  elements,
  levels,
  compact = false,
}: ModelHealthPanelProps) {
  const report = useMemo(() => analyzeModelHealth(elements, levels), [elements, levels]);
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-label="Model health check"
      className={`rounded-[10px] border px-3 py-2 type-secondary ${
        report.healthy
          ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-700/30 text-emerald-900 dark:text-emerald-200'
          : 'bg-[var(--amber-soft)] border-[var(--amber-border)] text-[var(--text-main)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold">
          {report.healthy ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle
              className="w-4 h-4 text-[var(--amber-accent)] shrink-0"
              aria-hidden="true"
            />
          )}
          <span>
            Model health:{' '}
            {report.healthy
              ? 'Pass (0 structural warnings)'
              : `${report.warnings.length} structural warning${report.warnings.length === 1 ? '' : 's'}`}
          </span>
        </div>
        {!report.healthy && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="min-h-[30px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-panel)] border border-[var(--border-thin)] font-bold flex items-center gap-1 cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            <span>{expanded ? 'Hide warnings' : 'Inspect warnings'}</span>
          </button>
        )}
      </div>

      {!report.healthy && (expanded || !compact) && (
        <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto border-t border-[var(--border-thin)] pt-2">
          {report.warnings.map((w, idx) => (
            <li
              key={`${w.code}-${w.elementId ?? idx}`}
              className="flex items-start gap-2 text-xs text-[var(--text-main)]"
            >
              <span
                className={`px-1.5 py-0.5 rounded font-bold shrink-0 ${
                  w.severity === 'critical'
                    ? 'bg-rose-800 text-white'
                    : 'bg-amber-900 text-amber-50'
                }`}
              >
                {w.code}
              </span>
              <span>{w.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
