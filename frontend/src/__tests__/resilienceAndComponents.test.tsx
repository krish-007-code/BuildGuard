import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import type { PhotoOut, PhotoToBimResult, Project } from '../api/types';
import { AuthorizedImage } from '../components/AuthorizedImage';
import { DefectVisionView } from '../components/DefectVisionView';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoginGate } from '../components/LoginGate';
import { MaterialCostPanel } from '../components/MaterialCostPanel';
import { Modals } from '../components/Modals';
import { ModelHealthPanel } from '../components/ModelHealthPanel';
import { WorkstationBuildAiTab } from '../components/workstation/WorkstationBuildAiTab';
import { WorkstationScanCompareTab } from '../components/workstation/WorkstationScanCompareTab';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { analyzeModelHealth } from '../utils/modelHealthCheck';
import { computeBuildingMeasurements } from '../viewer/buildingMeasurements';
import { computeBuildingMaterialCost } from '../viewer/materialCostEstimator';
import { ThreeViewportPane } from '../viewer/ThreeViewportPane';
import { DEFAULT_BUILD_DRAFT, generateBuildPreviewElements } from '../viewer/buildDraftUtils';

describe('Resilience & UI Component Safety', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkstationStore.setState({ user: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders accessible role="img" fallback, resolves Bearer blob URL, and revokes on unmount', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(api, 'fetchAuthorizedBlobUrl')
      .mockResolvedValue('blob:http://localhost/photo-123');

    const { unmount } = render(
      <AuthorizedImage src="/api/v1/photos/p1/image" alt="Site Shear Wall" className="h-24 w-24" />
    );
    expect(screen.getByRole('img', { name: 'Site Shear Wall' })).toBeInTheDocument();

    await waitFor(() => {
      const img = screen.getByRole('img', { name: 'Site Shear Wall' }) as HTMLImageElement;
      expect(img.tagName).toBe('IMG');
      expect(img.src).toContain('blob:http://localhost/photo-123');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:http://localhost/photo-123');
  });

  it('marks failed AuthorizedImage requests cleanly without throwing', async () => {
    vi.spyOn(api, 'fetchAuthorizedBlobUrl').mockRejectedValue(new Error('404 Not Found'));
    render(<AuthorizedImage src="/api/v1/photos/missing/image" alt="Missing Wall Photo" />);
    await waitFor(() => {
      expect(
        screen.getByRole('img', { name: 'Missing Wall Photo (unavailable)' })
      ).toBeInTheDocument();
    });
  });

  it('catches runtime render crashes inside ErrorBoundary and displays alert recovery UI', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Crashy = () => {
      throw new Error('Three.js WebGL context lost');
    };
    render(
      <ErrorBoundary>
        <Crashy />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Three.js WebGL context lost');
    expect(screen.getByRole('button', { name: 'Reload Workstation' })).toBeInTheDocument();
  });

  it('handles LoginGate sign-in and account registration with clear error alerts', async () => {
    const loginSpy = vi
      .spyOn(api, 'login')
      .mockRejectedValueOnce(new Error('Invalid email or password'))
      .mockResolvedValueOnce({
        access_token: 'tok_abc',
        refresh_token: 'ref_abc',
        token_type: 'bearer',
        user: {
          id: 'u1',
          email: 'priya@buildguard.io',
          full_name: 'Priya Nair',
          role: 'engineer',
          is_active: true,
          created_at: '2026-12-08T00:00:00Z',
        },
      });

    render(<LoginGate />);
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'priya@buildguard.io' },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'wrongpass' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in to Workstation/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');

    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'EngineerPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in to Workstation/i }));
    await waitFor(() => {
      expect(useWorkstationStore.getState().user?.email).toBe('priya@buildguard.io');
    });
    expect(loginSpy).toHaveBeenCalledTimes(2);
  });

  it('registers new user accounts via Create Account tab cleanly', async () => {
    useWorkstationStore.getState().setUser(null);
    const registerSpy = vi.spyOn(api, 'register').mockResolvedValue({
      access_token: 'reg_tok',
      refresh_token: 'reg_ref',
      token_type: 'bearer',
      user: {
        id: 'u-reg',
        email: 'arjun@site.in',
        full_name: 'Arjun Rao',
        role: 'engineer',
        is_active: true,
        created_at: '2026-12-08T00:00:00Z',
      },
    });

    render(<LoginGate />);
    fireEvent.click(screen.getByRole('tab', { name: /Create Account/i }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Arjun Rao' } });
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'arjun@site.in' },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.change(screen.getByLabelText(/Confirm Password/i), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create account & Enter/i }));

    await waitFor(() => {
      expect(useWorkstationStore.getState().user?.id).toBe('u-reg');
    });
    expect(registerSpy).toHaveBeenCalledTimes(1);
  });

  it('switches MaterialCostPanel currency/tier and neutralizes CSV formula injection payloads', async () => {
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-csv');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    let capturedBlob: Blob | null = null;
    createUrlSpy.mockImplementation((obj) => {
      capturedBlob = obj as Blob;
      return 'blob:mock-csv';
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      <MaterialCostPanel
        project={{
          id: 'p-csv',
          name: '=CMD|calc',
          category: 'Commercial',
          type_tag: 'RCC',
          location: 'Site',
          client: 'Owner',
          is_demo: false,
          footprint_shape: 'rectangle',
          foundation_type: 'raft',
          structural_system: 'rcc',
          plot_width: 12,
          plot_depth: 10,
          show_crane: true,
          photo_path: null,
          health_score: 95,
          progress_4d: 50,
          rms_error_mm: 2.0,
          telemetry_json: {},
          trend_4d_json: [],
          level_count: 1,
          element_count: 1,
          scan_count: 0,
          bim_model_count: 0,
          created_at: '2026-12-08T00:00:00Z',
          updated_at: '2026-12-08T00:00:00Z',
        }}
        levels={[]}
        elements={[
          {
            id: 'e1',
            project_id: 'p-csv',
            level_id: null,
            ifc_global_id: null,
            ifc_type: 'IfcSlab',
            category: 'Slabs',
            name: '+SUM(1,2)',
            planned_x: 0,
            planned_y: 0,
            planned_z: 0,
            dim_x: 12,
            dim_y: 0.25,
            dim_z: 10,
            properties_json: {},
          },
        ]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'USD' }));
    expect(screen.getByText(/\/m²$/)).toHaveTextContent('$');

    fireEvent.click(screen.getByRole('button', { name: /premium/i }));
    expect(screen.getAllByText(/Premium tier/).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /Export BOQ CSV/i }));
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(capturedBlob).not.toBeNull();
    const csvText = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.readAsText(capturedBlob!);
    });
    expect(csvText).toContain("'=CMD|calc");
    expect(csvText).toContain('Predicted Cost (USD)');
    revokeSpy.mockRestore();
  });

  it('syncs Modals tolerance settings and shows inline alerts on invalid settings or manual points', async () => {
    useWorkstationStore.setState({
      settingsModalOpen: true,
      manualAlignModalOpen: false,
      createModalMode: null,
      ifcUploadModalOpen: false,
      scanUploadModalOpen: false,
    });
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);
    const onRunManualAlign = vi.fn().mockResolvedValue(undefined);

    render(
      <Modals
        onCreateProject={vi.fn()}
        settings={{
          id: 's1',
          project_id: 'p1',
          match_threshold_mm: 8,
          minor_threshold_mm: 32,
          min_coverage_ratio: 0.4,
          max_noise_mm: 15,
          units: 'mm',
          updated_at: '2026-12-08T00:00:00Z',
        }}
        onUpdateSettings={onUpdateSettings}
        onUploadIfc={vi.fn()}
        onUploadScan={vi.fn()}
        onRunManualAlign={onRunManualAlign}
      />
    );

    const matchInput = screen.getByLabelText('Match threshold millimeters') as HTMLInputElement;
    const minorInput = screen.getByLabelText('Minor threshold millimeters') as HTMLInputElement;
    expect(matchInput.value).toBe('8');
    expect(minorInput.value).toBe('32');

    // Invalid ordering (minor <= match) renders inline alert without calling API
    fireEvent.change(minorInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save thresholds' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Minor threshold (mm) must be greater than Match threshold (mm).'
    );
    expect(onUpdateSettings).not.toHaveBeenCalled();

    // Valid manual alignment rejects malformed JSON cleanly via inline alert
    act(() => {
      useWorkstationStore.setState({ settingsModalOpen: false, manualAlignModalOpen: true });
    });
    const bimInput = await screen.findByLabelText('3 BIM points');
    fireEvent.change(bimInput, { target: { value: 'not-valid-json' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply 3-point alignment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid coordinate format');
    expect(onRunManualAlign).not.toHaveBeenCalled();
  });

  it('blocks admin role option in LoginGate registration, supports Forgot Password reset, and generates pillar rebar + plinth/top slabs', () => {
    render(<LoginGate />);
    fireEvent.click(screen.getByRole('tab', { name: /Create Account/i }));
    expect(screen.queryByRole('option', { name: /Admin/i })).toBeNull();
    expect(screen.getByRole('option', { name: /Structural Engineer/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /^Sign In$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Forgot password\?/i }));
    expect(screen.getByRole('button', { name: /Send Reset Instructions/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to Sign In/i }));

    fireEvent.click(screen.getByRole('button', { name: /Privacy & Terms/i }));
    expect(
      screen.getByRole('dialog', { name: /Privacy Policy and Engineering Terms/i })
    ).toBeInTheDocument();

    const preview = generateBuildPreviewElements(DEFAULT_BUILD_DRAFT, 'p-rebar-slab');
    expect(preview.some((el) => el.name.includes('Base Plinth Slab'))).toBe(true);
    expect(preview.some((el) => el.name.includes('Pillar Steel Rods'))).toBe(true);
  });

  it('enables Photo-to-BIM & Upload buttons on file selection, renders error/result states, and draws non-overlapping numbered OpenCV markers', async () => {
    useWorkstationStore.setState({
      user: {
        id: 'u-eng-3',
        email: 'eng3@buildguard.test',
        full_name: 'Eng Three',
        role: 'engineer',
        is_active: true,
        email_verified: true,
        external_ai_consent: false,
        created_at: '2026-01-01T00:00:00Z',
      },
    });
    const proj: Project = {
      id: 'proj-dv-1',
      name: 'Wall Block A',
      category: 'Commercial',
      type_tag: 'RCC',
      location: 'Site A',
      client: 'Client',
      footprint_shape: 'rectangle',
      foundation_type: 'raft',
      structural_system: 'rcc',
      plot_width: 14,
      plot_depth: 12,
      show_crane: false,
      is_demo: false,
      is_sample: false,
      photo_path: null,
      health_score: 90,
      progress_4d: 50,
      rms_error_mm: 2.0,
      telemetry_json: {},
      trend_4d_json: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      level_count: 2,
      element_count: 10,
      bim_model_count: 1,
      scan_count: 0,
    };
    const mockPhoto: PhotoOut = {
      id: 'ph-1',
      project_id: proj.id,
      element_id: null,
      title: 'Shear Wall',
      location_label: 'L1',
      image_url: '/api/v1/photos/ph-1/image',
      width_px: 800,
      height_px: 600,
      created_at: '2026-01-01T00:00:00Z',
    };
    vi.spyOn(api, 'listPhotos').mockResolvedValue([mockPhoto]);
    vi.spyOn(api, 'fetchAuthorizedBlobUrl').mockResolvedValue('blob:http://localhost/ph-1');
    vi.spyOn(api, 'listPhotoDefects').mockResolvedValue([]);
    vi.spyOn(api, 'startPhotoToBimJob')
      .mockRejectedValueOnce(new Error('This looks like a screenshot, upload a real site photo'))
      .mockResolvedValueOnce({
        id: 'job-photo-1',
        project_id: proj.id,
        job_type: 'photo_bim',
        status: 'queued',
        progress_pct: 10,
        message: 'Queued...',
        result_json: {},
      });
    vi.spyOn(api, 'getJobStatus').mockResolvedValue({
      id: 'job-photo-1',
      project_id: proj.id,
      job_type: 'photo_bim',
      status: 'completed',
      progress_pct: 100,
      message: '3D BIM model & defects ready',
      result_json: {
        project: proj,
        bim_model_id: 'bim-1',
        photo_id: 'ph-1',
        analysis_mode: 'opencv_photogrammetry',
        summary: '2F RCC rectangle.',
        floors: 2,
        footprint_shape: 'rectangle',
        structural_system: 'rcc',
        concrete_m3: 52,
        steel_tonnes: 6.1,
        glazing_m2: 18,
        gross_floor_area_m2: 336,
        estimated_cost_inr: 4500000,
        estimated_cost_inr_low: 3150000,
        estimated_cost_inr_high: 5850000,
        estimated_cost_usd: 53571,
        estimated_cost_usd_low: 37500,
        estimated_cost_usd_high: 69642,
        scaled: true,
        scale_status: 'calibrated',
        confidence: 0.72,
        defects: [],
        disclaimer: 'Not a substitute for a licensed structural/civil engineer survey.',
      } satisfies PhotoToBimResult,
    });
    vi.spyOn(api, 'suggestCracksOpencv').mockResolvedValue({
      photo_id: 'ph-1',
      experimental_warning: 'Candidate areas for human review.',
      suggestions: [
        {
          bbox_x_pct: 20,
          bbox_y_pct: 25,
          bbox_w_pct: 15,
          bbox_h_pct: 10,
          defect_type: 'Surface Crack / Linear Seam',
          confidence: 0.74,
          metric_label: 'Contrast 31.2% · Conf 74%',
          label: 'Candidate area for human review · Contrast 31.2%',
        },
        {
          bbox_x_pct: 21,
          bbox_y_pct: 26,
          bbox_w_pct: 12,
          bbox_h_pct: 9,
          defect_type: 'Void / Dark Zone',
          confidence: 0.62,
          metric_label: 'Contrast 26.0% · Conf 62%',
          label: 'Candidate area for human review · Contrast 26.0%',
        },
      ],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DefectVisionView project={proj} onOpenAiInspector={() => {}} />
      </QueryClientProvider>
    );

    const uploadBtn = screen.getByRole('button', { name: 'Upload photo' });
    const genBtn = screen.getByRole('button', { name: 'Generate 3D BIM + Cost + Defects' });
    expect(uploadBtn).toBeDisabled();
    expect(genBtn).toBeDisabled();

    const fileInput = screen.getByLabelText('Site inspection photo file');
    const file = new File([new Uint8Array([1, 2, 3])], 'wall_site.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(uploadBtn).toBeEnabled();
    expect(genBtn).toBeEnabled();

    // First click fails with screenshot error -> renders explicit alert banner
    fireEvent.click(genBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This looks like a screenshot, upload a real site photo'
    );

    // Re-pick valid photo & click Generate -> renders Result Panel with 0-defect empty state
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(genBtn);
    const region = await screen.findByRole('region', {
      name: 'DefectVision Photo-to-BIM Result',
    });
    expect(region).toHaveTextContent('0 candidate defects detected on this photo surface');

    // Run OpenCV Crack Suggest -> draws compact numbered markers & side list
    const cvBtn = await screen.findByRole('button', {
      name: 'OpenCV Crack Suggest (Experimental)',
    });
    fireEvent.click(cvBtn);
    const m1 = await screen.findByRole('button', { name: 'OpenCV Candidate 1' });
    const m2 = await screen.findByRole('button', { name: 'OpenCV Candidate 2' });
    expect(m1).toHaveTextContent('1');
    expect(m2).toHaveTextContent('2');
    // Collision avoidance shifts overlapping marker #2 away from marker #1
    expect(m2.style.top).not.toBe(m1.style.top);

    const sideList = screen.getByRole('region', { name: 'OpenCV candidate markers list' });
    expect(sideList).toHaveTextContent('Candidate areas for human review (2)');
    expect(sideList).toHaveTextContent('Contrast 31.2%');
  });

  it('renders Scan & Compare empty state, RMSE quality, clickable filter tiles, tolerance presets, and 2D floor plan rotation with upright North arrow', () => {
    const onRunScanCompare = vi.fn();
    const onUpdateTolerances = vi.fn();
    const proj: Project = {
      id: 'proj-sc-1',
      name: 'Tower Block S',
      category: 'Commercial',
      type_tag: 'RCC',
      location: 'Hyderabad',
      client: 'Client S',
      footprint_shape: 'rectangle',
      foundation_type: 'raft',
      structural_system: 'rcc',
      plot_width: 16,
      plot_depth: 12,
      show_crane: false,
      is_demo: false,
      is_sample: false,
      photo_path: null,
      health_score: 92,
      progress_4d: 65,
      rms_error_mm: 3.8,
      telemetry_json: {},
      trend_4d_json: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      level_count: 1,
      element_count: 2,
      scan_count: 1,
      bim_model_count: 1,
    };
    const elements = [
      {
        id: 'el-1',
        project_id: 'proj-sc-1',
        level_id: 'lvl-1',
        ifc_global_id: 'g1',
        ifc_type: 'IfcColumn',
        category: 'Columns' as const,
        name: 'C1 Column',
        planned_x: 0,
        planned_y: 1.5,
        planned_z: 0,
        dim_x: 0.4,
        dim_y: 3,
        dim_z: 0.4,
        properties_json: { material: 'Concrete' },
      },
      {
        id: 'el-2',
        project_id: 'proj-sc-1',
        level_id: 'lvl-1',
        ifc_global_id: 'g2',
        ifc_type: 'IfcBeam',
        category: 'Beams' as const,
        name: 'B1 Critical Beam',
        planned_x: 2,
        planned_y: 2.9,
        planned_z: 0,
        dim_x: 4,
        dim_y: 0.4,
        dim_z: 0.3,
        properties_json: { material: 'Concrete' },
      },
    ];
    const levels = [
      {
        id: 'lvl-1',
        project_id: 'proj-sc-1',
        name: 'Ground Level',
        floor_number: 1,
        elevation_m: 0,
        height_m: 3,
        scale: 1,
        stage: 'structure',
      },
    ];
    const metrics = computeBuildingMeasurements(elements, proj, levels);
    const costAnalysis = computeBuildingMaterialCost(elements, proj, levels);

    const baseProps = {
      activeProject: proj,
      levels,
      elements,
      floorFilter: 'all',
      splitCompare: false,
      visualStyle: 'Deviation Heatmap' as const,
      activePlanFloor: 1,
      matchThresholdMm: 5,
      minorThresholdMm: 25,
      buildingMetrics: metrics,
      activeCostAnalysis: costAnalysis,
      showBuildingDimensions: false,
      showMeasurementsPanel: false,
      selectedElement: elements[0],
      selectedDeviation: null,
      currentReview: null,
      reviewComment: '',
      canEdit: true,
      reviewPending: false,
      pdfPending: false,
      onFilterFloor: vi.fn(),
      onSelectPreset: vi.fn(),
      onRunScanCompare,
      onUpdateTolerances,
      onOpenAiInspector: vi.fn(),
      onToggleDimensions: vi.fn(),
      onSave3dSnapshot: vi.fn(),
      onOpenCostModal: vi.fn(),
      onOpenFullscreen: vi.fn(),
      onSelectElement: vi.fn(),
      onChangeReviewComment: vi.fn(),
      onSubmitReview: vi.fn(),
      onDownloadPdf: vi.fn(),
    };

    const { rerender } = render(
      <WorkstationScanCompareTab {...baseProps} deviations={[]} latestRun={null} />
    );
    expect(screen.getByText('Run scan comparison to see results')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run Scan Comparison' }));
    expect(onRunScanCompare).toHaveBeenCalledTimes(1);

    rerender(
      <WorkstationScanCompareTab
        {...baseProps}
        latestRun={{
          id: 'run-1',
          project_id: 'proj-sc-1',
          bim_model_id: 'bm-1',
          scan_id: 'sc-1',
          method: 'fpfh_icp',
          status: 'completed',
          progress_pct: 100,
          inlier_rmse_m: 0.0038,
          fitness: 0.96,
          transform_matrix_json: [
            [1, 0, 0, 0],
            [0, 1, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1],
          ],
          duration_ms: 420,
          error_message: null,
        }}
        deviations={[
          {
            id: 'dev-1',
            project_id: 'proj-sc-1',
            element_id: 'el-1',
            scan_id: 'sc-1',
            alignment_run_id: 'run-1',
            signed_offset_mm: 2.1,
            abs_offset_mm: 2.1,
            scanned_x: 0.001,
            scanned_y: 1.5,
            scanned_z: 0.001,
            scan_noise_mm: 0.8,
            coverage_ratio: 0.94,
            point_count_near: 450,
            status: 'match',
            computed_at: '2026-01-01T00:00:00Z',
            element_name: 'C1 Column',
            element_category: 'Columns',
          },
          {
            id: 'dev-2',
            project_id: 'proj-sc-1',
            element_id: 'el-2',
            scan_id: 'sc-1',
            alignment_run_id: 'run-1',
            signed_offset_mm: 31.5,
            abs_offset_mm: 31.5,
            scanned_x: 2.018,
            scanned_y: 2.922,
            scanned_z: 0.009,
            scan_noise_mm: 1.2,
            coverage_ratio: 0.72,
            point_count_near: 310,
            status: 'critical',
            computed_at: '2026-01-01T00:00:00Z',
            element_name: 'B1 Critical Beam',
            element_category: 'Beams',
          },
        ]}
      />
    );

    expect(screen.getByText('3.8 mm')).toBeInTheDocument();
    expect(screen.getByText('Good')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Deviation breakdown stacked bar' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Strict 3mm' }));
    expect(onUpdateTolerances).toHaveBeenCalledWith(3, 15);

    const criticalTile = screen.getByRole('button', { name: /critical/i });
    expect(criticalTile).toHaveTextContent('1 (50%)');
    fireEvent.click(criticalTile);
    expect(criticalTile).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Clear status filter' })).toBeInTheDocument();

    // Verify 2D Floor Plan controls & upright North indicator in ThreeViewportPane
    useWorkstationStore.setState({ planRotationDeg: 0 });
    render(<ThreeViewportPane paneId="test-plan-2d" mode="plan" levels={levels} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rotate floor plan right 90 degrees' }));
    expect(screen.getByTestId('plan-rotation-readout')).toHaveTextContent('90°');
    const northImg = screen.getByRole('img', {
      name: 'North direction indicator rotated 90 degrees',
    });
    expect(northImg).toHaveTextContent('N');
    fireEvent.click(screen.getByRole('button', { name: 'Rotate floor plan left 90 degrees' }));
    expect(screen.getByTestId('plan-rotation-readout')).toHaveTextContent('0°');
  });

  it('catches view crashes in ErrorBoundary with Report issue diagnostics, checks Model Health warnings, and supports Build AI Undo/Redo', () => {
    // 1. ErrorBoundary + Report issue
    function ExplodingPanel({ shouldThrow }: { shouldThrow: boolean }) {
      if (shouldThrow) throw new Error('Simulated WebGL panel fault');
      return <div>Recovered Panel Content</div>;
    }
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary viewName="Build AI Workbench" compact>
        <ExplodingPanel shouldThrow />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Build AI Workbench recovered from an unexpected error'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
    expect(screen.getByText(/Diagnostic summary/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Simulated WebGL panel fault/).length).toBeGreaterThanOrEqual(2);

    rerender(
      <ErrorBoundary viewName="Build AI Workbench" compact>
        <ExplodingPanel shouldThrow={false} />
      </ErrorBoundary>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Recovered Panel Content')).toBeInTheDocument();
    errSpy.mockRestore();

    // 2. Model health check catches missing slab, floating beam, short column, and zero-size element
    const badLevels = [
      {
        id: 'l1',
        project_id: 'p-bad',
        floor_number: 1,
        name: 'L1',
        elevation_m: 0,
        height_m: 3.5,
        scale: 1,
        stage: 'structure',
      },
    ];
    const badElements = [
      {
        id: 'slab-base',
        project_id: 'p-bad',
        level_id: 'l1',
        ifc_global_id: 's0',
        ifc_type: 'IfcSlab',
        category: 'Slabs',
        name: 'Base Plinth Slab',
        planned_x: 0,
        planned_y: 0,
        planned_z: 0,
        dim_x: 10,
        dim_y: 0.25,
        dim_z: 10,
        properties_json: {},
      },
      {
        id: 'col-short',
        project_id: 'p-bad',
        level_id: 'l1',
        ifc_global_id: 'c1',
        ifc_type: 'IfcColumn',
        category: 'Columns',
        name: 'Short Column C1',
        planned_x: 0,
        planned_y: 1.0,
        planned_z: 0,
        dim_x: 0.4,
        dim_y: 2.0,
        dim_z: 0.4,
        properties_json: {},
      },
      {
        id: 'beam-float',
        project_id: 'p-bad',
        level_id: 'l1',
        ifc_global_id: 'b1',
        ifc_type: 'IfcBeam',
        category: 'Beams',
        name: 'Floating Beam B1',
        planned_x: 8,
        planned_y: 4.5,
        planned_z: 8,
        dim_x: 3,
        dim_y: 0.4,
        dim_z: 0.3,
        properties_json: {},
      },
      {
        id: 'wall-zero',
        project_id: 'p-bad',
        level_id: 'l1',
        ifc_global_id: 'w0',
        ifc_type: 'IfcWall',
        category: 'Walls',
        name: 'Degenerate Wall W0',
        planned_x: 2,
        planned_y: 1,
        planned_z: 2,
        dim_x: 0,
        dim_y: 2,
        dim_z: 0.2,
        properties_json: {},
      },
    ];
    const health = analyzeModelHealth(badElements, badLevels);
    expect(health.healthy).toBe(false);
    const codes = new Set(health.warnings.map((w) => w.code));
    expect(codes.has('MISSING_SLAB')).toBe(true);
    expect(codes.has('FLOATING_BEAM')).toBe(true);
    expect(codes.has('COLUMN_NOT_REACHING_SLAB')).toBe(true);
    expect(codes.has('ZERO_SIZE_ELEMENT')).toBe(true);

    render(<ModelHealthPanel elements={badElements} levels={badLevels} />);
    expect(screen.getByRole('region', { name: 'Model health check' })).toHaveTextContent(
      /structural warning/i
    );

    const healthyElements = generateBuildPreviewElements(DEFAULT_BUILD_DRAFT, 'p-ok');
    expect(analyzeModelHealth(healthyElements, badLevels).healthy).toBe(true);

    // 3. Build AI Undo/Redo history in store + WorkstationBuildAiTab toolbar
    act(() => {
      useWorkstationStore.setState({
        buildDraft: DEFAULT_BUILD_DRAFT,
        buildDraftDirty: false,
        buildHistoryPast: [],
        buildHistoryFuture: [],
      });
      useWorkstationStore.getState().setBuildDraft({ width: 24 });
    });
    expect(useWorkstationStore.getState().buildDraft.width).toBe(24);
    expect(useWorkstationStore.getState().buildHistoryPast).toHaveLength(1);

    const undoHandler = vi.fn(() => useWorkstationStore.getState().undoBuildDraft());
    const redoHandler = vi.fn(() => useWorkstationStore.getState().redoBuildDraft());
    const draftMetrics = computeBuildingMeasurements(healthyElements, null, badLevels);
    const draftCost = computeBuildingMaterialCost(healthyElements, null, badLevels);

    render(
      <WorkstationBuildAiTab
        levels={badLevels}
        canEdit
        buildName={DEFAULT_BUILD_DRAFT.name}
        buildShape={DEFAULT_BUILD_DRAFT.shape}
        buildWidth={24}
        buildDepth={DEFAULT_BUILD_DRAFT.depth}
        buildFloorHeight={DEFAULT_BUILD_DRAFT.floorHeight}
        buildPillarsPerFloor={DEFAULT_BUILD_DRAFT.pillarsPerFloor}
        buildFoundation={DEFAULT_BUILD_DRAFT.foundation}
        cementGrade={DEFAULT_BUILD_DRAFT.cementGrade}
        ironGrade={DEFAULT_BUILD_DRAFT.ironGrade}
        paintWallHex={DEFAULT_BUILD_DRAFT.paintWallHex}
        paintPillarHex={DEFAULT_BUILD_DRAFT.paintPillarHex}
        buildFloors={DEFAULT_BUILD_DRAFT.floors}
        totalHeightM="3.5"
        gfaM2={168}
        roughConcreteM3={20}
        roughSteelT={2.5}
        buildCostAnalysis={draftCost}
        buildingMetrics={draftMetrics}
        previewElements={healthyElements}
        canUndo
        canRedo={false}
        onUndo={undoHandler}
        onRedo={redoHandler}
        surroundings={{ trees: false, land: false, sky: false }}
        surroundingsOpen={false}
        showBuildingDimensions={false}
        showMeasurementsPanel={false}
        savePending={false}
        onSetBuildName={vi.fn()}
        onSetBuildShape={vi.fn()}
        onSetBuildWidth={vi.fn()}
        onSetBuildDepth={vi.fn()}
        onSetBuildFloorHeight={vi.fn()}
        onSetBuildPillarsPerFloor={vi.fn()}
        onSetBuildFoundation={vi.fn()}
        onSetCementGrade={vi.fn()}
        onSetIronGrade={vi.fn()}
        onSetPaintWallHex={vi.fn()}
        onSetPaintPillarHex={vi.fn()}
        onResetFloors={vi.fn()}
        onAddFloor={vi.fn()}
        onRemoveFloor={vi.fn()}
        onToggleFloorLayer={vi.fn()}
        onApplyAllLayers={vi.fn()}
        onToggleSurroundingsOpen={vi.fn()}
        onToggleSurroundingsOption={vi.fn()}
        onSaveAndPromote={vi.fn()}
        onOpenFullscreen={vi.fn()}
        onOpenCostModal={vi.fn()}
        onSave3dSnapshot={vi.fn()}
        onToggleDimensions={vi.fn()}
      />
    );

    const undoBtn = screen.getByRole('button', { name: 'Undo Build AI edit' });
    const redoBtn = screen.getByRole('button', { name: 'Redo Build AI edit' });
    expect(undoBtn).toBeEnabled();
    expect(redoBtn).toBeDisabled();
    expect(redoBtn).toHaveAttribute('title', 'Nothing to redo');

    fireEvent.click(undoBtn);
    expect(undoHandler).toHaveBeenCalledTimes(1);
    expect(useWorkstationStore.getState().buildDraft.width).toBe(DEFAULT_BUILD_DRAFT.width);

    act(() => {
      useWorkstationStore.getState().redoBuildDraft();
    });
    expect(useWorkstationStore.getState().buildDraft.width).toBe(24);
  });
});
