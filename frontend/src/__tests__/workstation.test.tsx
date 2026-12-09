import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { ElementItem, Project } from '../api/types';
import { WorkstationDashboardTab } from '../components/workstation/WorkstationDashboardTab';
import type { BuildingMeasurementsSummary } from '../viewer/buildingMeasurements';
import type { BuildingCostAnalysis } from '../viewer/materialCostEstimator';

vi.mock('../viewer/ThreeViewportPane', () => ({
  ThreeViewportPane: ({ paneId }: { paneId: string }) => (
    <div data-testid={`mock-viewport-${paneId}`} />
  ),
}));

vi.mock('../viewer/SharedCanvasHost', () => ({
  applyPanePreset: vi.fn(),
  zoomPane: vi.fn(),
  captureSharedViewportSnapshot: vi.fn(() => null),
}));

const UNSCANNED_PROJECT: Project = {
  id: 'proj-unscanned',
  name: 'Meridian Unscanned Test',
  category: 'Commercial',
  type_tag: 'Superstructure',
  location: 'Bengaluru',
  client: 'Test Client',
  footprint_shape: 'rectangle',
  foundation_type: 'raft',
  structural_system: 'rcc',
  plot_width: 16,
  plot_depth: 14,
  show_crane: false,
  is_demo: true,
  photo_path: null,
  health_score: 90,
  progress_4d: 50,
  rms_error_mm: null,
  telemetry_json: {},
  trend_4d_json: [25, 50],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  level_count: 2,
  element_count: 10,
  bim_model_count: 1,
  scan_count: 0,
};

const EMPTY_COST = {
  totalCostNumeric: 1_000_000,
  totalCostCompact: '₹10.0 L',
  concreteM3: 100,
  steelTonnes: 12,
  gfaM2: 400,
} as unknown as BuildingCostAnalysis;

const EMPTY_METRICS = {
  widthM: 16,
  depthM: 14,
  heightM: 7,
  pillarCount: 4,
  pillarSpansLabel: '4m x 4m',
} as unknown as BuildingMeasurementsSummary;

describe('BuildGuard AI Workstation Shell', () => {
  it('renders Sign In and Create Account workflow cleanly without demo bypasses', () => {
    render(<App />);
    expect(screen.getAllByText(/BuildGuard AI/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Sign in to Workstation/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Email Address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();

    const regTab = screen.getByRole('tab', { name: /Create Account/i });
    fireEvent.click(regTab);
    expect(screen.getByLabelText(/Full Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Workspace Role/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create account & Enter/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /^Sign In$/i }));
    expect(screen.getByRole('button', { name: /Sign in to Workstation/i })).toBeInTheDocument();
  });

  it('shows truthful zero deviations and 3D BIM twin badge when project has no scans', () => {
    const sampleElements: ElementItem[] = [
      {
        id: 'el-1',
        project_id: 'proj-unscanned',
        level_id: 'lvl-1',
        ifc_type: 'IfcColumn',
        category: 'Columns',
        name: 'L1 Column NE',
        planned_x: 0,
        planned_y: 1.75,
        planned_z: 0,
        dim_x: 0.45,
        dim_y: 3.5,
        dim_z: 0.45,
        ifc_global_id: 'guid-el-1',
        properties_json: {},
      },
    ];
    render(
      <WorkstationDashboardTab
        activeProject={UNSCANNED_PROJECT}
        levels={[]}
        elements={sampleElements}
        deviations={[]}
        latestRun={null}
        dashCounts={{}}
        completionPct={50}
        coveragePct={0}
        budgetUtilPct={40}
        spentCompact="₹4.0 L"
        scanPtsLabel="1 BIM parts"
        rmseMm={0}
        canEdit={true}
        activeCostAnalysis={EMPTY_COST}
        buildingMetrics={EMPTY_METRICS}
        pdfPending={false}
        showBuildingDimensions={false}
        showMeasurementsPanel={false}
        dashStyleMode="Realistic"
        activeCameraPreset="Iso"
        onSetSimpleTab={vi.fn()}
        onOpenCostModal={vi.fn()}
        onDownloadPdf={vi.fn()}
        onToggleBuildingDimensions={vi.fn()}
        onToggleMeasurementsPanel={vi.fn()}
        onSave3dSnapshot={vi.fn()}
        onSetActiveCameraPreset={vi.fn()}
        onToggleDashStyleMode={vi.fn()}
        onOpenFullscreen={vi.fn()}
        onUploadPhoto={vi.fn()}
        onSelectElementAndCompare={vi.fn()}
      />
    );

    expect(screen.getByText('No scan compared · 1 BIM parts')).toBeInTheDocument();
    expect(screen.getByText('3D BIM twin')).toBeInTheDocument();
    expect(screen.queryByText('Live scan')).not.toBeInTheDocument();
  });
});
