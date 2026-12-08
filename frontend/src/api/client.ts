import type {
  AiDiagnoseOut,
  AlignmentRunOut,
  AuditEntryOut,
  BimModelOut,
  BuildDesignOut,
  BuildFloorSpec,
  DashboardSummary,
  DefectOut,
  DeviationOut,
  ElementItem,
  InspectionUserContext,
  PhotoOut,
  Project,
  ProjectCreateInput,
  ProjectTree,
  ReportOut,
  ReviewOut,
  ScanOut,
  ToleranceSettings,
  TokenResponse,
  User,
} from './types';

const TOKEN_KEY = 'bg_access_token';
const REFRESH_KEY = 'bg_refresh_token';
const API_BASE = (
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
let prewarmDemoPromise: Promise<TokenResponse | null> | null = null;

export function clearPrewarmedDemoSession(): void {
  prewarmDemoPromise = null;
}

export function consumePrewarmedDemoSession(): Promise<TokenResponse | null> | null {
  const p = prewarmDemoPromise;
  prewarmDemoPromise = null;
  return p;
}

async function tryRefreshAccessToken(): Promise<boolean> {
  const refresh = getStoredRefreshToken();
  if (!refresh) return false;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const resp = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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

async function request<T>(path: string, init: RequestInit = {}, allowRefresh = true): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const skipRefreshPaths = new Set(['/auth/login', '/auth/demo-session', '/auth/refresh']);
  const resp = await fetch(`${API_BASE}/api/v1${path}`, { ...init, headers });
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

  login: (email: string, password: string) =>
    request<TokenResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  demoSession: () =>
    request<TokenResponse>('/auth/demo-session', {
      method: 'POST',
    }),

  prewarmDemoSession: (): Promise<TokenResponse | null> => {
    if (!prewarmDemoPromise) {
      prewarmDemoPromise = fetch(`${API_BASE}/api/v1/auth/demo-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
        .then(async (resp) => (resp.ok ? ((await resp.json()) as TokenResponse) : null))
        .catch(() => null);
    }
    return prewarmDemoPromise;
  },

  listProjectsWithToken: async (token: string): Promise<Project[] | null> => {
    try {
      const resp = await fetch(`${API_BASE}/api/v1/projects`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return resp.ok ? ((await resp.json()) as Project[]) : null;
    } catch {
      return null;
    }
  },

  listProjectElementsWithToken: async (
    projectId: string,
    token: string
  ): Promise<ElementItem[] | null> => {
    try {
      const resp = await fetch(`${API_BASE}/api/v1/projects/${projectId}/elements`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return resp.ok ? ((await resp.json()) as ElementItem[]) : null;
    } catch {
      return null;
    }
  },

  logout: (): void => {
    const token = getStoredToken();
    const refresh = getStoredRefreshToken();
    clearPrewarmedDemoSession();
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

  loadDemoBenchmark: (projectId: string) =>
    request<{ bim_model_id: string; scan_id: string; truth_summary: Record<string, string> }>(
      `/alignment/demo-benchmark/${projectId}`,
      { method: 'POST' }
    ),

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

  generateReport: (projectId: string, title: string, snapshots_b64: string[]) =>
    request<ReportOut>(`/reports/generate/${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ title, snapshots_b64 }),
    }),

  downloadReportBlob: async (reportId: string): Promise<Blob> => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(`${API_BASE}/api/v1/reports/${reportId}/download`, { headers });
    if (!resp.ok) throw new ApiError(resp.status, 'Failed to download PDF');
    return resp.blob();
  },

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
    title: string;
    defect_type: string;
    severity: 'critical' | 'minor' | 'missing' | 'uncertain';
    bbox_x_pct: number;
    bbox_y_pct: number;
    bbox_w_pct: number;
    bbox_h_pct: number;
    metric_label?: string;
    source?: 'manual' | 'opencv_experimental';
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
      severity?: 'critical' | 'minor' | 'missing' | 'uncertain';
      notes?: string;
    }
  ) =>
    request<DefectOut>(`/defects/${defectId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteDefect: (defectId: string) => request<void>(`/defects/${defectId}`, { method: 'DELETE' }),

  suggestCracksOpencv: (photoId: string) =>
    request<{
      photo_id: string;
      experimental_warning: string;
      suggestions: Array<{
        bbox_x_pct: number;
        bbox_y_pct: number;
        bbox_w_pct: number;
        bbox_h_pct: number;
        label: string;
      }>;
    }>(`/defects/suggest-cracks/${photoId}`, { method: 'POST' }),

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
