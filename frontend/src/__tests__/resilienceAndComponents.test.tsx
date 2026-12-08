import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, clearPrewarmedDemoSession } from '../api/client';
import { AuthorizedImage } from '../components/AuthorizedImage';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoginGate } from '../components/LoginGate';
import { MaterialCostPanel } from '../components/MaterialCostPanel';
import { Modals } from '../components/Modals';
import { useWorkstationStore } from '../stores/useWorkstationStore';

describe('Resilience & UI Component Safety', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearPrewarmedDemoSession();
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

  it('handles LoginGate demo session launch and displays error alerts on failure', async () => {
    vi.spyOn(api, 'probeHealth').mockResolvedValue(true);
    const demoSpy = vi
      .spyOn(api, 'demoSession')
      .mockRejectedValueOnce(new Error('Backend warming up'))
      .mockResolvedValueOnce({
        access_token: 'tok_abc',
        refresh_token: 'ref_abc',
        token_type: 'bearer',
        user: {
          id: 'u1',
          email: 'demo@buildguard.local',
          full_name: 'Demo Engineer',
          role: 'engineer',
          is_active: true,
          created_at: '2026-12-08T00:00:00Z',
        },
      });

    render(<LoginGate autoEnterEnabled={false} />);
    const btn = screen.getByRole('button', { name: /Start your construction/i });
    fireEvent.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Backend warming up');

    fireEvent.click(btn);
    await waitFor(() => {
      expect(useWorkstationStore.getState().user?.email).toBe('demo@buildguard.local');
    });
    expect(demoSpy).toHaveBeenCalledTimes(2);
  });

  it('opens instantaneously using pre-warmed demo session without blocking probeHealth', async () => {
    const probeSpy = vi.spyOn(api, 'probeHealth');
    const demoSpy = vi.spyOn(api, 'demoSession');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'warm_tok',
          refresh_token: 'warm_ref',
          token_type: 'bearer',
          user: {
            id: 'u-warm',
            email: 'demo@buildguard.local',
            full_name: 'Demo Engineer',
            role: 'engineer',
            is_active: true,
            created_at: '2026-12-08T00:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await api.prewarmDemoSession();
    render(<LoginGate autoEnterEnabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: /Start your construction/i }));

    await waitFor(() => {
      expect(useWorkstationStore.getState().user?.id).toBe('u-warm');
    });
    expect(probeSpy).not.toHaveBeenCalled();
    expect(demoSpy).not.toHaveBeenCalled();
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
});
