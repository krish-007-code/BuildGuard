import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectCreateInput, ToleranceSettings } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { useDialogAccessibility } from '../utils/dialogAccessibility';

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
  const [manualScanPts, setManualScanPts] = useState(
    '[-4.9, 1.83, -3.9], [5.1, 1.83, -4.5], [0.59, 3.33, 3.77]'
  );
  const [manualRefine, setManualRefine] = useState(true);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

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
  const modalDialogRef = useRef<HTMLFormElement>(null);
  const anyModalOpen = Boolean(
    createModalMode ||
      settingsModalOpen ||
      ifcUploadModalOpen ||
      scanUploadModalOpen ||
      manualAlignModalOpen,
  );
  const closeAllModals = useCallback(() => {
    setCreateModalMode(null);
    setSettingsModalOpen(false);
    setIfcUploadModalOpen(false);
    setScanUploadModalOpen(false);
    setManualAlignModalOpen(false);
  }, [
    setCreateModalMode,
    setSettingsModalOpen,
    setIfcUploadModalOpen,
    setScanUploadModalOpen,
    setManualAlignModalOpen,
  ]);
  useDialogAccessibility(anyModalOpen, closeAllModals, modalDialogRef);

  useEffect(() => {
    if (settingsModalOpen && settings) {
      setMatchMm(settings.match_threshold_mm);
      setMinorMm(settings.minor_threshold_mm);
      setMinCov(settings.min_coverage_ratio);
      setMaxNoise(settings.max_noise_mm);
    }
    setFormError(null);
    setUploadError(null);
  }, [
    settingsModalOpen,
    createModalMode,
    ifcUploadModalOpen,
    scanUploadModalOpen,
    manualAlignModalOpen,
    settings,
  ]);

  useEffect(() => {
    const anyOpen = Boolean(
      createModalMode ||
      settingsModalOpen ||
      ifcUploadModalOpen ||
      scanUploadModalOpen ||
      manualAlignModalOpen
    );
    if (!anyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || saving) return;
      setCreateModalMode(null);
      setSettingsModalOpen(false);
      setIfcUploadModalOpen(false);
      setScanUploadModalOpen(false);
      setManualAlignModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    createModalMode,
    settingsModalOpen,
    ifcUploadModalOpen,
    scanUploadModalOpen,
    manualAlignModalOpen,
    saving,
    setCreateModalMode,
    setSettingsModalOpen,
    setIfcUploadModalOpen,
    setScanUploadModalOpen,
    setManualAlignModalOpen,
  ]);

  async function submitProject(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Project name is required.');
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await onCreateProject({
        name: name.trim(),
        location: location.trim(),
        client: client.trim() || 'Internal Engineering',
        category:
          createModalMode === 'scratch' ? 'Scratch Ground-Up Build' : 'Commercial High-Rise',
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
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setSaving(false);
    }
  }

  async function submitSettings(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!Number.isFinite(matchMm) || !Number.isFinite(minorMm) || minorMm <= matchMm) {
      setFormError('Minor threshold (mm) must be greater than Match threshold (mm).');
      return;
    }
    setSaving(true);
    try {
      await onUpdateSettings({
        match_threshold_mm: matchMm,
        minor_threshold_mm: minorMm,
        min_coverage_ratio: minCov,
        max_noise_mm: maxNoise,
      });
      setSettingsModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save threshold settings.');
    } finally {
      setSaving(false);
    }
  }

  async function submitIfc(e: FormEvent) {
    e.preventDefault();
    if (!ifcFile) return;
    setUploadError(null);
    if (!ifcFile.name.toLowerCase().endsWith('.ifc')) {
      setUploadError('Invalid file format: please choose a .ifc STEP model.');
      return;
    }
    if (ifcFile.size <= 0 || ifcFile.size > 250 * 1024 * 1024) {
      setUploadError('IFC file size must be between 1 byte and 250 MB.');
      return;
    }
    setSaving(true);
    try {
      await onUploadIfc(ifcFile);
      setIfcFile(null);
      setIfcUploadModalOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload or parse IFC file.');
    } finally {
      setSaving(false);
    }
  }

  async function submitScan(e: FormEvent) {
    e.preventDefault();
    if (!scanFile) return;
    setUploadError(null);
    const lower = scanFile.name.toLowerCase();
    if (!['.ply', '.pcd', '.las', '.laz', '.xyz'].some((ext) => lower.endsWith(ext))) {
      setUploadError('Unsupported scan format. Allowed: .ply, .pcd, .las, .laz, .xyz');
      return;
    }
    if (scanFile.size <= 0 || scanFile.size > 250 * 1024 * 1024) {
      setUploadError('Point cloud file must be between 1 byte and 250 MB.');
      return;
    }
    setSaving(true);
    try {
      await onUploadScan(scanFile);
      setScanFile(null);
      setScanUploadModalOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload or index scan.');
    } finally {
      setSaving(false);
    }
  }

  async function submitManualAlign(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    let bimArr: number[][];
    let scanArr: number[][];
    try {
      bimArr = JSON.parse(`[${manualBimPts}]`) as number[][];
      scanArr = JSON.parse(`[${manualScanPts}]`) as number[][];
      const validTriplet = (arr: unknown): arr is number[][] =>
        Array.isArray(arr) &&
        arr.length === 3 &&
        arr.every(
          (pt) =>
            Array.isArray(pt) &&
            pt.length === 3 &&
            pt.every((v) => typeof v === 'number' && Number.isFinite(v))
        );
      if (!validTriplet(bimArr) || !validTriplet(scanArr)) {
        setFormError('Provide exactly 3 finite [X, Y, Z] coordinate pairs for both BIM and Scan.');
        return;
      }
    } catch {
      setFormError(
        'Invalid coordinate format. Example: [-5, 1.75, -4], [5, 1.75, -4], [0, 3.25, 4]'
      );
      return;
    }

    setSaving(true);
    try {
      await onRunManualAlign(bimArr, scanArr, manualRefine);
      setManualAlignModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Manual 3-point alignment failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {ifcUploadModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIfcUploadModalOpen(false);
          }}
        >
          <form
            ref={modalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Import IFC BIM model"
            onSubmit={submitIfc}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="type-section-heading">Import IFC BIM model (.ifc)</h3>
              <button
                type="button"
                aria-label="Close IFC upload dialog"
                onClick={() => setIfcUploadModalOpen(false)}
                className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="type-secondary text-[var(--text-muted)]">
              Parses building storeys, structural elements, and properties via IfcOpenShell and
              displays them in the 3D engine.
            </p>
            <input
              aria-label="IFC file"
              type="file"
              accept=".ifc"
              required
              onChange={(e) => {
                setUploadError(null);
                setIfcFile(e.target.files?.[0] ?? null);
              }}
              className="w-full min-h-[40px] type-secondary border border-[var(--border-thin)] rounded-[8px] p-2 bg-[var(--bg-app)]"
            />
            {uploadError && (
              <div
                role="alert"
                className="p-2 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary"
              >
                {uploadError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setIfcUploadModalOpen(false)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !ifcFile}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Parsing IFC...' : 'Upload and parse IFC'}
              </button>
            </div>
          </form>
        </div>
      )}

      {scanUploadModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setScanUploadModalOpen(false);
          }}
        >
          <form
            ref={modalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Upload 3D scan"
            onSubmit={submitScan}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="type-section-heading">Upload 3D scan</h3>
              <button
                type="button"
                aria-label="Close scan upload dialog"
                onClick={() => setScanUploadModalOpen(false)}
                className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="type-secondary text-[var(--text-muted)]">
              Builds a spatial multi-LOD octree and estimates scan surface noise.
            </p>
            <input
              aria-label="Point cloud scan file"
              type="file"
              accept=".ply,.pcd,.las,.laz,.xyz"
              required
              onChange={(e) => {
                setUploadError(null);
                setScanFile(e.target.files?.[0] ?? null);
              }}
              className="w-full min-h-[40px] type-secondary border border-[var(--border-thin)] rounded-[8px] p-2 bg-[var(--bg-app)]"
            />
            {uploadError && (
              <div
                role="alert"
                className="p-2 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary"
              >
                {uploadError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setScanUploadModalOpen(false)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !scanFile}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Building octree...' : 'Upload and index scan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {manualAlignModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setManualAlignModalOpen(false);
          }}
        >
          <form
            ref={modalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Manual 3-point alignment"
            onSubmit={submitManualAlign}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] w-full max-w-lg p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="type-section-heading">Manual 3-point alignment</h3>
              <button
                type="button"
                aria-label="Close manual alignment dialog"
                onClick={() => setManualAlignModalOpen(false)}
                className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="type-secondary text-[var(--text-muted)]">
              Provide 3 corresponding [X, Y, Z] meter pairs on BIM and Scan when automatic
              FPFH+RANSAC needs manual seeding.
            </p>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">
                3 BIM points ([x,y,z], ...)
              </label>
              <input
                aria-label="3 BIM points"
                value={manualBimPts}
                onChange={(e) => setManualBimPts(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              />
            </div>
            <div>
              <label className="block type-secondary text-[var(--text-muted)] mb-1">
                3 scan points ([x,y,z], ...)
              </label>
              <input
                aria-label="3 scan points"
                value={manualScanPts}
                onChange={(e) => setManualScanPts(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              />
            </div>
            <label className="flex items-center gap-2 type-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={manualRefine}
                onChange={(e) => setManualRefine(e.target.checked)}
                className="accent-[var(--accent-bg)]"
              />
              <span>Refine with point-to-plane ICP after 3-point SVD</span>
            </label>
            {formError && (
              <div
                role="alert"
                className="p-2 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary"
              >
                {formError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setManualAlignModalOpen(false)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[8px] type-body font-bold cad-transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer"
              >
                {saving ? 'Aligning...' : 'Apply 3-point alignment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {createModalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateModalMode(null);
          }}
        >
          <form
            ref={modalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={
              createModalMode === 'scratch'
                ? 'Build a building from scratch'
                : 'Create new BIM project'
            }
            onSubmit={submitProject}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] w-full max-w-lg p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="type-section-heading">
                {createModalMode === 'scratch'
                  ? 'Build a building from scratch'
                  : 'Create new BIM project'}
              </h3>
              <button
                type="button"
                aria-label="Close project creation dialog"
                onClick={() => setCreateModalMode(null)}
                className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Project name *
                </label>
                <input
                  aria-label="Project name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Horizon Civic Annex"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Location
                </label>
                <input
                  aria-label="Location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Pune, Maharashtra"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Footprint
                </label>
                <select
                  aria-label="Footprint"
                  value={shape}
                  onChange={(e) => setShape(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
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
                  aria-label="Foundation type"
                  value={foundation}
                  onChange={(e) => setFoundation(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                >
                  <option value="raft">Raft / Mat slab</option>
                  <option value="piles">Deep piles</option>
                  <option value="footings">Isolated footings</option>
                </select>
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">Frame</label>
                <select
                  aria-label="Structural frame"
                  value={system}
                  onChange={(e) => setSystem(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                >
                  <option value="rcc">Reinforced concrete</option>
                  <option value="steel">Steel moment frame</option>
                  <option value="composite">Composite core</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">Client</label>
                <input
                  aria-label="Client"
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                  placeholder="Client org"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Width (m)
                </label>
                <input
                  aria-label="Width in meters"
                  type="number"
                  min={4}
                  max={100}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Depth (m)
                </label>
                <input
                  aria-label="Depth in meters"
                  type="number"
                  min={4}
                  max={100}
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Initial floors
                </label>
                <input
                  aria-label="Initial floors"
                  type="number"
                  min={0}
                  max={50}
                  value={floors}
                  onChange={(e) => setFloors(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-2 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary"
              >
                {formError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setCreateModalMode(null)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer"
              >
                {saving ? 'Saving...' : 'Create project'}
              </button>
            </div>
          </form>
        </div>
      )}

      {settingsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsModalOpen(false);
          }}
        >
          <form
            ref={modalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Deviation threshold settings"
            onSubmit={submitSettings}
            className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[12px] w-full max-w-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h3 className="type-section-heading">Deviation threshold settings</h3>
              <button
                type="button"
                aria-label="Close settings dialog"
                onClick={() => setSettingsModalOpen(false)}
                className="min-h-[40px] min-w-[40px] hover:bg-[var(--bg-hover)] rounded-[8px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="type-secondary text-[var(--text-muted)]">
              Default screening tolerances (editable, not building code limits).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Match ≤ (mm)
                </label>
                <input
                  aria-label="Match threshold millimeters"
                  type="number"
                  step="0.5"
                  value={matchMm}
                  onChange={(e) => setMatchMm(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Minor ≤ (mm)
                </label>
                <input
                  aria-label="Minor threshold millimeters"
                  type="number"
                  step="0.5"
                  value={minorMm}
                  onChange={(e) => setMinorMm(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Min coverage ratio
                </label>
                <input
                  aria-label="Minimum coverage ratio"
                  type="number"
                  step="0.05"
                  min={0}
                  max={1}
                  value={minCov}
                  onChange={(e) => setMinCov(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
              <div>
                <label className="block type-secondary text-[var(--text-muted)] mb-1">
                  Max noise σ (mm)
                </label>
                <input
                  aria-label="Maximum noise sigma millimeters"
                  type="number"
                  step="1"
                  value={maxNoise}
                  onChange={(e) => setMaxNoise(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                />
              </div>
            </div>
            {formError && (
              <div
                role="alert"
                className="p-2 rounded-[8px] border border-rose-700/40 bg-rose-50 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 type-secondary"
              >
                {formError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-thin)]">
              <button
                type="button"
                onClick={() => setSettingsModalOpen(false)}
                className="min-h-[40px] px-4 py-2 border border-[var(--border-thin)] rounded-[8px] type-body font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer"
              >
                Save thresholds
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
