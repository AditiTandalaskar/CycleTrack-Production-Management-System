import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileText,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type {
  AuthUser,
  DailyAiReportBody,
  DailyReportSnapshot,
  MonthlyAiReportBody,
  MonthlyComparisonSnapshot,
  ReportsOverviewPayload,
  StoredAiReport,
} from '../types.ts';
import { formatMinutesAsHoursAndMins } from '../utils/calculations.ts';
import { CheckedText, NumberCheckNote } from './NumberCheck.tsx';

interface ReportsInsightsViewProps {
  user: AuthUser;
}

type SectionFocus = 'both' | 'daily' | 'monthly';

export function ReportsInsightsView({ user }: ReportsInsightsViewProps) {
  const [sectionFocus, setSectionFocus] = useState<SectionFocus>('both');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [compareMonth, setCompareMonth] = useState('');

  const [data, setData] = useState<ReportsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [generatingDaily, setGeneratingDaily] = useState(false);
  const [dailyGenError, setDailyGenError] = useState('');

  const [generatingMonthly, setGeneratingMonthly] = useState(false);
  const [monthlyGenError, setMonthlyGenError] = useState('');

  async function loadReportsOverview(
    nextDate = selectedDate,
    nextMonth = selectedMonth,
    nextCompareMonth = compareMonth
  ) {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams();
      if (nextDate) params.set('date', nextDate);
      if (nextMonth) params.set('month', nextMonth);
      if (nextCompareMonth) params.set('compare_month', nextCompareMonth);

      const res = await apiRequest<ReportsOverviewPayload>(
        `/api/reports/overview?${params.toString()}`
      );
      setData(res);
      if (!selectedDate) setSelectedDate(res.selected_date);
      if (!selectedMonth) setSelectedMonth(res.selected_month);
      if (!compareMonth) setCompareMonth(res.compare_month);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReportsOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleDateChange(newDate: string) {
    setSelectedDate(newDate);
    setDailyGenError('');
    loadReportsOverview(newDate, selectedMonth, compareMonth);
  }

  function handleMonthChange(newMonth: string) {
    setSelectedMonth(newMonth);
    setMonthlyGenError('');
    // Reset compare month so backend computes the prior month automatically
    setCompareMonth('');
    loadReportsOverview(selectedDate, newMonth, '');
  }

  function handleCompareMonthChange(newCompare: string) {
    setCompareMonth(newCompare);
    setMonthlyGenError('');
    loadReportsOverview(selectedDate, selectedMonth, newCompare);
  }

  async function handleGenerateDaily() {
    if (!data) return;
    const targetDate = selectedDate || data.selected_date;
    setGeneratingDaily(true);
    setDailyGenError('');
    try {
      const res = await apiRequest<{
        daily_snapshot: DailyReportSnapshot;
        daily_ai_report: StoredAiReport<DailyAiReportBody>;
      }>('/api/reports/daily/generate', {
        method: 'POST',
        body: JSON.stringify({ date: targetDate }),
      });
      setData((prev) => {
        if (!prev) return prev;
        const nextRecent = [
          {
            period_key: res.daily_ai_report.period_key,
            generated_at: res.daily_ai_report.generated_at,
            generated_by_name: res.daily_ai_report.generated_by_name,
            headline: res.daily_ai_report.report.headline,
            summary_lines: res.daily_ai_report.report.summary_lines,
          },
          ...prev.recent_daily_reports.filter((item) => item.period_key !== res.daily_ai_report.period_key),
        ].slice(0, 7);

        return {
          ...prev,
          daily_snapshot: res.daily_snapshot,
          daily_ai_report: res.daily_ai_report,
          recent_daily_reports: nextRecent,
        };
      });
    } catch (err) {
      setDailyGenError(err instanceof Error ? err.message : 'Unable to generate daily report.');
    } finally {
      setGeneratingDaily(false);
    }
  }

  async function handleGenerateMonthly() {
    if (!data) return;
    const targetMonth = selectedMonth || data.selected_month;
    const targetCompare = compareMonth || data.compare_month;
    setGeneratingMonthly(true);
    setMonthlyGenError('');
    try {
      const res = await apiRequest<{
        monthly_snapshot: MonthlyComparisonSnapshot;
        monthly_ai_report: StoredAiReport<MonthlyAiReportBody>;
      }>('/api/reports/monthly/generate', {
        method: 'POST',
        body: JSON.stringify({
          month: targetMonth,
          compare_month: targetCompare,
        }),
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              monthly_snapshot: res.monthly_snapshot,
              monthly_ai_report: res.monthly_ai_report,
            }
          : prev
      );
    } catch (err) {
      setMonthlyGenError(err instanceof Error ? err.message : 'Unable to generate monthly AI report.');
    } finally {
      setGeneratingMonthly(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] animate-pulse" />
        <div className="h-64 rounded-xl bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] animate-pulse" />
        <div className="h-72 rounded-xl bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] animate-pulse" />
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div
        role="alert"
        className="p-5 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200"
      >
        {loadError}
      </div>
    );
  }

  if (!data) {
    return null;
  }

  const daily = data.daily_snapshot;
  const dailyReport = data.daily_ai_report;
  const monthly = data.monthly_snapshot;
  const monthlyReport = data.monthly_ai_report;

  const dateOptions = Array.from(
    new Set([daily.date, ...data.available_dates])
  ).sort((a, b) => b.localeCompare(a));

  const roleLabel =
    user.role === 'supervisor'
      ? 'Supervisor'
      : user.role === 'manager'
        ? 'Manager'
        : user.role === 'plant_head'
          ? 'Plant Head'
          : 'Owner';

  return (
    <div className="space-y-6">
      {/* Header & Section Switcher */}
      <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
              Daily & Monthly Production Reports
            </h2>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
              {roleLabel} Briefings · Plant 1 (8 CNC & 2 VMC) · Grounded directly in logged shift records
            </p>
          </div>

          <div
            className="flex items-center gap-1 p-1 bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg"
            role="tablist"
            aria-label="Report section filter"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sectionFocus === 'both'}
              onClick={() => setSectionFocus('both')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                sectionFocus === 'both'
                  ? 'bg-white dark:bg-[#13294B] text-[#0B1F3A] dark:text-white shadow-sm'
                  : 'text-[#556F8C] dark:text-[#9FB8D6] hover:text-[#0B1F3A] dark:hover:text-white'
              }`}
            >
              All Reports
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionFocus === 'daily'}
              onClick={() => setSectionFocus('daily')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                sectionFocus === 'daily'
                  ? 'bg-white dark:bg-[#13294B] text-[#0B1F3A] dark:text-white shadow-sm'
                  : 'text-[#556F8C] dark:text-[#9FB8D6] hover:text-[#0B1F3A] dark:hover:text-white'
              }`}
            >
              Daily 4-Line Report
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionFocus === 'monthly'}
              onClick={() => setSectionFocus('monthly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                sectionFocus === 'monthly'
                  ? 'bg-white dark:bg-[#13294B] text-[#0B1F3A] dark:text-white shadow-sm'
                  : 'text-[#556F8C] dark:text-[#9FB8D6] hover:text-[#0B1F3A] dark:hover:text-white'
              }`}
            >
              Monthly AI & Growth
            </button>
          </div>
        </div>
      </section>

      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200"
        >
          {loadError}
        </div>
      )}

      {/* =========================================================
          SECTION 1: DAILY SHIFT REPORT (3-4 LINE QUICK DIGEST)
      ========================================================= */}
      {(sectionFocus === 'both' || sectionFocus === 'daily') && (
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                01. Daily Production Report (Quick 3–4 Line Digest)
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                Concise daily shift summary for rapid 5-minute supervisor, manager, plant head, and owner review.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="daily-report-date"
                  className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6] whitespace-nowrap"
                >
                  Production Date
                </label>
                <select
                  id="daily-report-date"
                  value={daily.date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                >
                  {dateOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleGenerateDaily}
                disabled={generatingDaily || daily.summary.record_count === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${generatingDaily ? 'animate-spin' : ''}`} />
                <span>
                  {generatingDaily
                    ? 'Generating Summary...'
                    : dailyReport
                      ? 'Regenerate Daily Report'
                      : 'Generate Daily Report'}
                </span>
              </button>
            </div>
          </div>

          <div className="p-6 space-y-6">
            {/* Verified Numeric KPI Strip for Selected Date */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <MetricTile
                label="Target Quantity"
                value={`${daily.summary.total_target.toLocaleString()} pcs`}
                detail={`${daily.summary.record_count} shift records`}
              />
              <MetricTile
                label="Good Actual Output"
                value={`${daily.summary.total_good_output.toLocaleString()} pcs`}
                detail={`${daily.summary.machines_active} machines · ${daily.summary.operators_active} operators`}
              />
              <MetricTile
                label="Production Efficiency"
                value={
                  daily.summary.overall_production_efficiency !== null
                    ? `${daily.summary.overall_production_efficiency}%`
                    : 'Unavailable'
                }
                detail={`Shortfall: ${daily.summary.total_shortfall.toLocaleString()} pcs`}
              />
              <MetricTile
                label="Rejected Parts"
                value={`${daily.summary.total_rejects.toLocaleString()} pcs`}
                detail={
                  daily.summary.overall_reject_rate !== null
                    ? `${daily.summary.overall_reject_rate}% reject rate`
                    : 'No produced parts'
                }
              />
              <MetricTile
                label="Total Downtime"
                value={`${Math.round(daily.summary.total_downtime_minutes)} min`}
                detail={formatMinutesAsHoursAndMins(daily.summary.total_downtime_minutes)}
              />
            </div>

            {dailyGenError && (
              <div
                role="alert"
                className="p-4 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{dailyGenError}</span>
              </div>
            )}

            {/* AI Daily 3-4 Line Digest */}
            {daily.summary.record_count === 0 ? (
              <div className="p-6 rounded-lg border border-dashed border-[#C6D8EC] dark:border-[#24436D] text-center space-y-1">
                <div className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                  No production records logged for {daily.date}
                </div>
                <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                  Select another logged date above or wait for shift operators to submit today&apos;s entries.
                </p>
              </div>
            ) : generatingDaily ? (
              <div className="space-y-3 p-5 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC]/60 dark:bg-[#09182D]">
                <div className="h-4 w-2/5 rounded bg-[#DCE7F3] dark:bg-[#1A3152] animate-pulse" />
                <div className="h-3.5 w-full rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                <div className="h-3.5 w-11/12 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                <div className="h-3.5 w-4/5 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
              </div>
            ) : dailyReport ? (
              <div className="border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg bg-[#F4F8FC]/50 dark:bg-[#09182D]">
                <div className="px-5 py-3.5 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-[#0B1F3A] dark:text-white">
                    <CheckedText text={dailyReport.report.headline} check={dailyReport.number_check} />
                  </div>
                  <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6] font-mono">
                    {dailyReport.period_key} · Generated by {dailyReport.generated_by_name} ·{' '}
                    {dailyReport.generated_at}
                    {dailyReport.is_stale ? ' · New records logged since report' : ''}
                  </div>
                </div>

                {dailyReport.number_check && (
                  <div className="px-5 pt-4">
                    <NumberCheckNote check={dailyReport.number_check} sections="headline and summary lines" />
                  </div>
                )}

                <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-8 space-y-2.5">
                    <div className="text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                      Daily AI Summary Message
                    </div>
                    <ol className="space-y-2 text-sm text-[#0B1F3A] dark:text-[#E2E8F0] leading-relaxed">
                      {dailyReport.report.summary_lines.map((line, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="font-mono text-xs text-[#0284C7] dark:text-[#38BDF8] font-semibold mt-1 shrink-0">
                            0{idx + 1}.
                          </span>
                          <span>
                            <CheckedText text={line} check={dailyReport.number_check} />
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className="lg:col-span-4 lg:border-l lg:border-[#DCE7F3] lg:dark:border-[#1A3152] lg:pl-6 space-y-2.5">
                    <div className="text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                      Next-Shift Priority Actions
                    </div>
                    <ul className="space-y-2 text-xs text-[#3E5673] dark:text-[#B4C8E0] leading-relaxed">
                      {dailyReport.report.priority_actions.map((action, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <ArrowRight className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8] shrink-0 mt-0.5" />
                          <span>{action}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC]/50 dark:bg-[#09182D] flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                    Daily 3–4 line summary not generated yet for {daily.date}
                  </div>
                  <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                    Click &ldquo;Generate Daily Report&rdquo; to create and save a 3–4 line briefing from these {daily.summary.record_count} shift entries.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateDaily}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Generate Daily Report</span>
                </button>
              </div>
            )}

            {/* Shift Breakdown + Downtime Details for Selected Day */}
            {daily.summary.record_count > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 overflow-x-auto border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-[#556F8C] dark:text-[#9FB8D6] font-semibold">
                        <th className="py-2.5 px-3">Shift</th>
                        <th className="py-2.5 px-3 text-right">Machines</th>
                        <th className="py-2.5 px-3 text-right">Target</th>
                        <th className="py-2.5 px-3 text-right">Good Output</th>
                        <th className="py-2.5 px-3 text-right">Rejects</th>
                        <th className="py-2.5 px-3 text-right">Efficiency</th>
                        <th className="py-2.5 px-3 text-right">Downtime</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                      {daily.shift_breakdown.map((s) => (
                        <tr key={s.shift_code}>
                          <td className="py-2.5 px-3 font-mono font-semibold">
                            {s.shift_code === 'DAY' ? 'Day (08:00–20:00)' : 'Night (20:00–08:00)'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.machines_active}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.total_target.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                            {s.total_good_output.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.total_rejects}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.overall_production_efficiency !== null
                              ? `${s.overall_production_efficiency}%`
                              : 'Unavailable'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {Math.round(s.total_downtime_minutes)} min
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="lg:col-span-5 overflow-x-auto border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-[#556F8C] dark:text-[#9FB8D6] font-semibold">
                        <th className="py-2.5 px-3">Stoppage Reason ({daily.date})</th>
                        <th className="py-2.5 px-3 text-right">Events</th>
                        <th className="py-2.5 px-3 text-right">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                      {daily.downtime_by_reason.map((d) => (
                        <tr key={d.reason_code}>
                          <td className="py-2.5 px-3 font-medium">{d.reason_name}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {d.stoppage_count}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                            {Math.round(d.total_minutes)} min
                          </td>
                        </tr>
                      ))}
                      {daily.downtime_by_reason.length === 0 && (
                        <tr>
                          <td
                            colSpan={3}
                            className="py-4 px-3 text-center text-[#556F8C] dark:text-[#9FB8D6]"
                          >
                            Zero downtime stoppages reported on {daily.date}.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Recent Saved Daily Reports History */}
            {data.recent_daily_reports.length > 0 && (
              <div className="border-t border-[#DCE7F3] dark:border-[#1A3152] pt-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                    Saved Daily Report Archive (Click a date to inspect)
                  </h4>
                  <span className="text-xs font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                    {data.recent_daily_reports.length} saved
                  </span>
                </div>
                <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
                  {data.recent_daily_reports.map((digest) => (
                    <button
                      key={digest.period_key}
                      type="button"
                      onClick={() => handleDateChange(digest.period_key)}
                      className="w-full text-left px-4 py-3 hover:bg-[#F4F8FC] dark:hover:bg-[#102442] transition-colors space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                          {digest.period_key} · {digest.headline}
                        </span>
                        <span className="text-xs text-[#556F8C] dark:text-[#9FB8D6] font-mono">
                          By {digest.generated_by_name}
                        </span>
                      </div>
                      <p className="text-xs text-[#3E5673] dark:text-[#B4C8E0] line-clamp-2">
                        {digest.summary_lines.join(' ')}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* =========================================================
          SECTION 2: MONTHLY COMPARISON + AI SUMMARY & SUGGESTIONS
      ========================================================= */}
      {(sectionFocus === 'both' || sectionFocus === 'monthly') && (
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                02. Monthly Comparison, AI Summary & Growth Suggestions
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                Month-over-month production comparison with AI analysis of wins, bottlenecks, downtime causes, and plant growth actions.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="monthly-target-month"
                  className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6] whitespace-nowrap"
                >
                  Target Month
                </label>
                <input
                  id="monthly-target-month"
                  type="month"
                  value={monthly.month}
                  onChange={(e) => handleMonthChange(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                />
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="monthly-compare-month"
                  className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6] whitespace-nowrap"
                >
                  Compare With
                </label>
                <input
                  id="monthly-compare-month"
                  type="month"
                  value={monthly.compare_month}
                  onChange={(e) => handleCompareMonthChange(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                />
              </div>

              <button
                type="button"
                onClick={handleGenerateMonthly}
                disabled={generatingMonthly || monthly.current.summary.record_count === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <TrendingUp className={`w-3.5 h-3.5 ${generatingMonthly ? 'animate-pulse' : ''}`} />
                <span>
                  {generatingMonthly
                    ? 'Analyzing Monthly Data...'
                    : monthlyReport
                      ? 'Regenerate Monthly AI Report'
                      : 'Generate Monthly AI Report'}
                </span>
              </button>
            </div>
          </div>

          <div className="p-6 space-y-6">
            {/* Baseline transparency note if comparison month has 0 records */}
            {monthly.previous.summary.record_count === 0 && (
              <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  No shift records are currently stored for{' '}
                  <strong className="font-mono">{monthly.compare_month}</strong>. The AI report will evaluate{' '}
                  <strong className="font-mono">{monthly.month}</strong> as your plant baseline without inventing prior-month numbers; once prior-month records exist, exact month-over-month deltas will appear automatically.
                </span>
              </div>
            )}

            {/* Verified Month-over-Month Scorecard */}
            <div className="overflow-x-auto border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                    <th className="py-2.5 px-4">Production Metric</th>
                    <th className="py-2.5 px-3 text-right font-mono">{monthly.month} (Current)</th>
                    <th className="py-2.5 px-3 text-right font-mono">{monthly.compare_month} (Prior)</th>
                    <th className="py-2.5 px-4 text-right">Month-over-Month Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-xs">
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Logged Shift Records</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {monthly.current.summary.record_count} ({monthly.current.summary.active_days} days)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.record_count} ({monthly.previous.summary.active_days} days)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(monthly.deltas.record_count_delta, ' records')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">
                      Standard Hours Earned
                      <div className="font-normal text-[11px] text-[#556F8C] dark:text-[#9FB8D6]">
                        Good pieces × standard cycle time: output by work content, steady when the job mix changes
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {monthly.current.summary.standard_hours_earned.toLocaleString()} h
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.standard_hours_earned.toLocaleString()} h
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(monthly.deltas.standard_hours_earned_delta, ' h')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Target Quantity</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.current.summary.total_target.toLocaleString()} pcs
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.total_target.toLocaleString()} pcs
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(monthly.deltas.target_delta, ' pcs')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Total Good Output</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {monthly.current.summary.total_good_output.toLocaleString()} pcs
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.total_good_output.toLocaleString()} pcs
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(monthly.deltas.good_output_delta, ' pcs')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Production Efficiency</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {monthly.current.summary.overall_production_efficiency !== null
                        ? `${monthly.current.summary.overall_production_efficiency}%`
                        : 'Unavailable'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.overall_production_efficiency !== null
                        ? `${monthly.previous.summary.overall_production_efficiency}%`
                        : 'No data'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {monthly.deltas.efficiency_pts_delta !== null
                        ? formatSignedDelta(monthly.deltas.efficiency_pts_delta, ' pts')
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Rejected Parts & Rate</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.current.summary.total_rejects.toLocaleString()} pcs (
                      {monthly.current.summary.overall_reject_rate !== null
                        ? `${monthly.current.summary.overall_reject_rate}%`
                        : '—'}
                      )
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {monthly.previous.summary.total_rejects.toLocaleString()} pcs (
                      {monthly.previous.summary.overall_reject_rate !== null
                        ? `${monthly.previous.summary.overall_reject_rate}%`
                        : '—'}
                      )
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(monthly.deltas.rejects_delta, ' pcs')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium">Total Downtime</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {Math.round(monthly.current.summary.total_downtime_minutes)} min (
                      {formatMinutesAsHoursAndMins(monthly.current.summary.total_downtime_minutes)})
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Math.round(monthly.previous.summary.total_downtime_minutes)} min (
                      {formatMinutesAsHoursAndMins(monthly.previous.summary.total_downtime_minutes)})
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatSignedDelta(Math.round(monthly.deltas.downtime_minutes_delta), ' min')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {monthlyGenError && (
              <div
                role="alert"
                className="p-4 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{monthlyGenError}</span>
              </div>
            )}

            {/* AI Summary & AI Suggestions Panel */}
            {monthly.current.summary.record_count === 0 ? (
              <div className="p-6 rounded-lg border border-dashed border-[#C6D8EC] dark:border-[#24436D] text-center space-y-1">
                <div className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                  No production records found for {monthly.month}
                </div>
                <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                  Choose a month with logged production data to generate an AI comparison and growth report.
                </p>
              </div>
            ) : generatingMonthly ? (
              <div className="space-y-4 p-5 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC]/60 dark:bg-[#09182D]">
                <div className="h-4 w-1/3 rounded bg-[#DCE7F3] dark:bg-[#1A3152] animate-pulse" />
                <div className="h-3.5 w-full rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                <div className="h-3.5 w-11/12 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="h-28 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                  <div className="h-28 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
                </div>
              </div>
            ) : monthlyReport ? (
              <div className="space-y-6 border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg p-5 bg-[#F4F8FC]/40 dark:bg-[#09182D]">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DCE7F3] dark:border-[#1A3152]">
                  <div>
                    <h4 className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                      AI Summary & Suggestions ({monthlyReport.period_key} vs {monthlyReport.compare_period_key})
                    </h4>
                  </div>
                  <div className="text-xs font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                    Generated by {monthlyReport.generated_by_name} · {monthlyReport.generated_at}
                    {monthlyReport.is_stale ? ' · Data changed since last analysis' : ''}
                  </div>
                </div>

                {monthlyReport.number_check && (
                  <NumberCheckNote
                    check={monthlyReport.number_check}
                    sections="summary, what went well, what went wrong and downtime impact"
                  />
                )}

                {/* Executive Summary */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]">
                    Monthly Executive Summary
                  </div>
                  <p className="text-sm text-[#0B1F3A] dark:text-[#E2E8F0] leading-relaxed">
                    <CheckedText text={monthlyReport.report.executive_summary} check={monthlyReport.number_check} />
                  </p>
                </div>

                {/* What Went Well vs What Went Wrong */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
                  <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>What Went Well This Month</span>
                    </div>
                    <ul className="space-y-2 text-xs text-[#3E5673] dark:text-[#B4C8E0] leading-relaxed">
                      {monthlyReport.report.what_went_well.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                            +
                          </span>
                          <span>
                            <CheckedText text={item} check={monthlyReport.number_check} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>What Went Wrong & Bottlenecks</span>
                    </div>
                    <ul className="space-y-2 text-xs text-[#3E5673] dark:text-[#B4C8E0] leading-relaxed">
                      {monthlyReport.report.what_went_wrong.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
                            !
                          </span>
                          <span>
                            <CheckedText text={item} check={monthlyReport.number_check} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Primary Downtime Drivers Table */}
                <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-bold text-[#0B1F3A] dark:text-white">
                    Primary Downtime Root Causes
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-[#556F8C] dark:text-[#9FB8D6] font-semibold">
                          <th className="py-2 px-4">Stoppage Reason</th>
                          <th className="py-2 px-3">Observed Impact</th>
                          <th className="py-2 px-4">Recommended Countermeasure</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                        {monthlyReport.report.downtime_root_causes.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 px-4 font-semibold whitespace-nowrap text-[#0B1F3A] dark:text-white">
                              {row.reason_name}
                            </td>
                            <td className="py-2.5 px-3 text-[#3E5673] dark:text-[#B4C8E0]">
                              <CheckedText text={row.impact_summary} check={monthlyReport.number_check} />
                            </td>
                            <td className="py-2.5 px-4 text-[#0B1F3A] dark:text-[#E2E8F0]">
                              {row.recommended_fix}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* AI Growth & Improvement Suggestions */}
                <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-bold text-[#0B1F3A] dark:text-white">
                    AI Suggestions for Company Growth & Continuous Improvement
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-[#556F8C] dark:text-[#9FB8D6] font-semibold">
                          <th className="py-2 px-4">Focus Area</th>
                          <th className="py-2 px-3">Actionable Suggestion</th>
                          <th className="py-2 px-3">Expected Business Impact</th>
                          <th className="py-2 px-4">Suggested Owner</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                        {monthlyReport.report.growth_suggestions.map((s, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 px-4 font-semibold text-[#0284C7] dark:text-[#38BDF8] whitespace-nowrap">
                              {s.focus_area}
                            </td>
                            <td className="py-2.5 px-3 text-[#0B1F3A] dark:text-[#E2E8F0]">
                              {s.suggestion}
                            </td>
                            <td className="py-2.5 px-3 text-[#3E5673] dark:text-[#B4C8E0]">
                              {s.expected_impact}
                            </td>
                            <td className="py-2.5 px-4 font-mono whitespace-nowrap text-[#556F8C] dark:text-[#9FB8D6]">
                              {s.owner_role}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-lg border border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC]/50 dark:bg-[#09182D] flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                    Monthly AI Summary & Growth Report not generated yet for {monthly.month}
                  </div>
                  <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                    Click &ldquo;Generate Monthly AI Report&rdquo; to compare {monthly.month} vs {monthly.compare_month}, analyze downtime causes, and receive AI recommendations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateMonthly}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Generate Monthly AI Report</span>
                </button>
              </div>
            )}

            {/* Supporting Monthly Downtime Comparison Table */}
            {monthly.downtime_comparison.length > 0 && (
              <div className="overflow-x-auto border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D] text-[#556F8C] dark:text-[#9FB8D6] font-semibold">
                      <th className="py-2.5 px-4">Downtime Reason Breakdown</th>
                      <th className="py-2.5 px-3 text-right font-mono">{monthly.month}</th>
                      <th className="py-2.5 px-3 text-right font-mono">{monthly.compare_month}</th>
                      <th className="py-2.5 px-4 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                    {monthly.downtime_comparison.map((d) => (
                      <tr key={d.reason_code}>
                        <td className="py-2 px-4 font-medium">{d.reason_name}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {Math.round(d.current_minutes)} min ({d.current_stoppages} events)
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {Math.round(d.previous_minutes)} min ({d.previous_stoppages} events)
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums">
                          {formatSignedDelta(Math.round(d.delta_minutes), ' min')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function MetricTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="bg-[#F4F8FC]/60 dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg p-3.5">
      <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">{label}</div>
      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">
        {value}
      </div>
      <div className="mt-0.5 text-xs text-[#556F8C] dark:text-[#8FB0D3] truncate">{detail}</div>
    </div>
  );
}

function formatSignedDelta(value: number, suffix: string): string {
  if (value > 0) return `+${value.toLocaleString()}${suffix}`;
  if (value < 0) return `${value.toLocaleString()}${suffix}`;
  return `0${suffix}`;
}
