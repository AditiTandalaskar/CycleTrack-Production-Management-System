import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client.ts';
import type { CostRateHistory, Job } from '../types.ts';

interface Props {
  jobs: Job[];
  history: CostRateHistory;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

const inputClass =
  'w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm text-right';
const muted = 'text-[#556F8C] dark:text-[#9FB8D6]';

const toText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(Number(v)));

/** Current month in plant time (India), YYYY-MM. */
function thisMonth(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The latest entry whose effective month is on or before `month` (same rule as the server). */
function inForce<T extends { effective_month: string }>(rows: T[], month: string): T | null {
  let best: T | null = null;
  for (const r of rows) if (r.effective_month <= month && (!best || r.effective_month > best.effective_month)) best = r;
  return best;
}

/** "₹150 from Nov 2025 → ₹170 from Jan 2026" */
function historyLine<T extends { effective_month: string }>(rows: T[], show: (r: T) => string): string {
  return rows
    .slice()
    .sort((a, b) => a.effective_month.localeCompare(b.effective_month))
    .map((r) => `${show(r)} from ${monthLabel(r.effective_month)}`)
    .join(' → ');
}

const rs = (v: number | null) => (v === null ? '–' : `₹${Number(v).toLocaleString('en-IN')}`);

/**
 * Owner-only form: machine hour rates and each part's material cost and selling price, from a chosen month on.
 * Rates carry forward until they are changed; earlier months keep their own rates.
 */
export function CostRatesForm({ jobs, history, onSaved, onError }: Props) {
  const current = thisMonth();
  const [month, setMonth] = useState(current);
  const [correctPast, setCorrectPast] = useState(false);
  const [cnc, setCnc] = useState('');
  const [vmc, setVmc] = useState('');
  const [parts, setParts] = useState<Record<number, { material: string; price: string }>>({});
  const [saving, setSaving] = useState(false);
  const isPast = month < current;

  const byType = useMemo(
    () => ({
      CNC: history.hour_rates.filter((h) => h.machine_type === 'CNC'),
      VMC: history.hour_rates.filter((h) => h.machine_type === 'VMC'),
    }),
    [history]
  );

  // Fill the form with the rates in force in the chosen month.
  useEffect(() => {
    setCnc(toText(inForce(byType.CNC, month)?.hour_rate));
    setVmc(toText(inForce(byType.VMC, month)?.hour_rate));
    setParts(
      Object.fromEntries(
        jobs.map((j) => {
          const r = inForce(history.part_rates.filter((p) => p.job_id === j.id), month);
          return [j.id, { material: toText(r?.material_cost_per_piece), price: toText(r?.selling_price_per_piece) }];
        })
      )
    );
  }, [jobs, history, byType, month]);

  function setPart(id: number, key: 'material' | 'price', value: string) {
    setParts((p) => ({ ...p, [id]: { ...p[id], [key]: value } }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/owner/cost-rates', {
        method: 'PUT',
        body: JSON.stringify({
          effective_month: month,
          correct_past_month: isPast && correctPast,
          cnc_hour_rate: cnc,
          vmc_hour_rate: vmc,
          jobs: jobs.map((j) => ({
            id: j.id,
            material_cost_per_piece: parts[j.id]?.material ?? '',
            selling_price_per_piece: parts[j.id]?.price ?? '',
          })),
        }),
      });
      onSaved(res.message);
      setCorrectPast(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save cost rates.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-6 space-y-5"
    >
      <div>
        <h2 className="text-lg font-bold text-[#0B1F3A] dark:text-white">Cost Rates (₹)</h2>
        <p className={`text-xs ${muted}`}>
          Used for output value, scrap cost, downtime cost, lost sales value, cost per part and margins. Each rate
          applies <b>from the month you choose until you change it</b>, so type a rate only when it changes; months
          before keep their own rates. Only the owner, plant head and manager see money figures.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="rate-month" className="block text-xs font-medium mb-1">
            Rates apply from (month)
          </label>
          <input
            id="rate-month"
            type="month"
            required
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setCorrectPast(false);
            }}
            className="px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm"
          />
        </div>
        <p className={`text-xs ${muted} max-w-md pb-2`}>
          The boxes show the rates in force in {month ? monthLabel(month) : 'that month'}. Change only what is new;
          unchanged rates are not saved again.
        </p>
      </div>

      {isPast && (
        <label className="flex items-start gap-2 p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          <input type="checkbox" checked={correctPast} onChange={(e) => setCorrectPast(e.target.checked)} className="mt-0.5" />
          <span>
            <b>Correct a past month.</b> {monthLabel(month)} has already been costed. Changing it re-calculates{' '}
            {monthLabel(month)} and the months after it, up to the next rate change. The change is written to the audit
            log.
          </span>
        </label>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl">
        {(
          [
            ['CNC', cnc, setCnc],
            ['VMC', vmc, setVmc],
          ] as const
        ).map(([type, value, set]) => (
          <div key={type}>
            <label htmlFor={`rate-${type}`} className="block text-xs font-medium mb-1">
              {type} machine hour rate (₹ per hour)
            </label>
            <input
              id={`rate-${type}`}
              type="number"
              min={0}
              step="0.01"
              value={value}
              onChange={(e) => set(e.target.value)}
              className={inputClass}
            />
            <div className={`mt-1 text-[11px] ${muted}`}>
              {byType[type].length ? historyLine(byType[type], (r) => rs(r.hour_rate)) : 'No rate yet'}
            </div>
          </div>
        ))}
      </div>
      <p className={`text-xs ${muted} -mt-2`}>
        Machine hour rate: what one hour of the machine costs to run (power, tooling, maintenance and the operator's
        wage share).
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
              <th className="py-2.5 px-4">Part and its rate history</th>
              <th className="py-2.5 px-3 text-right">Material cost per piece (₹)</th>
              <th className="py-2.5 px-4 text-right">Selling price per piece (₹)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {jobs.map((j) => {
              const rows = history.part_rates.filter((p) => p.job_id === j.id);
              return (
                <tr key={j.id}>
                  <td className="py-2 px-4">
                    <div className="font-medium">{j.part_name}</div>
                    <div className={`font-mono text-xs ${muted}`}>{j.job_code}</div>
                    <div className={`text-[11px] ${muted}`}>
                      {rows.length
                        ? historyLine(rows, (r) => `${rs(r.material_cost_per_piece)} / ${rs(r.selling_price_per_piece)}`)
                        : 'No rates yet'}
                    </div>
                  </td>
                  <td className="py-2 px-3 w-48">
                    <input
                      id={`material-${j.id}`}
                      aria-label={`Material cost per piece for ${j.job_code}`}
                      type="number"
                      min={0}
                      step="0.01"
                      value={parts[j.id]?.material ?? ''}
                      onChange={(e) => setPart(j.id, 'material', e.target.value)}
                      className={inputClass}
                    />
                  </td>
                  <td className="py-2 px-4 w-48">
                    <input
                      id={`price-${j.id}`}
                      aria-label={`Selling price per piece for ${j.job_code}`}
                      type="number"
                      min={0}
                      step="0.01"
                      value={parts[j.id]?.price ?? ''}
                      onChange={(e) => setPart(j.id, 'price', e.target.value)}
                      className={inputClass}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button
        type="submit"
        disabled={saving || (isPast && !correctPast)}
        className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
      >
        {saving ? 'Saving...' : `Save Rates from ${month ? monthLabel(month) : '…'}`}
      </button>
    </form>
  );
}
