import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectCreateInput, ToleranceSettings } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';

interface ModalsProps {
  onCreateProject: (input: ProjectCreateInput) => Promise<void>;
  settings: ToleranceSettings | undefined;
  onUpdateSettings: (payload: Partial<ToleranceSettings>) => Promise<void>;
  onUploadIfc: (file: File) => Promise<void>;
  onUploadScan: (file: File) => Promise<void>;
  onRunManualAlign: (bimPts: number[][], scanPts: number[][], refineIcp: boolean) => Promise<void>;
}

export function Modals({
  onCreateProject,
  settings,
  onUpdateSettings,
  onUploadIfc,
  onUploadScan,
  onRunManualAlign,
}: ModalsProps) {
  const {
    createModalMode,
    setCreateModalMode,
    settingsModalOpen,
    setSettingsModalOpen,
    ifcUploadModalOpen,
    setIfcUploadModalOpen,
    scanUploadModalOpen,
    setScanUploadModalOpen,
    manualAlignModalOpen,
    setManualAlignModalOpen,
  } = useWorkstationStore();

  const [ifcFile, setIfcFile] = useState<File | null>(null);
  const [scanFile, setScanFile] = useState<File | null>(null);
  const [manualBimPts, setManualBimPts] = useState('[-5, 1.75, -4], [5, 1.75, -4], [0, 3.25, 4]');
  const [manualScanPts, setManualScanPts] = useState('[-4.9, 1.83, -3.9], [5.1, 1.83, -4.5], [0.59, 3.33, 3.77]');
  const [manualRefine, setManualRefine] = useState(true);

  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [client, setClient] = useState('');
  const [shape, setShape] = useState('rectangle');
  const [foundation, setFoundation] = useState('raft');
  const [system, setSystem] = useState('rcc');
  const [width, setWidth] = useState(14);
  const [depth, setDepth] = useState(12);
  const [floors, setFloors] = useState(3);
  const [saving, setSaving] = useState(false);

  const [matchMm, setMatchMm] = useState(settings?.match_threshold_mm ?? 5);
  const [minorMm, setMinorMm] = useState(settings?.minor_threshold_mm ?? 25);
  const [minCov, setMinCov] = useState(settings?.min_coverage_ratio ?? 0.25);
  const [maxNoise, setMaxNoise] = useState(settings?.max_noise_mm ?? 18);

  async function submitProject(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onCreateProject({
        name: name.trim(),
        location: location.trim(),
        client: client.trim() || 'Internal Engineering',
        category: createModalMode === 'scratch' ? 'Scratch Ground-Up Build' : 'Commercial High-Rise',
        type_tag: createModalMode === 'scratch' ? 'Scratch' : 'Superstructure',
        footprint_shape: shape,
        foundation_type: foundation,
        structural_system: system,
        plot_width: width,
        plot_depth: depth,
        initial_floors: floors,
      });
      setName('');
      setLocation('');
      setCreateModalMode(null);
    } finally {
      setSaving(false);
    }
  }

  async function submitSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateSettings({
        match_threshold_mm: matchMm,
        minor_threshold_mm: minorMm,
        min_coverage_ratio: minCov,
        max_noise_mm: maxNoise,
      });
      setSettingsModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function submitIfc(e: FormEvent) {
    e.preventDefault();
    if (!ifcFile) return;
    setSaving(true);
    try {
      await onUploadIfc(ifcFile);
      setIfcFile(null);
      setIfcUploadModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function submitScan(e: FormEvent) {
    e.preventDefault();
    if (!scanFile) return;
    setSaving(true);
    try {
      await onUploadScan(scanFile);
      setScanFile(null);
      setScanUploadModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function submitManualAlign(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const bimArr = JSON.parse(`[${manualBimPts}]`) as number[][];
      const scanArr = JSON.parse(`[${manualScanPts}]`) as number[][];
      await onRunManualAlign(bimArr, scanArr, manualRefine);
      setManualAlignModalOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {ifcUploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitIfc}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="font-bold text-sm">Import IFC BIM Model (.ifc)</h3>
              <button
                type="button"
                onClick={() => setIfcUploadModalOpen(false)}
                className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Parses building storeys, structural elements, and properties via IfcOpenShell and displays them in the shared 3D engine.
            </p>
            <input
              type="file"
              accept=".ifc"
              required
              onChange={(e) => setIfcFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs border border-[var(--border-thin)] rounded p-1.5 bg-[var(--bg-app)]"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setIfcUploadModalOpen(false)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !ifcFile}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Parsing IFC...' : 'Upload & Parse IFC'}
              </button>
            </div>
          </form>
        </div>
      )}

      {scanUploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitScan}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="font-bold text-sm">Upload 3D Scan (.PLY / .PCD / .LAS / .LAZ)</h3>
              <button
                type="button"
                onClick={() => setScanUploadModalOpen(false)}
                className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Builds a spatial multi-LOD octree and estimates scan surface noise (σ mm).
            </p>
            <input
              type="file"
              accept=".ply,.pcd,.las,.laz"
              required
              onChange={(e) => setScanFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs border border-[var(--border-thin)] rounded p-1.5 bg-[var(--bg-app)]"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setScanUploadModalOpen(false)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !scanFile}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Building Octree...' : 'Upload & Index Scan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {manualAlignModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitManualAlign}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded w-full max-w-lg p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="font-bold text-sm">Manual 3-Point Alignment (Kabsch SVD)</h3>
              <button
                type="button"
                onClick={() => setManualAlignModalOpen(false)}
                className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Provide 3 corresponding [X, Y, Z] meter pairs on BIM and Scan when automatic FPFH+RANSAC needs manual seeding.
            </p>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">3 BIM Points ([x,y,z], ...)</label>
              <input
                value={manualBimPts}
                onChange={(e) => setManualBimPts(e.target.value)}
                className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">3 Scan Points ([x,y,z], ...)</label>
              <input
                value={manualScanPts}
                onChange={(e) => setManualScanPts(e.target.value)}
                className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
              />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={manualRefine}
                onChange={(e) => setManualRefine(e.target.checked)}
                className="accent-[var(--accent-bg)]"
              />
              <span>Refine with Point-to-Plane ICP after 3-point SVD</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setManualAlignModalOpen(false)}
                className="px-3 py-1.5 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[4px] cad-transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer"
              >
                {saving ? 'Aligning...' : 'Apply 3-Point Alignment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {createModalMode && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitProject}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded w-full max-w-lg p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="font-bold text-sm">
                {createModalMode === 'scratch'
                  ? 'Build a Building From Scratch'
                  : 'Create New BIM Project'}
              </h3>
              <button
                type="button"
                onClick={() => setCreateModalMode(null)}
                className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Project Name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Horizon Civic Annex"
                  className="w-full px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Location</label>
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Pune, Maharashtra"
                  className="w-full px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Footprint</label>
                <select
                  value={shape}
                  onChange={(e) => setShape(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                >
                  <option value="rectangle">Rectangular</option>
                  <option value="l-shape">L-Shape</option>
                  <option value="y-wing">Y-Wing</option>
                  <option value="cylinder">Cylindrical</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Foundation</label>
                <select
                  value={foundation}
                  onChange={(e) => setFoundation(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                >
                  <option value="raft">Raft / Mat Slab</option>
                  <option value="piles">Deep Piles</option>
                  <option value="footings">Isolated Footings</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Frame</label>
                <select
                  value={system}
                  onChange={(e) => setSystem(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                >
                  <option value="rcc">Reinforced Concrete</option>
                  <option value="steel">Steel Moment Frame</option>
                  <option value="composite">Composite Core</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Client</label>
                <input
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                  placeholder="Client org"
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Width (m)</label>
                <input
                  type="number"
                  min={4}
                  max={100}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Depth (m)</label>
                <input
                  type="number"
                  min={4}
                  max={100}
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Initial Floors</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={floors}
                  onChange={(e) => setFloors(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setCreateModalMode(null)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer"
              >
                {saving ? 'Saving...' : 'Create Project'}
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={submitSettings}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="font-bold text-sm">Deviation Threshold Settings</h3>
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Default screening tolerances (editable, not building code limits).
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Match ≤ (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={matchMm}
                  onChange={(e) => setMatchMm(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Minor ≤ (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={minorMm}
                  onChange={(e) => setMinorMm(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Min Coverage Ratio</label>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={minCov}
                  onChange={(e) => setMinCov(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Max Noise σ (mm)</label>
                <input
                  type="number"
                  step="1"
                  value={maxNoise}
                  onChange={(e) => setMaxNoise(Number(e.target.value))}
                  className="w-full px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="px-3 py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer"
              >
                Save Thresholds
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
