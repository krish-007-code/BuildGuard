import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { AuthorizedImage } from '../components/AuthorizedImage';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoginGate } from '../components/LoginGate';
import { MaterialCostPanel } from '../components/MaterialCostPanel';
import { Modals } from '../components/Modals';
import { useWorkstationStore } from '../stores/useWorkstationStore';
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
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'StrongPass123!' } });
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

  it('blocks admin role option in LoginGate registration, supports OTP tab, and generates pillar rebar + plinth/top slabs', () => {
    render(<LoginGate />);
    fireEvent.click(screen.getByRole('tab', { name: /Create Account/i }));
    expect(screen.queryByRole('option', { name: /Admin/i })).toBeNull();
    expect(screen.getByRole('option', { name: /Structural Engineer/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Email \+ OTP/i }));
    expect(screen.getByRole('button', { name: /Send OTP/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Privacy & Terms/i }));
    expect(
      screen.getByRole('dialog', { name: /Privacy Policy and Engineering Terms/i })
    ).toBeInTheDocument();

    const preview = generateBuildPreviewElements(DEFAULT_BUILD_DRAFT, 'p-rebar-slab');
    expect(preview.some((el) => el.name.includes('Base Plinth Slab'))).toBe(true);
    expect(preview.some((el) => el.name.includes('Pillar Steel Rods'))).toBe(true);
  });
});
