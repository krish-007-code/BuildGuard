import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Columns2, Cpu, Download, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { ApiError, api, buildFallbackFloorsSpec } from '../api/client';
import type { PhotoToBimResult, Project, ProjectAssumptionsInput } from '../api/types';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { downloadBlobFile, downloadDataUrlAsPng } from '../utils/downloadFile';

async function compressPhotoForUpload(file: File): Promise<File> {
  if (file.size <= 2_500_000 || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale >= 0.99 && file.size <= 4_500_000) {
      bmp.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return file;
    }
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.88)
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

interface DefectVisionViewProps {
  project: Project;
  onOpenAiInspector: () => void;
}

interface CvSuggestionItem {
  bbox_x_pct: number;
  bbox_y_pct: number;
  bbox_w_pct: number;
  bbox_h_pct: number;
  defect_type?: string;
  confidence?: number;
  severity?: string;
  metric_label?: string;
  label: string;
}

function computeNonOverlappingMarkers(
  items: CvSuggestionItem[]
): Array<{ xPct: number; yPct: number }> {
  const placed: Array<{ xPct: number; yPct: number }> = [];
  for (const item of items) {
    let x = Math.max(2, Math.min(92, item.bbox_x_pct));
    let y = Math.max(2, Math.min(90, item.bbox_y_pct));
    for (let attempt = 0; attempt < 10; attempt++) {
      const collides = placed.some((p) => Math.abs(p.xPct - x) < 6 && Math.abs(p.yPct - y) < 8);
      if (!collides) break;
      y = y + 8 <= 90 ? y + 8 : Math.max(2, y - 8);
      x = x + 6 <= 92 ? x + 6 : Math.max(2, x - 6);
    }
    placed.push({ xPct: x, yPct: y });
  }
  return placed;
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
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const [cvSuggestions, setCvSuggestions] = useState<CvSuggestionItem[]>([]);
  const [cvMinConf, setCvMinConf] = useState<number>(0.45);
  const [cvTopN, setCvTopN] = useState<number>(5);
  const [cvHasScanned, setCvHasScanned] = useState(false);
  const [activeCandidateIdx, setActiveCandidateIdx] = useState<number | null>(null);
  const [cvWarning, setCvWarning] = useState<string | null>(null);
  const [cvPending, setCvPending] = useState(false);
  const [photoActionError, setPhotoActionError] = useState<string | null>(null);
  const [photoBimPending, setPhotoBimPending] = useState(false);
  const [photoJobStatus, setPhotoJobStatus] = useState<string | null>(null);
  const [photoBimSummary, setPhotoBimSummary] = useState<PhotoToBimResult | null>(null);
  const [sideBySideMode, setSideBySideMode] = useState(false);
  const [showDefectOverlay, setShowDefectOverlay] = useState(true);
  const [isDragActive, setIsDragActive] = useState(false);
  const [assumptionsDraft, setAssumptionsDraft] = useState<ProjectAssumptionsInput>({
    floors: Math.max(1, project.level_count || 3),
    plot_width: project.plot_width || 12,
    plot_depth: project.plot_depth || 10.5,
    floor_height_m: Number((project.telemetry_json?.floor_height_m as number | undefined) ?? 3.2),
    footprint_shape: project.footprint_shape || 'rectangle',
    structural_system: (project.structural_system as 'rcc' | 'steel' | 'composite') || 'rcc',
    foundation_type: (project.foundation_type as 'raft' | 'piles' | 'footings') || 'raft',
    wall_material: String(project.telemetry_json?.wall_material ?? 'Brick / AAC Block'),
  });
  const [photoBlob, setPhotoBlob] = useState<{ photoId: string; url: string } | null>(null);

  const imgBoxRef = useRef<HTMLDivElement | null>(null);

  const elementsQuery = useQuery({
    queryKey: ['project-elements', project.id],
    queryFn: () => api.listProjectElements(project.id),
  });
  const treeQuery = useQuery({
    queryKey: ['project-tree', project.id],
    queryFn: () => api.getProjectTree(project.id),
  });
  const projectElements = elementsQuery.data ?? [];
  const projectLevels = treeQuery.data?.levels ?? [];

  const photosQuery = useQuery({
    queryKey: ['photos', project.id],
    queryFn: () => api.listPhotos(project.id),
  });
  const photos = photosQuery.data ?? [];
  const activePhoto = photos.find((p) => p.id === selectedPhotoId) ?? photos[0] ?? null;
  const photoObjectUrl =
    photoBlob && activePhoto && photoBlob.photoId === activePhoto.id ? photoBlob.url : null;

  useEffect(() => {
    if (!activePhoto?.id || !activePhoto?.image_url) {
      return;
    }
    const targetId = activePhoto.id;
    const ac = new AbortController();
    let createdUrl: string | null = null;
    api
      .fetchAuthorizedBlobUrl(activePhoto.image_url, ac.signal)
      .then((url) => {
        if (!ac.signal.aborted) {
          createdUrl = url;
          setPhotoBlob({ photoId: targetId, url });
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {
        // Keep photoObjectUrl null on error
      });
    return () => {
      ac.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [activePhoto?.id, activePhoto?.image_url]);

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
      setPhotoActionError(null);
      setCvSuggestions([]);
      setCvHasScanned(false);
      notify(`Uploaded site photo "${p.title}".`);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to upload site inspection photo.';
      setPhotoActionError(msg);
      notify(msg);
    },
  });

  const applyAssumptionsMut = useMutation({
    mutationFn: async () => {
      try {
        return await api.updateProjectAssumptions(project.id, assumptionsDraft);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
        await api.updateProject(project.id, {
          footprint_shape: assumptionsDraft.footprint_shape,
          foundation_type: assumptionsDraft.foundation_type,
          structural_system: assumptionsDraft.structural_system,
          plot_width: assumptionsDraft.plot_width,
          plot_depth: assumptionsDraft.plot_depth,
        });
        const design = await api.saveBuildDesign({
          project_id: project.id,
          name: `${project.name} Updated BIM`,
          footprint_shape: assumptionsDraft.footprint_shape,
          foundation_type: assumptionsDraft.foundation_type,
          structural_system: assumptionsDraft.structural_system,
          plot_width: assumptionsDraft.plot_width,
          plot_depth: assumptionsDraft.plot_depth,
          floors_json: buildFallbackFloorsSpec(
            assumptionsDraft.floors,
            assumptionsDraft.floor_height_m || 3.2
          ),
        });
        return api.promoteBuildDesign(design.id);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', project.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', project.id] });
      qc.invalidateQueries({ queryKey: ['dashboard', project.id] });
      notify('Updated 3D BIM geometry & conceptual BOQ with confirmed assumptions.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to rebuild BIM with new assumptions.');
    },
  });

  const createBoxMut = useMutation({
    mutationFn: (box: {
      x: number;
      y: number;
      w: number;
      h: number;
      src: 'manual' | 'opencv_experimental';
    }) =>
      api.createDefect({
        project_id: project.id,
        photo_id: activePhoto!.id,
        title: defectTitle.trim() || 'Surface Defect',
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
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to save defect annotation.');
    },
  });

  const deleteBoxMut = useMutation({
    mutationFn: (id: string) => api.deleteDefect(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['photo-defects', activePhoto?.id] });
      notify('Removed defect annotation.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to delete defect annotation.');
    },
  });

  const updateBoxMut = useMutation({
    mutationFn: ({
      id,
      resolution_status,
      review_status,
      assigned_to,
      element_id,
      level_id,
      notes: nextNotes,
    }: {
      id: string;
      resolution_status?: 'open' | 'in_progress' | 'resolved';
      review_status?: 'unreviewed' | 'confirmed' | 'rejected';
      assigned_to?: string | null;
      element_id?: string | null;
      level_id?: string | null;
      notes?: string;
    }) =>
      api.updateDefect(id, {
        resolution_status,
        review_status,
        assigned_to,
        element_id,
        level_id,
        notes: nextNotes,
      }),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ['photo-defects', activePhoto?.id] });
      const statusLabel = (updated.review_status ?? updated.resolution_status ?? 'open').replace(
        '_',
        ' '
      );
      notify(`Updated "${updated.title}" status to ${statusLabel}.`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to update candidate review status.');
    },
  });

  async function runOpenCvSuggest() {
    if (!activePhoto || cvPending) return;
    setCvPending(true);
    setPhotoActionError(null);
    setActiveCandidateIdx(null);
    try {
      const res = await api.suggestCracksOpencv(activePhoto.id, {
        minConfidence: cvMinConf,
        maxCandidates: cvTopN,
      });
      setCvWarning(res.experimental_warning);
      setCvSuggestions(res.suggestions);
      setCvHasScanned(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run OpenCV edge detection.';
      setCvWarning(msg);
      notify(msg);
    } finally {
      setCvPending(false);
    }
  }

  async function handleDownloadAnnotated() {
    if (!activePhoto) return;
    let srcUrl = photoObjectUrl;
    let tempCreated = false;
    if (!srcUrl) {
      try {
        srcUrl = await api.fetchAuthorizedBlobUrl(activePhoto.image_url);
        tempCreated = true;
      } catch {
        notify('Unable to load inspection photo for export.');
        return;
      }
    }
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
      const filename = `${activePhoto.title.replace(/\s+/g, '_')}_annotated.png`;
      c.toBlob((blob) => {
        if (blob) {
          downloadBlobFile(blob, filename);
        } else {
          downloadDataUrlAsPng(c.toDataURL('image/png'), filename);
        }
        notify('Downloaded annotated inspection image.');
        if (tempCreated && srcUrl) URL.revokeObjectURL(srcUrl);
      }, 'image/png');
    };
    img.onerror = () => {
      notify('Unable to decode inspection image for annotated export.');
      if (tempCreated && srcUrl) URL.revokeObjectURL(srcUrl);
    };
    img.src = srcUrl;
  }

  async function handleReconstructFromSelectedPhoto() {
    if (!photoFile || photoBimPending) return;
    const lower = photoFile.name.toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].some((ext) => lower.endsWith(ext))) {
      const msg = 'Unsupported image format. Allowed: .png, .jpg, .jpeg, .webp';
      setPhotoActionError(msg);
      notify(msg);
      return;
    }
    setPhotoActionError(null);
    setPhotoBimPending(true);
    setPhotoJobStatus('Resizing & queuing photo analysis...');
    try {
      const prepared = await compressPhotoForUpload(photoFile);
      let res: PhotoToBimResult;
      try {
        const job = await api.startPhotoToBimJob(prepared, {
          ...(project.is_sample || project.is_demo
            ? {}
            : { projectId: project.id, projectName: project.name, location: project.location }),
          knownFloorHeightM: assumptionsDraft.floor_height_m || 3.2,
        });
        let current = job;
        const deadline = Date.now() + 90_000;
        while (current.status === 'queued' || current.status === 'running') {
          setPhotoJobStatus(`${current.message} (${current.progress_pct}%)`);
          if (Date.now() > deadline) {
            throw new Error('Photo analysis job timed out. Try a smaller image or retry.');
          }
          await new Promise((r) => window.setTimeout(r, 350));
          current = await api.getJobStatus(job.id);
        }
        if (current.status === 'failed') {
          throw new Error(current.message || current.error_message || 'Photo analysis failed.');
        }
        res = current.result_json as unknown as PhotoToBimResult;
      } catch (jobErr) {
        if (!(jobErr instanceof ApiError && jobErr.status === 404)) throw jobErr;
        setPhotoJobStatus('Reconstructing 3D BIM & detecting surface candidates...');
        res = await api.createProjectFromPhoto(prepared, {
          ...(project.is_sample || project.is_demo
            ? {}
            : { projectId: project.id, projectName: project.name, location: project.location }),
          knownFloorHeightM: assumptionsDraft.floor_height_m || 3.2,
        });
      }
      setPhotoBimSummary(res);
      setAssumptionsDraft({
        floors: res.floors,
        plot_width: res.project.plot_width,
        plot_depth: res.project.plot_depth,
        floor_height_m: res.floor_height_m ?? 3.2,
        footprint_shape: res.footprint_shape,
        structural_system: (res.structural_system as 'rcc' | 'steel' | 'composite') || 'rcc',
        foundation_type: (res.project.foundation_type as 'raft' | 'piles' | 'footings') || 'raft',
        wall_material: 'Brick / AAC Block',
      });
      setPhotoFile(null);
      setSelectedPhotoId(res.photo_id);
      if (res.project?.id) {
        qc.setQueryData<Project[]>(['projects'], (prev) =>
          prev ? [res.project, ...prev.filter((p) => p.id !== res.project.id)] : [res.project]
        );
        if (res.project.id !== project.id) {
          useWorkstationStore.getState().setActiveProjectId(res.project.id);
        }
      }
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', res.project.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', res.project.id] });
      qc.invalidateQueries({ queryKey: ['photos', res.project.id] });
      qc.invalidateQueries({ queryKey: ['photo-defects', res.photo_id] });
      notify(
        `Built 3D BIM (${res.floors}F ${res.footprint_shape}), est. ₹${(res.estimated_cost_inr / 1e5).toFixed(1)} L, ${res.defects.length} candidate(s).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to analyze construction photo.';
      setPhotoActionError(msg);
      notify(msg);
    } finally {
      setPhotoBimPending(false);
      setPhotoJobStatus(null);
    }
  }

  function handleDropPhoto(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragActive(false);
    const chosen = e.dataTransfer.files?.[0] ?? null;
    if (chosen) {
      setPhotoFile(chosen);
      setPhotoActionError(null);
    }
  }

  function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (!photoFile) return;
    const lower = photoFile.name.toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].some((ext) => lower.endsWith(ext))) {
      notify('Unsupported image format. Allowed: .png, .jpg, .jpeg, .webp');
      return;
    }
    if (photoFile.size <= 0 || photoFile.size > 25 * 1024 * 1024) {
      notify('Site inspection photo must be between 1 byte and 25 MB.');
      return;
    }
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
    <div className="p-4 sm:p-6 space-y-4 overflow-y-auto h-full bg-transparent">
      <div className="stitch-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="type-section-heading flex items-center gap-2 text-[var(--text-main)]">
            <Camera className="w-5 h-5 text-[var(--accent)]" />
            DefectVision — Photo surface annotation
          </h2>
          <p className="type-secondary text-[var(--text-muted)] mt-1">
            Upload site photos and draw bounding boxes manually. Boxes belong strictly to the photo
            they were drawn on.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAiInspector}
          className="min-h-[40px] px-4 py-2 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] flex items-center gap-2 type-body font-bold cad-transition cursor-pointer"
        >
          <Cpu className="w-4 h-4 text-[var(--accent)]" />
          <span>AI Inspector</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Photo Upload & Gallery */}
        <div className="lg:col-span-4 space-y-4">
          {canEdit && (
            <form onSubmit={handleUploadSubmit} className="stitch-card p-4 space-y-3">
              <div className="type-section-heading flex items-center gap-2 text-[var(--text-main)]">
                <Upload className="w-4 h-4 text-[var(--accent)]" />
                <span>Upload site photo</span>
              </div>
              <input
                aria-label="Photo title"
                value={photoTitle}
                onChange={(e) => setPhotoTitle(e.target.value)}
                placeholder="Photo title"
                className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              />
              <input
                aria-label="Zone or Level"
                value={photoLoc}
                onChange={(e) => setPhotoLoc(e.target.value)}
                placeholder="Zone / Level"
                className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragActive(true);
                }}
                onDragLeave={() => setIsDragActive(false)}
                onDrop={handleDropPhoto}
                className={`p-3 rounded-[8px] border-2 border-dashed cad-transition ${
                  isDragActive
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-thin)] bg-[var(--bg-app)]'
                }`}
              >
                <div className="type-secondary text-[var(--text-muted)] mb-1.5">
                  Drag &amp; drop building/site photo here or choose file / camera:
                </div>
                <input
                  aria-label="Site inspection photo file"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  capture="environment"
                  onChange={(e) => {
                    const chosen = e.target.files?.[0] ?? null;
                    setPhotoFile(chosen);
                    setPhotoActionError(null);
                  }}
                  className="w-full min-h-[36px] type-secondary"
                />
              </div>
              {photoFile ? (
                <div className="type-secondary text-[var(--text-muted)] truncate">
                  Selected: <strong className="text-[var(--text-main)]">{photoFile.name}</strong> (
                  {Math.max(1, Math.round(photoFile.size / 1024))} KB)
                </div>
              ) : (
                <div className="type-secondary text-[var(--text-muted)]">
                  Single-photo estimates are approximate unless scaled below.
                </div>
              )}
              {(uploadMut.isPending || photoBimPending) && (
                <div
                  role="progressbar"
                  aria-label="Processing site photo"
                  aria-busy="true"
                  className="p-2 rounded-[8px] bg-[var(--accent-soft)] border border-[var(--accent-border)] type-secondary font-bold text-[var(--accent)]"
                >
                  {photoBimPending
                    ? photoJobStatus ||
                      'Generating 3D BIM geometry, BOQ cost range & defect candidates...'
                    : 'Uploading & sanitizing site photo...'}
                </div>
              )}
              {photoActionError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-[8px] bg-rose-50 dark:bg-rose-950/75 border border-rose-700/40 text-rose-800 dark:text-rose-200 type-secondary font-bold"
                >
                  {photoActionError}
                </div>
              )}
              <button
                type="submit"
                disabled={uploadMut.isPending || !photoFile}
                title={
                  !photoFile
                    ? 'Select a site photo above to enable upload'
                    : 'Upload photo to DefectVision gallery'
                }
                className="w-full min-h-[40px] px-4 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {uploadMut.isPending ? 'Uploading...' : 'Upload photo'}
              </button>
              <button
                type="button"
                disabled={photoBimPending || !photoFile}
                title={
                  !photoFile
                    ? 'Select a site photo above to generate 3D BIM + Cost + Defects'
                    : 'Generate 3D BIM geometry, screening cost range, and candidate defect list'
                }
                onClick={() => void handleReconstructFromSelectedPhoto()}
                className="w-full min-h-[40px] px-4 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] font-bold type-secondary rounded-[8px] cad-transition cursor-pointer disabled:opacity-50"
              >
                {photoBimPending ? 'Building 3D BIM & Cost...' : 'Generate 3D BIM + Cost + Defects'}
              </button>
              {photoBimSummary && (
                <div
                  role="region"
                  aria-label="DefectVision Photo-to-BIM Result"
                  className="p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--accent-border)] space-y-1.5 type-secondary"
                >
                  <div className="font-bold text-[var(--text-main)]">
                    3D Preview Ready · {photoBimSummary.floors}F{' '}
                    {photoBimSummary.footprint_shape.toUpperCase()} (
                    {photoBimSummary.project.plot_width}m × {photoBimSummary.project.plot_depth}m)
                  </div>
                  <div className="text-[var(--text-main)] cad-tabular">
                    {photoBimSummary.cost_label ??
                      'Conceptual estimate (screening only), approx +/-30%'}
                    : ₹
                    {(
                      (photoBimSummary.estimated_cost_inr_low ??
                        photoBimSummary.estimated_cost_inr * 0.7) / 1e5
                    ).toFixed(1)}
                    –
                    {(
                      (photoBimSummary.estimated_cost_inr_high ??
                        photoBimSummary.estimated_cost_inr * 1.3) / 1e5
                    ).toFixed(1)}{' '}
                    L ($
                    {(
                      photoBimSummary.estimated_cost_usd_low ??
                      Math.round(photoBimSummary.estimated_cost_usd * 0.7)
                    ).toLocaleString()}
                    –$
                    {(
                      photoBimSummary.estimated_cost_usd_high ??
                      Math.round(photoBimSummary.estimated_cost_usd * 1.3)
                    ).toLocaleString()}
                    )
                  </div>
                  <div className="text-[var(--text-muted)]">{photoBimSummary.summary}</div>
                  <button
                    type="button"
                    onClick={() => useWorkstationStore.getState().setSimpleTab('build-ai')}
                    className="w-full min-h-[36px] px-3 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--accent-border)] text-[var(--text-main)] font-bold cursor-pointer"
                  >
                    Open 3D Structural Model View →
                  </button>
                  {photoBimSummary.defects.length === 0 ? (
                    <div className="p-2 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-thin)] text-[var(--text-muted)]">
                      0 candidate defects detected on this photo surface.
                    </div>
                  ) : (
                    <div className="font-bold text-[var(--text-main)]">
                      {photoBimSummary.defects.length} candidate area(s) for human review listed on
                      the right.
                    </div>
                  )}
                  {/* Confirm or edit single-photo structural assumptions */}
                  <div className="pt-2 border-t border-[var(--border-thin)] space-y-2">
                    <div className="font-bold text-[var(--text-main)] flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Confirm / Edit Assumptions (Single-Photo Scale)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[var(--text-muted)]">Floors</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={assumptionsDraft.floors}
                          onChange={(e) =>
                            setAssumptionsDraft((p) => ({
                              ...p,
                              floors: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="w-full min-h-[32px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[var(--text-muted)]">Floor H (m)</span>
                        <input
                          type="number"
                          min={2.4}
                          max={6}
                          step={0.1}
                          value={assumptionsDraft.floor_height_m}
                          onChange={(e) =>
                            setAssumptionsDraft((p) => ({
                              ...p,
                              floor_height_m: Math.max(2.4, Number(e.target.value) || 3.2),
                            }))
                          }
                          className="w-full min-h-[32px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[var(--text-muted)]">Width (m)</span>
                        <input
                          type="number"
                          min={4}
                          max={100}
                          step={0.5}
                          value={assumptionsDraft.plot_width}
                          onChange={(e) =>
                            setAssumptionsDraft((p) => ({
                              ...p,
                              plot_width: Math.max(4, Number(e.target.value) || 12),
                            }))
                          }
                          className="w-full min-h-[32px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[var(--text-muted)]">Depth (m)</span>
                        <input
                          type="number"
                          min={4}
                          max={100}
                          step={0.5}
                          value={assumptionsDraft.plot_depth}
                          onChange={(e) =>
                            setAssumptionsDraft((p) => ({
                              ...p,
                              plot_depth: Math.max(4, Number(e.target.value) || 10),
                            }))
                          }
                          className="w-full min-h-[32px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)] cad-tabular"
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      aria-label="Wall material assumption"
                      value={assumptionsDraft.wall_material}
                      onChange={(e) =>
                        setAssumptionsDraft((p) => ({ ...p, wall_material: e.target.value }))
                      }
                      placeholder="Wall material (e.g., Brick / AAC Block)"
                      className="w-full min-h-[32px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)]"
                    />
                    <button
                      type="button"
                      disabled={applyAssumptionsMut.isPending}
                      onClick={() => applyAssumptionsMut.mutate()}
                      className="w-full min-h-[36px] px-3 rounded-[8px] bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold cursor-pointer disabled:opacity-50"
                    >
                      {applyAssumptionsMut.isPending ? 'Updating BIM...' : 'Apply & Update 3D BIM'}
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          <div className="stitch-card p-4 space-y-3">
            <div className="type-section-heading border-b border-[var(--border-thin)] pb-2 text-[var(--text-main)]">
              Project photos ({photos.length})
            </div>
            {photos.length === 0 ? (
              <div className="type-secondary text-[var(--text-muted)] py-3">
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
                  className={`w-full min-h-[44px] text-left p-3 rounded-[8px] border cad-transition cursor-pointer ${
                    activePhoto?.id === p.id
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-thin)] bg-[var(--bg-app)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="type-body font-bold truncate text-[var(--text-main)]">
                    {p.title}
                  </div>
                  <div className="type-secondary cad-tabular text-[var(--text-muted)]">
                    {p.location_label} · {p.width_px} × {p.height_px} px
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right: Interactive Bounding Box Canvas */}
        <div className="lg:col-span-8 stitch-card p-4 space-y-3">
          {!activePhoto ? (
            <div className="h-72 flex items-center justify-center type-body text-[var(--text-muted)]">
              Upload or select a photo to draw defect bounding boxes.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="type-section-heading text-[var(--text-main)]">
                    {activePhoto.title}
                  </span>
                  <span className="ml-2 type-secondary text-[var(--text-muted)]">
                    Drag on image to draw a manual defect box
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={showDefectOverlay}
                    onClick={() => setShowDefectOverlay((v) => !v)}
                    className="min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] rounded-[8px] type-secondary font-bold cursor-pointer"
                  >
                    {showDefectOverlay ? 'Hide Overlay' : 'Show Overlay'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={sideBySideMode}
                    onClick={() => setSideBySideMode((v) => !v)}
                    className={`min-h-[40px] px-3 py-2 rounded-[8px] border type-secondary font-bold flex items-center gap-1.5 cursor-pointer ${
                      sideBySideMode
                        ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-[var(--accent-border)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-thin)] text-[var(--text-main)]'
                    }`}
                  >
                    <Columns2 className="w-4 h-4" />
                    <span>Side-by-Side Original</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadAnnotated}
                    className="min-h-[40px] px-3 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold rounded-[8px] type-secondary flex items-center gap-2 cad-transition cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download Annotated PNG
                  </button>
                  {canEdit && (
                    <>
                      <label className="flex items-center gap-1.5 type-secondary text-[var(--text-muted)] px-2 py-1 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)]">
                        <span>Min conf {Math.round(cvMinConf * 100)}%</span>
                        <input
                          aria-label="Candidate confidence threshold"
                          type="range"
                          min={0.3}
                          max={0.85}
                          step={0.05}
                          value={cvMinConf}
                          onChange={(e) => setCvMinConf(Number(e.target.value))}
                          className="w-20"
                        />
                      </label>
                      <select
                        aria-label="Max OpenCV candidates"
                        value={cvTopN}
                        onChange={(e) => setCvTopN(Number(e.target.value))}
                        className="min-h-[40px] px-2 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-thin)] type-secondary text-[var(--text-main)]"
                      >
                        <option value={3}>Top 3</option>
                        <option value={5}>Top 5</option>
                        <option value={8}>Top 8</option>
                      </select>
                      <button
                        type="button"
                        disabled={cvPending}
                        onClick={runOpenCvSuggest}
                        className="min-h-[40px] px-3 py-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--amber-border)] text-[var(--amber-accent)] rounded-[8px] type-secondary font-bold cad-transition cursor-pointer disabled:opacity-50"
                      >
                        {cvPending ? 'Scanning edges...' : 'OpenCV Crack Suggest (Experimental)'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {cvWarning && (
                <div className="px-3 py-2 bg-[var(--amber-soft)] border border-[var(--amber-border)] text-[var(--amber-accent)] rounded-[8px] type-secondary">
                  {cvWarning}
                </div>
              )}

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
                {sideBySideMode && photoObjectUrl && (
                  <div className="xl:col-span-4 relative h-80 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] overflow-hidden">
                    <span className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded bg-black/75 text-white type-secondary font-bold">
                      Original Photo
                    </span>
                    <img
                      src={photoObjectUrl}
                      alt={`${activePhoto.title} original`}
                      className="w-full h-full object-contain"
                    />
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
                  onMouseLeave={() => setDrawStart(null)}
                  className={`${sideBySideMode ? 'xl:col-span-4' : 'xl:col-span-8'} relative h-80 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[12px] overflow-hidden select-none cursor-crosshair`}
                >
                  {photoObjectUrl ? (
                    <img
                      src={photoObjectUrl}
                      alt={activePhoto.title}
                      draggable={false}
                      className="w-full h-full object-contain pointer-events-none"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center type-secondary text-[var(--text-muted)]">
                      Loading inspection photo...
                    </div>
                  )}

                  {showDefectOverlay &&
                    defects.map((df, idx) => (
                      <div
                        key={df.id}
                        style={{
                          left: `${df.bbox_x_pct}%`,
                          top: `${df.bbox_y_pct}%`,
                          width: `${df.bbox_w_pct}%`,
                          height: `${df.bbox_h_pct}%`,
                          borderColor: sevColors[df.severity] ?? '#eab308',
                        }}
                        className="absolute border-2 bg-black/10 pointer-events-none"
                      >
                        <span
                          className="inline-flex items-center justify-center w-5 h-5 text-[11px] font-bold bg-black/85 text-white rounded-full -translate-x-1 -translate-y-1"
                          title={`${df.defect_type} · ${df.metric_label || df.severity}`}
                        >
                          {idx + 1}
                        </span>
                      </div>
                    ))}

                  {showDefectOverlay &&
                    (() => {
                      const markerPositions = computeNonOverlappingMarkers(cvSuggestions);
                      return cvSuggestions.map((sg, idx) => {
                        const pos = markerPositions[idx] ?? {
                          xPct: sg.bbox_x_pct,
                          yPct: sg.bbox_y_pct,
                        };
                        const active = activeCandidateIdx === idx;
                        return (
                          <div key={`cv-${idx}`}>
                            <div
                              style={{
                                left: `${sg.bbox_x_pct}%`,
                                top: `${sg.bbox_y_pct}%`,
                                width: `${sg.bbox_w_pct}%`,
                                height: `${sg.bbox_h_pct}%`,
                              }}
                              className={`absolute border-2 border-dashed pointer-events-none ${
                                active
                                  ? 'border-amber-400 bg-amber-400/25 ring-2 ring-amber-400'
                                  : 'border-amber-600 bg-amber-500/10'
                              }`}
                            />
                            <button
                              type="button"
                              onMouseEnter={() => setActiveCandidateIdx(idx)}
                              onMouseLeave={() => setActiveCandidateIdx(null)}
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveCandidateIdx(idx);
                              }}
                              style={{ left: `${pos.xPct}%`, top: `${pos.yPct}%` }}
                              aria-label={`OpenCV Candidate ${idx + 1}`}
                              className={`absolute w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full text-[11px] font-bold flex items-center justify-center cursor-pointer shadow-sm ${
                                active
                                  ? 'bg-amber-400 text-black scale-110 ring-2 ring-white'
                                  : 'bg-amber-900 text-amber-100 hover:bg-amber-700'
                              }`}
                            >
                              {idx + 1}
                            </button>
                          </div>
                        );
                      });
                    })()}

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

                {/* Side Candidate Details List synced with numbered markers */}
                <div
                  role="region"
                  aria-label="OpenCV candidate markers list"
                  className="xl:col-span-4 rounded-[12px] border border-[var(--border-thin)] bg-[var(--bg-app)] p-3 space-y-2 max-h-80 overflow-y-auto"
                >
                  <div className="type-secondary font-bold text-[var(--text-main)] border-b border-[var(--border-thin)] pb-1.5">
                    Candidate areas for human review ({cvSuggestions.length})
                  </div>
                  {!cvHasScanned ? (
                    <div className="type-secondary text-[var(--text-muted)] py-2">
                      Click &ldquo;OpenCV Crack Suggest (Experimental)&rdquo; to scan numbered
                      candidate regions.
                    </div>
                  ) : cvSuggestions.length === 0 ? (
                    <div className="type-secondary text-[var(--text-muted)] py-2">
                      0 candidate defects detected above {Math.round(cvMinConf * 100)}% confidence.
                    </div>
                  ) : (
                    cvSuggestions.map((sg, idx) => {
                      const active = activeCandidateIdx === idx;
                      return (
                        <div
                          key={`side-cv-${idx}`}
                          onMouseEnter={() => setActiveCandidateIdx(idx)}
                          onMouseLeave={() => setActiveCandidateIdx(null)}
                          onClick={() => setActiveCandidateIdx(idx)}
                          className={`p-2 rounded-[8px] border type-secondary space-y-1 cursor-pointer ${
                            active
                              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-thin)] bg-[var(--bg-panel)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--text-main)]">
                              #{idx + 1} · {sg.defect_type ?? 'Surface Candidate'}
                            </span>
                            {sg.confidence !== undefined && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-thin)] cad-tabular">
                                {Math.round(sg.confidence * 100)}%
                              </span>
                            )}
                          </div>
                          <div className="text-[var(--text-muted)]">
                            {sg.metric_label ?? sg.label}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {draftBox && canEdit && (
                <div className="cad-panel-enter p-3 bg-[var(--bg-surface)] border border-[var(--accent-border)] rounded-[12px] grid grid-cols-1 sm:grid-cols-5 gap-2 items-end">
                  <div>
                    <label
                      htmlFor="dv-defect-title"
                      className="block type-secondary text-[var(--text-muted)] mb-1"
                    >
                      Title
                    </label>
                    <input
                      id="dv-defect-title"
                      value={defectTitle}
                      onChange={(e) => setDefectTitle(e.target.value)}
                      className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="dv-defect-type"
                      className="block type-secondary text-[var(--text-muted)] mb-1"
                    >
                      Type
                    </label>
                    <select
                      id="dv-defect-type"
                      value={defectType}
                      onChange={(e) => setDefectType(e.target.value)}
                      className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                    >
                      <option>Structural Crack</option>
                      <option>Honeycombing</option>
                      <option>Spalling</option>
                      <option>Missing Component</option>
                      <option>Rebar Exposure</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="dv-defect-severity"
                      className="block type-secondary text-[var(--text-muted)] mb-1"
                    >
                      Severity
                    </label>
                    <select
                      id="dv-defect-severity"
                      value={severity}
                      onChange={(e) =>
                        setSeverity(
                          e.target.value as 'critical' | 'minor' | 'missing' | 'uncertain'
                        )
                      }
                      className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                    >
                      <option value="minor">Minor</option>
                      <option value="critical">Critical</option>
                      <option value="missing">Missing</option>
                      <option value="uncertain">Uncertain</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="dv-defect-metric"
                      className="block type-secondary text-[var(--text-muted)] mb-1"
                    >
                      Metric / Notes
                    </label>
                    <input
                      id="dv-defect-metric"
                      value={metricLabel}
                      onChange={(e) => setMetricLabel(e.target.value)}
                      placeholder="0.4 mm"
                      className="w-full min-h-[40px] px-2 py-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => createBoxMut.mutate({ ...draftBox, src: 'manual' })}
                      className="flex-1 min-h-[40px] px-3 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-secondary rounded-[8px] cad-transition cursor-pointer"
                    >
                      Save Box
                    </button>
                    <button
                      type="button"
                      aria-label="Discard draft box"
                      onClick={() => {
                        setDraftBox(null);
                        setNotes('');
                      }}
                      className="min-h-[40px] min-w-[40px] px-3 border border-[var(--border-thin)] hover:bg-[var(--bg-hover)] rounded-[8px] type-body font-bold cad-transition cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}

              {/* Candidate Areas List for this Photo */}
              <div className="space-y-2">
                <div className="type-body font-bold text-[var(--text-main)]">
                  Candidate areas for human review ({defects.length})
                </div>
                {defects.map((df) => (
                  <div
                    key={df.id}
                    className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="type-body font-bold text-[var(--text-main)]">
                          {df.title}
                        </span>
                        <span className="ml-2 type-secondary text-[var(--text-muted)]">
                          {df.defect_type} ·{' '}
                          {df.severity.charAt(0).toUpperCase() + df.severity.slice(1)} ·{' '}
                          {Math.round((df.confidence ?? 0.5) * 100)}% conf ·{' '}
                          {(df.review_status ?? 'unreviewed').toUpperCase()}
                        </span>
                      </div>
                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateBoxMut.mutate({ id: df.id, review_status: 'confirmed' })
                            }
                            className={`min-h-[36px] px-2.5 py-1 rounded-[8px] border type-secondary font-bold cursor-pointer ${
                              df.review_status === 'confirmed'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-main)]'
                            }`}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateBoxMut.mutate({ id: df.id, review_status: 'rejected' })
                            }
                            className={`min-h-[36px] px-2.5 py-1 rounded-[8px] border type-secondary font-bold cursor-pointer ${
                              df.review_status === 'rejected'
                                ? 'bg-rose-700 text-white border-rose-700'
                                : 'bg-[var(--bg-panel)] border-[var(--border-thin)] text-[var(--text-main)]'
                            }`}
                          >
                            Reject
                          </button>
                          <select
                            aria-label={`Correction status for ${df.title}`}
                            value={df.resolution_status ?? 'open'}
                            onChange={(e) =>
                              updateBoxMut.mutate({
                                id: df.id,
                                resolution_status: e.target.value as
                                  'open' | 'in_progress' | 'resolved',
                              })
                            }
                            className="min-h-[36px] px-2 py-1 rounded-[8px] border border-[var(--border-thin)] bg-[var(--bg-panel)] type-secondary text-[var(--text-main)]"
                          >
                            <option value="open">Open</option>
                            <option value="in_progress">In Progress</option>
                            <option value="resolved">Resolved</option>
                          </select>
                          <button
                            type="button"
                            aria-label={`Delete box ${df.title}`}
                            onClick={() => deleteBoxMut.mutate(df.id)}
                            className="min-h-[36px] min-w-[36px] rounded-[8px] hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-800 dark:text-rose-300 flex items-center justify-center cursor-pointer"
                            title="Delete box"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                    {canEdit && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-[var(--border-thin)] type-secondary">
                        <select
                          aria-label={`Link floor level for ${df.title}`}
                          value={df.level_id ?? ''}
                          onChange={(e) =>
                            updateBoxMut.mutate({
                              id: df.id,
                              level_id: e.target.value || null,
                            })
                          }
                          className="min-h-[34px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)]"
                        >
                          <option value="">Link Floor Level (None)</option>
                          {projectLevels.map((lv) => (
                            <option key={lv.id} value={lv.id}>
                              {lv.name}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Link 3D element for ${df.title}`}
                          value={df.element_id ?? ''}
                          onChange={(e) =>
                            updateBoxMut.mutate({
                              id: df.id,
                              element_id: e.target.value || null,
                            })
                          }
                          className="min-h-[34px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)]"
                        >
                          <option value="">Link 3D Element (None)</option>
                          {projectElements.slice(0, 60).map((el) => (
                            <option key={el.id} value={el.id}>
                              {el.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          aria-label={`Assign engineer for ${df.title}`}
                          defaultValue={df.assigned_to ?? ''}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val !== (df.assigned_to ?? '')) {
                              updateBoxMut.mutate({ id: df.id, assigned_to: val || null });
                            }
                          }}
                          placeholder="Assign engineer (e.g., Priya N.)"
                          className="min-h-[34px] px-2 rounded bg-[var(--bg-panel)] border border-[var(--border-thin)]"
                        />
                      </div>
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
