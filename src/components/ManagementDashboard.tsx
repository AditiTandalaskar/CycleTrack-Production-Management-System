import { useEffect, useState, type FormEvent } from 'react';
import { Download, Search, Edit3, ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { apiRequest, downloadCsvReport } from '../api/client.ts';
import type {
  AuthUser,
  DashboardPayload,
  MetaPayload,
  ProductionRecord,
} from '../types.ts';
import { formatMinutesAsHoursAndMins } from '../utils/calculations.ts';
import { DailyTargetVsGoodChart, DowntimeByReasonChart } from './DataCharts.tsx';
import { CostOverview, MachineCostTable, PartCostTable, PartMarginTable } from './CostViews.tsx';
import { ForecastPanel } from './ForecastPanel.tsx';

// The All Records table draws this many rows at a time. Drawing a full year
// (about 6,200 records) at once froze the browser.
const RECORDS_PAGE_SIZE = 100;

export type ManagementTab = 'overview' | 'machines' | 'jobs' | 'downtime' | 'people' | 'records';

interface ManagementDashboardProps {
  user: AuthUser;
  meta: MetaPayload;
  activeTab: ManagementTab;
  onOpenReports?: () => void;
}

export function ManagementDashboard({
  user,
  meta,
  activeTab,
  onOpenReports,
}: ManagementDashboardProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [shiftCode, setShiftCode] = useState<'ALL' | 'DAY' | 'NIGHT'>('ALL');
  const [machineId, setMachineId] = useState('ALL');
  const [jobId, setJobId] = useState('ALL');
  const [operationId, setOperationId] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [records, setRecords] = useState<ProductionRecord[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [recordsPage, setRecordsPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  // Admin Edit Modal
  const [adminEditRecord, setAdminEditRecord] = useState<ProductionRecord | null>(null);
  const [adminGood, setAdminGood] = useState('');
  const [adminRejected, setAdminRejected] = useState('');
  const [adminCycle, setAdminCycle] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [adminReason, setAdminReason] = useState('');
  const [savingAdminEdit, setSavingAdminEdit] = useState(false);
  const [adminEditError, setAdminEditError] = useState('');

  function buildFilterParams() {
    const params = new URLSearchParams();
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (shiftCode !== 'ALL') params.set('shift_code', shiftCode);
    if (machineId !== 'ALL') params.set('machine_id', machineId);
    if (jobId !== 'ALL') params.set('job_id', jobId);
    if (operationId !== 'ALL') params.set('operation_id', operationId);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    return params;
  }

  async function loadDashboardAndRecords() {
    setLoading(true);
    setError('');
    try {
      const params = buildFilterParams();
      const [dashRes, recRes] = await Promise.all([
        apiRequest<DashboardPayload>(`/api/dashboard?${params.toString()}`),
        apiRequest<{ records: ProductionRecord[] }>(`/api/records?${params.toString()}`),
      ]);
      setDashboard(dashRes);
      setRecords(recRes.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load production analytics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // New filters give a new list, so start again from its first page.
    setRecordsPage(0);
    setExpandedId(null);
    loadDashboardAndRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, shiftCode, machineId, jobId, operationId, searchQuery]);

  const recordsPageCount = Math.max(1, Math.ceil(records.length / RECORDS_PAGE_SIZE));
  const safeRecordsPage = Math.min(recordsPage, recordsPageCount - 1);
  const firstRecordIndex = safeRecordsPage * RECORDS_PAGE_SIZE;
  const visibleRecords = records.slice(firstRecordIndex, firstRecordIndex + RECORDS_PAGE_SIZE);

  async function handleExportCsv() {
    setExporting(true);
    try {
      await downloadCsvReport(buildFilterParams());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download CSV report.');
    } finally {
      setExporting(false);
    }
  }

  function resetFilters() {
    setDateFrom('');
    setDateTo('');
    setShiftCode('ALL');
    setMachineId('ALL');
    setJobId('ALL');
    setOperationId('ALL');
    setSearchQuery('');
  }

  function openAdminEdit(r: ProductionRecord) {
    setAdminEditRecord(r);
    setAdminCycle(String(r.cycle_time_seconds));
    setAdminGood(String(r.good_actual_qty));
    setAdminRejected(String(r.rejected_qty));
    setAdminNotes(r.notes ?? '');
    setAdminReason('');
    setAdminEditError('');
  }

  async function submitAdminEdit(e: FormEvent) {
    e.preventDefault();
    if (!adminEditRecord) return;
    setAdminEditError('');
    setSavingAdminEdit(true);
    try {
      await apiRequest(`/api/records/${adminEditRecord.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          cycle_time_seconds: Number(adminCycle),
          good_actual_qty: Number(adminGood),
          rejected_qty: Number(adminRejected),
          notes: adminNotes.trim(),
          stoppages: adminEditRecord.stoppages.map((s) => ({
            reason_id: s.reason_id,
            entered_value: s.entered_value,
            entered_unit: s.entered_unit,
            note: s.note ?? '',
          })),
          owner_edit_reason: adminReason.trim(),
        }),
      });
      setAdminEditRecord(null);
      await loadDashboardAndRecords();
    } catch (err) {
      setAdminEditError(err instanceof Error ? err.message : 'Failed to update record.');
    } finally {
      setSavingAdminEdit(false);
    }
  }

  const summary = dashboard?.summary;

  return (
    <div className="space-y-6">
      {/* Shared Filter Bar & On-Demand CSV Trigger */}
      <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
              {user.role === 'manager' || user.role === 'plant_head' || user.role === 'owner'
                ? 'Plant Production Filters & On-Demand Report'
                : 'Shop-Floor Production Filters'}
            </h2>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              Metrics aggregate summed raw counts across filtered Plant 1 shift records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] text-xs font-medium hover:bg-[#F4F8FC] dark:hover:bg-[#13294B] whitespace-nowrap shrink-0"
            >
              Reset Filters
            </button>
            {onOpenReports && (
              <button
                type="button"
                onClick={onOpenReports}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#0284C7] dark:border-[#38BDF8] text-[#0284C7] dark:text-[#38BDF8] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Reports & AI Insights</span>
              </button>
            )}
            {(user.role === 'manager' || user.role === 'plant_head' || user.role === 'owner') && (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={exporting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>{exporting ? 'Generating CSV...' : 'Download CSV Report'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
          <div>
            <label htmlFor="mgmt-from" className="block text-xs font-medium mb-1">
              From Date
            </label>
            <input
              id="mgmt-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            />
          </div>
          <div>
            <label htmlFor="mgmt-to" className="block text-xs font-medium mb-1">
              To Date
            </label>
            <input
              id="mgmt-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            />
          </div>
          <div>
            <label htmlFor="mgmt-shift" className="block text-xs font-medium mb-1">
              Shift
            </label>
            <select
              id="mgmt-shift"
              value={shiftCode}
              onChange={(e) => setShiftCode(e.target.value as 'ALL' | 'DAY' | 'NIGHT')}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            >
              <option value="ALL">All Shifts</option>
              <option value="DAY">Day (08:00–20:00)</option>
              <option value="NIGHT">Night (20:00–08:00)</option>
            </select>
          </div>
          <div>
            <label htmlFor="mgmt-machine" className="block text-xs font-medium mb-1">
              Machine
            </label>
            <select
              id="mgmt-machine"
              value={machineId}
              onChange={(e) => setMachineId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            >
              <option value="ALL">All Machines ({meta.machines.length})</option>
              {meta.machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.machine_code} ({m.machine_type})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mgmt-job" className="block text-xs font-medium mb-1">
              Job / Part
            </label>
            <select
              id="mgmt-job"
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            >
              <option value="ALL">All Jobs</option>
              {meta.jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.job_code} — {j.part_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mgmt-operation" className="block text-xs font-medium mb-1">
              Operation
            </label>
            <select
              id="mgmt-operation"
              value={operationId}
              onChange={(e) => setOperationId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
            >
              <option value="ALL">All Operations</option>
              {meta.operations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.operation_code} — {o.operation_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mgmt-search" className="block text-xs font-medium mb-1">
              Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#556F8C] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id="mgmt-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Operator, job, machine..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200">
          {error}
        </div>
      )}

      {/* KPI Row (Aggregate across selected filters) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SummaryCard
          label="OEE · Overall Equipment Effectiveness"
          value={pctText(summary?.oee)}
          detail={
            summary && summary.oee !== null
              ? `A ${pctText(summary.availability)} × P ${pctText(summary.performance)} × Q ${pctText(summary.quality)}`
              : 'Availability × Performance × Quality'
          }
        />
        <SummaryCard
          label="MTTR / MTBF"
          value={
            dashboard && dashboard.reliability.breakdown_count > 0
              ? `${mttrText(dashboard.reliability.mttr_minutes)} / ${mtbfText(dashboard.reliability.mtbf_minutes)}`
              : 'No breakdowns'
          }
          detail={`Avg repair time / avg running time between breakdowns · ${dashboard?.reliability.breakdown_count ?? 0} breakdowns`}
        />
        <SummaryCard
          label="Total Target"
          value={summary ? `${summary.total_target.toLocaleString()} pcs` : '—'}
          detail={`${summary?.record_count ?? 0} filtered records`}
        />
        <SummaryCard
          label="Total Good Output"
          value={summary ? `${summary.total_good_output.toLocaleString()} pcs` : '—'}
          detail={`Total produced: ${summary?.total_produced.toLocaleString() ?? 0} pcs`}
        />
        <SummaryCard
          label="Production Efficiency"
          value={
            summary?.overall_production_efficiency !== null && summary
              ? `${summary.overall_production_efficiency}%`
              : 'Unavailable'
          }
          detail="Summed good ÷ target"
        />
        <SummaryCard
          label="Shortfall"
          value={summary ? `${summary.total_shortfall.toLocaleString()} pcs` : '—'}
          detail={
            summary && summary.total_above_target > 0
              ? `Above-target: +${summary.total_above_target.toLocaleString()} pcs`
              : 'Sum of record shortfalls'
          }
        />
        <SummaryCard
          label="Reject Rate"
          value={
            summary?.overall_reject_rate !== null && summary
              ? `${summary.overall_reject_rate}%`
              : 'Unavailable'
          }
          detail={`${summary?.total_rejects.toLocaleString() ?? 0} rejected pcs`}
        />
        <SummaryCard
          label="Total Downtime"
          value={summary ? `${Math.round(summary.total_downtime_minutes)} min` : '—'}
          detail={summary ? formatMinutesAsHoursAndMins(summary.total_downtime_minutes) : ''}
        />
      </div>

      {/* VIEW 1: OVERVIEW & SHIFT SUMMARIES */}
      {activeTab === 'overview' && dashboard && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Daily Target vs. Good Actual Output
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5 mb-4">
                Target and good output per production date across the filtered shifts and machines. When more than
                60 days are shown, each bar is one week (Monday to Sunday) so the chart stays readable.
              </p>
              <DailyTargetVsGoodChart data={dashboard.daily_trend} />
            </section>

            <section className="lg:col-span-5 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Downtime by Reported Reason
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5 mb-4">
                Reported stoppage durations in minutes. Tracked separately from shift target without claiming exact part losses.
              </p>
              <DowntimeByReasonChart data={dashboard.downtime_by_reason} />
            </section>
          </div>

          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">OEE by Month</h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                OEE (Overall Equipment Effectiveness) = Availability × Performance × Quality, on 8 planned
                productive hours per machine shift. Availability: share of planned time the machine ran.
                Performance: how close it ran to the standard cycle time. Quality: share of good parts.
                World-class plants reach about 85%; 60% is typical for a machine shop.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-4">Month</th>
                    <th className="py-2.5 px-3 text-right">Records</th>
                    <th className="py-2.5 px-3 text-right">Availability</th>
                    <th className="py-2.5 px-3 text-right">Performance</th>
                    <th className="py-2.5 px-3 text-right">Quality</th>
                    <th className="py-2.5 px-3 text-right">OEE</th>
                    <th className="py-2.5 px-4 text-right">Production Efficiency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {dashboard.monthly_trend.map((m) => (
                    <tr key={m.month}>
                      <td className="py-2.5 px-4 font-mono text-xs">{monthLabel(m.month)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.record_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pctText(m.availability)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pctText(m.performance)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pctText(m.quality)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">{pctText(m.oee)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{pctText(m.overall_production_efficiency)}</td>
                    </tr>
                  ))}
                  {dashboard.monthly_trend.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                        No records for the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {(user.role === 'manager' || user.role === 'plant_head' || user.role === 'owner') && <ForecastPanel />}

          {dashboard.costs && <CostOverview costs={dashboard.costs} />}

          <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Concise Shift Summary (By Date & Shift)
              </h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                One row per date and shift: how many machines and operators worked, and what the shift produced against
                its target.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-4">Date & Shift</th>
                    <th className="py-2.5 px-3 text-right">Machines</th>
                    <th className="py-2.5 px-3 text-right">Operators</th>
                    <th className="py-2.5 px-3 text-right">Target (pcs)</th>
                    <th className="py-2.5 px-3 text-right">Good Output</th>
                    <th className="py-2.5 px-3 text-right">Rejects</th>
                    <th className="py-2.5 px-3 text-right">Shortfall</th>
                    <th className="py-2.5 px-3 text-right">Production Efficiency</th>
                    <th className="py-2.5 px-4 text-right">Downtime</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {dashboard.shift_breakdown.map((s) => (
                    <tr key={`${s.production_date}_${s.shift_code}`} className="hover:bg-[#F4F8FC]/60 dark:hover:bg-[#102442]">
                      <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                        {s.production_date} ({weekdayShort(s.production_date)}) · {s.shift_code}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.machines_active}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.operators_active}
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
                        {s.total_shortfall.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.overall_production_efficiency !== null
                          ? `${s.overall_production_efficiency}%`
                          : 'Unavailable'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {Math.round(s.total_downtime_minutes)} min
                      </td>
                    </tr>
                  ))}
                  {dashboard.shift_breakdown.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                        No shift summaries available for the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* VIEW 2: MACHINE PERFORMANCE (8 CNC + 2 VMC — PLANT 1) */}
      {activeTab === 'machines' && dashboard && (
        <div className="space-y-6">

        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
              Machine Performance (8 CNC & 2 VMC — Plant 1)
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
              Output per machine across the filtered records.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className="py-2.5 px-4">Machine</th>
                  <th className="py-2.5 px-3 text-right">Records</th>
                  <th className="py-2.5 px-3 text-right">Target</th>
                  <th className="py-2.5 px-3 text-right">Good Output</th>
                  <th className="py-2.5 px-3 text-right">Rejects</th>
                  <th className="py-2.5 px-3 text-right">Shortfall</th>
                  <th className="py-2.5 px-3 text-right">Above Target</th>
                  <th className="py-2.5 px-3 text-right">Reject Rate</th>
                  <th className="py-2.5 px-3 text-right">Downtime</th>
                  <th className="py-2.5 px-4 text-right">Production Efficiency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {dashboard.machine_performance.map((m) => (
                  <tr key={m.machine_id} className="hover:bg-[#F4F8FC]/60 dark:hover:bg-[#102442]">
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-semibold text-xs text-[#0B1F3A] dark:text-white">
                        {m.machine_code} · {m.machine_type}
                      </div>
                      <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                        {m.machine_name}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.record_count}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {m.total_target.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {m.total_good_output.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.total_rejects}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.total_shortfall}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {m.total_above_target > 0 ? `+${m.total_above_target}` : '0'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {m.overall_reject_rate !== null ? `${m.overall_reject_rate}%` : 'Unavailable'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {Math.round(m.total_downtime_minutes)} min
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {m.overall_production_efficiency !== null
                        ? `${m.overall_production_efficiency}%`
                        : 'Unavailable'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Machine OEE & Reliability</h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
              OEE (Overall Equipment Effectiveness) splits each machine's losses into availability, speed and quality.
              MTTR (Mean Time To Repair) is the average repair time of a breakdown: shorter is better. MTBF (Mean Time
              Between Failures) is the average running time between two breakdowns: longer is better.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className="py-2.5 px-4">Machine</th>
                  <th className="py-2.5 px-3 text-right">Availability</th>
                  <th className="py-2.5 px-3 text-right">Performance</th>
                  <th className="py-2.5 px-3 text-right">Quality</th>
                  <th className="py-2.5 px-3 text-right">OEE</th>
                  <th className="py-2.5 px-3 text-right">Breakdowns</th>
                  <th className="py-2.5 px-3 text-right">MTTR</th>
                  <th className="py-2.5 px-4 text-right">MTBF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {dashboard.machine_performance.map((m) => (
                  <tr key={m.machine_id}>
                    <td className="py-2 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      {m.machine_code} · {m.machine_type}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{dashPct(m.availability)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{dashPct(m.performance)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{dashPct(m.quality)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{dashPct(m.oee)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{m.breakdown_count}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{mttrText(m.mttr_minutes)}</td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums">{mtbfText(m.mtbf_minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {dashboard.costs && <MachineCostTable costs={dashboard.costs} />}
        </div>
      )}

      {/* VIEW 3: JOB & OPERATION ANALYSIS */}
      {activeTab === 'jobs' && dashboard && (
        <div className="space-y-6">
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
              Job & Operation Analysis
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
              Component-wise performance broken down by operation number. OEE (Overall Equipment Effectiveness) shows
              how much of the planned machine time turned into good parts for each part and operation.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className="py-2.5 px-4">Job & Part Name</th>
                  <th className="py-2.5 px-3">Operation</th>
                  <th className="py-2.5 px-3 text-right">Records</th>
                  <th className="py-2.5 px-3 text-right">Target</th>
                  <th className="py-2.5 px-3 text-right">Good Output</th>
                  <th className="py-2.5 px-3 text-right">Rejects</th>
                  <th className="py-2.5 px-3 text-right">Reject Rate</th>
                  <th className="py-2.5 px-3 text-right">Shortfall</th>
                  <th className="py-2.5 px-3 text-right">Production Efficiency</th>
                  <th className="py-2.5 px-4 text-right">OEE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {dashboard.job_operation_analysis.map((row) => (
                  <tr key={`${row.job_code}_${row.operation_code}`} className="hover:bg-[#F4F8FC]/60 dark:hover:bg-[#102442]">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-[#0B1F3A] dark:text-white">{row.part_name}</div>
                      <div className="font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">{row.job_code}</div>
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      <span className="font-mono font-semibold">{row.operation_code}</span> · {row.operation_name}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.record_count}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.total_target.toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {row.total_good_output.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.total_rejects}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {row.overall_reject_rate !== null ? `${row.overall_reject_rate}%` : 'Unavailable'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.total_shortfall}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {row.overall_production_efficiency !== null
                        ? `${row.overall_production_efficiency}%`
                        : 'Unavailable'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{pctText(row.oee)}</td>
                  </tr>
                ))}
                {dashboard.job_operation_analysis.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                      No job and operation records match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {dashboard.costs && <PartMarginTable costs={dashboard.costs} />}
        {dashboard.costs && <PartCostTable costs={dashboard.costs} />}
        </div>
      )}

      {/* VIEW 4: DOWNTIME ANALYSIS */}
      {activeTab === 'downtime' && dashboard && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
              Downtime Duration by Reason
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5 mb-4">
              Summed stoppage durations in minutes across the filtered records.
            </p>
            <DowntimeByReasonChart data={dashboard.downtime_by_reason} />
          </section>

          <section className="lg:col-span-7 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Downtime by Machine
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-4">Machine</th>
                    <th className="py-2.5 px-3 text-right">Records</th>
                    <th className="py-2.5 px-3 text-right">Total Downtime</th>
                    <th className="py-2.5 px-3 text-right">Breakdowns</th>
                    <th className="py-2.5 px-3 text-right">MTTR</th>
                    <th className="py-2.5 px-4 text-right">MTBF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {dashboard.machine_performance
                    .slice()
                    .sort((a, b) => b.total_downtime_minutes - a.total_downtime_minutes)
                    .map((m) => (
                      <tr key={m.machine_id}>
                        <td className="py-2 px-4 font-mono text-xs whitespace-nowrap">{m.machine_code}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{m.record_count}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {Math.round(m.total_downtime_minutes)} min
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{m.breakdown_count}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">{mttrText(m.mttr_minutes)}</td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums whitespace-nowrap">{mtbfText(m.mtbf_minutes)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lg:col-span-12 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Downtime Pareto</h3>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                A Pareto chart uses the 80/20 rule: a few reasons usually cause most of the lost time. Reasons are listed
                from the largest loss to the smallest; the ones marked Top cause make up about 80% of downtime, so fix
                those first.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-4">Reason</th>
                    <th className="py-2.5 px-3 text-right">Stoppages</th>
                    <th className="py-2.5 px-3 text-right">Minutes</th>
                    <th className="py-2.5 px-3 text-right">Share</th>
                    <th className="py-2.5 px-3 text-right">Cumulative</th>
                    <th className="py-2.5 px-4 w-1/3">Share of lost time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {dashboard.downtime_pareto.map((r, i) => {
                    const before = i === 0 ? 0 : dashboard.downtime_pareto[i - 1].cumulative_percent;
                    const vital = before < 80;
                    return (
                      <tr key={r.reason_code} className={vital ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
                        <td className="py-2 px-4">
                          {r.reason_name}
                          {vital && (
                            <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200">
                              Top cause
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{r.stoppage_count}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{Math.round(r.total_minutes)}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{r.share_percent}%</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{r.cumulative_percent}%</td>
                        <td className="py-2 px-4">
                          <div className="h-2 rounded-full bg-[#E7F0FA] dark:bg-[#13294B]">
                            <div className="h-2 rounded-full bg-[#0284C7] dark:bg-[#38BDF8]" style={{ width: `${r.share_percent}%` }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {dashboard.downtime_pareto.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                        No stoppages recorded for the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* VIEW 4b: OPERATORS & SHIFTS */}
      {activeTab === 'people' && dashboard && (
        <PeopleAndShifts dashboard={dashboard} />
      )}

      {/* VIEW 5: ALL PRODUCTION RECORDS SEARCH & AUDIT */}
      {activeTab === 'records' && (
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex items-center justify-between gap-4">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
              All Production Records ({records.length})
            </h3>
            <span className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              Click any row to inspect stoppages and notes
            </span>
          </div>

          {loading ? (
            <div className="p-6 space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-9 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
              ))}
            </div>
          ) : records.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
              No production records match your filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                    <th className="py-2.5 px-3 w-8" />
                    <th className="py-2.5 px-3">Date & Shift</th>
                    <th className="py-2.5 px-3">Machine</th>
                    <th className="py-2.5 px-3">Operator</th>
                    <th className="py-2.5 px-3">Job & Operation</th>
                    <th className="py-2.5 px-3 text-right">Target</th>
                    <th className="py-2.5 px-3 text-right">Good</th>
                    <th className="py-2.5 px-3 text-right">Rejects</th>
                    <th className="py-2.5 px-3 text-right">Efficiency</th>
                    <th className="py-2.5 px-3 text-right">Downtime</th>
                    {user.role === 'owner' && <th className="py-2.5 px-3 text-right">Owner</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                  {visibleRecords.map((r) => {
                    const isExpanded = expandedId === r.id;
                    return (
                      <FragmentRow
                        key={r.id}
                        record={r}
                        isExpanded={isExpanded}
                        isOwner={user.role === 'owner'}
                        onToggle={() => setExpandedId(isExpanded ? null : r.id)}
                        onOwnerEdit={() => openAdminEdit(r)}
                      />
                    );
                  })}
                </tbody>
              </table>
              <div className="px-6 py-3 border-t border-[#DCE7F3] dark:border-[#1A3152] flex items-center justify-between gap-4 text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                <span>
                  Showing {firstRecordIndex + 1}–{firstRecordIndex + visibleRecords.length} of {records.length}.
                  Export CSV includes all filtered records.
                </span>
                {recordsPageCount > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedId(null);
                        setRecordsPage(safeRecordsPage - 1);
                      }}
                      disabled={safeRecordsPage === 0}
                      className="px-3 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] font-semibold disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="font-mono">
                      Page {safeRecordsPage + 1} of {recordsPageCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedId(null);
                        setRecordsPage(safeRecordsPage + 1);
                      }}
                      disabled={safeRecordsPage >= recordsPageCount - 1}
                      className="px-3 py-1.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] font-semibold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ADMIN EDIT MODAL */}
      {adminEditRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-edit-title"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
            <h3 id="admin-edit-title" className="text-lg font-bold">
              Owner Audited Edit — Record #{adminEditRecord.id}
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              {adminEditRecord.production_date} · {adminEditRecord.shift_code} ·{' '}
              {adminEditRecord.machine_code} · {adminEditRecord.operator_name}. All before/after values are stored in the immutable audit log.
            </p>
            <form onSubmit={submitAdminEdit} className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Cycle Time (s)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={adminCycle}
                    onChange={(e) => setAdminCycle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Good Qty</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={adminGood}
                    onChange={(e) => setAdminGood(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Rejected Qty</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={adminRejected}
                    onChange={(e) => setAdminRejected(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Audit Reason (Required)</label>
                <input
                  type="text"
                  required
                  value={adminReason}
                  onChange={(e) => setAdminReason(e.target.value)}
                  placeholder="Why is this owner edit being made?"
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>
              {adminEditError && (
                <div className="text-xs text-red-600 dark:text-red-400">{adminEditError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdminEditRecord(null)}
                  className="px-4 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAdminEdit}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingAdminEdit ? 'Saving...' : 'Save Audited Edit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
      <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">{label}</div>
      <div className="mt-1.5 text-xl font-bold font-mono text-[#0B1F3A] dark:text-white tabular-nums">
        {value}
      </div>
      <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3]">{detail}</div>
    </div>
  );
}

function FragmentRow({
  record: r,
  isExpanded,
  isOwner,
  onToggle,
  onOwnerEdit,
}: {
  record: ProductionRecord;
  isExpanded: boolean;
  isOwner: boolean;
  onToggle: () => void;
  onOwnerEdit: () => void;
}) {
  return (
    <>
      <tr
        onClick={onToggle}
        className="hover:bg-[#F4F8FC]/70 dark:hover:bg-[#102442] cursor-pointer"
      >
        <td className="py-2.5 px-3 text-[#556F8C]">
          {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </td>
        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs">
          {r.production_date} · {r.shift_code}
        </td>
        <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs">{r.machine_code}</td>
        <td className="py-2.5 px-3 whitespace-nowrap text-xs">
          <div className="font-medium text-[#0B1F3A] dark:text-white">{r.operator_name}</div>
          <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">{r.operator_code}</div>
        </td>
        <td className="py-2.5 px-3 text-xs">
          <div className="font-medium text-[#0B1F3A] dark:text-white">{r.part_name}</div>
          <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">
            {r.job_code} · {r.operation_code}
          </div>
        </td>
        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.target_quantity}</td>
        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
          {r.good_actual_qty}
        </td>
        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.rejected_qty}</td>
        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
          {r.production_efficiency !== null ? `${r.production_efficiency}%` : 'Unavailable'}
        </td>
        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
          {r.total_downtime_minutes} min
        </td>
        {isOwner && (
          <td
            className="py-2.5 px-3 text-right whitespace-nowrap"
            onClick={(e) => {
              e.stopPropagation();
              onOwnerEdit();
            }}
          >
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
          </td>
        )}
      </tr>
      {isExpanded && (
        <tr className="bg-[#F4F8FC]/60 dark:bg-[#09182D]">
          <td colSpan={isOwner ? 11 : 10} className="px-6 py-4 text-xs space-y-2">
            <div className="flex flex-wrap gap-6 text-[#3E5673] dark:text-[#B4C8E0]">
              <span>
                Allocated Hours: <strong className="font-mono">{r.allocated_hours} hr</strong>
              </span>
              <span>
                Cycle Time: <strong className="font-mono">{r.cycle_time_seconds} s/part</strong>
              </span>
              <span>
                Total Produced: <strong className="font-mono">{r.total_produced} pcs</strong>
              </span>
              <span>
                Shortfall: <strong className="font-mono">{r.shortfall} pcs</strong>
              </span>
              <span>
                Above-Target: <strong className="font-mono">+{r.above_target} pcs</strong>
              </span>
              <span>
                Reject Rate:{' '}
                <strong className="font-mono">
                  {r.reject_rate !== null ? `${r.reject_rate}%` : 'Unavailable'}
                </strong>
              </span>
            </div>
            <div>
              <span className="font-semibold text-[#0B1F3A] dark:text-white">Downtime Stoppages: </span>
              {r.stoppages.length === 0 ? (
                <span className="text-[#556F8C] dark:text-[#9FB8D6]">None reported (0 min)</span>
              ) : (
                <span>
                  {r.stoppages
                    .map(
                      (s) =>
                        `${s.reason_name} (${s.duration_minutes} min${s.note ? ` — ${s.note}` : ''})`
                    )
                    .join(' · ')}
                </span>
              )}
            </div>
            {r.notes && (
              <div>
                <span className="font-semibold text-[#0B1F3A] dark:text-white">Notes: </span>
                <span>{r.notes}</span>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** 'Mon', 'Tue' ... for a YYYY-MM-DD date (read as UTC so the day never shifts). */
function weekdayShort(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

function pctText(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Unavailable' : `${value}%`;
}

/** Percent, or a dash when there is no data (machines that did not run). */
function dashPct(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${value}%`;
}

/** MTTR: shown in minutes. */
function mttrText(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${Math.round(value)} min`;
}

/** MTBF: shown in running hours. */
function mtbfText(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${(value / 60).toFixed(1)} h`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function PeopleAndShifts({ dashboard }: { dashboard: DashboardPayload }) {
  const [day, night] = dashboard.shift_comparison;
  const rows: Array<[string, (s: DashboardPayload['shift_comparison'][number]) => string]> = [
    ['Records', (s) => s.record_count.toLocaleString()],
    ['Operators who worked', (s) => String(s.operators_active)],
    ['Good output', (s) => `${s.total_good_output.toLocaleString()} pcs`],
    ['Production efficiency', (s) => pctText(s.overall_production_efficiency)],
    ['Reject rate', (s) => pctText(s.overall_reject_rate)],
    ['Downtime', (s) => `${Math.round(s.total_downtime_minutes).toLocaleString()} min`],
    ['Availability', (s) => pctText(s.availability)],
    ['Performance', (s) => pctText(s.performance)],
    ['Quality', (s) => pctText(s.quality)],
    ['OEE', (s) => pctText(s.oee)],
  ];
  const gap =
    day && night && day.oee !== null && night.oee !== null ? Number((day.oee - night.oee).toFixed(2)) : null;

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Day vs Night Shift</h3>
          <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
            The same measures for both shifts, side by side. OEE (Overall Equipment Effectiveness) = Availability ×
            Performance × Quality.
            {gap !== null &&
              (gap === 0
                ? ' Both shifts have the same OEE.'
                : ` The ${gap > 0 ? 'Day' : 'Night'} shift's OEE is ${Math.abs(gap)} points higher.`)}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                <th className="py-2.5 px-4">Measure</th>
                <th className="py-2.5 px-3 text-right">Day (08:00–20:00)</th>
                <th className="py-2.5 px-4 text-right">Night (20:00–08:00)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
              {rows.map(([label, get]) => (
                <tr key={label}>
                  <td className="py-2 px-4">{label}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{day ? get(day) : '–'}</td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums">{night ? get(night) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Operator Results</h3>
          <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
            Target attainment (good ÷ target) and reject rate for each operator. Use it to plan training, not to
            blame: the machine and the part also affect these numbers.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                <th className="py-2.5 px-4">Operator</th>
                <th className="py-2.5 px-3 text-right">Shifts (Day / Night)</th>
                <th className="py-2.5 px-3 text-right">Target</th>
                <th className="py-2.5 px-3 text-right">Good Output</th>
                <th className="py-2.5 px-3 text-right">Attainment</th>
                <th className="py-2.5 px-3 text-right">Reject Rate</th>
                <th className="py-2.5 px-3 text-right">OEE</th>
                <th className="py-2.5 px-4 text-right">Flagged Entries</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
              {dashboard.operator_performance.map((o) => (
                <tr key={o.operator_code}>
                  <td className="py-2 px-4">
                    <div className="font-medium text-[#0B1F3A] dark:text-white">{o.operator_name}</div>
                    <div className="font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">{o.operator_code}</div>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {o.day_shifts} / {o.night_shifts}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{o.total_target.toLocaleString()}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{o.total_good_output.toLocaleString()}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{pctText(o.overall_production_efficiency)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{pctText(o.overall_reject_rate)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{pctText(o.oee)}</td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums">{o.flagged_entries}</td>
                </tr>
              ))}
              {dashboard.operator_performance.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                    No records for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
