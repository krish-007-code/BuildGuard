import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api, getStoredToken, setStoredToken } from './api/client';
import type { ProjectCreateInput, ToleranceSettings } from './api/types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginGate } from './components/LoginGate';
import { SimpleWorkstation } from './components/SimpleWorkstation';
import { SplashScreen } from './components/SplashScreen';
import { useWorkstationStore } from './stores/useWorkstationStore';
import { generateBuildPreviewElements } from './viewer/buildDraftUtils';

const AiInspectorDrawer = lazy(() =>
  import('./components/AiInspectorDrawer').then((m) => ({ default: m.AiInspectorDrawer }))
);
const Modals = lazy(() => import('./components/Modals').then((m) => ({ default: m.Modals })));
const TopBar = lazy(() => import('./components/TopBar').then((m) => ({ default: m.TopBar })));
const ProjectBrowser = lazy(() =>
  import('./components/ProjectBrowser').then((m) => ({ default: m.ProjectBrowser }))
);
const ViewportHost = lazy(() =>
  import('./components/ViewportHost').then((m) => ({ default: m.ViewportHost }))
);
const PropertiesPalette = lazy(() =>
  import('./components/PropertiesPalette').then((m) => ({ default: m.PropertiesPalette }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

function WorkstationShell() {
  const qc = useQueryClient();
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [splashDone, setSplashDone] = useState(() => Boolean(getStoredToken()));
  const {
    uiMode,
    theme,
    user,
    setUser,
    activeProjectId,
    setActiveProjectId,
    selectedElementIds,
    hoveredElementName,
    statusHint,
    measuredFps,
    toastMessage,
    notify,
    openViewport,
    setVisualStyle,
    setDeviationMap,
    setPointCloudData,
    pointCloudChunks,
    setPointCloudChunks,
    appendPointCloudChunk,
    stressElements,
    setStressElements,
    buildDraft,
    buildDraftDirty,
    setSelectedElementIds,
    setHoveredElement,
    triggerCameraPreset,
    alignmentProgress,
    setAlignmentProgress,
  } = useWorkstationStore();
  const pcWorkerRef = useRef<Worker | null>(null);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const w = new Worker(new URL('./viewer/pointCloudWorker.ts', import.meta.url), {
      type: 'module',
    });
    pcWorkerRef.current = w;
    return () => {
      w.terminate();
      pcWorkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
  }, [theme]);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => notify(''), 3200);
    return () => clearTimeout(t);
  }, [toastMessage, notify]);

  // Pre-warm Render backend & hydrate project cache during intro splash so clicking Start opens immediately,
  // and keep free-tier hosting awake while the workstation tab remains open.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!getStoredToken() && !useWorkstationStore.getState().user) {
        const res = await api.prewarmDemoSession();
        if (cancelled || !res?.access_token) return;
        const projectsList = await api.listProjectsWithToken(res.access_token);
        if (cancelled || !projectsList?.length) return;
        qc.setQueryData(['projects'], projectsList);
        const firstPid = projectsList[0]?.id;
        if (firstPid) {
          const els = await api.listProjectElementsWithToken(firstPid, res.access_token);
          if (!cancelled && els) {
            qc.setQueryData(['project-elements', firstPid], els);
          }
        }
      } else {
        void api.probeHealth(15000);
      }
    })();
    const keepAliveTimer = window.setInterval(() => {
      void api.probeHealth(10000);
    }, 240_000);
    return () => {
      cancelled = true;
      window.clearInterval(keepAliveTimer);
    };
  }, [qc]);

  // Restore session if token exists
  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: api.me,
    enabled: Boolean(getStoredToken()) && !user,
  });

  useEffect(() => {
    const token = getStoredToken();
    if (token && meQuery.data && !user) setUser(meQuery.data);
    if (meQuery.isError) {
      setStoredToken(null);
      qc.removeQueries({ queryKey: ['auth-me'] });
    }
  }, [meQuery.data, meQuery.isError, user, setUser, qc]);

  const projectsQuery = useQuery({
    queryKey: ['projects'],
    queryFn: api.listProjects,
    enabled: Boolean(user),
  });

  const projects = projectsQuery.data ?? [];
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  useEffect(() => {
    if (activeProject && activeProject.id !== activeProjectId) {
      setActiveProjectId(activeProject.id);
    }
  }, [activeProject, activeProjectId, setActiveProjectId]);

  const treeQuery = useQuery({
    queryKey: ['project-tree', activeProject?.id],
    queryFn: () => api.getProjectTree(activeProject!.id),
    enabled: Boolean(user && activeProject?.id),
  });

  const elementsQuery = useQuery({
    queryKey: ['project-elements', activeProject?.id],
    queryFn: () => api.listProjectElements(activeProject!.id),
    enabled: Boolean(user && activeProject?.id),
  });

  const settingsQuery = useQuery({
    queryKey: ['settings', activeProject?.id],
    queryFn: () => api.getSettings(activeProject?.id),
    enabled: Boolean(user),
  });

  const scansQuery = useQuery({
    queryKey: ['project-scans', activeProject?.id],
    queryFn: () => api.listProjectScans(activeProject!.id),
    enabled: Boolean(user && activeProject?.id),
  });

  const runsQuery = useQuery({
    queryKey: ['alignment-runs', activeProject?.id],
    queryFn: () => api.listAlignmentRuns(activeProject!.id),
    enabled: Boolean(user && activeProject?.id),
  });

  const deviationsQuery = useQuery({
    queryKey: ['deviations', activeProject?.id],
    queryFn: () => api.listDeviations(activeProject!.id),
    enabled: Boolean(user && activeProject?.id),
  });

  const latestScan = scansQuery.data?.[0] ?? null;
  const latestRun =
    runsQuery.data?.find((r) => r.status === 'completed') ?? runsQuery.data?.[0] ?? null;

  const latestScanId = latestScan?.id ?? null;
  const latestRunTransform =
    latestRun?.status === 'completed' && latestRun.transform_matrix_json?.length === 4
      ? latestRun.transform_matrix_json
      : undefined;

  // Hydrate point cloud into shared 3D renderer: LOD0 first, then progressive octree binary chunks via Web Worker
  useEffect(() => {
    if (stressElements) return;
    if (!user || !latestScanId) {
      setPointCloudData(null);
      return;
    }
    let cancelled = false;
    api
      .getScanPoints(latestScanId, 120000, latestRunTransform)
      .then(async (res) => {
        if (cancelled) return;
        setPointCloudChunks([
          {
            positions: new Float32Array(res.positions),
            colors: new Float32Array(res.colors),
            pointCount: res.returned_points,
          },
        ]);

        // If scan exceeds LOD0 preview budget, stream full octant binary chunks off main thread
        if (res.total_points > res.returned_points && pcWorkerRef.current) {
          try {
            const manifest = await api.getScanOctreeManifest(latestScanId);
            if (cancelled) return;
            const worker = pcWorkerRef.current;
            for (const c of manifest.chunks) {
              if (cancelled || c.point_count <= 0) break;
              const { buffer, pointCount } = await api.fetchScanOctreeChunkBinary(
                latestScanId,
                c.octant,
                latestRunTransform
              );
              if (cancelled || pointCount <= 0) continue;
              const decoded = await new Promise<{
                positions: Float32Array;
                colors: Float32Array;
                pointCount: number;
              }>((resolveChunk) => {
                const onMsg = (ev: MessageEvent) => {
                  if (ev.data?.type === 'binary-chunk-decoded') {
                    worker.removeEventListener('message', onMsg);
                    resolveChunk(ev.data);
                  }
                };
                worker.addEventListener('message', onMsg);
                worker.postMessage({ type: 'decode-binary-chunk', buffer, pointCount }, [buffer]);
              });
              if (!cancelled) appendPointCloudChunk(decoded);
            }
          } catch {
            // LOD0 remains visible if octree streaming fails
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    user,
    latestScanId,
    latestRunTransform,
    stressElements,
    setPointCloudData,
    setPointCloudChunks,
    appendPointCloudChunk,
  ]);

  // Hydrate deviations map into 3D Heatmap renderer
  useEffect(() => {
    const devs = deviationsQuery.data ?? [];
    const map: Record<
      string,
      {
        element_id: string;
        status: 'match' | 'minor' | 'critical' | 'missing' | 'uncertain';
        abs_offset_mm: number | null;
        signed_offset_mm: number | null;
        scan_noise_mm: number | null;
        coverage_ratio: number;
      }
    > = {};
    for (const d of devs) {
      map[d.element_id] = d;
    }
    setDeviationMap(map);
  }, [deviationsQuery.data, setDeviationMap]);

  const createProjectMut = useMutation({
    mutationFn: (payload: ProjectCreateInput) => api.createProject(payload),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      setActiveProjectId(created.id);
      notify(`Created project "${created.name}".`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to create project.');
    },
  });

  const deleteProjectMut = useMutation({
    mutationFn: (id: string) => api.deleteProject(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      notify('Project deleted.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to delete project.');
    },
  });

  const uploadPhotoMut = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => api.uploadProjectPhoto(id, file),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      notify('Site cover photo uploaded.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to upload site photo.');
    },
  });

  const deletePhotoMut = useMutation({
    mutationFn: (id: string) => api.deleteProjectPhoto(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      notify('Site cover photo removed.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to remove site photo.');
    },
  });

  const updateSettingsMut = useMutation({
    mutationFn: (payload: Partial<ToleranceSettings>) =>
      api.updateSettings(payload, activeProject?.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      notify('Deviation thresholds saved.');
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to save tolerance settings.');
    },
  });

  const uploadIfcMut = useMutation({
    mutationFn: (file: File) => api.uploadIfcModel(activeProject!.id, file),
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', activeProject?.id] });
      openViewport('3d-view');
      notify(`Parsed IFC "${m.name}": ${m.level_count} levels, ${m.element_count} elements.`);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to parse IFC model.');
    },
  });

  const uploadScanMut = useMutation({
    mutationFn: (file: File) => api.uploadScan(activeProject!.id, file),
    onSuccess: (sc) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', activeProject?.id] });
      qc.invalidateQueries({ queryKey: ['project-scans', activeProject?.id] });
      openViewport('3d-view');
      setVisualStyle('Overlay');
      notify(
        `Indexed scan "${sc.name}" (${sc.point_count.toLocaleString()} pts, σ=${sc.noise_sigma_mm ?? '?'} mm).`
      );
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to upload or index scan.');
    },
  });

  async function handleLoadBenchmark() {
    if (!activeProject) return;
    notify('Generating 5-floor IFC + noisy PLY benchmark...');
    try {
      await api.loadDemoBenchmark(activeProject.id);
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['project-tree', activeProject.id] });
      qc.invalidateQueries({ queryKey: ['project-elements', activeProject.id] });
      qc.invalidateQueries({ queryKey: ['project-scans', activeProject.id] });
      qc.invalidateQueries({ queryKey: ['alignment-runs', activeProject.id] });
      qc.invalidateQueries({ queryKey: ['deviations', activeProject.id] });
      openViewport('split-compare');
      notify('Loaded 5-floor IFC + misaligned noisy scan. Click FPFH + ICP to align!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load 5-floor benchmark dataset.');
    }
  }

  async function handleRunAutoAlign() {
    if (!activeProject || !latestScan) {
      notify('Upload a scan or click Load 5F Benchmark first.');
      return;
    }
    let ws: WebSocket | null = null;
    try {
      const run = await api.runAutoAlignment(activeProject.id, latestScan.id);
      setAlignmentProgress({ jobId: run.id, stage: 'queued', progress: 5 });

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getStoredToken();
      ws = new WebSocket(
        `${wsProto}//${window.location.host}/api/v1/ws/jobs/${run.id}`,
        token ? ['buildguard.jwt', token] : undefined
      );
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { stage: string; progress: number };
          setAlignmentProgress({ jobId: run.id, stage: msg.stage, progress: msg.progress });
        } catch {
          // ignore
        }
      };

      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 300));
        const cur = await api.getAlignmentRun(run.id);
        setAlignmentProgress({ jobId: run.id, stage: cur.status, progress: cur.progress_pct });
        if (cur.status === 'completed') {
          await api.computeDeviations(cur.id);
          qc.invalidateQueries({ queryKey: ['alignment-runs', activeProject.id] });
          qc.invalidateQueries({ queryKey: ['deviations', activeProject.id] });
          qc.invalidateQueries({ queryKey: ['projects'] });
          setVisualStyle('Deviation Heatmap');
          openViewport('split-compare');
          notify(
            `Alignment complete: fitness=${cur.fitness?.toFixed(3)}, RMSE=${((cur.inlier_rmse_m ?? 0) * 1000).toFixed(1)} mm.`
          );
          return;
        }
        if (cur.status === 'failed') {
          notify(`Alignment failed: ${cur.error_message ?? 'Unknown error'}`);
          return;
        }
      }
      notify('Alignment is still running on the server; refresh shortly to see results.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to complete point-cloud alignment.');
    } finally {
      ws?.close();
      setAlignmentProgress(null);
    }
  }

  async function handleComputeDeviations() {
    if (!activeProject || !latestRun || latestRun.status !== 'completed') {
      notify('Run alignment first before computing deviations.');
      return;
    }
    try {
      const devs = await api.computeDeviations(latestRun.id);
      qc.invalidateQueries({ queryKey: ['deviations', activeProject.id] });
      setVisualStyle('Deviation Heatmap');
      notify(`Computed deviations for ${devs.length} elements.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to compute element deviations.');
    }
  }

  function handleToggleStressBenchmark() {
    if (stressElements) {
      setStressElements(null);
      setPointCloudChunks([]);
      setSelectedElementIds([]);
      setHoveredElement(null, null);
      setTimeout(() => triggerCameraPreset('Iso'), 80);
      notify('Exited 5k elements / 2M points performance test.');
      return;
    }
    const worker = pcWorkerRef.current;
    if (!worker) return;
    openViewport('3d-view');
    setVisualStyle('Overlay');
    setPointCloudChunks([]);
    notify('Generating 5,000 elements + 2,000,000 points in Web Worker...');
    const onMsg = (ev: MessageEvent) => {
      const msg = ev.data;
      if (msg?.type === 'stress-elements') {
        setStressElements(msg.elements);
        setTimeout(() => triggerCameraPreset('Iso'), 120);
      } else if (msg?.type === 'stress-point-chunk') {
        appendPointCloudChunk({
          positions: msg.positions,
          colors: msg.colors,
          pointCount: msg.pointCount,
        });
        if (msg.chunkIndex + 1 >= msg.totalChunks) {
          worker.removeEventListener('message', onMsg);
          notify('Loaded 5,000 instanced elements + 2,000,000 points (8 octant chunks).');
        }
      }
    };
    worker.addEventListener('message', onMsg);
    worker.postMessage({
      type: 'generate-stress-benchmark',
      elementCount: 5000,
      pointCount: 2000000,
    });
  }

  const draftElements = useMemo(
    () =>
      buildDraftDirty
        ? generateBuildPreviewElements(buildDraft, activeProject?.id ?? 'preview')
        : null,
    [buildDraftDirty, buildDraft, activeProject?.id]
  );

  if (!user) {
    return (
      <>
        <LoginGate autoEnterEnabled={splashDone} />
        {!splashDone && <SplashScreen onComplete={() => setSplashDone(true)} />}
      </>
    );
  }

  const dbElements = elementsQuery.data ?? [];
  const elements = stressElements ?? draftElements ?? dbElements;
  const totalRenderedPoints = pointCloudChunks.reduce((acc, c) => acc + c.pointCount, 0);
  const deviations = deviationsQuery.data ?? [];
  const selectedElement = elements.find((e) => e.id === selectedElementIds[0]) ?? null;
  const selectedDeviation = deviations.find((d) => d.element_id === selectedElement?.id) ?? null;

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-main)]">
      {uiMode === 'simple' ? (
        <SimpleWorkstation
          projects={projects}
          activeProject={activeProject}
          tree={treeQuery.data}
          elements={elements}
          deviations={deviations}
          latestRun={latestRun}
          onLoadBenchmark={handleLoadBenchmark}
          onRunAutoAlign={handleRunAutoAlign}
          onComputeDeviations={handleComputeDeviations}
          onDeleteProject={async (id) => {
            await deleteProjectMut.mutateAsync(id);
          }}
          onUploadPhoto={async (id, file) => {
            await uploadPhotoMut.mutateAsync({ id, file });
          }}
          onDeletePhoto={async (id) => {
            await deletePhotoMut.mutateAsync(id);
          }}
          onOpenAiInspector={() => setAiDrawerOpen(true)}
        />
      ) : (
        <Suspense
          fallback={
            <div role="status" aria-busy="true" className="p-6 type-body text-[var(--text-muted)]">
              Loading CAD Pro workstation...
            </div>
          }
        >
          <TopBar
            projects={projects}
            activeProject={activeProject}
            onLoadBenchmark={handleLoadBenchmark}
            onRunAutoAlign={handleRunAutoAlign}
            onComputeDeviations={handleComputeDeviations}
            onOpenAiInspector={() => setAiDrawerOpen(true)}
            onToggleStressBenchmark={handleToggleStressBenchmark}
            stressActive={Boolean(stressElements)}
          />

          {alignmentProgress && (
            <div className="min-h-[36px] px-4 py-1 bg-[var(--amber-soft)] border-b border-[var(--amber-border)] flex items-center gap-3 type-secondary cad-tabular shrink-0">
              <span className="font-bold text-[var(--amber-accent)]">
                Alignment ({alignmentProgress.stage}): {alignmentProgress.progress}%
              </span>
              <div className="flex-1 h-2 bg-[var(--bg-app)] rounded-[8px] overflow-hidden">
                <div
                  style={{ width: `${alignmentProgress.progress}%` }}
                  className="h-full bg-[var(--amber-accent)] cad-transition"
                />
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0 flex overflow-hidden">
            <ProjectBrowser projects={projects} tree={treeQuery.data} />
            <ViewportHost
              projects={projects}
              activeProject={activeProject}
              tree={treeQuery.data}
              elements={elements}
              deviations={deviations}
              onDeleteProject={async (id) => {
                await deleteProjectMut.mutateAsync(id);
              }}
              onUploadPhoto={async (id, file) => {
                await uploadPhotoMut.mutateAsync({ id, file });
              }}
              onOpenAiInspector={() => setAiDrawerOpen(true)}
            />
            <PropertiesPalette
              project={activeProject}
              selectedElement={selectedElement}
              selectionCount={selectedElementIds.length}
              selectedDeviation={selectedDeviation}
              onOpenAiInspector={() => setAiDrawerOpen(true)}
            />
          </div>

          {/* Bottom Status Bar */}
          <footer className="min-h-[36px] px-4 py-1 bg-[var(--bg-chrome)] border-t border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2 type-secondary text-[var(--text-muted)] shrink-0">
            <span className="truncate">{statusHint}</span>
            <div className="flex items-center gap-3 cad-tabular shrink-0">
              <span>El: {elements.length.toLocaleString('en-US')}</span>
              <span>Pts: {totalRenderedPoints.toLocaleString('en-US')}</span>
              <span>Sel: {selectedElementIds.length}</span>
              <span>Hover: {hoveredElementName ?? '—'}</span>
              <span>FPS: {measuredFps !== null ? `${measuredFps}` : '--'}</span>
            </div>
          </footer>
        </Suspense>
      )}

      <Suspense fallback={null}>
        <Modals
          onCreateProject={async (input) => {
            await createProjectMut.mutateAsync(input);
          }}
          settings={settingsQuery.data}
          onUpdateSettings={async (payload) => {
            await updateSettingsMut.mutateAsync(payload);
          }}
          onUploadIfc={async (file) => {
            await uploadIfcMut.mutateAsync(file);
          }}
          onUploadScan={async (file) => {
            await uploadScanMut.mutateAsync(file);
          }}
          onRunManualAlign={async (bim_points, scan_points, refine_icp) => {
            if (!activeProject || !latestScan) {
              notify('Upload a scan first.');
              return;
            }
            const res = await api.runManualAlignment({
              project_id: activeProject.id,
              scan_id: latestScan.id,
              bim_points,
              scan_points,
              refine_icp,
            });
            await api.computeDeviations(res.id);
            qc.invalidateQueries({ queryKey: ['alignment-runs', activeProject.id] });
            qc.invalidateQueries({ queryKey: ['deviations', activeProject.id] });
            setVisualStyle('Deviation Heatmap');
            notify(`Manual 3-pt alignment finished (fitness ${res.fitness?.toFixed(3)}).`);
          }}
        />
      </Suspense>

      {activeProject && aiDrawerOpen && (
        <Suspense fallback={null}>
          <AiInspectorDrawer
            open={aiDrawerOpen}
            onClose={() => setAiDrawerOpen(false)}
            project={activeProject}
            selectedElement={selectedElement}
          />
        </Suspense>
      )}

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="cad-panel-enter fixed bottom-6 right-4 z-50 px-4 py-3 bg-[var(--bg-panel)] border border-[var(--border-strong)] border-l-4 border-l-[var(--accent)] rounded-[12px] type-secondary font-bold"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <WorkstationShell />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
