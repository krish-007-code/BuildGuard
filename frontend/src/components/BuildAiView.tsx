import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Hammer, Layers, Play, Pause, Save, UploadCloud } from 'lucide-react';
import { api } from '../api/client';
import type { BuildFloorSpec, Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import {
  buildDraftToFloorsPayload,
  generateBuildPreviewElements,
  type BuildingShapeType,
} from '../viewer/buildDraftUtils';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { MaterialCostPanel } from './MaterialCostPanel';

const GRID_AXES = [-0.8, -0.4, 0, 0.4, 0.8];
const MEMBER_TYPES = [
  'Columns',
  'Beams',
  'Shear Walls',
  'Doors',
  'Windows',
  'Stairs',
  'MEP Sleeves',
  'Rebar',
];

interface BuildAiViewProps {
  project: Project;
}

export function BuildAiView({ project }: BuildAiViewProps) {
  const qc = useQueryClient();
  const {
    user,
    openViewport,
    notify,
    buildDraft,
    buildDraftDirty,
    setBuildDraft,
    setBuildDraftDirty,
  } = useWorkstationStore();
  const canEdit = user?.role === 'admin' || user?.role === 'engineer';

  const designName = buildDraftDirty ? buildDraft.name : `${project.name} Parametric Scheme`;
  const shape = buildDraftDirty
    ? buildDraft.shape
    : ((project.footprint_shape || 'rectangle') as BuildingShapeType);
  const foundation = buildDraftDirty
    ? buildDraft.foundation
    : ((project.foundation_type || 'raft') as 'raft' | 'piles' | 'footings');
  const [system, setSystem] = useState(project.structural_system || 'rcc');
  const [showCostPanel, setShowCostPanel] = useState(false);
  const plotWidth = buildDraftDirty ? buildDraft.width : project.plot_width || 12;
  const plotDepth = buildDraftDirty ? buildDraft.depth : project.plot_depth || 10.5;
  const [extraMembersByFloor, setExtraMembersByFloor] = useState<
    Record<number, BuildFloorSpec['elements']>
  >({});

  const floors: BuildFloorSpec[] = buildDraft.floors.map((fl, idx) => ({
    id: `f-${fl.floorNumber}`,
    floorNumber: fl.floorNumber,
    label: fl.label,
    height: buildDraft.floorHeight,
    scale: shape === 'y-wing' ? Number(Math.max(0.55, 1.0 - idx * 0.055).toFixed(2)) : 1.0,
    stage: fl.slab ? 'cured' : 'shuttering',
    elements: [
      ...(buildDraftToFloorsPayload({ ...buildDraft, shape, width: plotWidth, depth: plotDepth })[
        idx
      ]?.elements ?? []),
      ...(extraMembersByFloor[fl.floorNumber] ?? []),
    ],
  }));

  const [activeFloorIdx, setActiveFloorIdx] = useState(0);
  const [toolType, setToolType] = useState('Columns');
  const [seqPct, setSeqPct] = useState(100);
  const [playing, setPlaying] = useState(false);

  const designsQuery = useQuery({
    queryKey: ['build-designs', project.id],
    queryFn: () => api.listBuildDesigns(project.id),
  });

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveBuildDesign({
        project_id: project.id,
        name: designName,
        footprint_shape: shape,
        foundation_type: foundation,
        structural_system: system,
        plot_width: plotWidth,
        plot_depth: plotDepth,
        floors_json: floors,
      }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['build-designs', project.id] });
      notify(`Saved Build AI design "${d.name}" (${d.rough_concrete_m3} m³ rough estimate).`);
    },
  });

  const promoteMut = useMutation({
    mutationFn: (designId: string) => api.promoteBuildDesign(designId),
    onSuccess: (res) => {
      setBuildDraftDirty(false);
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', project.id] });
      qc.invalidateQueries({ queryKey: ['project-scans', project.id] });
      qc.invalidateQueries({ queryKey: ['alignment-runs', project.id] });
      qc.invalidateQueries({ queryKey: ['deviations', project.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project.id] });
      openViewport('3d-view');
      notify(
        `Exported Build AI to IFC (${res.level_count} levels, ${res.element_count} elements).`
      );
    },
  });

  const activeFloor = floors[activeFloorIdx] ?? floors[0] ?? null;

  // Rough Material Estimates (explicitly labelled "Rough estimate")
  const totalHeight = floors.reduce((s, f) => s + f.height, 0);
  const gfa = floors.reduce((s, f) => s + plotWidth * plotDepth * f.scale * f.scale, 0);
  const totalElements = floors.reduce((s, f) => s + f.elements.length + 1, 0);
  const roughConcrete = Number((gfa * 0.28 + totalElements * 1.4).toFixed(1));
  const roughSteel = Number((roughConcrete * 0.115).toFixed(1));
  const draftPreviewElements = useMemo(
    () => generateBuildPreviewElements(buildDraft, project.id),
    [buildDraft, project.id]
  );
  const costEst = useMemo(
    () =>
      computeBuildingMaterialCost(draftPreviewElements, project, [], {
        currency: 'INR',
        cementGrade: buildDraft.cementGrade,
        ironGrade: buildDraft.ironGrade,
        foundation,
        shape,
      }),
    [draftPreviewElements, project, buildDraft.cementGrade, buildDraft.ironGrade, foundation, shape]
  );

  function pourFloor() {
    const num = buildDraft.floors.length + 1;
    setBuildDraft({
      floors: [
        ...buildDraft.floors,
        {
          floorNumber: num,
          label: `Floor ${num}`,
          height: buildDraft.floorHeight,
          pillars: true,
          rebar: true,
          slab: true,
          beams: true,
          stairs: true,
          facade: true,
          furniture: true,
        },
      ],
    });
    setActiveFloorIdx(buildDraft.floors.length);
  }

  function placeMember(gx: number, gz: number) {
    if (!activeFloor) return;
    const flNum = activeFloor.floorNumber;
    const existing = extraMembersByFloor[flNum] ?? [];
    setExtraMembersByFloor({
      ...extraMembersByFloor,
      [flNum]: [
        ...existing,
        {
          id: `el-${flNum}-${existing.length}-${gx}-${gz}`,
          name: `L${flNum} ${toolType} (${gx},${gz})`,
          type: toolType,
          x: gx,
          z: gz,
        },
      ],
    });
    setBuildDraftDirty(true);
  }

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    setPlaying(true);
    setSeqPct(0);
    let cur = 0;
    const timer = window.setInterval(() => {
      cur += 20;
      setSeqPct(Math.min(100, cur));
      if (cur >= 100) {
        window.clearInterval(timer);
        setPlaying(false);
      }
    }, 280);
  }

  const visibleFloors = Math.max(1, Math.ceil((seqPct / 100) * floors.length));

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full bg-[var(--bg-app)]">
      <div className="stitch-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="type-section-heading flex items-center gap-2">
            <Hammer className="w-5 h-5 text-[var(--accent)]" />
            Build AI — Floor-by-floor designer
          </h2>
          <p className="type-secondary text-[var(--text-muted)] mt-1">
            Design foundation, footprint, and floor bays, save to database, and export as real IFC
            BIM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={designName}
            onChange={(e) => setBuildDraft({ name: e.target.value })}
            className="min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary w-52"
          />
          {canEdit && (
            <>
              <button
                type="button"
                onClick={pourFloor}
                className="min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                + Pour floor
              </button>
              <button
                type="button"
                disabled={saveMut.isPending}
                onClick={() => saveMut.mutate()}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Save design</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Estimates Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-stretch">
        <EstCard label="Floors / Height" value={`${floors.length}F · ${totalHeight.toFixed(1)}m`} />
        <EstCard label="Gross floor area" value={`${Math.round(gfa)} m²`} sub="Rough estimate" />
        <EstCard label="Concrete est." value={`${roughConcrete} m³`} sub="Rough estimate" />
        <EstCard label="Rebar / Steel" value={`${roughSteel} t`} sub="Rough estimate" />
        <EstCard label="Sequence visible" value={`${visibleFloors} / ${floors.length}F`} />
        <button
          type="button"
          onClick={() => setShowCostPanel((v) => !v)}
          className={`min-h-[40px] text-left rounded-[12px] p-3 border cad-transition cursor-pointer h-full flex flex-col justify-between ${
            showCostPanel
              ? 'bg-[var(--amber-soft)] border-[var(--amber-border)]'
              : 'bg-[var(--bg-panel)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="type-secondary text-[var(--amber-accent)] font-bold flex items-center gap-1">
            <Calculator className="w-4 h-4" /> Cost prediction
          </div>
          <div className="type-section-heading text-[var(--amber-accent)] mt-1">
            {costEst.totalCostCompact}
          </div>
          <div className="type-secondary text-[var(--text-muted)]">Click for breakdown</div>
        </button>
      </div>

      {showCostPanel && (
        <MaterialCostPanel
          project={project}
          levels={[]}
          elements={draftPreviewElements}
          buildingTitle={designName}
          estimatorOverrides={{
            cementGrade: buildDraft.cementGrade,
            ironGrade: buildDraft.ironGrade,
            foundation,
            shape,
          }}
          compact
          onClose={() => setShowCostPanel(false)}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Site & Bay Grid */}
        <div className="lg:col-span-5 stitch-card p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">Shape</label>
              <select
                value={shape}
                onChange={(e) => setBuildDraft({ shape: e.target.value as BuildingShapeType })}
                className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              >
                <option value="rectangle">Rectangular</option>
                <option value="l-shape">L-Shape</option>
                <option value="u-shape">U-Shape</option>
                <option value="t-shape">T-Shape</option>
                <option value="h-shape">H-Shape</option>
                <option value="hexagon">Hexagonal</option>
                <option value="y-wing">Y-Wing</option>
                <option value="cylinder">Cylindrical</option>
              </select>
            </div>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">
                Foundation
              </label>
              <select
                value={foundation}
                onChange={(e) =>
                  setBuildDraft({ foundation: e.target.value as 'raft' | 'piles' | 'footings' })
                }
                className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              >
                <option value="raft">Raft / Mat</option>
                <option value="piles">Deep piles</option>
                <option value="footings">Footings</option>
              </select>
            </div>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">Frame</label>
              <select
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              >
                <option value="rcc">RCC</option>
                <option value="steel">Steel</option>
                <option value="composite">Composite</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">
                Width:{' '}
                <span className="cad-tabular font-bold text-[var(--text-main)]">{plotWidth} m</span>
              </label>
              <input
                type="range"
                min={6}
                max={24}
                step={0.5}
                value={plotWidth}
                onChange={(e) => setBuildDraft({ width: Number(e.target.value) })}
                className="w-full cad-slider"
              />
            </div>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">
                Depth:{' '}
                <span className="cad-tabular font-bold text-[var(--text-main)]">{plotDepth} m</span>
              </label>
              <input
                type="range"
                min={6}
                max={24}
                step={0.5}
                value={plotDepth}
                onChange={(e) => setBuildDraft({ depth: Number(e.target.value) })}
                className="w-full cad-slider"
              />
            </div>
          </div>

          <div>
            <div className="type-secondary text-[var(--text-muted)] mb-2">
              Member type to place on active level
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MEMBER_TYPES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setToolType(m)}
                  className={`min-h-[40px] px-2 py-1 rounded-[8px] border type-secondary truncate cad-transition cursor-pointer ${
                    toolType === m
                      ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)] font-bold'
                      : 'bg-[var(--bg-app)] border-[var(--border-thin)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="type-secondary text-[var(--text-muted)] mb-2">
              5×5 structural bay grid ({activeFloor?.label})
            </div>
            <div className="grid grid-cols-5 gap-2 p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px]">
              {GRID_AXES.map((gz) =>
                GRID_AXES.map((gx) => {
                  const occ = activeFloor?.elements.find(
                    (el) => Math.abs(el.x - gx) < 0.15 && Math.abs(el.z - gz) < 0.15
                  );
                  return (
                    <button
                      key={`${gx}-${gz}`}
                      type="button"
                      onClick={() => placeMember(gx, gz)}
                      className={`min-h-[40px] rounded-[8px] border type-secondary cad-transition cursor-pointer ${
                        occ
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] font-bold text-[var(--accent)]'
                          : 'border-[var(--border-thin)] text-[var(--text-muted)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {occ ? occ.type.slice(0, 3) : '+'}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Right: Floor Stack + Sequence + Saved Designs */}
        <div className="lg:col-span-7 space-y-4">
          <div className="stitch-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="type-section-heading flex items-center gap-2">
                <Layers className="w-5 h-5 text-[var(--accent)]" />
                Floor stack and sequence
              </span>
              <button
                type="button"
                onClick={togglePlayback}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{playing ? 'Pause' : 'Animate build'}</span>
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={10}
              value={seqPct}
              onChange={(e) => setSeqPct(Number(e.target.value))}
              className="w-full cad-slider"
            />

            <div className="max-h-48 overflow-y-auto space-y-2">
              {[...floors].reverse().map((fl, rIdx) => {
                const realIdx = floors.length - 1 - rIdx;
                return (
                  <button
                    key={fl.id}
                    type="button"
                    onClick={() => setActiveFloorIdx(realIdx)}
                    className={`w-full min-h-[44px] text-left px-3 py-2 rounded-[8px] border flex items-center justify-between cad-transition cursor-pointer type-body ${
                      realIdx === activeFloorIdx
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-bold'
                        : 'border-[var(--border-thin)] bg-[var(--bg-app)]'
                    }`}
                  >
                    <span>{fl.label}</span>
                    <span className="cad-tabular type-secondary text-[var(--text-muted)]">
                      H {fl.height}m · {fl.elements.length} members
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="stitch-card p-4 space-y-3">
            <div className="type-section-heading border-b border-[var(--border-thin)] pb-2">
              Saved Build AI designs ({designsQuery.data?.length ?? 0})
            </div>
            {(designsQuery.data ?? []).length === 0 ? (
              <div className="type-secondary text-[var(--text-muted)]">
                Click Save design above to store in the database, then promote to IFC to inspect in
                3D.
              </div>
            ) : (
              <div className="space-y-2">
                {designsQuery.data?.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="type-body font-bold">{d.name}</div>
                      <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                        {d.floors_json.length}F · {d.rough_concrete_m3} m³ / {d.rough_steel_tons} t
                        ({d.estimate_label})
                      </div>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={promoteMut.isPending}
                        onClick={() => promoteMut.mutate(d.id)}
                        className="min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-secondary rounded-[8px] flex items-center gap-2 cad-transition cursor-pointer"
                      >
                        <UploadCloud className="w-4 h-4" />
                        <span>Use as planned BIM (.IFC)</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function EstCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stitch-card p-3 flex flex-col justify-between h-full">
      <div className="type-secondary text-[var(--text-muted)]">{label}</div>
      <div className="type-section-heading cad-tabular mt-1 text-[var(--text-main)]">{value}</div>
      {sub && <div className="type-secondary text-[var(--amber-accent)] mt-1">{sub}</div>}
    </div>
  );
}
