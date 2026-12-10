export type UserRole = 'admin' | 'engineer' | 'viewer';

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  email_verified?: boolean;
  external_ai_consent?: boolean;
  daily_ai_count?: number;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string | null;
  token_type: string;
  user: User;
  dev_verification_otp?: string | null;
}

export interface Project {
  id: string;
  name: string;
  category: string;
  type_tag: string;
  location: string;
  client: string;
  footprint_shape: string;
  foundation_type: string;
  structural_system: string;
  plot_width: number;
  plot_depth: number;
  show_crane: boolean;
  is_demo: boolean;
  is_sample?: boolean;
  reconstruction_confidence?: number | null;
  accuracy_note?: string | null;
  photo_path: string | null;
  health_score: number;
  progress_4d: number;
  rms_error_mm: number | null;
  telemetry_json: Record<string, unknown>;
  trend_4d_json: number[];
  boq_rates_json?: Record<string, number>;
  created_at: string;
  updated_at: string;
  level_count: number;
  element_count: number;
  scan_count: number;
  bim_model_count: number;
}

export interface ProjectCreateInput {
  name: string;
  category?: string;
  type_tag?: string;
  location?: string;
  client?: string;
  footprint_shape?: string;
  foundation_type?: string;
  structural_system?: string;
  plot_width?: number;
  plot_depth?: number;
  show_crane?: boolean;
  initial_floors?: number;
}

export interface LevelItem {
  id: string;
  project_id: string;
  floor_number: number;
  name: string;
  elevation_m: number;
  height_m: number;
  scale: number;
  stage: string;
}

export interface ElementItem {
  id: string;
  project_id: string;
  level_id: string | null;
  ifc_global_id: string | null;
  ifc_type: string;
  category: string;
  name: string;
  planned_x: number;
  planned_y: number;
  planned_z: number;
  dim_x: number;
  dim_y: number;
  dim_z: number;
  properties_json: Record<string, unknown>;
}

export interface ProjectTree {
  project: Project;
  levels: LevelItem[];
  bim_models: Array<{
    id: string;
    name: string;
    file_format: string;
    parse_status: string;
    element_count: number;
    level_count: number;
  }>;
  scans: Array<{
    id: string;
    name: string;
    file_format: string;
    point_count: number;
    upload_status: string;
  }>;
  reports: Array<{
    id: string;
    title: string;
    reviewer_name: string;
    created_at: string;
  }>;
}

export interface BimModelOut {
  id: string;
  project_id: string;
  name: string;
  file_format: string;
  file_size_bytes: number;
  schema_version: string | null;
  element_count: number;
  level_count: number;
  parse_status: string;
  parse_error: string | null;
}

export interface ScanOut {
  id: string;
  project_id: string;
  name: string;
  file_format: string;
  file_size_bytes: number;
  point_count: number;
  bounds_json: Record<string, number>;
  noise_sigma_mm: number | null;
  upload_status: string;
}

export interface AlignmentRunOut {
  id: string;
  project_id: string;
  bim_model_id: string | null;
  scan_id: string;
  method: string;
  status: string;
  progress_pct: number;
  fitness: number | null;
  inlier_rmse_m: number | null;
  transform_matrix_json: number[][];
  duration_ms: number | null;
  error_message: string | null;
}

export interface DeviationOut {
  id: string;
  project_id: string;
  element_id: string;
  scan_id: string;
  alignment_run_id: string;
  signed_offset_mm: number | null;
  abs_offset_mm: number | null;
  scanned_x: number | null;
  scanned_y: number | null;
  scanned_z: number | null;
  scan_noise_mm: number | null;
  coverage_ratio: number;
  point_count_near: number;
  status: 'match' | 'minor' | 'critical' | 'missing' | 'uncertain';
  computed_at: string;
  element_name: string;
  element_category: string;
}

export interface ToleranceSettings {
  id: string;
  project_id: string | null;
  match_threshold_mm: number;
  minor_threshold_mm: number;
  min_coverage_ratio: number;
  max_noise_mm: number;
  units: 'mm' | 'cm' | 'm';
  updated_at: string;
}

export interface DashboardSummary {
  project_id: string;
  is_demo: boolean;
  status_counts: Record<string, number>;
  level_progress: Array<{
    level_id: string;
    name: string;
    elevation_m: number;
    stage: string;
    element_count: number;
    match_count: number;
    flagged_count: number;
  }>;
  latest_alignment: {
    id: string;
    method: string;
    fitness: number | null;
    rmse_mm: number | null;
  } | null;
  recent_reviews: Array<{
    id: string;
    element_id: string;
    element_name: string;
    reviewer_name: string;
    status: string;
    comment: string;
    updated_at: string;
  }>;
}

export interface ReviewOut {
  id: string;
  project_id: string;
  element_id: string;
  deviation_id: string | null;
  reviewer_id: string | null;
  reviewer_name: string;
  element_name: string;
  status: 'Pending' | 'Flagged' | 'Verified';
  comment: string;
  created_at: string;
  updated_at: string;
}

export interface AuditEntryOut {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  user_name: string;
  details_json: Record<string, unknown>;
  created_at: string;
}

export interface ReportOut {
  id: string;
  project_id: string;
  title: string;
  reviewer_name: string;
  is_demo: boolean;
  summary_json: Record<string, unknown>;
  created_at: string;
}

export interface PhotoOut {
  id: string;
  project_id: string;
  element_id: string | null;
  title: string;
  location_label: string;
  width_px: number;
  height_px: number;
  image_url: string;
  created_at: string;
}

export interface DefectOut {
  id: string;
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
  metric_label: string;
  source: 'manual' | 'opencv_experimental' | 'gemini_vision';
  resolution_status?: 'open' | 'in_progress' | 'resolved';
  confidence?: number;
  review_status?: 'unreviewed' | 'confirmed' | 'rejected' | string;
  assigned_to?: string | null;
  notes: string;
  created_at: string;
}

export interface AiChatMessageOut {
  id: string;
  project_id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export interface BackgroundJobOut {
  id: string;
  project_id: string | null;
  job_type: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | string;
  progress_pct: number;
  message: string;
  result_json: Record<string, unknown>;
  error_message?: string | null;
}

export interface ProjectAssumptionsInput {
  floors: number;
  plot_width: number;
  plot_depth: number;
  floor_height_m: number;
  footprint_shape: string;
  structural_system: 'rcc' | 'steel' | 'composite';
  foundation_type: 'raft' | 'piles' | 'footings';
  wall_material: string;
}

export interface BoqRatesInput {
  concrete_inr_m3: number;
  steel_inr_tonne: number;
  glazing_inr_m2: number;
  finishing_inr_m2: number;
}

export type PersonaRole =
  'structural_engineer' | 'interior_qa' | 'project_manager' | 'safety_auditor';
export type SiteStage = 'foundation' | 'framing' | 'mep_fitout' | 'handover';
export type RiskPriority = 'safety' | 'schedule' | 'cost' | 'balanced';
export type StrictnessMode = 'strict' | 'standard' | 'lenient';

export interface InspectionUserContext {
  persona: PersonaRole;
  site_stage: SiteStage;
  priority_risk: RiskPriority;
  strictness: StrictnessMode;
  site_location?: string;
  weather_note?: string;
  constraints?: {
    custom_match_mm?: number | null;
    custom_minor_mm?: number | null;
    min_coverage_pct?: number;
    escalate_pending?: boolean;
  };
}

export interface DecisionFactor {
  factor: string;
  weight: number;
  impact: string;
}

export interface RankedDecision {
  rank: number;
  code: string;
  title: string;
  target: string;
  verdict: 'Verified' | 'Flagged' | 'Pending';
  score: number;
  why: string;
  next_action: string;
  factors: DecisionFactor[];
}

export interface AiFloorItemReport {
  element_id: string;
  name: string;
  category: string;
  ifc_type: string;
  dimensions_m: string;
  offset_mm: number | null;
  coverage_pct: number | null;
  scan_noise_mm: number | null;
  scan_status: string;
  status: 'Verified' | 'Flagged' | 'Pending';
  source: string;
  note: string;
  signed_off_by?: string | null;
  signed_off_at?: string | null;
}

export interface AiFloorReport {
  level_id: string | null;
  floor_number: number;
  floor_code: string;
  floor_name: string;
  floor_label: string;
  elevation_m: number;
  height_m: number;
  total_items: number;
  furniture_count: number;
  structural_count: number;
  verified_count: number;
  flagged_count: number;
  pending_count: number;
  status: 'Verified' | 'Flagged' | 'Pending';
  items: AiFloorItemReport[];
}

export interface AiDiagnoseOut {
  mode: 'gemini' | 'rule_based';
  fallback_used?: boolean;
  cache_hit?: boolean;
  badge: string;
  decision?: 'Verified' | 'Flagged' | 'Pending';
  decision_reason?: string;
  context_summary?: string;
  effective_tolerances?: {
    match_mm: number;
    minor_mm: number;
  };
  guardrail_notes?: string[];
  ranked_decisions?: RankedDecision[];
  verdict_counts?: {
    Verified: number;
    Flagged: number;
    Pending: number;
  };
  building_details?: {
    building_name: string;
    footprint_shape: string;
    foundation_type: string;
    structural_system: string;
    plot_width_m: number;
    plot_depth_m: number;
    total_height_m: number;
    floor_count: number;
    gross_floor_area_m2: number;
    concrete_m3: number;
    steel_tons: number;
    total_elements: number;
    furniture_count: number;
    pillar_count: number;
    pillar_span_range: string;
  };
  floor_reports?: AiFloorReport[];
  persisted_reviews?: number;
  summary_counts?: {
    match?: number;
    minor?: number;
    critical?: number;
    missing?: number;
    uncertain?: number;
    total_elements?: number;
    total_deviations?: number;
    photo_defects?: number;
  };
  explanation: string;
  facts: Record<string, unknown>;
}

export interface BuildFloorSpec {
  id: string;
  floorNumber: number;
  label: string;
  height: number;
  scale: number;
  stage: string;
  elements: Array<{
    id: string;
    name: string;
    type: string;
    x: number;
    z: number;
  }>;
}

export interface BuildDesignOut {
  id: string;
  project_id: string;
  name: string;
  footprint_shape: string;
  foundation_type: string;
  structural_system: string;
  plot_width: number;
  plot_depth: number;
  floors_json: BuildFloorSpec[];
  rough_concrete_m3: number;
  rough_steel_tons: number;
  gross_floor_area_m2: number;
  estimate_label: string;
  promoted_bim_model_id: string | null;
  created_at: string;
}

export interface PhotoDetectedDefectOut {
  id: string;
  element_id?: string | null;
  level_id?: string | null;
  title: string;
  defect_type: string;
  severity: 'critical' | 'minor' | 'missing' | 'uncertain' | string;
  metric_label: string;
  bbox_x_pct: number;
  bbox_y_pct: number;
  bbox_w_pct: number;
  bbox_h_pct: number;
  confidence?: number;
  review_status?: 'unreviewed' | 'confirmed' | 'rejected' | string;
  assigned_to?: string | null;
  notes: string;
  source: string;
}

export interface PhotoToBimResult {
  project: Project;
  bim_model_id: string;
  photo_id: string;
  analysis_mode: 'gemini_vision' | 'opencv_photogrammetry' | string;
  summary: string;
  floors: number;
  floor_height_m?: number;
  footprint_shape: string;
  structural_system: string;
  scaled?: boolean;
  scale_status?: 'calibrated' | 'unscaled' | string;
  confidence?: number;
  accuracy_note?: string;
  cost_label?: string;
  uncertainty_pct?: number;
  concrete_m3: number;
  steel_tonnes: number;
  glazing_m2: number;
  gross_floor_area_m2: number;
  estimated_cost_inr: number;
  estimated_cost_inr_low?: number;
  estimated_cost_inr_high?: number;
  estimated_cost_usd: number;
  estimated_cost_usd_low?: number;
  estimated_cost_usd_high?: number;
  defects: PhotoDetectedDefectOut[];
  disclaimer: string;
}
