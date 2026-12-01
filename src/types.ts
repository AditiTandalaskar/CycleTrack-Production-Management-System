export type RoleName =
  | 'operator'
  | 'supervisor'
  | 'manager'
  | 'plant_head'
  | 'owner';

export interface AuthUser {
  id: number;
  username: string;
  employee_code: string;
  full_name: string;
  role: RoleName;
  is_active: number;
  must_change_password: number;
}

export interface Machine {
  id: number;
  machine_code: string;
  machine_name: string;
  machine_type: 'CNC' | 'VMC';
  is_active: number;
}

export interface Job {
  id: number;
  job_code: string;
  part_name: string;
  vehicle_segment: 'Two-Wheeler' | 'Three-Wheeler' | 'Shared';
  is_active: number;
}

export interface Operation {
  id: number;
  operation_code: string;
  operation_name: string;
  machine_type: 'CNC' | 'VMC' | 'ANY';
  default_cycle_seconds: number;
  sort_order: number;
  is_active: number;
}

export interface JobOperationStandard {
  id: number;
  job_id: number;
  operation_id: number;
  cycle_time_seconds: number;
  job_code?: string;
  part_name?: string;
  operation_code?: string;
  operation_name?: string;
  operation_machine_type?: 'CNC' | 'VMC' | 'ANY';
  is_active: number;
}

export interface DowntimeReason {
  id: number;
  reason_code: string;
  reason_name: string;
  requires_note: number;
  is_active: number;
}

/** Cost rates, each from the month it starts (YYYY-MM) until the next change. */
export interface CostRateHistory {
  hour_rates: Array<{ machine_type: 'CNC' | 'VMC'; effective_month: string; hour_rate: number }>;
  part_rates: Array<{
    job_id: number;
    effective_month: string;
    material_cost_per_piece: number | null;
    selling_price_per_piece: number | null;
  }>;
}

export interface SystemSettings {
  id: number;
  company_name: string;
  productive_hours_per_shift: number;
  shift_duration_hours: number;
  retention_months: number;
  updated_at: string;
}

export interface OperatorOption {
  id: number;
  username: string;
  employee_code: string;
  full_name: string;
}

export interface MetaPayload {
  machines: Machine[];
  jobs: Job[];
  operations: Operation[];
  job_operation_standards: JobOperationStandard[];
  downtime_reasons: DowntimeReason[];
  settings: SystemSettings;
  operators: OperatorOption[];
}

export interface DowntimeEvent {
  id?: number;
  reason_id: number;
  reason_code?: string;
  reason_name?: string;
  requires_note?: number;
  duration_minutes: number;
  entered_value: number;
  entered_unit: 'minutes' | 'hours';
  note: string;
}

export interface CorrectionRequest {
  id: number;
  record_id: number;
  requested_by: number;
  requested_by_name?: string;
  requested_by_code?: string;
  request_reason: string;
  proposed_changes_summary: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  reviewed_by: number | null;
  reviewed_by_name?: string | null;
  review_note: string;
  requested_at: string;
  reviewed_at: string | null;
  completed_at: string | null;
  production_date?: string;
  shift_code?: 'DAY' | 'NIGHT';
  cycle_time_seconds?: number;
  target_quantity?: number;
  good_actual_qty?: number;
  rejected_qty?: number;
  total_downtime_minutes?: number;
  is_locked?: number;
  edit_window_open?: number;
  machine_code?: string;
  job_code?: string;
  part_name?: string;
  operation_code?: string;
}

export interface ProductionRecord {
  id: number;
  production_date: string;
  shift_code: 'DAY' | 'NIGHT';
  machine_id: number;
  machine_code: string;
  machine_name: string;
  machine_type: 'CNC' | 'VMC';
  job_id: number;
  job_code: string;
  part_name: string;
  vehicle_segment: string;
  operation_id: number;
  operation_code: string;
  operation_name: string;
  operator_id: number;
  operator_username: string;
  operator_code: string;
  operator_name: string;
  allocated_hours: number;
  cycle_time_seconds: number;
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_produced: number;
  production_efficiency: number | null;
  shortfall: number;
  above_target: number;
  reject_rate: number | null;
  hourly_target_rate: number | null;
  total_downtime_minutes: number;
  notes: string;
  review_flags: string | null;
  review_flag_list: Array<{ code: string; label: string }>;
  flags_reviewed_at: string | null;
  flags_review_note: string | null;
  flags_reviewed_by_name?: string | null;
  correction_request_used: number;
  edit_window_open: number;
  is_locked: number;
  submitted_at: string;
  updated_at: string;
  stoppages: DowntimeEvent[];
  correction_request: CorrectionRequest | null;
}

export interface AggregatedMetrics {
  record_count: number;
  total_target: number;
  total_good_output: number;
  total_rejects: number;
  total_produced: number;
  overall_production_efficiency: number | null;
  overall_reject_rate: number | null;
  total_shortfall: number;
  total_above_target: number;
  total_downtime_minutes: number;
  planned_minutes: number;
  run_minutes: number;
  availability: number | null;
  performance: number | null;
  quality: number | null;
  oee: number | null;
}

export interface ReliabilityMetrics {
  breakdown_count: number;
  breakdown_minutes: number;
  mttr_minutes: number | null;
  mtbf_minutes: number | null;
}

export interface ShiftAllocation {
  id: number;
  production_date: string;
  shift_code: 'DAY' | 'NIGHT';
  machine_id: number;
  machine_code: string;
  machine_type: string;
  job_id: number;
  job_code: string;
  part_name: string;
  operation_id: number;
  operation_code: string;
  operation_name: string;
  allocated_hours: number;
  allocated_by_name: string;
  note: string;
}

export interface CostMetrics {
  output_value: number;
  scrap_cost: number;
  downtime_cost: number;
  lost_sales_value: number;
  production_cost: number;
  cost_per_good_piece: number | null;
  records_missing_rates: number;
}

export interface DashboardCosts {
  summary: CostMetrics;
  by_month: Array<CostMetrics & { month: string }>;
  by_machine: Array<CostMetrics & { machine_id: number; machine_code: string; machine_type: string }>;
  by_part: Array<
    CostMetrics & {
      job_code: string;
      part_name: string;
      selling_price_per_piece: number | null;
      margin: number | null;
      margin_percent: number | null;
    }
  >;
  by_job_operation: Array<CostMetrics & { job_code: string; part_name: string; operation_code: string }>;
}

export interface DashboardPayload {
  /** Present only for the manager, plant head and owner. */
  costs: DashboardCosts | null;
  summary: AggregatedMetrics;
  shift_breakdown: Array<
    AggregatedMetrics & {
      production_date: string;
      shift_code: 'DAY' | 'NIGHT';
      machines_active: number;
      operators_active: number;
    }
  >;
  daily_trend: Array<
    AggregatedMetrics & {
      production_date: string;
    }
  >;
  machine_performance: Array<
    AggregatedMetrics &
      ReliabilityMetrics & {
        machine_id: number;
        machine_code: string;
        machine_name: string;
        machine_type: 'CNC' | 'VMC';
      }
  >;
  downtime_pareto: Array<{
    reason_code: string;
    reason_name: string;
    stoppage_count: number;
    total_minutes: number;
    share_percent: number;
    cumulative_percent: number;
  }>;
  reliability: ReliabilityMetrics;
  monthly_trend: Array<AggregatedMetrics & { month: string }>;
  shift_comparison: Array<AggregatedMetrics & { shift_code: 'DAY' | 'NIGHT'; operators_active: number }>;
  operator_performance: Array<
    AggregatedMetrics & {
      operator_code: string;
      operator_name: string;
      day_shifts: number;
      night_shifts: number;
      flagged_entries: number;
    }
  >;
  job_operation_analysis: Array<
    AggregatedMetrics & {
      job_code: string;
      part_name: string;
      operation_code: string;
      operation_name: string;
    }
  >;
  downtime_by_reason: Array<{
    reason_code: string;
    reason_name: string;
    stoppage_count: number;
    total_minutes: number;
  }>;
  pending_corrections: number;
}

export interface AuditLogEntry {
  id: number;
  entity_type: string;
  entity_id: number;
  action: string;
  actor_user_id: number;
  actor_username: string;
  actor_name: string;
  actor_role: string;
  before_json: string | null;
  after_json: string | null;
  reason: string;
  created_at: string;
}

export interface SupervisorPermissionSummary {
  supervisor_id: number;
  username: string;
  employee_code: string;
  full_name: string;
  is_active: number;
  permissions_granted: number;
  open_edit_windows: number;
  completed_edits: number;
  rejected_count: number;
  total_reviewed: number;
  allocations_count: number;
}

export interface SupervisorOperatorMatrixRow {
  supervisor_id: number;
  supervisor_code: string;
  supervisor_name: string;
  operator_id: number;
  operator_code: string;
  operator_name: string;
  permissions_granted: number;
  completed_edits: number;
  rejected_count: number;
  total_reviewed: number;
}

export interface OperatorPermissionSummary {
  operator_id: number;
  employee_code: string;
  full_name: string;
  total_requests: number;
  pending_count: number;
  permissions_granted: number;
  completed_edits: number;
  rejected_count: number;
}

export interface OwnerCorrectionLogRow extends CorrectionRequest {
  reviewed_by_code?: string | null;
}

export interface OwnerSplitAllocationRow extends ShiftAllocation {
  allocated_by_code?: string;
  created_at?: string;
}

export interface OwnerOversightPayload {
  supervisor_summary: SupervisorPermissionSummary[];
  supervisor_operator_matrix: SupervisorOperatorMatrixRow[];
  operator_permission_summary: OperatorPermissionSummary[];
  correction_requests: OwnerCorrectionLogRow[];
  split_allocations: OwnerSplitAllocationRow[];
}

export interface DailyShiftSummaryRow extends AggregatedMetrics {
  shift_code: 'DAY' | 'NIGHT';
  machines_active: number;
  operators_active: number;
}

export interface DailyMachineSummaryRow extends AggregatedMetrics {
  machine_code: string;
  machine_type: 'CNC' | 'VMC';
  jobs_run: string;
}

export interface DailyJobSummaryRow extends AggregatedMetrics {
  job_code: string;
  part_name: string;
  operation_code: string;
}

export interface DailyReportSnapshot {
  date: string;
  source_signature: string;
  summary: AggregatedMetrics & {
    machines_active: number;
    operators_active: number;
  };
  shift_breakdown: DailyShiftSummaryRow[];
  machine_breakdown: DailyMachineSummaryRow[];
  job_breakdown: DailyJobSummaryRow[];
  downtime_by_reason: Array<{
    reason_code: string;
    reason_name: string;
    stoppage_count: number;
    total_minutes: number;
  }>;
  notable_notes: Array<{
    shift_code: 'DAY' | 'NIGHT';
    machine_code: string;
    job_code: string;
    note: string;
  }>;
}

export interface MonthlyPeriodSummary {
  month: string;
  summary: AggregatedMetrics & {
    active_days: number;
    machines_active: number;
    operators_active: number;
    standard_hours_earned: number;
  };
  shift_breakdown: Array<AggregatedMetrics & { shift_code: 'DAY' | 'NIGHT' }>;
  downtime_by_reason: Array<{
    reason_code: string;
    reason_name: string;
    stoppage_count: number;
    total_minutes: number;
  }>;
  machine_performance: Array<
    AggregatedMetrics & {
      machine_code: string;
      machine_type: 'CNC' | 'VMC';
    }
  >;
  job_performance: Array<
    AggregatedMetrics & {
      job_code: string;
      part_name: string;
    }
  >;
}

export interface MonthlyComparisonSnapshot {
  month: string;
  compare_month: string;
  source_signature: string;
  current: MonthlyPeriodSummary;
  previous: MonthlyPeriodSummary;
  deltas: {
    good_output_delta: number;
    standard_hours_earned_delta: number;
    active_days_delta: number;
    target_delta: number;
    rejects_delta: number;
    shortfall_delta: number;
    downtime_minutes_delta: number;
    efficiency_pts_delta: number | null;
    reject_rate_pts_delta: number | null;
    record_count_delta: number;
  };
  downtime_comparison: Array<{
    reason_code: string;
    reason_name: string;
    current_minutes: number;
    previous_minutes: number;
    delta_minutes: number;
    current_stoppages: number;
    previous_stoppages: number;
  }>;
  machine_comparison: Array<{
    machine_code: string;
    machine_type: 'CNC' | 'VMC';
    current_good: number;
    current_target: number;
    current_efficiency: number | null;
    current_downtime_min: number;
    previous_good: number;
    previous_efficiency: number | null;
    previous_downtime_min: number;
    efficiency_delta_pts: number | null;
  }>;
}

export interface DailyAiReportBody {
  headline: string;
  summary_lines: string[];
  priority_actions: string[];
}

export interface MonthlyAiReportBody {
  executive_summary: string;
  what_went_well: string[];
  what_went_wrong: string[];
  downtime_root_causes: Array<{
    reason_name: string;
    impact_summary: string;
    recommended_fix: string;
  }>;
  growth_suggestions: Array<{
    focus_area: string;
    suggestion: string;
    expected_impact: string;
    owner_role: string;
  }>;
}

export interface StoredAiReport<T> {
  id: number;
  report_type: 'DAILY' | 'MONTHLY';
  period_key: string;
  compare_period_key: string;
  model_name: string;
  generated_by_name: string;
  generated_at: string;
  is_stale: boolean;
  report: T;
  number_check: NumberCheckResult;
}

export interface NumberCheckResult {
  numbers_checked: number;
  numbers_matched: number;
  unmatched: Array<{ raw: string; sentence: string }>;
}

export interface RecentDailyReportDigest {
  period_key: string;
  generated_at: string;
  generated_by_name: string;
  headline: string;
  summary_lines: string[];
}

export interface ReportsOverviewPayload {
  available_dates: string[];
  available_months: string[];
  selected_date: string;
  daily_snapshot: DailyReportSnapshot;
  daily_ai_report: StoredAiReport<DailyAiReportBody> | null;
  selected_month: string;
  compare_month: string;
  monthly_snapshot: MonthlyComparisonSnapshot;
  monthly_ai_report: StoredAiReport<MonthlyAiReportBody> | null;
  recent_daily_reports: RecentDailyReportDigest[];
}


export interface ForecastDailyPoint {
  date: string;
  value: number;
}

export interface ForecastRow {
  date: string;
  weekday: string;
  baseline: number;
  holt_winters: number;
  forecast: number;
}

export type ForecastPayload =
  | {
      status: 'not_enough_data';
      working_days_available: number;
      working_days_needed: number;
      days_left_out: ForecastDailyPoint[];
    }
  | {
      status: 'ok';
      horizon_days: number;
      working_days_available: number;
      working_days_needed: number;
      days_left_out: ForecastDailyPoint[];
      chosen_model: 'holt_winters' | 'baseline';
      typical_error_percent: number | null;
      backtest: {
        weeks_tested: number;
        days_tested: number;
        baseline_mape: number | null;
        holt_winters_mape: number | null;
      };
      history: ForecastDailyPoint[];
      forecast: ForecastRow[];
    };

/** Two forecasts: standard hours earned (shown first) and good pieces. */
export interface ForecastBundle {
  hours: ForecastPayload;
  pieces: ForecastPayload;
}

export interface ForecastExplanation {
  lines: string[];
  model_name: string;
  number_check: NumberCheckResult;
}
