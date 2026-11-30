import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { apiRequest } from '../api/client.ts';

export interface PasswordResetRequestRow {
  id: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requested_at: string;
  handled_at: string | null;
  handler_note: string | null;
  user_id: number;
  full_name: string;
  username: string;
  employee_code: string;
  role: string;
  role_display: string;
  handled_by_name: string | null;
  handled_by_username: string | null;
  handled_by_role: string | null;
}

interface ResetPayload {
  pending: PasswordResetRequestRow[];
  pending_for_supervisors: PasswordResetRequestRow[];
  history: PasswordResetRequestRow[];
}

interface Props {
  viewer: 'supervisor' | 'owner';
  /** Called after an approve/reject so the sidebar badge can refresh. */
  onChanged?: () => void;
}

const cardClass = 'bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl overflow-hidden';
const headCell = 'py-2.5 px-4 text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6]';
const muted = 'text-[#556F8C] dark:text-[#9FB8D6]';

function formatTime(value: string | null): string {
  if (!value) return '–';
  // Stored in UTC ('YYYY-MM-DD HH:MM:SS'); show in the viewer's local time.
  const d = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function PasswordResetRequestsView({ viewer, onChanged }: Props) {
  const [data, setData] = useState<ResetPayload | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [action, setAction] = useState<'approve' | 'reject'>('approve');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setData(await apiRequest<ResetPayload>('/api/password-resets'));
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load requests.' });
    }
  }

  useEffect(() => {
    load();
  }, []);

  function open(id: number, nextAction: 'approve' | 'reject') {
    setActiveId(id);
    setAction(nextAction);
    setPassword('');
    setNote('');
    setMessage(null);
  }

  async function submit(e: FormEvent, row: PasswordResetRequestRow) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/password-resets/${row.id}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'approve' ? { password } : { note }),
      });
      setMessage({ type: 'success', text: res.message });
      setActiveId(null);
      await load();
      onChanged?.();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save.' });
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.pending ?? [];
  const watching = data?.pending_for_supervisors ?? [];
  const history = data?.history ?? [];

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

      {/* Requests this person must act on */}
      <section className={`${cardClass} ${pending.length ? 'border-red-300 dark:border-red-800' : ''}`}>
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-[#0284C7] dark:text-[#38BDF8]" />
            {viewer === 'owner' ? 'Staff Password Requests' : 'Operator Password Reset Requests'}
            {pending.length > 0 && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-xs font-bold">{pending.length}</span>
            )}
          </h2>
          <p className={`text-xs mt-0.5 ${muted}`}>
            {viewer === 'owner'
              ? 'Supervisors, the manager and the plant head who forgot their password. Confirm it is really them, then set a new starting password and give it to them privately. They must change it at their next sign-in.'
              : 'Operators who forgot their password. Confirm in person that the request is really theirs, then set a new starting password and tell it to them privately. They must change it at their next sign-in. The owner can see every decision.'}
          </p>
        </div>

        {pending.length === 0 ? (
          <div className={`p-8 text-center text-sm ${muted}`}>No requests waiting.</div>
        ) : (
          <ul className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {pending.map((row) => (
              <li key={row.id} className="px-6 py-4 bg-red-50/60 dark:bg-red-950/20">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[#0B1F3A] dark:text-white">
                      {row.full_name}{' '}
                      <span className={`font-mono text-xs font-normal ${muted}`}>
                        {row.username} · {row.employee_code}
                      </span>
                    </div>
                    <div className={`text-xs mt-0.5 ${muted}`}>
                      {row.role_display} · requested {formatTime(row.requested_at)}
                    </div>
                  </div>
                  {activeId !== row.id && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => open(row.id, 'approve')}
                        className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
                      >
                        Set New Password
                      </button>
                      <button
                        type="button"
                        onClick={() => open(row.id, 'reject')}
                        className="px-3 py-1.5 rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] text-xs font-semibold hover:bg-[#F4F8FC] dark:hover:bg-[#13294B]"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                {activeId === row.id && (
                  <form onSubmit={(e) => submit(e, row)} className="mt-3 flex flex-wrap items-end gap-2">
                    {action === 'approve' ? (
                      <div className="flex-1 min-w-[220px]">
                        <label htmlFor={`reset-pw-${row.id}`} className="block text-xs font-medium mb-1">
                          New starting password (8+ characters, letters and numbers)
                        </label>
                        <input
                          id={`reset-pw-${row.id}`}
                          type="text"
                          required
                          minLength={8}
                          autoFocus
                          autoComplete="off"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm font-mono"
                        />
                      </div>
                    ) : (
                      <div className="flex-1 min-w-[220px]">
                        <label htmlFor={`reset-note-${row.id}`} className="block text-xs font-medium mb-1">
                          Reason for rejecting
                        </label>
                        <input
                          id={`reset-note-${row.id}`}
                          type="text"
                          required
                          autoFocus
                          maxLength={255}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          placeholder="e.g. Operator says they did not ask for this"
                          className="w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-sm"
                        />
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {action === 'approve' ? 'Save Password' : 'Reject Request'}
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

      {viewer === 'owner' && (
        <section className={cardClass}>
          <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
            <h3 className="text-base font-bold">Operator Requests Waiting for Supervisors ({watching.length})</h3>
            <p className={`text-xs mt-0.5 ${muted}`}>
              For your information only. Supervisors handle operator resets; their decisions appear in the log below.
            </p>
          </div>
          {watching.length === 0 ? (
            <div className={`p-6 text-center text-sm ${muted}`}>No operator requests waiting.</div>
          ) : (
            <ul className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152] text-sm">
              {watching.map((row) => (
                <li key={row.id} className="px-6 py-3 flex flex-wrap justify-between gap-2">
                  <span>
                    <span className="font-medium">{row.full_name}</span>{' '}
                    <span className={`font-mono text-xs ${muted}`}>{row.username}</span>
                  </span>
                  <span className={`text-xs ${muted}`}>requested {formatTime(row.requested_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className={cardClass}>
        <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
          <h3 className="text-base font-bold">Password Reset Log</h3>
          <p className={`text-xs mt-0.5 ${muted}`}>
            {viewer === 'owner'
              ? 'Every handled request: who asked, who approved or rejected it, and when.'
              : 'Operator requests that have already been handled.'}
          </p>
        </div>
        {history.length === 0 ? (
          <div className={`p-6 text-center text-sm ${muted}`}>Nothing handled yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] bg-[#F4F8FC] dark:bg-[#09182D]">
                  <th className={headCell}>Employee</th>
                  <th className={headCell}>Requested</th>
                  <th className={headCell}>Decision</th>
                  <th className={headCell}>Handled by</th>
                  <th className={headCell}>When</th>
                  <th className={headCell}>Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
                {history.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 px-4">
                      <div className="font-medium">{row.full_name}</div>
                      <div className={`font-mono text-xs ${muted}`}>
                        {row.username} · {row.role_display}
                      </div>
                    </td>
                    <td className={`py-2 px-4 text-xs font-mono ${muted}`}>{formatTime(row.requested_at)}</td>
                    <td className="py-2 px-4 text-xs">
                      <span
                        className={`px-2 py-0.5 rounded-full font-semibold ${
                          row.status === 'APPROVED'
                            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {row.status === 'APPROVED' ? 'Password reset' : 'Rejected'}
                      </span>
                    </td>
                    <td className="py-2 px-4 text-xs">
                      {row.handled_by_name ?? '–'}
                      {row.handled_by_username && <span className={`font-mono ${muted}`}> ({row.handled_by_username})</span>}
                    </td>
                    <td className={`py-2 px-4 text-xs font-mono ${muted}`}>{formatTime(row.handled_at)}</td>
                    <td className={`py-2 px-4 text-xs ${muted}`}>{row.handler_note ?? ''}</td>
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
