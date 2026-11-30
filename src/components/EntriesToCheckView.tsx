import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import type { ProductionRecord } from '../types.ts';

interface QueuePayload {
  pending: ProductionRecord[];
  checked: ProductionRecord[];
}

interface Props {
  /** Called after a record is checked so the sidebar badge can refresh. */
  onChanged?: () => void;
}

const cardClass = 'bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden';
const headCell = 'py-2.5 px-4 text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]';
const muted = 'text-[#556F8C] dark:text-[#9FB8D6]';

function formatTime(value: string | null): string {
  if (!value) return '–';
  const d = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function shiftLabel(code: 'DAY' | 'NIGHT') {
  return code === 'DAY' ? 'Day' : 'Night';
}

export function EntriesToCheckView({ onChanged }: Props) {
  const [data, setData] = useState<QueuePayload | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setData(await apiRequest<QueuePayload>('/api/review-queue'));
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load entries.' });
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function submit(e: FormEvent, id: number) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/records/${id}/check-flags`, {
        method: 'POST',
        body: JSON.stringify({ note }),
      });
      setMessage({ type: 'success', text: res.message });
      setActiveId(null);
      setNote('');
      await load();
      onChanged?.();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save.' });
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.pending ?? [];
  const checked = data?.checked ?? [];

  return (
    <div className="space-y-6">
      {message && (
        <div
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-xl border text-sm ${
            message.type === 'error'
              ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
              : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          {message.text}
        </div>
      )}

      <section className={`${cardClass} ${pending.length ? 'border-amber-300 dark:border-amber-800' : ''}`}>
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            Entries to Check
            {pending.length > 0 && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-xs font-bold">{pending.length}</span>
            )}
          </h2>
          <p className={`text-xs mt-0.5 ${muted}`}>
            Shift entries that were saved but have unusual numbers. Talk to the operator or look at the machine, then
            write what you found. If a number is wrong, approve a correction so the operator can fix it.
          </p>
        </div>

        {pending.length === 0 ? (
          <div className={`p-8 text-center text-sm ${muted}`}>Nothing to check. All entries look normal.</div>
        ) : (
          <ul className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {pending.map((r) => (
              <li key={r.id} className="px-6 py-4 bg-amber-50/60 dark:bg-amber-950/20">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0B1F3A] dark:text-white">
                      {r.machine_code} · {r.job_code} {r.operation_code}{' '}
                      <span className={`text-xs font-normal ${muted}`}>
                        {r.production_date} · {shiftLabel(r.shift_code)} shift · {r.operator_name} ({r.operator_code})
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-mono text-[#3E5673] dark:text-[#B4C8E0]">
                      Target {r.target_quantity} · Good {r.good_actual_qty} · Rejected {r.rejected_qty} · Downtime{' '}
                      {r.total_downtime_minutes} min · {r.allocated_hours} h allocated
                    </div>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {r.review_flag_list.map((f) => (
                        <li
                          key={f.code}
                          className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200"
                        >
                          {f.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {activeId !== r.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(r.id);
                        setNote('');
                        setMessage(null);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                    >
                      Mark as Checked
                    </button>
                  )}
                </div>

                {activeId === r.id && (
                  <form onSubmit={(e) => submit(e, r.id)} className="mt-3 flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[240px]">
                      <label htmlFor={`check-note-${r.id}`} className="block text-xs font-medium mb-1">
                        What did you find?
                      </label>
                      <input
                        id={`check-note-${r.id}`}
                        type="text"
                        required
                        minLength={3}
                        maxLength={255}
                        autoFocus
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="e.g. Counted the bin with the operator, the number is correct"
                        className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-60"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveId(null)}
                      className="px-3 py-2 rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] text-xs font-semibold"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={cardClass}>
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h3 className="text-base font-bold">Recently Checked</h3>
          <p className={`text-xs mt-0.5 ${muted}`}>The last 50 entries someone checked, with what they found.</p>
        </div>
        {checked.length === 0 ? (
          <div className={`p-6 text-center text-sm ${muted}`}>Nothing checked yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className={headCell}>Entry</th>
                  <th className={headCell}>Why it was flagged</th>
                  <th className={headCell}>Checked by</th>
                  <th className={headCell}>When</th>
                  <th className={headCell}>Finding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {checked.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-4">
                      <div className="font-medium">
                        {r.machine_code} · {r.job_code} {r.operation_code}
                      </div>
                      <div className={`text-xs ${muted}`}>
                        {r.production_date} · {shiftLabel(r.shift_code)} · {r.operator_name}
                      </div>
                    </td>
                    <td className={`py-2 px-4 text-xs ${muted}`}>{r.review_flag_list.map((f) => f.label).join('; ')}</td>
                    <td className="py-2 px-4 text-xs">{r.flags_reviewed_by_name ?? '–'}</td>
                    <td className={`py-2 px-4 text-xs font-mono ${muted}`}>{formatTime(r.flags_reviewed_at)}</td>
                    <td className={`py-2 px-4 text-xs ${muted}`}>{r.flags_review_note ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
