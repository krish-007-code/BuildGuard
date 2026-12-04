import { useMemo, useState } from 'react';
import { Calculator, Download, IndianRupee, DollarSign, Layers, X } from 'lucide-react';
import type { ElementItem, LevelItem, Project } from '../api/types';
import {
  computeBuildingMaterialCost,
  type CostCurrency,
  type FinishTier,
  type MaterialEstimatorOptions,
} from '../viewer/materialCostEstimator';

interface MaterialCostPanelProps {
  project: Project | null;
  levels: LevelItem[];
  elements: ElementItem[];
  buildingTitle?: string;
  estimatorOverrides?: Omit<MaterialEstimatorOptions, 'currency' | 'finishTier'>;
  compact?: boolean;
  onClose?: () => void;
}

export function MaterialCostPanel({
  project,
  levels,
  elements,
  buildingTitle,
  estimatorOverrides,
  compact = false,
  onClose,
}: MaterialCostPanelProps) {
  const [currency, setCurrency] = useState<CostCurrency>('INR');
  const [finishTier, setFinishTier] = useState<FinishTier>('commercial');

  const analysis = useMemo(
    () =>
      computeBuildingMaterialCost(elements, project, levels, {
        ...estimatorOverrides,
        currency,
        finishTier,
      }),
    [elements, project, levels, estimatorOverrides, currency, finishTier]
  );

  const displayName = buildingTitle || analysis.buildingName;

  function handleExportCsv() {
    const header = ['Item', 'Specification', 'Quantity', 'Unit Rate', `Predicted Cost (${analysis.currency})`, 'Share (%)'];
    const rows = analysis.lineItems.map((it) => [
      `"${it.name.replace(/"/g, '""')}"`,
      `"${it.spec.replace(/"/g, '""')}"`,
      `"${it.quantityDisplay}"`,
      `"${it.unitRateDisplay}"`,
      Math.round(it.costNumeric).toString(),
      it.sharePct.toString(),
    ]);
    rows.push([
      '"TOTAL ESTIMATED CONSTRUCTION COST"',
      `"${displayName} · ${analysis.gfaM2} m2 GFA · ${analysis.finishTier.toUpperCase()}"`,
      `"${analysis.floorCount} Floors"`,
      `"${analysis.costPerSqmFormatted}"`,
      Math.round(analysis.totalCostNumeric).toString(),
      '100',
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_material_cost_boq.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[6px] overflow-hidden flex flex-col">
      {/* Header Bar */}
      <div className="px-4 py-3 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[var(--amber-accent)] shrink-0" />
            <h3 className="text-[13px] font-semibold tracking-tight truncate">
              Material Analysis &amp; Construction Cost Prediction — {displayName}
            </h3>
            <span className="px-1.5 py-0.5 text-[9px] font-mono tracking-[0.05em] uppercase bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/35 rounded-[3px] shrink-0">
              BOQ ESTIMATE
            </span>
          </div>
          <p className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-0.5">
            {analysis.shape.toUpperCase()} · {analysis.cementGrade} Concrete · {analysis.ironGrade} Steel ·{' '}
            {analysis.foundation.toUpperCase()} Foundation · {analysis.gfaM2.toLocaleString()} m² GFA ({analysis.floorCount}F)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Finish Tier Selector */}
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] p-0.5 text-[10px] font-medium">
            {(['standard', 'commercial', 'premium'] as FinishTier[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFinishTier(t)}
                className={`px-2 py-1 rounded-[3px] capitalize cad-transition cursor-pointer ${
                  finishTier === t
                    ? 'bg-[var(--bg-surface)] text-[var(--text-main)] border border-[var(--border-strong)] font-semibold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] border border-transparent'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Currency Switcher */}
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] p-0.5 text-[10px] font-mono">
            <button
              type="button"
              onClick={() => setCurrency('INR')}
              className={`px-2 py-1 rounded-[3px] flex items-center gap-0.5 cad-transition cursor-pointer ${
                currency === 'INR'
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/45 font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)] border border-transparent'
              }`}
            >
              <IndianRupee className="w-2.5 h-2.5" /> INR
            </button>
            <button
              type="button"
              onClick={() => setCurrency('USD')}
              className={`px-2 py-1 rounded-[3px] flex items-center gap-0.5 cad-transition cursor-pointer ${
                currency === 'USD'
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/45 font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)] border border-transparent'
              }`}
            >
              <DollarSign className="w-2.5 h-2.5" /> USD
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="h-7 px-2.5 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] font-medium flex items-center gap-1 cad-transition cursor-pointer"
          >
            <Download className="w-3 h-3 text-[var(--accent)]" />
            Export BOQ CSV
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Material Cost Analysis"
              className="h-7 w-7 rounded-[4px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center justify-center cad-transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Top 4 Executive Prediction KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3 bg-[var(--bg-app)] border border-[var(--amber-accent)]/45 rounded-[4px]">
            <div className="cad-label text-[var(--amber-accent)]">Predicted Total Cost</div>
            <div className="text-xl font-mono font-semibold cad-tabular text-[var(--amber-accent)] mt-0.5">
              {analysis.totalCostCompact}
            </div>
            <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-0.5">
              {analysis.totalCostFormatted} · {analysis.costPerSqmFormatted} ({analysis.costPerSqftFormatted})
            </div>
          </div>

          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Cement &amp; Concrete Mix ({analysis.cementGrade})</div>
            <div className="text-lg font-mono font-semibold cad-tabular text-[var(--cool-metric)] mt-0.5">
              {analysis.cementBags.toLocaleString()} bags
            </div>
            <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-0.5">
              {analysis.concreteM3} m³ RCC · {analysis.sandTonnes}t sand · {analysis.aggregateTonnes}t agg
            </div>
          </div>

          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Structural Steel &amp; Rebar ({analysis.ironGrade})</div>
            <div className="text-lg font-mono font-semibold cad-tabular text-[var(--text-main)] mt-0.5">
              {analysis.steelTonnes.toFixed(1)} tonnes
            </div>
            <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-0.5">
              {Math.round(analysis.steelTonnes * 1000).toLocaleString()} kg across columns, slabs &amp; beams
            </div>
          </div>

          <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px]">
            <div className="cad-label">Glazing, Coating &amp; Fitout</div>
            <div className="text-lg font-mono font-semibold cad-tabular text-[var(--text-main)] mt-0.5">
              {analysis.glassAreaM2.toLocaleString()} m² Glass
            </div>
            <div className="text-[11px] font-mono cad-tabular text-[var(--text-muted)] mt-0.5">
              {analysis.paintLitres} L paint · {analysis.stairFlights} stairs · {analysis.furnitureSets} furniture sets
            </div>
          </div>
        </div>

        {/* Itemized Bill of Quantities & Cost Breakdown Table */}
        <div className="bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] overflow-hidden">
          <div className="px-3 py-2 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex items-center justify-between text-xs">
            <span className="cad-section-title flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
              Material Quantity &amp; Cost Breakdown ({analysis.lineItems.length} Categories)
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              Derived from {elements.length} BIM elements · {finishTier.toUpperCase()} spec
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-thin)] text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)] bg-[var(--bg-panel)]/50">
                  <th className="py-2 px-3">Material / Cost Head</th>
                  {!compact && <th className="py-2 px-3">Specification</th>}
                  <th className="py-2 px-3 text-right">Estimated Qty</th>
                  <th className="py-2 px-3 text-right">Unit Rate</th>
                  <th className="py-2 px-3 text-right">Predicted Cost</th>
                  <th className="py-2 px-3 w-36">Cost Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-thin)]">
                {analysis.lineItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[var(--bg-panel)]/60 cad-transition">
                    <td className="py-2 px-3">
                      <div className="font-medium text-[var(--text-main)] flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: item.accentColor }}
                        />
                        {item.name}
                      </div>
                      {compact && (
                        <div className="text-[10px] text-[var(--text-muted)] pl-3.5">
                          {item.spec}
                        </div>
                      )}
                    </td>
                    {!compact && (
                      <td className="py-2 px-3 text-[11px] text-[var(--text-muted)]">{item.spec}</td>
                    )}
                    <td className="py-2 px-3 text-right font-mono cad-tabular whitespace-nowrap text-[var(--text-main)]">
                      {item.quantityDisplay}
                    </td>
                    <td className="py-2 px-3 text-right font-mono cad-tabular whitespace-nowrap text-[var(--text-muted)]">
                      {item.unitRateDisplay}
                    </td>
                    <td className="py-2 px-3 text-right font-mono cad-tabular whitespace-nowrap font-semibold text-[var(--text-main)]">
                      {item.costFormatted}
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-[var(--bg-panel)] rounded-[2px] overflow-hidden">
                          <div
                            className="h-full rounded-[2px]"
                            style={{
                              width: `${Math.min(100, item.sharePct)}%`,
                              backgroundColor: item.accentColor,
                            }}
                          />
                        </div>
                        <span className="w-9 text-right font-mono cad-tabular text-[10px] text-[var(--text-muted)]">
                          {item.sharePct.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--border-strong)] bg-[var(--bg-chrome)] font-semibold">
                  <td colSpan={compact ? 3 : 4} className="py-2.5 px-3 text-xs">
                    Total Predicted Construction Cost ({finishTier.toUpperCase()} Spec · {analysis.currency})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono cad-tabular text-sm text-[var(--amber-accent)]">
                    {analysis.totalCostFormatted}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono cad-tabular text-[10px] text-[var(--text-muted)]">
                    100.0%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <p className="text-[11px] text-[var(--text-muted)]">
          Indicative parametric BOQ &amp; cost prediction derived from BIM geometry, selected concrete/steel grades, foundation type, glazing area, interior steps, finishes, and furniture count. Verify final tender amounts with local vendor quotes and structural drawings.
        </p>
      </div>
    </div>
  );
}
