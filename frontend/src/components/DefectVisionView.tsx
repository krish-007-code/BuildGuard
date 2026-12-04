import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Cpu, Download, Trash2, Upload } from 'lucide-react';
import { api } from '../api/client';
import type { Project } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';

interface DefectVisionViewProps {
  project: Project;
  onOpenAiInspector: () => void;
}

export function DefectVisionView({ project, onOpenAiInspector }: DefectVisionViewProps) {
  const qc = useQueryClient();
  const { user, notify } = useWorkstationStore();
  const canEdit = user?.role === 'admin' || user?.role === 'engineer';

  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [photoTitle, setPhotoTitle] = useState('Shear Wall Site Photo');
  const [photoLoc, setPhotoLoc] = useState('Level 1 Core');
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  const [defectTitle, setDefectTitle] = useState('Surface Crack');
  const [defectType, setDefectType] = useState('Structural Crack');
  const [severity, setSeverity] = useState<'critical' | 'minor' | 'missing' | 'uncertain'>('minor');
  const [metricLabel, setMetricLabel] = useState('0.4 mm');
  const [notes, setNotes] = useState('');

  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [cvSuggestions, setCvSuggestions] = useState<
    Array<{ bbox_x_pct: number; bbox_y_pct: number; bbox_w_pct: number; bbox_h_pct: number; label: string }>
  >([]);
  const [cvWarning, setCvWarning] = useState<string | null>(null);

  const imgBoxRef = useRef<HTMLDivElement | null>(null);

  const photosQuery = useQuery({
    queryKey: ['photos', project.id],
    queryFn: () => api.listPhotos(project.id),
  });
  const photos = photosQuery.data ?? [];
  const activePhoto = photos.find((p) => p.id === selectedPhotoId) ?? photos[0] ?? null;

  const defectsQuery = useQuery({
    queryKey: ['photo-defects', activePhoto?.id],
    queryFn: () => api.listPhotoDefects(activePhoto!.id),
    enabled: Boolean(activePhoto?.id),
  });
  const defects = defectsQuery.data ?? [];

  const uploadMut = useMutation({
    mutationFn: () => api.uploadInspectionPhoto(project.id, photoTitle, photoLoc, photoFile!),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['photos', project.id] });
      setSelectedPhotoId(p.id);
      setPhotoFile(null);
      setCvSuggestions([]);
      notify(`Uploaded site photo "${p.title}".`);
    },
  });

  const createBoxMut = useMutation({
    mutationFn: (box: { x: number; y: number; w: number; h: number; src: 'manual' | 'opencv_experimental' }) =>
      api.createDefect({
        project_id: project.id,
        photo_id: activePhoto!.id,
        title: defectTitle,
        defect_type: defectType,
        severity,
        bbox_x_pct: box.x,
        bbox_y_pct: box.y,
        bbox_w_pct: box.w,
        bbox_h_pct: box.h,
        metric_label: metricLabel,
        source: box.src,
        notes,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['photo-defects', activePhoto?.id] });
      setDraftBox(null);
      notify('Defect annotation saved to this photo.');
    },
  });

  const deleteBoxMut = useMutation({
    mutationFn: (id: string) => api.deleteDefect(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['photo-defects', activePhoto?.id] });
    },
  });

  async function runOpenCvSuggest() {
    if (!activePhoto) return;
    const res = await api.suggestCracksOpencv(activePhoto.id);
    setCvWarning(res.experimental_warning);
    setCvSuggestions(res.suggestions);
  }

  function handleDownloadAnnotated() {
    if (!activePhoto) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 960;
      c.height = img.naturalHeight || 540;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      defects.forEach((df) => {
        const bx = (df.bbox_x_pct / 100) * c.width;
        const by = (df.bbox_y_pct / 100) * c.height;
        const bw = (df.bbox_w_pct / 100) * c.width;
        const bh = (df.bbox_h_pct / 100) * c.height;
        ctx.strokeStyle = sevColors[df.severity] ?? '#eab308';
        ctx.lineWidth = 4;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fillRect(bx, Math.max(0, by - 22), Math.min(c.width - bx, 240), 22);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText(`${df.defect_type} (${df.severity})`, bx + 5, Math.max(15, by - 6));
      });
      const a = document.createElement('a');
      a.href = c.toDataURL('image/png');
      a.download = `${activePhoto.title.replace(/\s+/g, '_')}_annotated.png`;
      a.click();
      notify('Downloaded annotated inspection image.');
    };
    img.src = activePhoto.image_url;
  }

  function handleLoadSampleCrackPhoto() {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 420;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    // Textured concrete wall surface + visible structural crack + honeycomb patch
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 1800; i++) {
      const rx = (i * 197) % c.width;
      const ry = (i * 313) % c.height;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(30,41,59,0.12)' : 'rgba(248,250,252,0.15)';
      ctx.fillRect(rx, ry, 3, 3);
    }
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(110, 85);
    ctx.lineTo(240, 165);
    ctx.lineTo(355, 210);
    ctx.lineTo(495, 315);
    ctx.stroke();

    ctx.fillStyle = 'rgba(51, 65, 85, 0.55)';
    ctx.beginPath();
    ctx.arc(460, 120, 38, 0, Math.PI * 2);
    ctx.fill();

    c.toBlob(async (blob) => {
      if (!blob) return;
      const f = new File([blob], 'sample_concrete_crack.png', { type: 'image/png' });
      const uploaded = await api.uploadInspectionPhoto(
        project.id,
        `${project.name} — Sample Wall Scan`,
        'Level 1 Perimeter Beam (Sample)',
        f
      );
      qc.invalidateQueries({ queryKey: ['photos', project.id] });
      setSelectedPhotoId(uploaded.id);
      setCvSuggestions([]);
      notify('Loaded sample concrete crack inspection photo.');
    }, 'image/png');
  }

  function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (!photoFile) return;
    uploadMut.mutate();
  }

  function toPct(clientX: number, clientY: number) {
    const rect = imgBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  }

  const sevColors: Record<string, string> = {
    critical: '#ef4444',
    minor: '#eab308',
    missing: '#a855f7',
    uncertain: '#64748b',
  };

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full bg-[var(--bg-app)]">
      <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-rose-400" />
            DefectVision — Photo Surface Annotation
          </h2>
          <p className="text-[11px] text-[var(--text-muted)]">
            Upload site photos and draw bounding boxes manually. Boxes belong strictly to the photo they were drawn on.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAiInspector}
          className="px-2.5 py-1 bg-[var(--bg-surface)] border border-[var(--border-thin)] rounded flex items-center gap-1 cursor-pointer"
        >
          <Cpu className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
          <span>AI Inspector</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left: Photo Upload & Gallery */}
        <div className="lg:col-span-4 space-y-3">
          {canEdit && (
            <form
              onSubmit={handleUploadSubmit}
              className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded p-3 space-y-2"
            >
              <div className="font-bold flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Upload Site Photo</span>
              </div>
              <input
                value={photoTitle}
                onChange={(e) => setPhotoTitle(e.target.value)}
                placeholder="Photo title"
                className="w-full px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
              />
              <input
                value={photoLoc}
                onChange={(e) => setPhotoLoc(e.target.value)}
                placeholder="Zone / Level"
                className="w-full px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
              />
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp"
                required
                onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs border border-[var(--border-thin)] rounded p-1 bg-[var(--bg-app)]"
              />
              <button
                type="submit"
                disabled={uploadMut.isPending || !photoFile}
                className="w-full py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {uploadMut.isPending ? 'Uploading...' : 'Upload Photo'}
              </button>
              <button
                type="button"
                onClick={handleLoadSampleCrackPhoto}
                className="w-full py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-medium rounded-[4px] cad-transition cursor-pointer"
              >
                Load Sample Concrete Crack Photo
              </button>
            </form>
          )}

          <div className="bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] p-3 space-y-1.5">
            <div className="cad-label border-b border-[var(--border-thin)] pb-1">
              Project Photos ({photos.length})
            </div>
            {photos.length === 0 ? (
              <div className="text-[11px] text-[var(--text-muted)] py-3">
                No site photos uploaded yet. Upload a photo above to annotate defects.
              </div>
            ) : (
              photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPhotoId(p.id);
                    setCvSuggestions([]);
                    setCvWarning(null);
                  }}
                  className={`w-full text-left p-2 rounded-[4px] border cad-transition cursor-pointer ${
                    activePhoto?.id === p.id
                      ? 'border-[var(--accent-border)] bg-[var(--bg-surface)]'
                      : 'border-[var(--border-thin)] bg-[var(--bg-app)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="font-medium truncate">{p.title}</div>
                  <div className="text-[10px] font-mono cad-tabular text-[var(--text-muted)]">
                    {p.location_label} · {p.width_px}×{p.height_px}px
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right: Interactive Bounding Box Canvas */}
        <div className="lg:col-span-8 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[4px] p-3 space-y-3">
          {!activePhoto ? (
            <div className="h-72 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Upload or select a photo to draw defect bounding boxes.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold">{activePhoto.title}</span>
                  <span className="ml-2 text-[11px] text-[var(--text-muted)]">
                    Drag on image to draw a manual defect box
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadAnnotated}
                    className="px-2.5 py-1 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] text-[11px] flex items-center gap-1 cad-transition cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Download Annotated PNG
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={runOpenCvSuggest}
                      className="px-2.5 py-1 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-accent)]/45 text-[var(--amber-accent)] rounded-[4px] text-[11px] font-medium cad-transition cursor-pointer"
                    >
                      OpenCV Crack Suggest (Experimental)
                    </button>
                  )}
                </div>
              </div>

              {cvWarning && (
                <div className="px-2.5 py-1.5 bg-[var(--amber-soft)] border border-[var(--amber-accent)]/40 text-[var(--amber-accent)] rounded-[4px] text-[11px]">
                  {cvWarning}
                </div>
              )}

              <div
                ref={imgBoxRef}
                onMouseDown={(e) => {
                  if (!canEdit) return;
                  const pt = toPct(e.clientX, e.clientY);
                  setDrawStart(pt);
                  setDraftBox({ x: pt.x, y: pt.y, w: 1, h: 1 });
                }}
                onMouseMove={(e) => {
                  if (!drawStart) return;
                  const pt = toPct(e.clientX, e.clientY);
                  setDraftBox({
                    x: Math.min(drawStart.x, pt.x),
                    y: Math.min(drawStart.y, pt.y),
                    w: Math.max(1, Math.abs(pt.x - drawStart.x)),
                    h: Math.max(1, Math.abs(pt.y - drawStart.y)),
                  });
                }}
                onMouseUp={() => setDrawStart(null)}
                className="relative h-80 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded overflow-hidden select-none cursor-crosshair"
              >
                <img
                  src={activePhoto.image_url}
                  alt={activePhoto.title}
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none"
                />

                {defects.map((df) => (
                  <div
                    key={df.id}
                    style={{
                      left: `${df.bbox_x_pct}%`,
                      top: `${df.bbox_y_pct}%`,
                      width: `${df.bbox_w_pct}%`,
                      height: `${df.bbox_h_pct}%`,
                      borderColor: sevColors[df.severity] ?? '#eab308',
                    }}
                    className="absolute border-2 bg-black/15 pointer-events-none p-0.5"
                  >
                    <span className="px-1 py-0 text-[9px] font-mono bg-black/80 text-white rounded">
                      {df.defect_type} · {df.metric_label || df.severity}
                    </span>
                  </div>
                ))}

                {cvSuggestions.map((sg, idx) => (
                  <div
                    key={`cv-${idx}`}
                    style={{
                      left: `${sg.bbox_x_pct}%`,
                      top: `${sg.bbox_y_pct}%`,
                      width: `${sg.bbox_w_pct}%`,
                      height: `${sg.bbox_h_pct}%`,
                    }}
                    className="absolute border-2 border-dashed border-amber-400 bg-amber-400/10 pointer-events-none p-0.5"
                  >
                    <span className="px-1 py-0 text-[9px] font-mono bg-amber-950/90 text-amber-200 rounded">
                      Experimental candidate #{idx + 1}
                    </span>
                  </div>
                ))}

                {draftBox && (
                  <div
                    style={{
                      left: `${draftBox.x}%`,
                      top: `${draftBox.y}%`,
                      width: `${draftBox.w}%`,
                      height: `${draftBox.h}%`,
                    }}
                    className="absolute border-2 border-[var(--accent)] bg-[var(--accent-soft)] pointer-events-none"
                  />
                )}
              </div>

              {draftBox && canEdit && (
                <div className="cad-panel-enter p-2.5 bg-[var(--bg-surface)] border border-[var(--accent-border)] rounded-[4px] grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                  <div>
                    <label className="block cad-label mb-0.5">Title</label>
                    <input
                      value={defectTitle}
                      onChange={(e) => setDefectTitle(e.target.value)}
                      className="w-full px-1.5 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block cad-label mb-0.5">Type</label>
                    <select
                      value={defectType}
                      onChange={(e) => setDefectType(e.target.value)}
                      className="w-full px-1.5 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs"
                    >
                      <option>Structural Crack</option>
                      <option>Honeycombing</option>
                      <option>Spalling</option>
                      <option>Missing Component</option>
                      <option>Rebar Exposure</option>
                    </select>
                  </div>
                  <div>
                    <label className="block cad-label mb-0.5">Severity</label>
                    <select
                      value={severity}
                      onChange={(e) => setSeverity(e.target.value as 'critical' | 'minor' | 'missing' | 'uncertain')}
                      className="w-full px-1.5 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs"
                    >
                      <option value="minor">Minor</option>
                      <option value="critical">Critical</option>
                      <option value="missing">Missing</option>
                      <option value="uncertain">Uncertain</option>
                    </select>
                  </div>
                  <div>
                    <label className="block cad-label mb-0.5">Metric / Notes</label>
                    <input
                      value={metricLabel}
                      onChange={(e) => setMetricLabel(e.target.value)}
                      placeholder="0.4 mm"
                      className="w-full px-1.5 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs font-mono"
                    />
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => createBoxMut.mutate({ ...draftBox, src: 'manual' })}
                      className="flex-1 py-1 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer"
                    >
                      Save Box
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftBox(null);
                        setNotes('');
                      }}
                      className="px-2 py-1 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[4px] cad-transition cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}

              {/* Saved Defects List for this Photo */}
              <div className="space-y-1">
                <div className="font-bold text-[11px] text-[var(--text-muted)]">
                  Saved Boxes on This Photo ({defects.length})
                </div>
                {defects.map((df) => (
                  <div
                    key={df.id}
                    className="px-2 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold">{df.title}</span>
                      <span className="ml-2 font-mono text-[10px] text-[var(--text-muted)]">
                        {df.defect_type} · {df.severity.toUpperCase()} · {df.source}
                      </span>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => deleteBoxMut.mutate(df.id)}
                        className="p-1 hover:text-rose-400 cursor-pointer"
                        title="Delete box"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
