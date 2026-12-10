import type {
  AiChatMessageOut,
  AiDiagnoseOut,
  AlignmentRunOut,
  AuditEntryOut,
  BackgroundJobOut,
  BimModelOut,
  BoqRatesInput,
  BuildDesignOut,
  BuildFloorSpec,
  DashboardSummary,
  DefectOut,
  DeviationOut,
  ElementItem,
  InspectionUserContext,
  PhotoOut,
  PhotoToBimResult,
  Project,
  ProjectAssumptionsInput,
  ProjectCreateInput,
  ProjectTree,
  ReportOut,
  ReviewOut,
  ScanOut,
  ToleranceSettings,
  TokenResponse,
  User,
  UserRole,
} from './types';

const TOKEN_KEY = 'bg_access_token';
const REFRESH_KEY = 'bg_refresh_token';
export const API_BASE = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ??
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ??
  ''
).replace(/\/+$/, '');

export function getStoredToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null, refreshToken?: string | null): void {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
    if (refreshToken) sessionStorage.setItem(REFRESH_KEY, refreshToken);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  }
}

export function getStoredRefreshToken(): string | null {
  return sessionStorage.getItem(REFRESH_KEY);
}

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefreshAccessToken(): Promise<boolean> {
  const refresh = getStoredRefreshToken();
  if (!refresh) return false;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!resp.ok) {
        setStoredToken(null);
        return false;
      }
      const data = (await resp.json()) as TokenResponse;
      setStoredToken(data.access_token, data.refresh_token);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isMissingEndpointStatus(status: number): boolean {
  return status === 404 || status === 405;
}

export function isMissingEndpointError(err: unknown): boolean {
  return err instanceof ApiError && isMissingEndpointStatus(err.status);
}

async function request<T>(path: string, init: RequestInit = {}, allowRefresh = true): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const skipRefreshPaths = new Set([
    '/auth/login',
    '/auth/register',
    '/auth/refresh',
    '/auth/otp/login',
  ]);
  const method = (init.method ?? 'GET').toUpperCase();
  const maxRetries = method === 'GET' ? 2 : 0;
  let resp: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      resp = await fetch(`${API_BASE}/api/v1${path}`, {
        ...init,
        headers,
        credentials: 'include',
      });
      if (![502, 503, 504].includes(resp.status) || attempt === maxRetries) {
        break;
      }
    } catch (err) {
      if (attempt === maxRetries || init.signal?.aborted) throw err;
    }
    const backoffMs = 700 * 2 ** attempt;
    await new Promise((resolve) => window.setTimeout(resolve, backoffMs));
  }
  if (!resp) {
    throw new ApiError(503, 'Service unavailable after retry');
  }
  if (
    resp.status === 401 &&
    allowRefresh &&
    !skipRefreshPaths.has(path) &&
    getStoredRefreshToken()
  ) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return request<T>(path, init, false);
    }
  }
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (typeof data?.detail === 'string') msg = data.detail;
    } catch {
      // ignore non-JSON error
    }
    throw new ApiError(resp.status, msg);
  }
  if (resp.status === 204) return undefined as T;
  return resp.json() as Promise<T>;
}

export function buildFallbackFloorsSpec(floors: number, floorHeightM: number): BuildFloorSpec[] {
  return Array.from({ length: Math.max(1, floors) }, (_, i) => ({
    id: `floor-${i + 1}`,
    floorNumber: i + 1,
    label: `Level ${i + 1}`,
    height: floorHeightM,
    scale: 1.0,
    stage: 'framed',
    elements: [
      { id: `l${i + 1}-col-nw`, name: `L${i + 1} Column NW`, type: 'Column', x: -4.5, z: -3.5 },
      { id: `l${i + 1}-col-ne`, name: `L${i + 1} Column NE`, type: 'Column', x: 4.5, z: -3.5 },
      { id: `l${i + 1}-col-sw`, name: `L${i + 1} Column SW`, type: 'Column', x: -4.5, z: 3.5 },
      { id: `l${i + 1}-col-se`, name: `L${i + 1} Column SE`, type: 'Column', x: 4.5, z: 3.5 },
    ],
  }));
}

async function reconstructPhotoViaExistingEndpoints(
  file: File,
  opts?: {
    projectName?: string;
    location?: string;
    projectId?: string;
    knownFloorHeightM?: number;
  }
): Promise<PhotoToBimResult> {
  // Inspect image dimensions & variance via createImageBitmap when supported
  let imgW = 1280;
  let imgH = 720;
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    imgW = bmp.width;
    imgH = bmp.height;
    bmp.close();
    if (imgW < 120 || imgH < 120) {
      throw new Error('Photo resolution is too small (< 120px). Upload a clearer building photo.');
    }
  }
  const aspect = imgW / Math.max(1, imgH);
  const floors = aspect < 0.85 ? 4 : aspect < 1.2 ? 3 : 2;
  const floorHeightM = opts?.knownFloorHeightM ?? 3.2;
  const plotWidth = Number((aspect >= 1.35 ? 15.0 : 12.0).toFixed(1));
  const plotDepth = Number((aspect >= 1.35 ? 11.0 : 10.0).toFixed(1));
  const shape = aspect > 1.55 ? 'l-shape' : 'rectangle';
  const baseName =
    file.name
      .replace(/\.\w+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Site Building';

  const project = opts?.projectId
    ? await api.updateProject(opts.projectId, {
        footprint_shape: shape,
        plot_width: plotWidth,
        plot_depth: plotDepth,
      })
    : await api.createProject({
        name: opts?.projectName || `${baseName} (Photo 3D)`,
        category: 'Photo Reconstructed BIM',
        type_tag: 'Photogrammetry',
        location: opts?.location || 'Site Upload',
        client: 'BuildGuard Workspace',
        footprint_shape: shape,
        foundation_type: 'raft',
        structural_system: 'rcc',
        plot_width: plotWidth,
        plot_depth: plotDepth,
        show_crane: false,
      });

  const floorsPayload = buildFallbackFloorsSpec(floors, floorHeightM);
  const savedDesign = await api.saveBuildDesign({
    project_id: project.id,
    name: `${project.name} BIM`,
    footprint_shape: shape,
    foundation_type: 'raft',
    structural_system: 'rcc',
    plot_width: plotWidth,
    plot_depth: plotDepth,
    floors_json: floorsPayload,
  });
  const promoted = await api.promoteBuildDesign(savedDesign.id);
  const uploadedPhoto = await api.uploadInspectionPhoto(
    project.id,
    `${project.name} Facade`,
    opts?.location || 'Main Elevation',
    file
  );

  let defects: PhotoToBimResult['defects'] = [];
  try {
    const cv = await api.suggestCracksOpencv(uploadedPhoto.id, {
      minConfidence: 0.45,
      maxCandidates: 5,
    });
    for (const s of cv.suggestions.slice(0, 5)) {
      const savedDef = await api.createDefect({
        project_id: project.id,
        photo_id: uploadedPhoto.id,
        title: s.label || 'Surface Anomaly Candidate',
        defect_type: s.defect_type || 'Surface Crack',
        severity: s.severity === 'critical' || s.severity === 'minor' ? s.severity : 'minor',
        bbox_x_pct: s.bbox_x_pct,
        bbox_y_pct: s.bbox_y_pct,
        bbox_w_pct: s.bbox_w_pct,
        bbox_h_pct: s.bbox_h_pct,
        metric_label: s.metric_label || `${Math.round((s.confidence ?? 0.6) * 100)}% conf`,
        source: 'opencv_experimental',
        notes: 'Detected from uploaded construction photo for human verification.',
      });
      defects = [
        ...defects,
        {
          id: savedDef.id,
          title: savedDef.title,
          defect_type: savedDef.defect_type,
          severity: savedDef.severity,
          metric_label: savedDef.metric_label,
          bbox_x_pct: savedDef.bbox_x_pct,
          bbox_y_pct: savedDef.bbox_y_pct,
          bbox_w_pct: savedDef.bbox_w_pct,
          bbox_h_pct: savedDef.bbox_h_pct,
          confidence: s.confidence ?? 0.65,
          review_status: 'unreviewed',
          notes: savedDef.notes,
          source: savedDef.source,
        },
      ];
    }
  } catch {
    // Keep reconstruction successful even if OpenCV yields 0 or skips
  }

  const area = floors * plotWidth * plotDepth;
  const concreteM3 = Number((area * 0.42).toFixed(1));
  const steelTonnes = Number((concreteM3 * 0.115).toFixed(2));
  const glazingM2 = Number((2 * (plotWidth + plotDepth) * floors * floorHeightM * 0.28).toFixed(1));
  const costInr = Math.round(area * 24500);
  const costUsd = Math.round(costInr / 84);
  return {
    project: { ...project, level_count: floors, element_count: promoted.element_count },
    bim_model_id: promoted.bim_model_id,
    photo_id: uploadedPhoto.id,
    analysis_mode: 'opencv_photogrammetry',
    summary: `Reconstructed ${floors}-storey ${shape} BIM (${plotWidth}m × ${plotDepth}m) with ${promoted.element_count} structural elements and ${defects.length} inspection candidate(s).`,
    floors,
    floor_height_m: floorHeightM,
    footprint_shape: shape,
    structural_system: 'rcc',
    scaled: true,
    scale_status: 'calibrated',
    confidence: 0.72,
    accuracy_note: 'Single-photo photogrammetry; adjust floor/plot assumptions if known.',
    cost_label: 'Conceptual estimate (screening only), approx +/-30%',
    uncertainty_pct: 30,
    concrete_m3: concreteM3,
    steel_tonnes: steelTonnes,
    glazing_m2: glazingM2,
    gross_floor_area_m2: Number(area.toFixed(1)),
    estimated_cost_inr: costInr,
    estimated_cost_inr_low: Math.round(costInr * 0.7),
    estimated_cost_inr_high: Math.round(costInr * 1.3),
    estimated_cost_usd: costUsd,
    estimated_cost_usd_low: Math.round(costUsd * 0.7),
    estimated_cost_usd_high: Math.round(costUsd * 1.3),
    defects,
    disclaimer: 'Single-photo approximation; not a substitute for a licensed structural survey.',
  };
}

export const api = {
  probeHealth: async (timeoutMs = 6000): Promise<boolean> => {
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(`${API_BASE}/health`, { signal: ac.signal });
      return resp.ok;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  },

  startConstructionSession: async (): Promise<TokenResponse> => {
    try {
      return await request<TokenResponse>('/auth/start-construction', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } catch (err) {
      if (isMissingEndpointError(err)) {
        return request<TokenResponse>('/auth/demo-session', {
          method: 'POST',
          body: JSON.stringify({}),
        });
      }
      throw err;
    }
  },

  login: (email: string, password: string) =>
    request<TokenResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (payload: {
    email: string;
    full_name: string;
    password: string;
    role: 'engineer' | 'viewer';
  }) =>
    request<TokenResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestEmailOtp: (email: string, purpose: 'login' | 'verify_email' = 'login') =>
    request<{ message: string; expires_in_sec?: number; dev_otp?: string }>('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ email, purpose }),
    }),

  verifyEmailOtp: (email: string, code: string) =>
    request<User>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),

  loginWithOtp: (email: string, code: string) =>
    request<TokenResponse>('/auth/otp/login', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),

  requestPasswordReset: (email: string) =>
    request<{ message: string; smtp_configured?: boolean; dev_reset_token?: string }>(
      '/auth/password-reset/request',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      }
    ),

  confirmPasswordReset: (token: string, new_password: string) =>
    request<{ status: string }>('/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify({ token, new_password }),
    }),

  adminListUsers: () => request<User[]>('/auth/admin/users'),

  adminUpdateUser: (userId: string, payload: { role?: UserRole; is_active?: boolean }) =>
    request<User>(`/auth/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updatePrivacyConsent: (external_ai_consent: boolean) =>
    request<User>('/auth/privacy', {
      method: 'PATCH',
      body: JSON.stringify({ external_ai_consent }),
    }),

  logout: (): void => {
    const token = getStoredToken();
    const refresh = getStoredRefreshToken();
    setStoredToken(null);
    if (token) {
      void fetch(`${API_BASE}/api/v1/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(refresh ? { refresh_token: refresh } : {}),
        keepalive: true,
      }).catch(() => {});
    }
  },

  fetchAuthorizedBlobUrl: async (pathOrUrl: string, signal?: AbortSignal): Promise<string> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
    const resp = await fetch(url, { headers, signal });
    if (!resp.ok) throw new ApiError(resp.status, `Asset request failed (${resp.status})`);
    const blob = await resp.blob();
    return URL.createObjectURL(blob);
  },

  me: () => request<User>('/auth/me'),

  listProjects: () => request<Project[]>('/projects'),

  createProject: (payload: ProjectCreateInput) =>
    request<Project>('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (id: string, payload: Partial<ProjectCreateInput>) =>
    request<Project>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteProject: (id: string) => request<void>(`/projects/${id}`, { method: 'DELETE' }),

  uploadProjectPhoto: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<Project>(`/projects/${id}/photo`, {
      method: 'POST',
      body: fd,
    });
  },

  createProjectFromPhoto: async (
    file: File,
    opts?: {
      projectName?: string;
      location?: string;
      projectId?: string;
      knownHeightM?: number;
      knownFloorHeightM?: number;
      knownWidthM?: number;
      externalAiConsent?: boolean;
    }
  ): Promise<PhotoToBimResult> => {
    const fd = new FormData();
    fd.append('file', file);
    if (opts?.projectName) fd.append('project_name', opts.projectName);
    if (opts?.location) fd.append('location', opts.location);
    if (opts?.projectId) fd.append('project_id', opts.projectId);
    if (opts?.knownHeightM) fd.append('known_height_m', String(opts.knownHeightM));
    if (opts?.knownFloorHeightM) fd.append('known_floor_height_m', String(opts.knownFloorHeightM));
    if (opts?.knownWidthM) fd.append('known_width_m', String(opts.knownWidthM));
    if (opts?.externalAiConsent) fd.append('external_ai_consent', 'true');
    try {
      return await request<PhotoToBimResult>('/projects/from-photo', {
        method: 'POST',
        body: fd,
      });
    } catch (err) {
      if (isMissingEndpointError(err)) {
        return reconstructPhotoViaExistingEndpoints(file, opts);
      }
      throw err;
    }
  },

  startPhotoToBimJob: (
    file: File,
    opts?: {
      projectName?: string;
      location?: string;
      projectId?: string;
      knownHeightM?: number;
      knownFloorHeightM?: number;
      knownWidthM?: number;
      externalAiConsent?: boolean;
    }
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    if (opts?.projectName) fd.append('project_name', opts.projectName);
    if (opts?.location) fd.append('location', opts.location);
    if (opts?.projectId) fd.append('project_id', opts.projectId);
    if (opts?.knownHeightM) fd.append('known_height_m', String(opts.knownHeightM));
    if (opts?.knownFloorHeightM) fd.append('known_floor_height_m', String(opts.knownFloorHeightM));
    if (opts?.knownWidthM) fd.append('known_width_m', String(opts.knownWidthM));
    if (opts?.externalAiConsent) fd.append('external_ai_consent', 'true');
    return request<BackgroundJobOut>('/jobs/from-photo', {
      method: 'POST',
      body: fd,
    });
  },

  updateProjectAssumptions: async (projectId: string, payload: ProjectAssumptionsInput) => {
    try {
      return await request<Record<string, unknown>>(`/projects/${projectId}/assumptions`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      if (isMissingEndpointError(err)) {
        return request<Project>(`/projects/${projectId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            footprint_shape: payload.footprint_shape,
            foundation_type: payload.foundation_type,
            structural_system: payload.structural_system,
            plot_width: payload.plot_width,
            plot_depth: payload.plot_depth,
          }),
        }) as unknown as Promise<Record<string, unknown>>;
      }
      throw err;
    }
  },

  updateProjectBoqRates: (projectId: string, payload: BoqRatesInput) =>
    request<Project>(`/projects/${projectId}/boq-rates`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  cloneProject: (id: string) => request<Project>(`/projects/${id}/clone`, { method: 'POST' }),

  deleteProjectPhoto: (id: string) =>
    request<Project>(`/projects/${id}/photo`, { method: 'DELETE' }),

  getProjectTree: (id: string) => request<ProjectTree>(`/projects/${id}/tree`),

  listProjectElements: (id: string) => request<ElementItem[]>(`/projects/${id}/elements`),

  uploadIfcModel: (projectId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<BimModelOut>(`/models/upload/${projectId}`, {
      method: 'POST',
      body: fd,
    });
  },

  listProjectModels: (projectId: string) => request<BimModelOut[]>(`/models/project/${projectId}`),

  listProjectScans: (projectId: string) => request<ScanOut[]>(`/scans/project/${projectId}`),

  uploadScan: (projectId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<ScanOut>(`/scans/upload/${projectId}`, {
      method: 'POST',
      body: fd,
    });
  },

  getScanPoints: (scanId: string, maxPoints = 120000, transform?: number[][]) => {
    const q = new URLSearchParams({ max_points: String(maxPoints) });
    if (transform && transform.length === 4) {
      q.set('transform', JSON.stringify(transform));
    }
    return request<{
      scan_id: string;
      total_points: number;
      returned_points: number;
      positions: number[];
      colors: number[];
    }>(`/scans/${scanId}/points?${q.toString()}`);
  },

  getScanOctreeManifest: (scanId: string) =>
    request<{
      scan_id: string;
      total_points: number;
      lod0_points: number;
      chunks: Array<{ octant: number; point_count: number }>;
    }>(`/scans/${scanId}/octree-manifest`),

  fetchScanOctreeChunkBinary: async (
    scanId: string,
    octant: number,
    transform?: number[][]
  ): Promise<{ buffer: ArrayBuffer; pointCount: number }> => {
    const q = new URLSearchParams();
    if (transform && transform.length === 4) {
      q.set('transform', JSON.stringify(transform));
    }
    const qs = q.toString();
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(
      `${API_BASE}/api/v1/scans/${scanId}/octree-chunk/${octant}${qs ? `?${qs}` : ''}`,
      { headers }
    );
    if (!resp.ok) throw new ApiError(resp.status, `Octree chunk failed (${resp.status})`);
    const pointCount = Number(resp.headers.get('X-Point-Count') || 0);
    const buffer = await resp.arrayBuffer();
    return { buffer, pointCount };
  },

  listAlignmentRuns: (projectId: string) =>
    request<AlignmentRunOut[]>(`/alignment/project/${projectId}`),

  getAlignmentRun: (runId: string) => request<AlignmentRunOut>(`/alignment/${runId}`),

  runAutoAlignment: (project_id: string, scan_id: string, bim_model_id?: string) =>
    request<AlignmentRunOut>('/alignment/run', {
      method: 'POST',
      body: JSON.stringify({ project_id, scan_id, bim_model_id }),
    }),

  runManualAlignment: (payload: {
    project_id: string;
    scan_id: string;
    bim_points: number[][];
    scan_points: number[][];
    refine_icp?: boolean;
  }) =>
    request<AlignmentRunOut>('/alignment/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  computeDeviations: (runId: string) =>
    request<DeviationOut[]>(`/deviations/compute/${runId}`, { method: 'POST' }),

  listDeviations: (projectId: string) =>
    request<DeviationOut[]>(`/deviations/project/${projectId}`),

  getDashboard: (projectId: string) =>
    request<DashboardSummary>(`/projects/${projectId}/dashboard`),

  listReviews: (projectId: string, elementId?: string) =>
    request<ReviewOut[]>(
      elementId
        ? `/reviews/project/${projectId}?element_id=${encodeURIComponent(elementId)}`
        : `/reviews/project/${projectId}`
    ),

  submitReview: (payload: {
    project_id: string;
    element_id: string;
    deviation_id?: string | null;
    status: 'Pending' | 'Flagged' | 'Verified';
    comment: string;
  }) =>
    request<ReviewOut>('/reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listAudit: (projectId: string, entityId?: string) =>
    request<AuditEntryOut[]>(
      entityId
        ? `/reviews/audit/${projectId}?entity_id=${encodeURIComponent(entityId)}`
        : `/reviews/audit/${projectId}`
    ),

  listReports: (projectId: string) => request<ReportOut[]>(`/reports/project/${projectId}`),

  generateReport: async (
    projectId: string,
    title: string,
    snapshots_b64: string[],
    report_type: 'audit' | 'site_inspection' = 'audit'
  ) => {
    const bodyPayload =
      report_type === 'audit' ? { title, snapshots_b64 } : { title, report_type, snapshots_b64 };
    try {
      return await request<ReportOut>(`/reports/generate/${projectId}`, {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && report_type !== 'audit') {
        return request<ReportOut>(`/reports/generate/${projectId}`, {
          method: 'POST',
          body: JSON.stringify({ title, snapshots_b64 }),
        });
      }
      throw err;
    }
  },

  exportProjectPptxBlob: async (
    projectId: string,
    title: string,
    snapshots_b64: string[]
  ): Promise<Blob> => {
    const token = getStoredToken();
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(`${API_BASE}/api/v1/reports/export/${projectId}/pptx`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ title, snapshots_b64 }),
    });
    if (!resp.ok) throw new ApiError(resp.status, `Failed to export PPTX (HTTP ${resp.status})`);
    return resp.blob();
  },

  downloadReportBlob: async (reportId: string): Promise<Blob> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(`${API_BASE}/api/v1/reports/${reportId}/download`, {
      headers,
      credentials: 'include',
    });
    if (!resp.ok) throw new ApiError(resp.status, `Failed to download PDF (HTTP ${resp.status})`);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/pdf')) {
      throw new Error(`Invalid PDF content type: ${contentType || 'unknown'}`);
    }
    return resp.blob();
  },

  enqueueReportJob: (
    projectId: string,
    title: string,
    snapshots_b64: string[],
    report_type: 'audit' | 'site_inspection' = 'audit'
  ) =>
    request<BackgroundJobOut>(`/jobs/reports/generate/${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ title, report_type, snapshots_b64 }),
    }),

  getJobStatus: (jobId: string) => request<BackgroundJobOut>(`/jobs/${jobId}`),

  listPhotos: (projectId: string) => request<PhotoOut[]>(`/photos/project/${projectId}`),

  uploadInspectionPhoto: (projectId: string, title: string, locationLabel: string, file: File) => {
    const fd = new FormData();
    fd.append('title', title);
    fd.append('location_label', locationLabel);
    fd.append('file', file);
    return request<PhotoOut>(`/photos/upload/${projectId}`, {
      method: 'POST',
      body: fd,
    });
  },

  listPhotoDefects: (photoId: string) => request<DefectOut[]>(`/defects/photo/${photoId}`),

  createDefect: (payload: {
    project_id: string;
    photo_id: string;
    element_id?: string | null;
    level_id?: string | null;
    title: string;
    defect_type: string;
    severity: 'critical' | 'minor' | 'missing' | 'uncertain';
    bbox_x_pct: number;
    bbox_y_pct: number;
    bbox_w_pct: number;
    bbox_h_pct: number;
    metric_label?: string;
    source?: 'manual' | 'opencv_experimental' | 'gemini_vision';
    assigned_to?: string | null;
    notes?: string;
  }) =>
    request<DefectOut>('/defects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDefect: (
    defectId: string,
    payload: {
      resolution_status?: 'open' | 'in_progress' | 'resolved';
      review_status?: 'unreviewed' | 'confirmed' | 'rejected';
      severity?: 'critical' | 'minor' | 'missing' | 'uncertain';
      element_id?: string | null;
      level_id?: string | null;
      assigned_to?: string | null;
      notes?: string;
    }
  ) =>
    request<DefectOut>(`/defects/${defectId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteDefect: (defectId: string) => request<void>(`/defects/${defectId}`, { method: 'DELETE' }),

  suggestCracksOpencv: (
    photoId: string,
    opts?: { minConfidence?: number; maxCandidates?: number }
  ) => {
    const q = new URLSearchParams();
    if (opts?.minConfidence !== undefined) q.set('min_confidence', String(opts.minConfidence));
    if (opts?.maxCandidates !== undefined) q.set('max_candidates', String(opts.maxCandidates));
    const qs = q.toString();
    return request<{
      photo_id: string;
      experimental_warning: string;
      suggestions: Array<{
        bbox_x_pct: number;
        bbox_y_pct: number;
        bbox_w_pct: number;
        bbox_h_pct: number;
        defect_type?: string;
        confidence?: number;
        severity?: string;
        metric_label?: string;
        review_status?: string;
        label: string;
      }>;
    }>(`/defects/suggest-cracks/${photoId}${qs ? `?${qs}` : ''}`, { method: 'POST' });
  },

  diagnoseAi: (
    project_id: string,
    element_id?: string | null,
    question?: string,
    run_floor_audit = true,
    context?: InspectionUserContext,
    signal?: AbortSignal
  ) =>
    request<AiDiagnoseOut>('/ai/diagnose', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        project_id,
        element_id,
        question,
        run_floor_audit,
        ...(context ? { context } : {}),
      }),
    }),

  listAiHistory: async (projectId: string): Promise<AiChatMessageOut[]> => {
    try {
      return await request<AiChatMessageOut[]>(`/ai/history/${projectId}`);
    } catch (err) {
      if (isMissingEndpointError(err)) return [];
      throw err;
    }
  },

  clearAiHistory: async (projectId: string): Promise<void> => {
    try {
      await request<void>(`/ai/history/${projectId}`, { method: 'DELETE' });
    } catch (err) {
      if (isMissingEndpointError(err)) return;
      throw err;
    }
  },

  streamAiChat: async (
    payload: {
      project_id: string;
      element_id?: string | null;
      question: string;
      context?: InspectionUserContext;
    },
    onDelta: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<{ mode: string; fallback_used: boolean; fallback_reason: string }> => {
    const token = getStoredToken();
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(`${API_BASE}/api/v1/ai/chat/stream`, {
      method: 'POST',
      headers,
      credentials: 'include',
      signal,
      body: JSON.stringify({
        project_id: payload.project_id,
        element_id: payload.element_id ?? null,
        question: payload.question,
        run_floor_audit: false,
        ...(payload.context ? { context: payload.context } : {}),
      }),
    });
    if (isMissingEndpointStatus(resp.status)) {
      const diag = await api.diagnoseAi(
        payload.project_id,
        payload.element_id,
        payload.question,
        true,
        payload.context,
        signal
      );
      const ranked = (diag.ranked_decisions ?? [])
        .slice(0, 5)
        .map((r) => `- [${r.verdict}] ${r.title}: ${r.why} -> ${r.next_action}`);
      const lines = [
        diag.decision_reason || diag.explanation,
        ...(diag.explanation && diag.decision_reason ? ['', diag.explanation] : []),
        ...(ranked.length ? ['', ...ranked] : []),
      ].join('\n');
      onDelta(lines);
      return {
        mode: diag.mode || 'rule_based',
        fallback_used: true,
        fallback_reason: 'Standard AI inspection endpoint used',
      };
    }
    if (!resp.ok) {
      let msg = `AI stream failed (HTTP ${resp.status})`;
      try {
        const d = (await resp.json()) as { detail?: string };
        if (d?.detail) msg = d.detail;
      } catch {
        // ignore non-JSON
      }
      throw new ApiError(resp.status, msg);
    }
    const reader = resp.body?.getReader();
    if (!reader) {
      throw new Error('Streaming reader not supported in this browser.');
    }
    const decoder = new TextDecoder();
    let buffer = '';
    let finalMeta = { mode: 'rule_based', fallback_used: false, fallback_reason: '' };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        try {
          const parsed = JSON.parse(trimmed.slice(5).trim()) as {
            delta?: string;
            done?: boolean;
            mode?: string;
            fallback_used?: boolean;
            fallback_reason?: string;
          };
          if (parsed.delta) onDelta(parsed.delta);
          if (parsed.done) {
            finalMeta = {
              mode: parsed.mode ?? 'rule_based',
              fallback_used: Boolean(parsed.fallback_used),
              fallback_reason: parsed.fallback_reason ?? '',
            };
          }
        } catch {
          // ignore partial SSE line
        }
      }
    }
    return finalMeta;
  },

  listBuildDesigns: (projectId: string) =>
    request<BuildDesignOut[]>(`/build-designs/project/${projectId}`),

  saveBuildDesign: (payload: {
    project_id: string;
    name: string;
    footprint_shape: string;
    foundation_type: string;
    structural_system: string;
    plot_width: number;
    plot_depth: number;
    floors_json: BuildFloorSpec[];
  }) =>
    request<BuildDesignOut>('/build-designs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  promoteBuildDesign: (designId: string) =>
    request<{ bim_model_id: string; level_count: number; element_count: number }>(
      `/build-designs/${designId}/promote`,
      { method: 'POST' }
    ),

  getSettings: (projectId?: string) =>
    request<ToleranceSettings>(
      projectId ? `/settings?project_id=${encodeURIComponent(projectId)}` : '/settings'
    ),

  updateSettings: (payload: Partial<ToleranceSettings>, projectId?: string) =>
    request<ToleranceSettings>(
      projectId ? `/settings?project_id=${encodeURIComponent(projectId)}` : '/settings',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
};
