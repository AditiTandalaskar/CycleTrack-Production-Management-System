import { useEffect, useState, type FormEvent } from 'react';
import { Check, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type { CorrectionRequest, MetaPayload, ShiftAllocation } from '../types.ts';

interface SupervisorConsoleProps {
  meta: MetaPayload;
  mode: 'corrections' | 'allocations';
}

export function SupervisorConsole({ meta, mode }: SupervisorConsoleProps) {
  const [requests, setRequests] = useState<CorrectionRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED'>('PENDING');
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Split-shift allocations state
  const [allocations, setAllocations] = useState<ShiftAllocation[]>([]);
  const [allocDate, setAllocDate] = useState(new Date().toISOString().slice(0, 10));
  const [allocShift, setAllocShift] = useState<'DAY' | 'NIGHT'>('DAY');
  const [allocMachine, setAllocMachine] = useState(meta.machines[0] ? String(meta.machines[0].id) : '');
  const [allocJob, setAllocJob] = useState(meta.jobs[0] ? String(meta.jobs[0].id) : '');
  const [allocOp, setAllocOp] = useState(meta.operations[0] ? String(meta.operations[0].id) : '');
  const [allocHours, setAllocHours] = useState('4');
  const [allocNote, setAllocNote] = useState('');
  const [savingAlloc, setSavingAlloc] = useState(false);

  const selectedAllocMachine = meta.machines.find((m) => String(m.id) === allocMachine);
  const allocOperations = selectedAllocMachine
    ? meta.operations.filter(
        (o) => o.machine_type === 'ANY' || o.machine_type === selectedAllocMachine.machine_type
      )
    : meta.operations;

  useEffect(() => {
    if (allocOperations.length > 0 && !allocOperations.some((o) => String(o.id) === allocOp)) {
      setAllocOp(String(allocOperations[0].id));
    }
  }, [allocOperations, allocOp]);

  async function loadCorrections() {
    try {
      const q = statusFilter === 'ALL' ? '' : `?status=${statusFilter}`;
      const res = await apiRequest<{ requests: CorrectionRequest[] }>(`/api/corrections${q}`);
      setRequests(res.requests);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load requests.' });
    }
  }

  async function loadAllocations() {
    try {
      const res = await apiRequest<{ allocations: ShiftAllocation[] }>('/api/allocations');
      setAllocations(res.allocations);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load allocations.' });
    }
  }

  useEffect(() => {
    if (mode === 'corrections') {
      loadCorrections();
    } else {
      loadAllocations();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, statusFilter]);

  async function handleReview(requestId: number, decision: 'APPROVED' | 'REJECTED') {
    const note = (reviewNotes[requestId] ?? '').trim();
    if (note.length < 3) {
      setMessage({ type: 'error', text: 'Please enter a brief supervisor review note before deciding.' });
      return;
    }
    setMessage(null);
    setReviewingId(requestId);
    try {
      const res = await apiRequest<{ message: string }>(`/api/corrections/${requestId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, review_note: note }),
      });
      setMessage({ type: 'success', text: res.message });
      await loadCorrections();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save review decision.' });
    } finally {
      setReviewingId(null);
    }
  }

  async function handleCreateAllocation(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSavingAlloc(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/allocations', {
        method: 'POST',
        body: JSON.stringify({
          production_date: allocDate,
          shift_code: allocShift,
          machine_id: Number(allocMachine),
          job_id: Number(allocJob),
          operation_id: Number(allocOp),
          allocated_hours: Number(allocHours),
          note: allocNote.trim(),
        }),
      });
      setMessage({ type: 'success', text: res.message });
      setAllocNote('');
      await loadAllocations();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save allocation.' });
    } finally {
      setSavingAlloc(false);
    }
  }

  async function handleDeleteAllocation(id: number) {
    setMessage(null);
    try {
      await apiRequest(`/api/allocations/${id}`, { method: 'DELETE' });
      setMessage({ type: 'success', text: 'Allocation removed.' });
      await loadAllocations();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to remove allocation.' });
    }
  }

  return (
    <div className="space-y-6">
      {message && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-xl border text-sm ${
            message.type === 'success'
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
          }`}
        >
          {message.text}
        </div>
      )}

      {mode === 'corrections' && (
        <section className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                Operator Correction Requests Review
              </h2>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-0.5">
                Approving opens one operator edit and resubmission window before the record locks permanently.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152]">
              {(['PENDING', 'APPROVED', 'COMPLETED', 'REJECTED', 'ALL'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === st
                      ? 'bg-[#0284C7] text-white'
                      : 'text-[#3E5673] dark:text-[#B4C8E0] hover:text-[#0B1F3A] dark:hover:text-white'
                  }`}
                >
                  {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          {requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
              No correction requests in this filter.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
              {requests.map((r) => (
                <div key={r.id} className="p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-[#0B1F3A] dark:text-white">
                        {r.requested_by_name} ({r.requested_by_code}) · {r.production_date} · {r.shift_code} ·{' '}
                        {r.machine_code}
                      </div>
                      <div className="text-xs font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                        {r.job_code} ({r.part_name}) · {r.operation_code} · Current values: Target {r.target_quantity} pcs, Good {r.good_actual_qty} pcs, Rejected {r.rejected_qty} pcs, Downtime {r.total_downtime_minutes} min
                      </div>
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                      {r.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] rounded-lg p-3.5">
                    <div>
                      <span className="font-semibold text-[#0B1F3A] dark:text-white">Operator Reason: </span>
                      <span className="text-[#3E5673] dark:text-[#B4C8E0]">{r.request_reason}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#0B1F3A] dark:text-white">Proposed Change: </span>
                      <span className="text-[#3E5673] dark:text-[#B4C8E0]">{r.proposed_changes_summary}</span>
                    </div>
                  </div>

                  {r.status === 'PENDING' ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={reviewNotes[r.id] ?? ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                        placeholder="Enter supervisor decision note (required)..."
                        className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                      />
                      <button
                        type="button"
                        disabled={reviewingId === r.id}
                        onClick={() => handleReview(r.id, 'APPROVED')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        <Check className="w-4 h-4" />
                        <span>Approve (1 Edit)</span>
                      </button>
                      <button
                        type="button"
                        disabled={reviewingId === r.id}
                        onClick={() => handleReview(r.id, 'REJECTED')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        <X className="w-4 h-4" />
                        <span>Reject</span>
                      </button>
                    </div>
                  ) : (
                    <div className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
                      Reviewed by <span className="font-semibold">{r.reviewed_by_name}</span>: {r.review_note}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {mode === 'allocations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleCreateAllocation}
            className="lg:col-span-5 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-4"
          >
            <div>
              <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">
                Allocate Split-Shift Target Hours
              </h2>
              <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] mt-1">
                When multiple jobs share one machine in a shift, allocate target hours here (up to {meta.settings.productive_hours_per_shift} productive hrs total) before operators enter records.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Production Date</label>
                <input
                  type="date"
                  required
                  value={allocDate}
                  onChange={(e) => setAllocDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Shift</label>
                <select
                  value={allocShift}
                  onChange={(e) => setAllocShift(e.target.value as 'DAY' | 'NIGHT')}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  <option value="DAY">Day (08:00–20:00)</option>
                  <option value="NIGHT">Night (20:00–08:00)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Machine</label>
              <select
                value={allocMachine}
                onChange={(e) => setAllocMachine(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              >
                {meta.machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.machine_code} ({m.machine_type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Job / Part</label>
              <select
                value={allocJob}
                onChange={(e) => setAllocJob(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              >
                {meta.jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.job_code} — {j.part_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Operation</label>
                <select
                  value={allocOp}
                  onChange={(e) => setAllocOp(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                >
                  {allocOperations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.operation_code} ({o.machine_type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Allocated Productive Hrs</label>
                <input
                  type="number"
                  min={0.5}
                  max={meta.settings.productive_hours_per_shift}
                  step={0.5}
                  required
                  value={allocHours}
                  onChange={(e) => setAllocHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Allocation Note (Optional)</label>
              <input
                type="text"
                value={allocNote}
                onChange={(e) => setAllocNote(e.target.value)}
                placeholder="e.g. First half batch changeover"
                className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={savingAlloc}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
            >
              {savingAlloc ? 'Saving...' : 'Save Split-Shift Allocation'}
            </button>
          </form>

          <section className="lg:col-span-7 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
              <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">
                Configured Shift Allocations ({allocations.length})
              </h3>
            </div>
            {allocations.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                No split-shift allocations defined. Machines default to {meta.settings.productive_hours_per_shift} productive hours per record.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
                      <th className="py-2.5 px-4">Date & Shift</th>
                      <th className="py-2.5 px-3">Machine</th>
                      <th className="py-2.5 px-3">Job & Operation</th>
                      <th className="py-2.5 px-3 text-right">Hours</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                    {allocations.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 px-4 font-mono text-xs whitespace-nowrap">
                          {a.production_date} · {a.shift_code}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs">{a.machine_code}</td>
                        <td className="py-2.5 px-3 text-xs">
                          <div className="font-medium text-[#0B1F3A] dark:text-white">{a.part_name}</div>
                          <div className="font-mono text-[#556F8C] dark:text-[#9FB8D6]">
                            {a.job_code} · {a.operation_code}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {a.allocated_hours} hr
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteAllocation(a.id)}
                            className="p-1.5 rounded text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                            aria-label="Remove allocation"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
