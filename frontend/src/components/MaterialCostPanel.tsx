import { memo, useMemo, useState } from 'react';
import { Calculator, Download, FileText, IndianRupee, DollarSign, Layers, X } from 'lucide-react';
import type { ElementItem, LevelItem, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { downloadBlobFile, generateAndDownloadProjectPdf } from '../utils/downloadFile';
import { captureSharedViewportSnapshot } from '../viewer/SharedCanvasHost';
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

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const MaterialCostPanel = memo(function MaterialCostPanel({
  project,
  levels,
  elements,
  buildingTitle,
  estimatorOverrides,
  compact = false,
  onClose,
}: MaterialCostPanelProps) {
  const notify = useWorkstationStore((s) => s.notify);
  const [currency, setCurrency] = useState<CostCurrency>('INR');
  const [finishTier, setFinishTier] = useState<FinishTier>('commercial');
  const [costPdfPending, setCostPdfPending] = useState(false);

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
    const header = [
      'Item',
      'Specification',
      'Quantity',
      'Unit Rate',
      `Predicted Cost (${analysis.currency})`,
      'Share (%)',
    ];
    const rows = analysis.lineItems.map((it) => [
      csvCell(it.name),
      csvCell(it.spec),
      csvCell(it.quantityDisplay),
      csvCell(it.unitRateDisplay),
      Math.round(it.costNumeric).toString(),
      it.sharePct.toString(),
    ]);
    rows.push([
      csvCell('TOTAL ESTIMATED CONSTRUCTION COST'),
      csvCell(`${displayName} · ${analysis.gfaM2} m2 GFA · ${analysis.finishTier.toUpperCase()}`),
      csvCell(`${analysis.floorCount} Floors`),
      csvCell(analysis.costPerSqmFormatted),
      Math.round(analysis.totalCostNumeric).toString(),
      '100',
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlobFile(
      blob,
      `${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_material_cost_boq.csv`
    );
  }

  async function handleExportCostPdf() {
    if (!project?.id || costPdfPending) return;
    setCostPdfPending(true);
    try {
      const snap = captureSharedViewportSnapshot();
      await generateAndDownloadProjectPdf({
        projectId: project.id,
        title: `${displayName} — Conceptual Cost BOQ (${currency})`,
        elementCount: elements.length || project.element_count,
        snapshotsB64: snap ? [snap] : [],
      });
      notify(`Downloaded Cost BOQ PDF for ${displayName}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to export Cost PDF.');
    } finally {
      setCostPdfPending(false);
    }
  }

  return (
    <div className="stitch-card overflow-hidden flex flex-col">
      {/* Header Bar */}
      <div className="p-4 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Calculator className="w-5 h-5 text-[var(--amber-accent)] shrink-0" />
            <h3 className="type-section-heading text-[var(--text-main)]">
              Material Analysis &amp; Construction Cost Prediction — {displayName}
            </h3>
            <span className="px-3 py-1 type-secondary font-bold bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-border)] rounded-[8px] shrink-0">
              Cost estimate
            </span>
          </div>
          <p className="type-secondary cad-tabular text-[var(--text-muted)] mt-1">
            {analysis.shape.charAt(0).toUpperCase() + analysis.shape.slice(1)} ·{' '}
            {analysis.cementGrade} concrete · {analysis.ironGrade} steel · {analysis.foundation}{' '}
            foundation · {analysis.gfaM2.toLocaleString()} m² GFA ({analysis.floorCount} floors)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Finish Tier Selector */}
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-1 type-secondary">
            {(['standard', 'commercial', 'premium'] as FinishTier[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFinishTier(t)}
                className={`min-h-[40px] px-3 py-1 rounded-[8px] capitalize cad-transition cursor-pointer ${
                  finishTier === t
                    ? 'bg-[var(--bg-panel)] text-[var(--text-main)] border border-[var(--border-strong)] font-bold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-main)] border border-transparent'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Currency Switcher */}
          <div className="flex items-center bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] p-1 type-secondary">
            <button
              type="button"
              onClick={() => setCurrency('INR')}
              className={`min-h-[40px] px-3 py-1 rounded-[8px] flex items-center gap-1 cad-transition cursor-pointer ${
                currency === 'INR'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              <IndianRupee className="w-4 h-4" /> INR
            </button>
            <button
              type="button"
              onClick={() => setCurrency('USD')}
              className={`min-h-[40px] px-3 py-1 rounded-[8px] flex items-center gap-1 cad-transition cursor-pointer ${
                currency === 'USD'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-bold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              <DollarSign className="w-4 h-4" /> USD
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer"
          >
            <Download className="w-4 h-4 text-[var(--accent)]" />
            Export BOQ CSV
          </button>

          {project?.id && (
            <button
              type="button"
              disabled={costPdfPending}
              onClick={() => void handleExportCostPdf()}
              className="min-h-[40px] px-3 py-2 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] type-secondary font-bold flex items-center gap-2 cad-transition cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              {costPdfPending ? 'Generating Cost PDF...' : 'Export Cost PDF'}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Material Cost Analysis"
              className="min-h-[40px] min-w-[40px] rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center justify-center cad-transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Top 4 Prediction KPIs (equal heights, left aligned) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
          <div className="p-4 bg-[var(--bg-app)] border border-[var(--amber-border)] rounded-[12px] flex flex-col justify-between gap-1 h-full">
            <div className="type-secondary text-[var(--amber-accent)] font-bold">
              Predicted total cost
            </div>
            <div className="type-card-number cad-tabular text-[var(--amber-accent)]">
              {analysis.totalCostCompact}
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)]">
              {analysis.totalCostFormatted} · {analysis.costPerSqmFormatted}
            </div>
          </div>

          <div className="p-4 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] flex flex-col justify-between gap-1 h-full">
            <div className="type-secondary text-[var(--text-muted)]">
              Cement mix ({analysis.cementGrade})
            </div>
            <div className="type-card-number cad-tabular text-[var(--text-main)]">
              {analysis.cementBags.toLocaleString()} bags
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)]">
              {analysis.concreteM3} m³ · {analysis.sandTonnes}t sand · {analysis.aggregateTonnes}t
              agg
            </div>
          </div>

          <div className="p-4 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] flex flex-col justify-between gap-1 h-full">
            <div className="type-secondary text-[var(--text-muted)]">
              Steel and rebar ({analysis.ironGrade})
            </div>
            <div className="type-card-number cad-tabular text-[var(--text-main)]">
              {analysis.steelTonnes.toFixed(1)} tonnes
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)]">
              {Math.round(analysis.steelTonnes * 1000).toLocaleString()} kg across structure
            </div>
          </div>

          <div className="p-4 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] flex flex-col justify-between gap-1 h-full">
            <div className="type-secondary text-[var(--text-muted)]">Glazing and finishes</div>
            <div className="type-card-number cad-tabular text-[var(--text-main)]">
              {analysis.glassAreaM2.toLocaleString()} m² glass
            </div>
            <div className="type-secondary cad-tabular text-[var(--text-muted)]">
              {analysis.paintLitres} L paint · {analysis.stairFlights} stairs ·{' '}
              {analysis.furnitureSets} sets
            </div>
          </div>
        </div>

        {/* Itemized Bill of Quantities Table */}
        <div className="bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] overflow-hidden">
          <div className="p-3 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2">
            <span className="type-section-heading text-[var(--text-main)] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[var(--accent)]" />
              Material quantity and cost breakdown ({analysis.lineItems.length} categories)
            </span>
            <span className="type-secondary text-[var(--text-muted)]">
              Derived from {elements.length} BIM elements ·{' '}
              {finishTier.charAt(0).toUpperCase() + finishTier.slice(1)} tier
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse type-secondary">
              <thead>
                <tr className="border-b border-[var(--border-thin)] type-secondary font-bold text-[var(--text-muted)] bg-[var(--bg-surface)]">
                  <th className="py-3 px-3">Material / Cost item</th>
                  {!compact && <th className="py-3 px-3">Specification</th>}
                  <th className="py-3 px-3 text-right">Estimated qty</th>
                  <th className="py-3 px-3 text-right">Unit rate</th>
                  <th className="py-3 px-3 text-right">Predicted cost</th>
                  <th className="py-3 px-3 w-40">Cost share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-thin)]">
                {analysis.lineItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[var(--bg-panel)] cad-transition">
                    <td className="py-3 px-3">
                      <div className="font-bold text-[var(--text-main)] flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-[8px] shrink-0"
                          style={{ backgroundColor: item.accentColor }}
                        />
                        {item.name}
                      </div>
                      {compact && (
                        <div className="type-secondary text-[var(--text-muted)] pl-4">
                          {item.spec}
                        </div>
                      )}
                    </td>
                    {!compact && (
                      <td className="py-3 px-3 type-secondary text-[var(--text-muted)]">
                        {item.spec}
                      </td>
                    )}
                    <td className="py-3 px-3 text-right cad-tabular whitespace-nowrap text-[var(--text-main)]">
                      {item.quantityDisplay}
                    </td>
                    <td className="py-3 px-3 text-right cad-tabular whitespace-nowrap text-[var(--text-muted)]">
                      {item.unitRateDisplay}
                    </td>
                    <td className="py-3 px-3 text-right cad-tabular whitespace-nowrap font-bold text-[var(--text-main)]">
                      {item.costFormatted}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-[var(--bg-panel)] rounded-[8px] overflow-hidden">
                          <div
                            className="h-full rounded-[8px]"
                            style={{
                              width: `${Math.min(100, item.sharePct)}%`,
                              backgroundColor: item.accentColor,
                            }}
                          />
                        </div>
                        <span className="w-12 text-right cad-tabular type-secondary text-[var(--text-muted)]">
                          {item.sharePct.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--border-strong)] bg-[var(--bg-chrome)] font-bold">
                  <td colSpan={compact ? 3 : 4} className="py-3 px-3 type-body">
                    Conceptual estimate (screening only), approx +/-30% (
                    {finishTier.charAt(0).toUpperCase() + finishTier.slice(1)} tier ·{' '}
                    {analysis.currency})
                  </td>
                  <td className="py-3 px-3 text-right cad-tabular type-body font-bold text-[var(--amber-accent)]">
                    {analysis.totalCostFormatted}
                  </td>
                  <td className="py-3 px-3 text-right cad-tabular type-secondary text-[var(--text-muted)]">
                    ±30%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <p className="type-secondary text-[var(--text-muted)]">
          Conceptual estimate (screening only), approx +/-30% derived from BIM geometry,
          concrete/steel grades, foundation type, glazing area, stairs, finishes, and furniture
          count. Not a substitute for a licensed structural/civil engineer&apos;s survey.
        </p>
      </div>
    </div>
  );
});
