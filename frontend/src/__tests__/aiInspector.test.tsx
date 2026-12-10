import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import type { AiDiagnoseOut, Project, ReviewOut } from '../api/types';
import { AiInspectorDrawer } from '../components/AiInspectorDrawer';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { App } from '../App';

const SAMPLE_PROJECT: Project = {
  id: 'proj-test-1',
  name: 'Skyline Villa A12',
  category: 'Residential',
  type_tag: 'Villa',
  location: 'Hyderabad',
  client: 'Demo Client',
  footprint_shape: 'rectangle',
  foundation_type: 'raft',
  structural_system: 'rcc',
  plot_width: 14,
  plot_depth: 10,
  show_crane: false,
  is_demo: true,
  photo_path: null,
  health_score: 88,
  progress_4d: 72,
  rms_error_mm: 2.1,
  telemetry_json: {},
  trend_4d_json: [18, 34, 52, 72],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  level_count: 2,
  element_count: 14,
  bim_model_count: 1,
  scan_count: 1,
};

function makeDiagnoseResponse(persona: string, strictness: string): AiDiagnoseOut {
  const isInterior = persona === 'interior_qa';
  return {
    mode: 'rule_based',
    fallback_used: true,
    badge: 'Deterministic Engine · Fallback Active (No API Key)',
    decision: 'Flagged',
    decision_reason: `Evaluated ${persona} under ${strictness} tolerances.`,
    context_summary: `${persona} · framing · balanced · ${strictness}`,
    guardrail_notes:
      strictness === 'lenient'
        ? ['Conflict guardrail: safety priority retains critical structural checks.']
        : [],
    effective_tolerances: {
      match_mm: strictness === 'strict' ? 3.0 : 5.0,
      minor_mm: strictness === 'strict' ? 15.0 : 25.0,
    },
    ranked_decisions: [
      {
        rank: 1,
        code: isInterior ? 'ITEM_FURN' : 'ITEM_COL',
        title: isInterior ? 'Sofa Set Offset (L2)' : 'C1 Corner Column (L1)',
        target: isInterior ? 'Sofa Set (L2 · Furniture)' : 'C1 Column (L1 · Columns)',
        verdict: 'Flagged',
        score: isInterior ? 94.2 : 89.5,
        why: isInterior
          ? 'Interior QA prioritizes Furniture during fitout checks.'
          : 'Structural Engineer prioritizes Columns during framing.',
        next_action: 'Inspect misalignment and capture verification scan.',
        factors: [{ factor: `Persona weight (${persona})`, weight: 1.6, impact: 'Primary focus' }],
      },
    ],
    explanation: 'Deterministic inspection finished across L1 and L2.',
    building_details: {
      building_name: 'Skyline Villa A12',
      footprint_shape: 'rectangle',
      foundation_type: 'raft',
      structural_system: 'rcc',
      plot_width_m: 14,
      plot_depth_m: 10,
      total_height_m: 7,
      floor_count: 2,
      gross_floor_area_m2: 280,
      concrete_m3: 92,
      steel_tons: 10.6,
      total_elements: 14,
      furniture_count: 3,
      pillar_count: 8,
      pillar_span_range: '4.5–6.0 m',
    },
    verdict_counts: { Verified: 10, Flagged: 2, Pending: 2 },
    persisted_reviews: 0,
    floor_reports: [
      {
        level_id: 'lvl-1',
        floor_number: 1,
        floor_code: 'L1',
        floor_name: 'Level 1',
        floor_label: 'Floor 1 (Ground)',
        elevation_m: 0,
        height_m: 3.5,
        total_items: 7,
        furniture_count: 1,
        structural_count: 6,
        verified_count: 5,
        flagged_count: 1,
        pending_count: 1,
        status: 'Flagged',
        items: [
          {
            element_id: 'el-1',
            name: 'C1 Column',
            category: 'Columns',
            ifc_type: 'IfcColumn',
            dimensions_m: '0.4 × 0.4 × 3.5',
            offset_mm: 8.4,
            coverage_pct: 91,
            scan_noise_mm: 1.2,
            scan_status: 'minor',
            status: 'Flagged',
            source: 'LiDAR',
            note: 'Offset exceeds 5.0 mm threshold',
          },
        ],
      },
    ],
    summary_counts: {
      match: 10,
      minor: 2,
      critical: 0,
      missing: 0,
      uncertain: 0,
      total_elements: 14,
      total_deviations: 12,
      photo_defects: 0,
    },
    facts: {},
  };
}

describe('BuildGuard AI Inspector & Accessibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('passes axe accessibility audit on sign-in landing screen', async () => {
    const { container } = render(<App />);
    const submitBtn = screen.getByRole('button', { name: /Sign in to Workstation/i });
    expect(submitBtn).toBeInTheDocument();

    const results = await axe.run(container, {
      preload: false,
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  }, 15000);

  it('dynamically updates ranked decisions when context changes, shows error alerts, handles Escape, and passes axe', async () => {
    const diagnoseSpy = vi
      .spyOn(api, 'diagnoseAi')
      .mockImplementation(async (_pid, _eid, _q, _audit, ctx) => {
        if (ctx?.strictness === 'lenient') {
          throw new Error('Simulated backend inspection timeout');
        }
        return makeDiagnoseResponse(
          ctx?.persona ?? 'structural_engineer',
          ctx?.strictness ?? 'standard'
        );
      });

    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const { container } = render(
      <QueryClientProvider client={qc}>
        <AiInspectorDrawer
          open={true}
          onClose={onClose}
          project={SAMPLE_PROJECT}
          selectedElement={null}
        />
      </QueryClientProvider>
    );

    // 1. Renders loading state initially & receives structural_engineer output
    await waitFor(() => expect(diagnoseSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/C1 Corner Column \(L1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Why:/i)).toBeInTheDocument();
    expect(screen.getByText(/Structural Engineer prioritizes Columns/i)).toBeInTheDocument();

    // 2. Changing persona dynamically updates ranked decision output
    fireEvent.change(screen.getByLabelText(/Role focus/i), {
      target: { value: 'interior_qa' },
    });
    await waitFor(() => expect(diagnoseSpy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Sofa Set Offset \(L2\)/i)).toBeInTheDocument();

    // 3. Error state displays generic sanitized alert without crashing or exposing internals
    fireEvent.change(screen.getByLabelText(/Tolerance mode/i), {
      target: { value: 'lenient' },
    });
    const alertBox = await screen.findByRole('alert');
    expect(alertBox).toHaveTextContent(/Unable to complete AI inspection right now/i);

    // 4. Axe accessibility audit on the open AI Inspector dialog passes with 0 violations
    const results = await axe.run(container, {
      preload: false,
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations).toEqual([]);

    // 5. Fullscreen splash video & focus restoration on Escape
    const closeBtn = screen.getByRole('button', { name: /Close AI Inspector/i });
    expect(document.activeElement).toBe(closeBtn);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders full-screen watermark-free splash video covering entire viewport', () => {
    const { container } = render(<App />);
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video?.className).toContain('object-cover');
    expect(video?.getAttribute('src')).toBe('/splash-construction.mp4');
  });

  it('optimistically updates Verify counters on Engineer sign-off and rolls back with toast on error', async () => {
    useWorkstationStore.setState({
      user: {
        id: 'u-eng',
        email: 'eng@buildguard.test',
        full_name: 'Priya Nair',
        role: 'engineer',
        is_active: true,
        email_verified: true,
        external_ai_consent: false,
        created_at: '2026-01-01T00:00:00Z',
      },
      toastMessage: null,
    });
    vi.spyOn(api, 'diagnoseAi').mockResolvedValue(
      makeDiagnoseResponse('structural_engineer', 'standard')
    );
    const submitSpy = vi
      .spyOn(api, 'submitReview')
      .mockResolvedValueOnce({
        id: 'rv-1',
        project_id: SAMPLE_PROJECT.id,
        element_id: 'el-1',
        deviation_id: null,
        reviewer_id: 'u-eng',
        reviewer_name: 'Priya Nair',
        element_name: 'C1 Column',
        status: 'Verified',
        comment: 'Field bolt check OK',
        created_at: '2026-01-02T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      } as ReviewOut)
      .mockRejectedValueOnce(new Error('403 Read-only starter project'));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AiInspectorDrawer
          open={true}
          onClose={() => {}}
          project={SAMPLE_PROJECT}
          selectedElement={null}
        />
      </QueryClientProvider>
    );

    // Wait for L1 item button "Verify C1 Column" (makeDiagnoseResponse has 1 item: Flagged)
    const verifyBtn = await screen.findByRole('button', { name: 'Verify C1 Column' });
    fireEvent.change(screen.getByLabelText('Sign-off note for C1 Column'), {
      target: { value: 'Field bolt check OK' },
    });
    fireEvent.click(verifyBtn);

    await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('ai-verdict-verified-count')).toHaveTextContent('1');
    expect(screen.getByTestId('ai-verdict-flagged-count')).toHaveTextContent('0');

    // Second sign-off fails -> rolls back counters & shows error toast
    fireEvent.click(screen.getByRole('button', { name: 'Flag C1 Column' }));
    await waitFor(() =>
      expect(useWorkstationStore.getState().toastMessage).toContain('Read-only starter project')
    );
    expect(screen.getByTestId('ai-verdict-verified-count')).toHaveTextContent('1');
    expect(screen.getByTestId('ai-verdict-flagged-count')).toHaveTextContent('0');
  });
});
