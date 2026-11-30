import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardEdit,
  Clock,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type {
  AuthUser,
  CorrectionRequest,
  DowntimeEvent,
  MetaPayload,
  ProductionRecord,
  ShiftAllocation,
} from '../types.ts';
import {
  calculateHourlyTargetRate,
  calculateProductionEfficiency,
  calculateRejectRate,
  calculateShortfall,
  calculateTargetQuantity,
  calculateAboveTarget,
  convertDurationToMinutes,
  formatMinutesAsHoursAndMins,
} from '../utils/calculations.ts';

export type OperatorTab = 'overview' | 'entry' | 'records' | 'corrections';

interface OperatorWorkspaceProps {
  user: AuthUser;
  meta: MetaPayload;
  activeTab: OperatorTab;
  onChangeTab: (tab: OperatorTab) => void;
}

interface DraftStoppage {
  reason_id: string;
  entered_value: string;
  entered_unit: 'minutes' | 'hours';
  note: string;
}

function getLocalTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function OperatorWorkspace({
  user,
  meta,
  activeTab,
  onChangeTab,
}: OperatorWorkspaceProps) {
  const [records, setRecords] = useState<ProductionRecord[]>([]);
  const [summary, setSummary] = useState<{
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
  } | null>(null);
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Record Filters (Operator sees only own records)
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterShift, setFilterShift] = useState<'ALL' | 'DAY' | 'NIGHT'>('ALL');

  const localToday = getLocalTodayIso();

  // Production Entry Form State
  const [prodDate, setProdDate] = useState(localToday);
  const [shiftCode, setShiftCode] = useState<'DAY' | 'NIGHT'>('DAY');
  const [machineId, setMachineId] = useState<string>(
    meta.machines[0] ? String(meta.machines[0].id) : ''
  );
  const [jobId, setJobId] = useState<string>(meta.jobs[0] ? String(meta.jobs[0].id) : '');
  const [operationId, setOperationId] = useState<string>(
    meta.operations[0] ? String(meta.operations[0].id) : ''
  );
  const [cycleTimeSeconds, setCycleTimeSeconds] = useState<string>(
    meta.operations[0] ? String(meta.operations[0].default_cycle_seconds) : '60'
  );
  const [goodQty, setGoodQty] = useState<string>('');
  const [rejectedQty, setRejectedQty] = useState<string>('0');
  const [notes, setNotes] = useState<string>('');
  const [stoppages, setStoppages] = useState<DraftStoppage[]>([]);
  const [slotAllocations, setSlotAllocations] = useState<ShiftAllocation[]>([]);
  const [submittingEntry, setSubmittingEntry] = useState(false);
  const [entryMessage, setEntryMessage] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(
    null
  );

  // Correction Request Modal State
  const [requestModalRecord, setRequestModalRecord] = useState<ProductionRecord | null>(null);
  const [requestReason, setRequestReason] = useState('');
  const [proposedSummary, setProposedSummary] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');

  // Approved 1-time Edit & Resubmit Modal State
  const [editModalRecord, setEditModalRecord] = useState<ProductionRecord | null>(null);
  const [editCycleTime, setEditCycleTime] = useState('');
  const [editGoodQty, setEditGoodQty] = useState('');
  const [editRejectedQty, setEditRejectedQty] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStoppages, setEditStoppages] = useState<DraftStoppage[]>([]);
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  async function fetchOperatorData() {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams();
      if (filterDateFrom) params.set('date_from', filterDateFrom);
      if (filterDateTo) params.set('date_to', filterDateTo);
      if (filterShift !== 'ALL') params.set('shift_code', filterShift);

      const [recRes, corrRes] = await Promise.all([
        apiRequest<{
          records: ProductionRecord[];
          summary: NonNullable<typeof summary>;
        }>(`/api/records?${params.toString()}`),
        apiRequest<{ requests: CorrectionRequest[] }>('/api/corrections'),
      ]);
      setRecords(recRes.records);
      setSummary(recRes.summary);
      setCorrections(corrRes.requests);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load your records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchOperatorData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterDateFrom, filterDateTo, filterShift]);

  // Check supervisor split-shift allocations when date/shift/machine changes
  useEffect(() => {
    if (!prodDate || !machineId) {
      setSlotAllocations([]);
      return;
    }
    const params = new URLSearchParams({
      production_date: prodDate,
      shift_code: shiftCode,
      machine_id: machineId,
    });
    apiRequest<{ allocations: ShiftAllocation[] }>(`/api/allocations?${params.toString()}`)
      .then((res) => setSlotAllocations(res.allocations))
      .catch(() => setSlotAllocations([]));
  }, [prodDate, shiftCode, machineId]);

  const selectedMachine = useMemo(
    () => meta.machines.find((m) => String(m.id) === machineId),
    [meta.machines, machineId]
  );

  const availableOperations = useMemo(() => {
    if (!selectedMachine) return meta.operations;
    const filtered = meta.operations.filter(
      (o) => o.machine_type === 'ANY' || o.machine_type === selectedMachine.machine_type
    );
    return filtered.length > 0 ? filtered : meta.operations;
  }, [meta.operations, selectedMachine]);

  useEffect(() => {
    if (
      availableOperations.length > 0 &&
      !availableOperations.some((o) => String(o.id) === operationId)
    ) {
      setOperationId(String(availableOperations[0].id));
    }
  }, [availableOperations, operationId]);

  const matchedStandard = useMemo(() => {
    return meta.job_operation_standards.find(
      (s) => String(s.job_id) === jobId && String(s.operation_id) === operationId
    );
  }, [meta.job_operation_standards, jobId, operationId]);

  const jobHasStandardsForOtherOps = useMemo(() => {
    return meta.job_operation_standards.some((s) => String(s.job_id) === jobId);
  }, [meta.job_operation_standards, jobId]);

  useEffect(() => {
    if (matchedStandard) {
      setCycleTimeSeconds(String(matchedStandard.cycle_time_seconds));
      return;
    }
    const op = availableOperations.find((o) => String(o.id) === operationId);
    if (op) {
      setCycleTimeSeconds(String(op.default_cycle_seconds));
    }
  }, [matchedStandard, operationId, availableOperations]);

  const effectiveAllocatedHours = useMemo(() => {
    if (slotAllocations.length === 0) {
      return meta.settings.productive_hours_per_shift;
    }
    const match = slotAllocations.find(
      (a) => String(a.job_id) === jobId && String(a.operation_id) === operationId
    );
    return match ? match.allocated_hours : 0;
  }, [slotAllocations, jobId, operationId, meta.settings.productive_hours_per_shift]);

  // Live pre-submission target & preview metrics
  const parsedCycle = Number(cycleTimeSeconds);
  const parsedGood = goodQty === '' ? 0 : Number(goodQty);
  const parsedRejected = rejectedQty === '' ? 0 : Number(rejectedQty);
  const previewTarget = calculateTargetQuantity(parsedCycle, effectiveAllocatedHours);
  const previewHourlyRate = calculateHourlyTargetRate(previewTarget, effectiveAllocatedHours);
  const previewEfficiency =
    goodQty !== '' ? calculateProductionEfficiency(parsedGood, previewTarget) : null;
  const previewShortfall =
    goodQty !== '' ? calculateShortfall(parsedGood, previewTarget) : 0;
  const previewAbove =
    goodQty !== '' ? calculateAboveTarget(parsedGood, previewTarget) : 0;
  const previewRejectRate =
    goodQty !== '' || rejectedQty !== ''
      ? calculateRejectRate(parsedGood, parsedRejected)
      : null;
  const previewDowntimeTotal = stoppages.reduce((sum, s) => {
    const val = Number(s.entered_value);
    if (!Number.isFinite(val) || val <= 0) return sum;
    return sum + convertDurationToMinutes(val, s.entered_unit);
  }, 0);

  function addStoppageRow() {
    const defaultReasonId = meta.downtime_reasons[0] ? String(meta.downtime_reasons[0].id) : '';
    setStoppages((prev) => [
      ...prev,
      { reason_id: defaultReasonId, entered_value: '', entered_unit: 'minutes', note: '' },
    ]);
  }

  function updateStoppageRow(index: number, patch: Partial<DraftStoppage>) {
    setStoppages((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  function removeStoppageRow(index: number) {
    setStoppages((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleOperationSelect(nextOpId: string) {
    setOperationId(nextOpId);
  }

  async function handleCreateRecord(e: FormEvent) {
    e.preventDefault();
    setEntryMessage(null);
    if (prodDate > localToday) {
      setEntryMessage({
        type: 'error',
        text: `Production date cannot be in the future (${prodDate}). Log records only for completed or current shifts on or before ${localToday}.`,
      });
      return;
    }
    if (slotAllocations.length > 0 && effectiveAllocatedHours <= 0) {
      setEntryMessage({
        type: 'error',
        text: 'This machine has supervisor split-shift allocations for this shift. Please select one of the allocated job and operation pairs shown above.',
      });
      return;
    }

    setSubmittingEntry(true);
    try {
      const payload = {
        production_date: prodDate,
        client_local_date: localToday,
        shift_code: shiftCode,
        machine_id: Number(machineId),
        job_id: Number(jobId),
        operation_id: Number(operationId),
        cycle_time_seconds: Number(cycleTimeSeconds),
        good_actual_qty: Number(goodQty),
        rejected_qty: Number(rejectedQty),
        notes: notes.trim(),
        stoppages: stoppages.map((s) => ({
          reason_id: Number(s.reason_id),
          entered_value: Number(s.entered_value),
          entered_unit: s.entered_unit,
          note: s.note.trim(),
        })),
      };

      const res = await apiRequest<{ message: string; target_quantity: number; review_flags?: string[] }>('/api/records', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setEntryMessage({
        type: res.review_flags && res.review_flags.length > 0 ? 'warning' : 'success',
        text: `${res.message} Target quantity calculated: ${res.target_quantity} pieces.`,
      });
      setGoodQty('');
      setRejectedQty('0');
      setNotes('');
      setStoppages([]);
      await fetchOperatorData();
    } catch (err) {
      setEntryMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save production record.',
      });
    } finally {
      setSubmittingEntry(false);
    }
  }

  async function handleSubmitCorrectionRequest(e: FormEvent) {
    e.preventDefault();
    if (!requestModalRecord) return;
    setRequestError('');
    setSubmittingRequest(true);
    try {
      await apiRequest('/api/corrections', {
        method: 'POST',
        body: JSON.stringify({
          record_id: requestModalRecord.id,
          request_reason: requestReason.trim(),
          proposed_changes_summary: proposedSummary.trim(),
        }),
      });
      setRequestModalRecord(null);
      setRequestReason('');
      setProposedSummary('');
      await fetchOperatorData();
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Unable to submit correction request.');
    } finally {
      setSubmittingRequest(false);
    }
  }

  function openEditModal(record: ProductionRecord) {
    setEditModalRecord(record);
    setEditCycleTime(String(record.cycle_time_seconds));
    setEditGoodQty(String(record.good_actual_qty));
    setEditRejectedQty(String(record.rejected_qty));
    setEditNotes(record.notes ?? '');
    setEditStoppages(
      record.stoppages.map((s) => ({
        reason_id: String(s.reason_id),
        entered_value: String(s.entered_value),
        entered_unit: s.entered_unit,
        note: s.note ?? '',
      }))
    );
    setEditError('');
  }

  async function handleResubmitEditedRecord(e: FormEvent) {
    e.preventDefault();
    if (!editModalRecord) return;
    setEditError('');
    setSubmittingEdit(true);
    try {
      await apiRequest(`/api/records/${editModalRecord.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          cycle_time_seconds: Number(editCycleTime),
          good_actual_qty: Number(editGoodQty),
          rejected_qty: Number(editRejectedQty),
          notes: editNotes.trim(),
          stoppages: editStoppages.map((s) => ({
            reason_id: Number(s.reason_id),
            entered_value: Number(s.entered_value),
            entered_unit: s.entered_unit,
            note: s.note.trim(),
          })),
        }),
      });
      setEditModalRecord(null);
      await fetchOperatorData();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to resubmit edited record.');
    } finally {
      setSubmittingEdit(false);
    }
  }

  const approvedEditableRecords = records.filter(
    (r) => r.edit_window_open === 1 && r.is_locked === 0
  );

  return (
    <div className="space-y-6">
      {/* Scope Notice */}
      <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-[#3E5673] dark:text-[#B4C8E0]">
          Signed in as <span className="font-semibold text-[#0B1F3A] dark:text-white">{user.full_name}</span>{' '}
          <span className="font-mono text-xs">({user.employee_code})</span> · Viewing your own submitted shift records only.
        </div>
        {approvedEditableRecords.length > 0 && (
          <button
            type="button"
            onClick={() => openEditModal(approvedEditableRecords[0])}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <ClipboardEdit className="w-3.5 h-3.5" />
            <span>{approvedEditableRecords.length} Approved Edit Ready</span>
          </button>
        )}
      </div>

      {loadError && (
        <div role="alert" className="p-4 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200">
          {loadError}
        </div>
      )}

      {/* TAB 1: PERSONAL OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-[#0B1F3A] dark:text-white">
                My Production Overview
              </h2>
              <p className="text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                Aggregate summary across your {summary?.record_count ?? 0} submitted shift records.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeTab('entry')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Log Shift Production</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            <MetricTile
              label="Total Target"
              value={summary ? `${summary.total_target.toLocaleString()} pcs` : '—'}
              sub="Sum of record targets"
            />
            <MetricTile
              label="Good Output"
              value={summary ? `${summary.total_good_output.toLocaleString()} pcs` : '—'}
              sub="Accepted parts only"
            />
            <MetricTile
              label="Production Efficiency"
              value={
                summary?.overall_production_efficiency !== null && summary
                  ? `${summary.overall_production_efficiency}%`
                  : 'Unavailable'
              }
              sub="Good / Total Target"
            />
            <MetricTile
              label="Shortfall"
              value={summary ? `${summary.total_shortfall.toLocaleString()} pcs` : '—'}
              sub={
                summary && summary.total_above_target > 0
                  ? `Above target: +${summary.total_above_target} pcs`
                  : 'Gap below target'
              }
            />
            <MetricTile
              label="Reject Rate"
              value={
                summary?.overall_reject_rate !== null && summary
                  ? `${summary.overall_reject_rate}%`
                  : 'Unavailable'
              }
              sub={`${summary?.total_rejects ?? 0} rejected pcs`}
            />
            <MetricTile
              label="Total Downtime"
              value={summary ? `${Math.round(summary.total_downtime_minutes)} min` : '—'}
              sub={summary ? formatMinutesAsHoursAndMins(summary.total_downtime_minutes) : ''}
            />
          </div>

          {/* Recent Own Submissions */}
          <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex items-center justify-between gap-4">
              <h3 className="font-semibold text-[#0B1F3A] dark:text-white">
                Recent Submissions (Your Records)
              </h3>
              <button
                type="button"
                onClick={() => onChangeTab('records')}
                className="text-sm font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
              >
                View All My Records
              </button>
            </div>
            <OperatorRecordsTable
              records={records.slice(0, 6)}
              loading={loading}
              onRequestCorrection={(r) => {
                setRequestModalRecord(r);
                setRequestReason('');
                setProposedSummary('');
                setRequestError('');
              }}
              onEditApproved={openEditModal}
            />
          </div>
        </div>
      )}

      {/* TAB 2: LOG SHIFT PRODUCTION FORM */}
      {activeTab === 'entry' && (
        <form onSubmit={handleCreateRecord} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[#0B1F3A] dark:text-white">
                Log Shift Production Record
              </h2>
              <p className="text-sm text-[#556F8C] dark:text-[#9FB8D6] mt-1">
                One record captures one machine, one job/part, and one operation for a shift. Night shift (20:00–08:00) is grouped under its start date.
              </p>
            </div>

            {entryMessage && (
              <div
                role={entryMessage.type === 'error' ? 'alert' : 'status'}
                className={`p-4 rounded-lg border text-sm flex items-start gap-2.5 ${
                  entryMessage.type === 'success'
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                    : entryMessage.type === 'warning'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                    : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                }`}
              >
                {entryMessage.type !== 'error' ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                )}
                <span>{entryMessage.text}</span>
              </div>
            )}

            {/* Shift & Equipment Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="entry-date" className="block text-sm font-medium mb-1.5">
                  Production Date
                </label>
                <input
                  id="entry-date"
                  type="date"
                  required
                  max={localToday}
                  value={prodDate}
                  onChange={(e) => setProdDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>

              <div>
                <label htmlFor="entry-shift" className="block text-sm font-medium mb-1.5">
                  Shift
                </label>
                <select
                  id="entry-shift"
                  value={shiftCode}
                  onChange={(e) => setShiftCode(e.target.value as 'DAY' | 'NIGHT')}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  <option value="DAY">Day Shift (08:00–20:00)</option>
                  <option value="NIGHT">Night Shift (20:00–08:00)</option>
                </select>
              </div>

              <div>
                <label htmlFor="entry-machine" className="block text-sm font-medium mb-1.5">
                  Machine
                </label>
                <select
                  id="entry-machine"
                  value={machineId}
                  onChange={(e) => setMachineId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  {meta.machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.machine_code} ({m.machine_type})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {slotAllocations.length > 0 && (
              <div className="p-3.5 rounded-lg border border-[#BAE6FD] dark:border-[#1E4976] bg-[#F0F9FF] dark:bg-[#0A2240] text-sm space-y-1">
                <div className="font-semibold text-[#0369A1] dark:text-[#7DD3FC]">
                  Supervisor Split-Shift Allocations Active for This Machine & Shift
                </div>
                <p className="text-xs text-[#3E5673] dark:text-[#B4C8E0]">
                  Multiple jobs share this machine. Select an allocated job and operation below:
                </p>
                <ul className="text-xs font-mono space-y-0.5 text-[#0B1F3A] dark:text-[#E2E8F0]">
                  {slotAllocations.map((a) => (
                    <li key={a.id}>
                      {a.job_code} ({a.part_name}) · {a.operation_code} → {a.allocated_hours} productive hrs
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="entry-job" className="block text-sm font-medium mb-1.5">
                  Job / Part
                </label>
                <select
                  id="entry-job"
                  value={jobId}
                  onChange={(e) => setJobId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  {meta.jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.job_code} — {j.part_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="entry-op" className="block text-sm font-medium mb-1.5">
                  Operation Number ({selectedMachine?.machine_type ?? 'CNC'})
                </label>
                <select
                  id="entry-op"
                  value={operationId}
                  onChange={(e) => handleOperationSelect(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  {availableOperations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} — {o.operation_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quantities & Cycle Time */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#DCE7F3] dark:border-[#1A3152]">
              <div>
                <label htmlFor="entry-cycle" className="block text-sm font-medium mb-1.5">
                  Cycle Time (seconds per part)
                </label>
                <input
                  id="entry-cycle"
                  type="number"
                  min={1}
                  step={1}
                  required
                  readOnly={Boolean(matchedStandard)}
                  value={cycleTimeSeconds}
                  onChange={(e) => {
                    if (!matchedStandard) {
                      setCycleTimeSeconds(e.target.value);
                    }
                  }}
                  className={`w-full px-3 py-2 rounded-lg border font-mono text-sm ${
                    matchedStandard
                      ? 'border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#0D1E36] text-[#3E5673] dark:text-[#9FB8D6] cursor-not-allowed'
                      : 'border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D]'
                  }`}
                />
                <p className="mt-1 text-[11px] text-[#556F8C] dark:text-[#8FB0D3]">
                  {matchedStandard
                    ? `Standard cycle time locked: ${matchedStandard.cycle_time_seconds}s (${(
                        matchedStandard.cycle_time_seconds / 60
                      ).toFixed(2)} min/part).`
                    : jobHasStandardsForOtherOps
                    ? `No standard ${selectedMachine?.machine_type ?? ''} operation mapped for this Job + Operation; enter cycle time manually only if authorized.`
                    : 'No standard cycle time mapped yet; enter cycle time manually.'}
                </p>
              </div>

              <div>
                <label htmlFor="entry-good" className="block text-sm font-medium mb-1.5">
                  Good Actual Quantity (pieces)
                </label>
                <input
                  id="entry-good"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={goodQty}
                  onChange={(e) => setGoodQty(e.target.value)}
                  placeholder="Accepted parts only"
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>

              <div>
                <label htmlFor="entry-rejected" className="block text-sm font-medium mb-1.5">
                  Rejected Quantity (pieces, 0 if none)
                </label>
                <input
                  id="entry-rejected"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={rejectedQty}
                  onChange={(e) => setRejectedQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>
            </div>

            {/* Multi-Stoppage Downtime Section */}
            <div className="pt-4 border-t border-[#DCE7F3] dark:border-[#1A3152] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                    Downtime Stoppages (enter 0 / none if no stoppage occurred)
                  </h3>
                  <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                    Enter duration in minutes or hours; durations are converted to minutes and tracked separately from the shift target.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addStoppageRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0284C7] dark:border-[#38BDF8] text-[#0284C7] dark:text-[#38BDF8] text-xs font-semibold hover:bg-[#F0F9FF] dark:hover:bg-[#0A2240] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Stoppage</span>
                </button>
              </div>

              {stoppages.length === 0 ? (
                <div className="p-3 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                  No stoppages added (0 minutes total downtime).
                </div>
              ) : (
                <div className="space-y-3">
                  {stoppages.map((row, idx) => {
                    const selectedReason = meta.downtime_reasons.find(
                      (r) => String(r.id) === row.reason_id
                    );
                    const requiresNote = selectedReason?.requires_note === 1;
                    return (
                      <div
                        key={idx}
                        className="p-3.5 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                      >
                        <div className="sm:col-span-4">
                          <label className="block text-xs font-medium mb-1">Reason</label>
                          <select
                            value={row.reason_id}
                            onChange={(e) => updateStoppageRow(idx, { reason_id: e.target.value })}
                            className="w-full px-2.5 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#0D1E36] text-xs"
                          >
                            {meta.downtime_reasons.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.reason_name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium mb-1">Duration</label>
                          <input
                            type="number"
                            min={0.1}
                            step="any"
                            required
                            value={row.entered_value}
                            onChange={(e) =>
                              updateStoppageRow(idx, { entered_value: e.target.value })
                            }
                            placeholder="e.g. 20"
                            className="w-full px-2.5 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#0D1E36] font-mono text-xs"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium mb-1">Unit</label>
                          <select
                            value={row.entered_unit}
                            onChange={(e) =>
                              updateStoppageRow(idx, {
                                entered_unit: e.target.value as 'minutes' | 'hours',
                              })
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#0D1E36] text-xs"
                          >
                            <option value="minutes">Minutes</option>
                            <option value="hours">Hours</option>
                          </select>
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-xs font-medium mb-1">
                            Note {requiresNote ? '(Required)' : '(Optional)'}
                          </label>
                          <input
                            type="text"
                            required={requiresNote}
                            value={row.note}
                            onChange={(e) => updateStoppageRow(idx, { note: e.target.value })}
                            placeholder={requiresNote ? 'Describe stoppage...' : 'Optional detail'}
                            className="w-full px-2.5 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#0D1E36] text-xs"
                          />
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => removeStoppageRow(idx)}
                            className="p-2 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                            aria-label={`Remove stoppage ${idx + 1}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="entry-notes" className="block text-sm font-medium mb-1.5">
                General Shift Notes (Optional)
              </label>
              <textarea
                id="entry-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tooling observations, inspection remarks, or handover notes..."
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>

            <div className="flex items-center justify-between gap-4 pt-2">
              <span className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                Operator attached automatically: <span className="font-semibold">{user.full_name}</span>
              </span>
              <button
                type="submit"
                disabled={submittingEntry}
                className="px-5 py-2.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {submittingEntry ? 'Saving Record...' : 'Submit Shift Record'}
              </button>
            </div>
          </div>

          {/* Right Live Target & Calculation Explanation Panel */}
          <aside className="lg:col-span-4 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
              Target & Calculation Preview
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] leading-relaxed">
              Target quantity is calculated before submission using{' '}
              <span className="font-mono font-semibold">
                floor(({effectiveAllocatedHours} productive hrs × 3,600) ÷ {parsedCycle > 0 ? parsedCycle : '?'} s)
              </span>
              . Downtime is logged separately and does not reduce the shift target.
            </p>

            <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-sm">
              <PreviewRow
                label="Allocated Productive Hours"
                value={effectiveAllocatedHours > 0 ? `${effectiveAllocatedHours} hr` : 'Select allocated job'}
              />
              <PreviewRow
                label="Target Quantity"
                value={previewTarget !== null ? `${previewTarget.toLocaleString()} pcs` : 'Unavailable'}
                highlight
              />
              <PreviewRow
                label="Planning Hourly Average"
                value={
                  previewHourlyRate !== null ? `${previewHourlyRate} pcs/hr` : 'Unavailable'
                }
              />
              <PreviewRow
                label="Production Efficiency"
                value={previewEfficiency !== null ? `${previewEfficiency}%` : 'Enter good qty'}
              />
              <PreviewRow
                label="Shortfall"
                value={goodQty !== '' ? `${previewShortfall} pcs` : '—'}
              />
              {previewAbove > 0 && (
                <PreviewRow label="Above-Target Output" value={`+${previewAbove} pcs`} />
              )}
              <PreviewRow
                label="Reject Rate"
                value={previewRejectRate !== null ? `${previewRejectRate}%` : 'Unavailable'}
              />
              <PreviewRow label="Total Downtime" value={`${previewDowntimeTotal} min`} />
            </div>
          </aside>
        </form>
      )}

      {/* TAB 3: MY RECORDS & FILTERS */}
      {activeTab === 'records' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-5 flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="op-filter-from" className="block text-xs font-medium mb-1">
                From Date
              </label>
              <input
                id="op-filter-from"
                type="date"
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <div>
              <label htmlFor="op-filter-to" className="block text-xs font-medium mb-1">
                To Date
              </label>
              <input
                id="op-filter-to"
                type="date"
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                className="px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>
            <div>
              <label htmlFor="op-filter-shift" className="block text-xs font-medium mb-1">
                Shift
              </label>
              <select
                id="op-filter-shift"
                value={filterShift}
                onChange={(e) => setFilterShift(e.target.value as 'ALL' | 'DAY' | 'NIGHT')}
                className="px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              >
                <option value="ALL">All Shifts</option>
                <option value="DAY">Day Shift</option>
                <option value="NIGHT">Night Shift</option>
              </select>
            </div>
            {(filterDateFrom || filterDateTo || filterShift !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setFilterDateFrom('');
                  setFilterDateTo('');
                  setFilterShift('ALL');
                }}
                className="px-3 py-2 text-xs font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline"
              >
                Reset Filters
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <OperatorRecordsTable
              records={records}
              loading={loading}
              onRequestCorrection={(r) => {
                setRequestModalRecord(r);
                setRequestReason('');
                setProposedSummary('');
                setRequestError('');
              }}
              onEditApproved={openEditModal}
            />
          </div>
        </div>
      )}

      {/* TAB 4: MY CORRECTION REQUESTS */}
      {activeTab === 'corrections' && (
        <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
              My Correction Requests
            </h2>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
              One correction request is permitted per record. Supervisor approval opens one edit and resubmission before the record is permanently locked.
            </p>
          </div>
          {corrections.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
              You have not submitted any correction requests yet.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
              {corrections.map((c) => {
                const linkedRecord = records.find((r) => r.id === c.record_id);
                return (
                  <div key={c.id} className="p-5 flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 max-w-2xl">
                      <div className="text-sm font-semibold text-[#0B1F3A] dark:text-white">
                        {c.production_date} · {c.shift_code} · {c.machine_code} · {c.job_code} ({c.operation_code})
                      </div>
                      <div className="text-xs text-[#3E5673] dark:text-[#B4C8E0]">
                        Reason: {c.request_reason}
                      </div>
                      <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                        Proposed change: {c.proposed_changes_summary}
                      </div>
                      {c.review_note && (
                        <div className="text-xs text-[#0B1F3A] dark:text-[#E2E8F0] pt-1">
                          Supervisor response ({c.reviewed_by_name}): {c.review_note}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <CorrectionStatusText status={c.status} />
                      {c.status === 'APPROVED' && linkedRecord && linkedRecord.edit_window_open === 1 && (
                        <button
                          type="button"
                          onClick={() => openEditModal(linkedRecord)}
                          className="px-3.5 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                        >
                          Edit & Resubmit Now
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL: REQUEST CORRECTION */}
      {requestModalRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="req-corr-title"
        >
          <div className="w-full max-w-lg bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4">
            <h3 id="req-corr-title" className="text-lg font-bold">
              Request One-Time Correction
            </h3>
            <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
              Record: {requestModalRecord.production_date} · {requestModalRecord.shift_code} ·{' '}
              {requestModalRecord.machine_code} · {requestModalRecord.job_code}. Only one correction request is allowed for this record.
            </p>
            <form onSubmit={handleSubmitCorrectionRequest} className="space-y-3">
              <div>
                <label htmlFor="corr-reason" className="block text-sm font-medium mb-1">
                  Reason for Correction
                </label>
                <textarea
                  id="corr-reason"
                  required
                  rows={2}
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                  placeholder="Why does this record need correction?"
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>
              <div>
                <label htmlFor="corr-proposed" className="block text-sm font-medium mb-1">
                  Proposed Changes Summary
                </label>
                <textarea
                  id="corr-proposed"
                  required
                  rows={2}
                  value={proposedSummary}
                  onChange={(e) => setProposedSummary(e.target.value)}
                  placeholder="Specify fields and corrected quantities/durations..."
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>
              {requestError && (
                <div className="text-xs text-red-600 dark:text-red-400">{requestError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRequestModalRecord(null)}
                  className="px-4 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingRequest}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {submittingRequest ? 'Sending...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT & RESUBMIT APPROVED RECORD */}
      {editModalRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-approved-title"
        >
          <div className="w-full max-w-2xl bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4 my-8">
            <h3 id="edit-approved-title" className="text-lg font-bold">
              Edit & Resubmit Approved Record
            </h3>
            <div className="p-3 rounded-lg bg-[#F0F9FF] dark:bg-[#0A2240] border border-[#BAE6FD] dark:border-[#1E4976] text-xs text-[#0369A1] dark:text-[#7DD3FC]">
              Supervisor approved one edit for {editModalRecord.production_date} ·{' '}
              {editModalRecord.machine_code} · {editModalRecord.job_code}. Once resubmitted, this record will be permanently locked.
            </div>
            <form onSubmit={handleResubmitEditedRecord} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Cycle Time (s/part)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    readOnly={meta.job_operation_standards.some(
                      (s) =>
                        s.job_id === editModalRecord.job_id &&
                        s.operation_id === editModalRecord.operation_id
                    )}
                    value={editCycleTime}
                    onChange={(e) => setEditCycleTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm read-only:bg-[#F4F8FC] read-only:dark:bg-[#0D1E36] read-only:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Good Actual Qty (pcs)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editGoodQty}
                    onChange={(e) => setEditGoodQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Rejected Qty (pcs)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editRejectedQty}
                    onChange={(e) => setEditRejectedQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Downtime Stoppages</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditStoppages((prev) => [
                        ...prev,
                        {
                          reason_id: String(meta.downtime_reasons[0]?.id ?? ''),
                          entered_value: '',
                          entered_unit: 'minutes',
                          note: '',
                        },
                      ])
                    }
                    className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    + Add Stoppage
                  </button>
                </div>
                {editStoppages.map((s, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={s.reason_id}
                      onChange={(e) =>
                        setEditStoppages((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, reason_id: e.target.value } : row))
                        )
                      }
                      className="col-span-4 px-2 py-1.5 rounded border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                    >
                      {meta.downtime_reasons.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.reason_name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0.1}
                      step="any"
                      required
                      value={s.entered_value}
                      onChange={(e) =>
                        setEditStoppages((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, entered_value: e.target.value } : row
                          )
                        )
                      }
                      className="col-span-2 px-2 py-1.5 rounded border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-xs"
                    />
                    <select
                      value={s.entered_unit}
                      onChange={(e) =>
                        setEditStoppages((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, entered_unit: e.target.value as 'minutes' | 'hours' }
                              : row
                          )
                        )
                      }
                      className="col-span-2 px-2 py-1.5 rounded border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                    >
                      <option value="minutes">min</option>
                      <option value="hours">hr</option>
                    </select>
                    <input
                      type="text"
                      value={s.note}
                      onChange={(e) =>
                        setEditStoppages((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, note: e.target.value } : row))
                        )
                      }
                      placeholder="Note"
                      className="col-span-3 px-2 py-1.5 rounded border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditStoppages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="col-span-1 text-red-600 dark:text-red-400 text-xs"
                    >
                      Del
                    </button>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>

              {editError && <div className="text-xs text-red-600 dark:text-red-400">{editError}</div>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModalRecord(null)}
                  className="px-4 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {submittingEdit ? 'Resubmitting...' : 'Resubmit & Lock Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function MetricTile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-4">
      <div className="text-xs font-medium text-[#556F8C] dark:text-[#9FB8D6]">{label}</div>
      <div className="mt-1.5 text-xl font-bold font-mono text-[#0B1F3A] dark:text-white tabular-nums">
        {value}
      </div>
      <div className="mt-1 text-xs text-[#556F8C] dark:text-[#8FB0D3] truncate">{sub}</div>
    </div>
  );
}

function PreviewRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="py-2.5 flex items-center justify-between gap-3">
      <span className="text-[#556F8C] dark:text-[#9FB8D6]">{label}</span>
      <span
        className={`font-mono tabular-nums ${
          highlight
            ? 'font-bold text-base text-[#0284C7] dark:text-[#38BDF8]'
            : 'font-semibold text-[#0B1F3A] dark:text-white'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function CorrectionStatusText({ status }: { status: CorrectionRequest['status'] }) {
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
        <Clock className="w-3.5 h-3.5" />
        Pending Supervisor Review
      </span>
    );
  }
  if (status === 'APPROVED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
        <ClipboardEdit className="w-3.5 h-3.5" />
        Approved (1 Edit Open)
      </span>
    );
  }
  if (status === 'COMPLETED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
        <Lock className="w-3.5 h-3.5" />
        Corrected & Locked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-300">
      <AlertCircle className="w-3.5 h-3.5" />
      Rejected & Locked
    </span>
  );
}

function OperatorRecordsTable({
  records,
  loading,
  onRequestCorrection,
  onEditApproved,
}: {
  records: ProductionRecord[];
  loading: boolean;
  onRequestCorrection: (r: ProductionRecord) => void;
  onEditApproved: (r: ProductionRecord) => void;
}) {
  if (loading) {
    return (
      <div className="p-6 space-y-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-9 rounded bg-[#E7F0FA] dark:bg-[#13294B] animate-pulse" />
        ))}
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <div className="p-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
        No production records found for the selected filters.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-sm">
        <thead>
          <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
            <th className="py-2.5 px-4">Date & Shift</th>
            <th className="py-2.5 px-3">Machine</th>
            <th className="py-2.5 px-3">Job & Operation</th>
            <th className="py-2.5 px-3 text-right">Target</th>
            <th className="py-2.5 px-3 text-right">Good</th>
            <th className="py-2.5 px-3 text-right">Rejected</th>
            <th className="py-2.5 px-3 text-right">Efficiency</th>
            <th className="py-2.5 px-3 text-right">Shortfall</th>
            <th className="py-2.5 px-3 text-right">Downtime</th>
            <th className="py-2.5 px-4 text-right">Correction</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
          {records.map((r) => (
            <tr key={r.id} className="hover:bg-[#F4F8FC]/60 dark:hover:bg-[#102442]">
              <td className="py-2.5 px-4 whitespace-nowrap font-mono text-xs">
                {r.production_date} · {r.shift_code}
              </td>
              <td className="py-2.5 px-3 whitespace-nowrap font-mono text-xs">
                {r.machine_code}
              </td>
              <td className="py-2.5 px-3">
                <div className="font-medium text-[#0B1F3A] dark:text-white">{r.part_name}</div>
                <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6] font-mono">
                  {r.job_code} · {r.operation_code} · {r.cycle_time_seconds}s
                </div>
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                {r.target_quantity}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                {r.good_actual_qty}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                {r.rejected_qty}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                {r.production_efficiency !== null ? `${r.production_efficiency}%` : 'Unavailable'}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                {r.shortfall}
              </td>
              <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                {r.total_downtime_minutes} min
              </td>
              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                {r.edit_window_open === 1 && r.is_locked === 0 ? (
                  <button
                    type="button"
                    onClick={() => onEditApproved(r)}
                    className="px-2.5 py-1 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                  >
                    Edit & Resubmit
                  </button>
                ) : r.correction_request ? (
                  <CorrectionStatusText status={r.correction_request.status} />
                ) : r.is_locked === 1 ? (
                  <span className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">Locked</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRequestCorrection(r)}
                    className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    Request Correction
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
