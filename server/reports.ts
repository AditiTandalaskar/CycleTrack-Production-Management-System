import { createHash } from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getDb } from './db.ts';
import { aggregateMetrics, type AggregatedMetrics } from './calculations.ts';
import {
  checkReportNumbers,
  dailyFactualTexts,
  monthlyFactualTexts,
  type NumberCheckResult,
} from './numberCheck.ts';
import { addDays, buildForecast, type ForecastResult } from './forecast.ts';

const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const PRIMARY_GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || FALLBACK_GEMINI_MODEL;

export class ReportError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface RawRecordRow {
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
  operation_id: number;
  operation_code: string;
  operation_name: string;
  operator_id: number;
  operator_code: string;
  operator_name: string;
  allocated_hours: number;
  cycle_time_seconds: number;
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  notes: string;
  updated_at: string;
}

interface DowntimeAggRow {
  reason_code: string;
  reason_name: string;
  stoppage_count: number;
  total_minutes: number;
}

export interface DailyShiftRow extends AggregatedMetrics {
  shift_code: 'DAY' | 'NIGHT';
  machines_active: number;
  operators_active: number;
}

export interface DailyMachineRow extends AggregatedMetrics {
  machine_code: string;
  machine_type: 'CNC' | 'VMC';
  jobs_run: string;
}

export interface DailyJobRow extends AggregatedMetrics {
  job_code: string;
  part_name: string;
  operation_code: string;
}

export interface DailySnapshot {
  date: string;
  source_signature: string;
  summary: AggregatedMetrics & {
    machines_active: number;
    operators_active: number;
  };
  shift_breakdown: DailyShiftRow[];
  machine_breakdown: DailyMachineRow[];
  job_breakdown: DailyJobRow[];
  downtime_by_reason: DowntimeAggRow[];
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
    /** Σ good pieces × standard cycle time ÷ 3600: output by work content, steady when the job mix changes. */
    standard_hours_earned: number;
  };
  shift_breakdown: Array<AggregatedMetrics & { shift_code: 'DAY' | 'NIGHT' }>;
  downtime_by_reason: DowntimeAggRow[];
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
  /** Numbers in the AI text compared with the snapshot the AI was given. */
  number_check: NumberCheckResult;
}

function parseJsonColumn<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

export function getPlantTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getPreviousMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return monthKey;
  }
  if (month === 1) {
    return `${year - 1}-12`;
  }
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith('CHANGE_ME') || apiKey === 'MY_GEMINI_API_KEY') {
    throw new ReportError(
      400,
      'Gemini API key is not configured. Add GEMINI_API_KEY to the .env file and restart the app to generate AI reports.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapGeminiError(err: unknown): ReportError {
  if (err instanceof ReportError) {
    return err;
  }
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const lower = rawMessage.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('invalid api key') || lower.includes('400')) {
    return new ReportError(
      400,
      'Gemini API rejected the request or API key. Please check GEMINI_API_KEY in the .env file.'
    );
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return new ReportError(
      403,
      'Gemini API permission denied. Please check your API key in the .env file.'
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new ReportError(
      429,
      'Gemini API quota limit reached. Please wait a moment or check your billing key in the .env file.'
    );
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return new ReportError(
      503,
      'Gemini AI service is temporarily busy due to high demand. Please click Generate again in a few seconds.'
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new ReportError(
      404,
      `Configured Gemini model (${PRIMARY_GEMINI_MODEL}) was not found or is unavailable.`
    );
  }
  return new ReportError(502, `AI report generation failed: ${rawMessage}`);
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  contents: string,
  config: NonNullable<Parameters<GoogleGenAI['models']['generateContent']>[0]['config']>
) {
  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: PRIMARY_GEMINI_MODEL, delayMs: 700 },
    { model: PRIMARY_GEMINI_MODEL, delayMs: 900 },
    { model: FALLBACK_GEMINI_MODEL, delayMs: 800 },
    { model: FALLBACK_GEMINI_MODEL, delayMs: 0 },
  ];

  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const { model, delayMs } = attempts[i];
    try {
      const requestConfig =
        model === PRIMARY_GEMINI_MODEL
          ? { ...config, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : config;
      const response = await ai.models.generateContent({
        model,
        contents,
        config: requestConfig,
      });
      return { response, modelUsed: model };
    } catch (err) {
      lastError = err;
      if (i < attempts.length - 1 && isTransientGeminiError(err)) {
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function queryRecordsByWhere(whereClause: string, params: Array<string | number>): Promise<RawRecordRow[]> {
  const db = getDb();
  return await db
    .prepare(
      `SELECT pr.id, pr.production_date, pr.shift_code,
              pr.machine_id, m.machine_code, m.machine_name, m.machine_type,
              pr.job_id, j.job_code, j.part_name,
              pr.operation_id, op.operation_code, op.operation_name,
              pr.operator_id, u.employee_code AS operator_code, u.full_name AS operator_name,
              pr.allocated_hours, pr.cycle_time_seconds, pr.target_quantity,
              pr.good_actual_qty, pr.rejected_qty, pr.total_downtime_minutes,
              pr.notes, pr.updated_at
       FROM production_records pr
       JOIN machines m ON m.id = pr.machine_id
       JOIN jobs j ON j.id = pr.job_id
       JOIN operations op ON op.id = pr.operation_id
       JOIN users u ON u.id = pr.operator_id
       WHERE ${whereClause}
       ORDER BY pr.production_date DESC, pr.shift_code ASC, m.machine_code ASC, pr.id DESC`
    )
    .all(...params) as unknown as RawRecordRow[];
}

async function queryDowntimeByRecordIds(recordIds: number[]): Promise<DowntimeAggRow[]> {
  if (recordIds.length === 0) {
    return [];
  }
  const db = getDb();
  const placeholders = recordIds.map(() => '?').join(',');
  return await db
    .prepare(
      `SELECT dr.reason_code, dr.reason_name,
              COUNT(de.id) AS stoppage_count,
              ROUND(SUM(de.duration_minutes), 2) AS total_minutes
       FROM downtime_events de
       JOIN downtime_reasons dr ON dr.id = de.reason_id
       WHERE de.record_id IN (${placeholders})
       GROUP BY dr.id, dr.reason_code, dr.reason_name
       ORDER BY total_minutes DESC`
    )
    .all(...recordIds) as unknown as DowntimeAggRow[];
}

/**
 * ai_reports.source_signature is VARCHAR(64). The readable signature of a
 * monthly comparison (two months joined) is longer than that, so we store a
 * SHA-256 hash, which is always 64 hex characters.
 */
function hashSignature(readable: string): string {
  return createHash('sha256').update(readable).digest('hex');
}

function computeSignature(rows: RawRecordRow[]): string {
  if (rows.length === 0) {
    return 'empty';
  }
  let goodSum = 0;
  let rejSum = 0;
  let targetSum = 0;
  let dtSum = 0;
  let latestUpdate = '';
  for (const r of rows) {
    goodSum += r.good_actual_qty;
    rejSum += r.rejected_qty;
    targetSum += r.target_quantity;
    dtSum += r.total_downtime_minutes;
    if (r.updated_at > latestUpdate) {
      latestUpdate = r.updated_at;
    }
  }
  return `${rows.length}:${targetSum}:${goodSum}:${rejSum}:${dtSum.toFixed(2)}:${latestUpdate}`;
}

export async function getAvailableReportPeriods(): Promise<{
  available_dates: string[];
  available_months: string[];
  latest_date: string;
  latest_month: string;
}> {
  const db = getDb();
  const dateRows = await db
    .prepare('SELECT DISTINCT production_date FROM production_records ORDER BY production_date DESC')
    .all() as Array<{ production_date: string }>;

  const monthRows = await db
    .prepare(
      `SELECT DISTINCT substr(production_date, 1, 7) AS month_key
       FROM production_records
       ORDER BY month_key DESC`
    )
    .all() as Array<{ month_key: string }>;

  const today = getPlantTodayDate();
  const thisMonth = today.slice(0, 7);

  const available_dates = dateRows.map((d) => d.production_date);
  const available_months = monthRows.map((m) => m.month_key);

  return {
    available_dates,
    available_months,
    latest_date: available_dates[0] ?? today,
    latest_month: available_months[0] ?? thisMonth,
  };
}

export async function buildDailyMetricsSnapshot(dateStr: string): Promise<DailySnapshot> {
  const rows = await queryRecordsByWhere('pr.production_date = ?', [dateStr]);
  const summary = aggregateMetrics(rows);
  const downtime_by_reason = await queryDowntimeByRecordIds(rows.map((r) => r.id));

  const shift_breakdown: DailyShiftRow[] = (['DAY', 'NIGHT'] as const)
    .map((shift) => {
      const group = rows.filter((r) => r.shift_code === shift);
      if (group.length === 0) {
        return null;
      }
      return {
        shift_code: shift,
        machines_active: new Set(group.map((g) => g.machine_code)).size,
        operators_active: new Set(group.map((g) => g.operator_code)).size,
        ...aggregateMetrics(group),
      };
    })
    .filter((item): item is DailyShiftRow => item !== null);

  const machineMap = new Map<string, RawRecordRow[]>();
  for (const r of rows) {
    const list = machineMap.get(r.machine_code) ?? [];
    list.push(r);
    machineMap.set(r.machine_code, list);
  }
  const machine_breakdown: DailyMachineRow[] = Array.from(machineMap.entries()).map(
    ([machine_code, group]) => ({
      machine_code,
      machine_type: group[0].machine_type,
      jobs_run: Array.from(new Set(group.map((g) => `${g.job_code} (${g.operation_code})`))).join(', '),
      ...aggregateMetrics(group),
    })
  );

  const jobMap = new Map<string, RawRecordRow[]>();
  for (const r of rows) {
    const key = `${r.job_code}__${r.operation_code}`;
    const list = jobMap.get(key) ?? [];
    list.push(r);
    jobMap.set(key, list);
  }
  const job_breakdown: DailyJobRow[] = Array.from(jobMap.values()).map((group) => ({
    job_code: group[0].job_code,
    part_name: group[0].part_name,
    operation_code: group[0].operation_code,
    ...aggregateMetrics(group),
  }));

  const notable_notes = rows
    .filter((r) => r.notes.trim().length > 0)
    .slice(0, 10)
    .map((r) => ({
      shift_code: r.shift_code,
      machine_code: r.machine_code,
      job_code: r.job_code,
      note: r.notes.trim(),
    }));

  return {
    date: dateStr,
    source_signature: hashSignature(computeSignature(rows)),
    summary: {
      ...summary,
      machines_active: new Set(rows.map((r) => r.machine_code)).size,
      operators_active: new Set(rows.map((r) => r.operator_code)).size,
    },
    shift_breakdown,
    machine_breakdown,
    job_breakdown,
    downtime_by_reason,
    notable_notes,
  };
}

async function summarizeMonthRows(monthKey: string, rows: RawRecordRow[]): Promise<MonthlyPeriodSummary> {
  const db = getDb();
  const base = aggregateMetrics(rows);
  const downtime_by_reason = await queryDowntimeByRecordIds(rows.map((r) => r.id));

  const shift_breakdown = (['DAY', 'NIGHT'] as const).map((shift) => ({
    shift_code: shift,
    ...aggregateMetrics(rows.filter((r) => r.shift_code === shift)),
  }));

  const allMachines = await db
    .prepare('SELECT machine_code, machine_type FROM machines WHERE is_active = 1 ORDER BY machine_type ASC, machine_code ASC')
    .all() as Array<{ machine_code: string; machine_type: 'CNC' | 'VMC' }>;

  const machine_performance = allMachines.map((m) => ({
    machine_code: m.machine_code,
    machine_type: m.machine_type,
    ...aggregateMetrics(rows.filter((r) => r.machine_code === m.machine_code)),
  }));

  const jobMap = new Map<string, RawRecordRow[]>();
  for (const r of rows) {
    const list = jobMap.get(r.job_code) ?? [];
    list.push(r);
    jobMap.set(r.job_code, list);
  }
  const job_performance = Array.from(jobMap.entries()).map(([job_code, group]) => ({
    job_code,
    part_name: group[0].part_name,
    ...aggregateMetrics(group),
  }));

  return {
    month: monthKey,
    summary: {
      ...base,
      active_days: new Set(rows.map((r) => r.production_date)).size,
      machines_active: new Set(rows.map((r) => r.machine_code)).size,
      operators_active: new Set(rows.map((r) => r.operator_code)).size,
      standard_hours_earned: Math.round(rows.reduce((sum, r) => sum + (r.good_actual_qty * r.cycle_time_seconds) / 3600, 0) * 10) / 10,
    },
    shift_breakdown,
    downtime_by_reason,
    machine_performance,
    job_performance,
  };
}

export async function buildMonthlyComparisonSnapshot(
  monthKey: string,
  compareMonthKey?: string
): Promise<MonthlyComparisonSnapshot> {
  const prevKey =
    compareMonthKey && /^\d{4}-\d{2}$/.test(compareMonthKey)
      ? compareMonthKey
      : getPreviousMonthKey(monthKey);

  const currentRows = await queryRecordsByWhere("substr(pr.production_date, 1, 7) = ?", [monthKey]);
  const prevRows = await queryRecordsByWhere("substr(pr.production_date, 1, 7) = ?", [prevKey]);

  const current = await summarizeMonthRows(monthKey, currentRows);
  const previous = await summarizeMonthRows(prevKey, prevRows);

  const effDelta =
    current.summary.overall_production_efficiency !== null &&
    previous.summary.overall_production_efficiency !== null
      ? Number(
          (
            current.summary.overall_production_efficiency -
            previous.summary.overall_production_efficiency
          ).toFixed(2)
        )
      : null;

  const rejDelta =
    current.summary.overall_reject_rate !== null && previous.summary.overall_reject_rate !== null
      ? Number(
          (current.summary.overall_reject_rate - previous.summary.overall_reject_rate).toFixed(2)
        )
      : null;

  const reasonMap = new Map<
    string,
    {
      reason_code: string;
      reason_name: string;
      current_minutes: number;
      previous_minutes: number;
      current_stoppages: number;
      previous_stoppages: number;
    }
  >();

  for (const d of current.downtime_by_reason) {
    reasonMap.set(d.reason_code, {
      reason_code: d.reason_code,
      reason_name: d.reason_name,
      current_minutes: d.total_minutes,
      previous_minutes: 0,
      current_stoppages: d.stoppage_count,
      previous_stoppages: 0,
    });
  }
  for (const d of previous.downtime_by_reason) {
    const existing = reasonMap.get(d.reason_code);
    if (existing) {
      existing.previous_minutes = d.total_minutes;
      existing.previous_stoppages = d.stoppage_count;
    } else {
      reasonMap.set(d.reason_code, {
        reason_code: d.reason_code,
        reason_name: d.reason_name,
        current_minutes: 0,
        previous_minutes: d.total_minutes,
        current_stoppages: 0,
        previous_stoppages: d.stoppage_count,
      });
    }
  }

  const downtime_comparison = Array.from(reasonMap.values())
    .map((item) => ({
      ...item,
      delta_minutes: Number((item.current_minutes - item.previous_minutes).toFixed(2)),
    }))
    .sort((a, b) => b.current_minutes - a.current_minutes);

  const machine_comparison = current.machine_performance.map((currM) => {
    const prevM = previous.machine_performance.find((p) => p.machine_code === currM.machine_code);
    const prevEff = prevM?.overall_production_efficiency ?? null;
    const currEff = currM.overall_production_efficiency;
    return {
      machine_code: currM.machine_code,
      machine_type: currM.machine_type,
      current_good: currM.total_good_output,
      current_target: currM.total_target,
      current_efficiency: currEff,
      current_downtime_min: currM.total_downtime_minutes,
      previous_good: prevM?.total_good_output ?? 0,
      previous_efficiency: prevEff,
      previous_downtime_min: prevM?.total_downtime_minutes ?? 0,
      efficiency_delta_pts:
        currEff !== null && prevEff !== null ? Number((currEff - prevEff).toFixed(2)) : null,
    };
  });

  return {
    month: monthKey,
    compare_month: prevKey,
    source_signature: hashSignature(`${computeSignature(currentRows)}||${computeSignature(prevRows)}`),
    current,
    previous,
    deltas: {
      good_output_delta: current.summary.total_good_output - previous.summary.total_good_output,
      standard_hours_earned_delta: Number(
        (current.summary.standard_hours_earned - previous.summary.standard_hours_earned).toFixed(1)
      ),
      active_days_delta: current.summary.active_days - previous.summary.active_days,
      target_delta: current.summary.total_target - previous.summary.total_target,
      rejects_delta: current.summary.total_rejects - previous.summary.total_rejects,
      shortfall_delta: current.summary.total_shortfall - previous.summary.total_shortfall,
      downtime_minutes_delta: Number(
        (current.summary.total_downtime_minutes - previous.summary.total_downtime_minutes).toFixed(2)
      ),
      efficiency_pts_delta: effDelta,
      reject_rate_pts_delta: rejDelta,
      record_count_delta: current.summary.record_count - previous.summary.record_count,
    },
    downtime_comparison,
    machine_comparison,
  };
}

async function getStoredReport<T>(
  reportType: 'DAILY' | 'MONTHLY',
  periodKey: string,
  comparePeriodKey: string,
  currentSignature: string
): Promise<StoredAiReport<T> | null> {
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT ar.*, u.full_name AS generated_by_name
       FROM ai_reports ar
       JOIN users u ON u.id = ar.generated_by
       WHERE ar.report_type = ? AND ar.period_key = ? AND ar.compare_period_key = ?`
    )
    .get(reportType, periodKey, comparePeriodKey) as
    | {
        id: number;
        report_type: 'DAILY' | 'MONTHLY';
        period_key: string;
        compare_period_key: string;
        source_signature: string;
        snapshot_json: unknown;
        report_json: unknown;
        model_name: string;
        generated_by_name: string;
        generated_at: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  const report = parseJsonColumn<T>(row.report_json);
  const snapshot = parseJsonColumn<unknown>(row.snapshot_json);
  const factual =
    row.report_type === 'DAILY'
      ? dailyFactualTexts(report as DailyAiReportBody)
      : monthlyFactualTexts(report as MonthlyAiReportBody);

  return {
    id: row.id,
    report_type: row.report_type,
    period_key: row.period_key,
    compare_period_key: row.compare_period_key,
    model_name: row.model_name,
    generated_by_name: row.generated_by_name,
    generated_at: row.generated_at,
    is_stale: row.source_signature !== currentSignature,
    report,
    number_check: checkReportNumbers(factual, snapshot),
  };
}

export async function getRecentDailyReports(limit = 7): Promise<Array<{
  period_key: string;
  generated_at: string;
  generated_by_name: string;
  headline: string;
  summary_lines: string[];
}>> {
  const db = getDb();
  const rows = await db
    .prepare(
      `SELECT ar.period_key, ar.generated_at, ar.report_json, u.full_name AS generated_by_name
       FROM ai_reports ar
       JOIN users u ON u.id = ar.generated_by
       WHERE ar.report_type = 'DAILY'
       ORDER BY ar.period_key DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    period_key: string;
    generated_at: string;
    report_json: unknown;
    generated_by_name: string;
  }>;

  return rows.map((r) => {
    const parsed = parseJsonColumn<DailyAiReportBody>(r.report_json);
    return {
      period_key: r.period_key,
      generated_at: r.generated_at,
      generated_by_name: r.generated_by_name,
      headline: parsed.headline,
      summary_lines: parsed.summary_lines,
    };
  });
}

export async function getReportsOverview(
  requestedDate?: string,
  requestedMonth?: string,
  requestedCompareMonth?: string
) {
  const periods = await getAvailableReportPeriods();
  const selected_date =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : periods.latest_date;

  const selected_month =
    requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)
      ? requestedMonth
      : periods.latest_month;

  const compare_month =
    requestedCompareMonth && /^\d{4}-\d{2}$/.test(requestedCompareMonth)
      ? requestedCompareMonth
      : getPreviousMonthKey(selected_month);

  const daily_snapshot = await buildDailyMetricsSnapshot(selected_date);
  const daily_ai_report = await getStoredReport<DailyAiReportBody>(
    'DAILY',
    selected_date,
    '',
    daily_snapshot.source_signature
  );

  const monthly_snapshot = await buildMonthlyComparisonSnapshot(selected_month, compare_month);
  const monthly_ai_report = await getStoredReport<MonthlyAiReportBody>(
    'MONTHLY',
    selected_month,
    compare_month,
    monthly_snapshot.source_signature
  );

  const recent_daily_reports = await getRecentDailyReports(7);

  return {
    available_dates: periods.available_dates,
    available_months: periods.available_months,
    selected_date,
    daily_snapshot,
    daily_ai_report,
    selected_month,
    compare_month,
    monthly_snapshot,
    monthly_ai_report,
    recent_daily_reports,
  };
}

export async function generateDailyAiReport(
  dateStr: string,
  actorUserId: number
): Promise<{
  daily_snapshot: DailySnapshot;
  daily_ai_report: StoredAiReport<DailyAiReportBody>;
}> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ReportError(400, 'Please select a valid date (YYYY-MM-DD).');
  }

  const snapshot = await buildDailyMetricsSnapshot(dateStr);
  if (snapshot.summary.record_count === 0) {
    throw new ReportError(
      400,
      `No shift production records exist for ${dateStr}. Log production entries before generating a daily report.`
    );
  }

  const ai = getGeminiClient();

  const prompt = [
    `Prepare a concise daily shop-floor production report for Plant 1 (CNC & VMC machining) for date ${dateStr}.`,
    `Strict rules:`,
    `- Use ONLY the exact numbers provided in the JSON data below. Never invent any figures.`,
    `- Do not calculate new numbers (percentage changes, averages, totals). If a number is not in the JSON, describe it in words instead. Every number you write is checked against the JSON.`,
    `- Write "summary_lines" as 3 to 4 clear, information-dense single-sentence lines so a busy Supervisor, Manager, Plant Head, or Owner can read the entire day in 2 minutes.`,
    `- Cover: (1) good output vs target & production efficiency, (2) Day/Night shift or machine/job highlights, (3) top downtime reasons & rejection counts, (4) immediate shop-floor focus.`,
    `- Write 2 to 3 practical "priority_actions" for the next shift.`,
    ``,
    `Verified Daily Production Data JSON:`,
    JSON.stringify(snapshot, null, 2),
  ].join('\n');

  let parsed: DailyAiReportBody;
  let modelUsed = PRIMARY_GEMINI_MODEL;
  try {
    const generated = await generateContentWithRetry(ai, prompt, {
      systemInstruction:
        'You are an industrial manufacturing operations analyst for a CNC & VMC machining plant. Produce crisp, factual shop-floor shift summaries in plain English strictly grounded in the provided JSON numbers.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: {
            type: Type.STRING,
            description: 'Short 1-line summary title for the production date.',
          },
          summary_lines: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exactly 3 or 4 concise sentences summarizing today production, machine/job performance, downtime, and rejects.',
          },
          priority_actions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 3 specific follow-up actions for supervisors or plant head.',
          },
        },
        required: ['headline', 'summary_lines', 'priority_actions'],
      },
    });
    modelUsed = generated.modelUsed;

    const jsonText = (generated.response.text ?? '').trim();
    if (!jsonText) {
      throw new ReportError(502, 'Gemini API returned an empty response for the daily report.');
    }
    parsed = JSON.parse(jsonText) as DailyAiReportBody;
    if (!parsed.headline || !Array.isArray(parsed.summary_lines) || parsed.summary_lines.length === 0) {
      throw new ReportError(502, 'Gemini API returned an incomplete daily report payload.');
    }
  } catch (err) {
    throw mapGeminiError(err);
  }

  const db = getDb();
  await db.exec('BEGIN');
  try {
    await db.prepare(
      `INSERT INTO ai_reports (
         report_type, period_key, compare_period_key, source_signature, snapshot_json, report_json, model_name, generated_by, generated_at
       ) VALUES ('DAILY', ?, '', ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         source_signature = VALUES(source_signature),
         snapshot_json = VALUES(snapshot_json),
         report_json = VALUES(report_json),
         model_name = VALUES(model_name),
         generated_by = VALUES(generated_by),
         generated_at = NOW()`
    ).run(
      dateStr,
      snapshot.source_signature,
      JSON.stringify(snapshot),
      JSON.stringify(parsed),
      modelUsed,
      actorUserId
    );

    const saved = (await getStoredReport<DailyAiReportBody>(
      'DAILY',
      dateStr,
      '',
      snapshot.source_signature
    ))!;

    await db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
       VALUES ('ai_report', ?, 'DAILY_AI_REPORT_GENERATED', ?, NULL, ?, ?)`
    ).run(
      saved.id,
      actorUserId,
      JSON.stringify({
        period_key: dateStr,
        model: modelUsed,
        numbers_checked: saved.number_check.numbers_checked,
        numbers_not_found: saved.number_check.unmatched.length,
      }),
      `Generated Daily AI Production Report for ${dateStr}.`
    );

    await db.exec('COMMIT');
    return { daily_snapshot: snapshot, daily_ai_report: saved };
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
}

export async function generateMonthlyAiReport(
  monthStr: string,
  compareMonthStr: string | undefined,
  actorUserId: number
): Promise<{
  monthly_snapshot: MonthlyComparisonSnapshot;
  monthly_ai_report: StoredAiReport<MonthlyAiReportBody>;
}> {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) {
    throw new ReportError(400, 'Please select a valid target month (YYYY-MM).');
  }

  const snapshot = await buildMonthlyComparisonSnapshot(monthStr, compareMonthStr);
  if (snapshot.current.summary.record_count === 0) {
    throw new ReportError(
      400,
      `No shift production records exist for ${monthStr}. Cannot generate a monthly report without production data.`
    );
  }

  const ai = getGeminiClient();
  const hasPreviousData = snapshot.previous.summary.record_count > 0;

  const prompt = [
    `Analyze monthly CNC & VMC manufacturing performance for Plant 1.`,
    `Target Month: ${snapshot.month} vs Previous Comparison Month: ${snapshot.compare_month}.`,
    hasPreviousData
      ? `Both months contain production records; directly compare ${snapshot.month} against ${snapshot.compare_month} using the exact deltas provided.`
      : `Note: Comparison month ${snapshot.compare_month} currently has 0 logged records in the database. State clearly that ${snapshot.compare_month} has no logged baseline yet, and evaluate ${snapshot.month}'s internal performance, bottlenecks, rejects, and downtime drivers without inventing prior-month numbers.`,
    ``,
    `Strict rules:`,
    `- Reference ONLY exact machine codes, job codes, downtime reasons, and numbers from the JSON below.`,
    `- Do not calculate new numbers (percentage changes, averages, totals). Use the deltas given in the JSON; if a number is not in the JSON, describe it in words instead. Every number in the summary, wins, issues and downtime impact is checked against the JSON.`,
    `- Your main job is to explain WHY output changed; the dashboard already shows the numbers. Output is measured first in standard_hours_earned (good pieces × standard cycle time; piece counts move with the job mix, so do not judge the month on pieces alone). In the executive summary, name the change in standard_hours_earned and the 2-3 causes that explain most of it, using the evidence in the JSON: downtime_comparison (delta_minutes per reason, e.g. NO_LOAD = no orders, POWER_OFF = power cuts, BREAKDOWN), active_days_delta (fewer working days, e.g. holidays), machine_comparison (one machine falling behind) and the reject rate. Rank causes by size and say plainly when the evidence does not explain the change.`,
    `- Highlight what went well, what went wrong, top downtime drivers, and actionable growth/improvement recommendations tailored to Plant 1 (8 CNC + 2 VMC, Day & Night 12-hour shifts with 8 productive target hours).`,
    ``,
    `Verified Monthly Comparison JSON:`,
    JSON.stringify(snapshot, null, 2),
  ].join('\n');

  let parsed: MonthlyAiReportBody;
  let modelUsed = PRIMARY_GEMINI_MODEL;
  try {
    const generated = await generateContentWithRetry(ai, prompt, {
      systemInstruction:
        'You are a senior manufacturing operations & continuous improvement advisor for an automotive CNC/VMC precision machining plant. Give concrete, data-backed operational analysis and practical growth suggestions.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executive_summary: {
            type: Type.STRING,
            description: '3 to 4 concise sentences comparing this month vs last month (or baseline if last month has 0 records).',
          },
          what_went_well: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 5 specific wins supported by exact numbers, machines, or parts.',
          },
          what_went_wrong: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 5 specific operational issues, shortfalls, rejects, or regressions.',
          },
          downtime_root_causes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                reason_name: { type: Type.STRING },
                impact_summary: { type: Type.STRING },
                recommended_fix: { type: Type.STRING },
              },
              required: ['reason_name', 'impact_summary', 'recommended_fix'],
            },
            description: 'Top downtime reasons observed in the data with impact and shop-floor fix.',
          },
          growth_suggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                focus_area: { type: Type.STRING },
                suggestion: { type: Type.STRING },
                expected_impact: { type: Type.STRING },
                owner_role: { type: Type.STRING },
              },
              required: ['focus_area', 'suggestion', 'expected_impact', 'owner_role'],
            },
            description: '3 to 5 concrete growth and productivity improvement suggestions.',
          },
        },
        required: [
          'executive_summary',
          'what_went_well',
          'what_went_wrong',
          'downtime_root_causes',
          'growth_suggestions',
        ],
      },
    });
    modelUsed = generated.modelUsed;

    const jsonText = (generated.response.text ?? '').trim();
    if (!jsonText) {
      throw new ReportError(502, 'Gemini API returned an empty response for the monthly report.');
    }
    parsed = JSON.parse(jsonText) as MonthlyAiReportBody;
    if (!parsed.executive_summary || !Array.isArray(parsed.growth_suggestions)) {
      throw new ReportError(502, 'Gemini API returned an incomplete monthly report payload.');
    }
  } catch (err) {
    throw mapGeminiError(err);
  }

  const db = getDb();
  await db.exec('BEGIN');
  try {
    await db.prepare(
      `INSERT INTO ai_reports (
         report_type, period_key, compare_period_key, source_signature, snapshot_json, report_json, model_name, generated_by, generated_at
       ) VALUES ('MONTHLY', ?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         source_signature = VALUES(source_signature),
         snapshot_json = VALUES(snapshot_json),
         report_json = VALUES(report_json),
         model_name = VALUES(model_name),
         generated_by = VALUES(generated_by),
         generated_at = NOW()`
    ).run(
      snapshot.month,
      snapshot.compare_month,
      snapshot.source_signature,
      JSON.stringify(snapshot),
      JSON.stringify(parsed),
      modelUsed,
      actorUserId
    );

    const saved = (await getStoredReport<MonthlyAiReportBody>(
      'MONTHLY',
      snapshot.month,
      snapshot.compare_month,
      snapshot.source_signature
    ))!;

    await db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
       VALUES ('ai_report', ?, 'MONTHLY_AI_REPORT_GENERATED', ?, NULL, ?, ?)`
    ).run(
      saved.id,
      actorUserId,
      JSON.stringify({
        period_key: snapshot.month,
        compare_period_key: snapshot.compare_month,
        model: modelUsed,
        numbers_checked: saved.number_check.numbers_checked,
        numbers_not_found: saved.number_check.unmatched.length,
      }),
      `Generated Monthly AI Comparison Report (${snapshot.month} vs ${snapshot.compare_month}).`
    );

    await db.exec('COMMIT');
    return { monthly_snapshot: snapshot, monthly_ai_report: saved };
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * The forecast for two measures of plant output, per completed day:
 *  - hours: standard hours earned = Σ good pieces × standard cycle time ÷ 3600. Shown first, because it
 *    does not jump when the job mix changes (a 390 s VMC part and a 45 s CNC part count by their work content).
 *  - pieces: good pieces. Easy to read, but less predictable when long and short jobs swap.
 * Each measure gets its own model choice and its own MAPE.
 */
export interface ForecastBundle {
  hours: ForecastResult;
  pieces: ForecastResult;
}

export async function loadForecast(): Promise<ForecastBundle> {
  const db = getDb();
  const lastCompleted = addDays(getPlantTodayDate(), -1);
  const rows = (await db
    .prepare(
      `SELECT production_date AS date,
              SUM(good_actual_qty) AS pieces,
              SUM(good_actual_qty * cycle_time_seconds) / 3600 AS hours
       FROM production_records
       WHERE production_date <= ?
       GROUP BY production_date
       ORDER BY production_date ASC`
    )
    .all(lastCompleted)) as Array<{ date: string; pieces: number | string; hours: number | string }>;
  return {
    hours: buildForecast(
      rows.map((r) => ({ date: r.date, value: Math.round(Number(r.hours)) })), // whole hours, like the forecast
      lastCompleted
    ),
    pieces: buildForecast(
      rows.map((r) => ({ date: r.date, value: Number(r.pieces) })),
      lastCompleted
    ),
  };
}

export interface ForecastExplanation {
  lines: string[];
  model_name: string;
  number_check: NumberCheckResult;
}

/** Gemini explains the forecast in plain words. It does not predict anything itself. */
export async function explainForecast(actorUserId: number): Promise<ForecastExplanation> {
  const bundle = await loadForecast();
  const forecast = bundle.hours;
  if (forecast.status !== 'ok' || bundle.pieces.status !== 'ok') {
    const f = forecast.status !== 'ok' ? forecast : bundle.pieces;
    throw new ReportError(
      400,
      `The forecast needs at least ${f.working_days_needed} working days of entries; there are ${f.working_days_available}.`
    );
  }
  const forJson = (f: typeof forecast) => ({ ...f, history: f.history.slice(-12) });
  const sent = { standard_hours_earned: forJson(forecast), good_pieces: forJson(bundle.pieces) };
  const ai = getGeminiClient();
  const prompt = [
    'Explain this 6-working-day output forecast for Plant 1 (8 CNC + 2 VMC) to the plant owner and managers.',
    'There are two forecasts: "standard_hours_earned" (good pieces × standard cycle time, in hours: the main one, steady when the job mix changes) and "good_pieces" (piece count: changes with the job mix, so less certain).',
    'Strict rules:',
    '- The forecast is already calculated. Do NOT make your own prediction or change any number.',
    '- Use ONLY numbers that appear in the JSON. Do not calculate new numbers (totals, averages, % changes). Every number you write is checked against the JSON.',
    '- Write 3 or 4 short plain-English lines: for standard hours earned, which model was chosen and why (its backtest error vs the baseline), what the next days look like (highest and lowest day) and how much to trust it (typical error); then one line on the good pieces forecast and its typical error.',
    '- "baseline" means the same weekday last week; "holt_winters" learns level, trend and the weekly pattern; MAPE is the average % error in the backtest.',
    '',
    'Forecast JSON:',
    JSON.stringify(sent, null, 2),
  ].join('\n');

  let lines: string[];
  let modelUsed = PRIMARY_GEMINI_MODEL;
  try {
    const generated = await generateContentWithRetry(ai, prompt, {
      systemInstruction:
        'You explain production forecasts that were already calculated by a statistical model. You never forecast yourself and you only use the numbers you are given.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          lines: { type: Type.ARRAY, items: { type: Type.STRING }, description: '3 or 4 short sentences.' },
        },
        required: ['lines'],
      },
    });
    modelUsed = generated.modelUsed;
    const parsed = JSON.parse((generated.response.text ?? '').trim() || '{}') as { lines?: string[] };
    if (!Array.isArray(parsed.lines) || parsed.lines.length === 0) {
      throw new ReportError(502, 'Gemini API returned an empty forecast explanation.');
    }
    lines = parsed.lines;
  } catch (err) {
    throw mapGeminiError(err);
  }

  const number_check = checkReportNumbers(lines, sent);
  const db = getDb();
  await db
    .prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
       VALUES ('forecast', 0, 'FORECAST_EXPLAINED', ?, NULL, ?, ?)`
    )
    .run(
      actorUserId,
      JSON.stringify({
        model: modelUsed,
        chosen_model_hours: forecast.chosen_model,
        chosen_model_pieces: bundle.pieces.chosen_model,
        numbers_checked: number_check.numbers_checked,
        numbers_not_found: number_check.unmatched.length,
      }),
      'Gemini explained the output forecast.'
    );
  return { lines, model_name: modelUsed, number_check };
}
