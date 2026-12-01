import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client.ts';
import type { Job, SystemSettings } from '../types.ts';

interface Props {
  jobs: Job[];
  settings: SystemSettings;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

const inputClass =
  'w-full px-3 py-2 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] font-mono text-sm text-right';

const toText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));

/** Owner-only form: machine hour rates and each part's material cost and selling price. */
export function CostRatesForm({ jobs, settings, onSaved, onError }: Props) {
  const [cnc, setCnc] = useState(toText(settings.cnc_hour_rate));
  const [vmc, setVmc] = useState(toText(settings.vmc_hour_rate));
  const [parts, setParts] = useState<Record<number, { material: string; price: string }>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCnc(toText(settings.cnc_hour_rate));
    setVmc(toText(settings.vmc_hour_rate));
    setParts(
      Object.fromEntries(
        jobs.map((j) => [j.id, { material: toText(j.material_cost_per_piece), price: toText(j.selling_price_per_piece) }])
      )
    );
  }, [jobs, settings]);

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
        <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6]">
          Used for scrap cost, downtime cost, lost sales value and cost per good piece. Only the owner, plant head and
          manager see money figures. Leave a field empty if you do not know it yet; costs then show as incomplete.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl">
        <div>
          <label htmlFor="rate-cnc" className="block text-xs font-medium mb-1">
            CNC machine hour rate (₹ per hour)
          </label>
          <input id="rate-cnc" type="number" min={0} step="0.01" value={cnc} onChange={(e) => setCnc(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="rate-vmc" className="block text-xs font-medium mb-1">
            VMC machine hour rate (₹ per hour)
          </label>
          <input id="rate-vmc" type="number" min={0} step="0.01" value={vmc} onChange={(e) => setVmc(e.target.value)} className={inputClass} />
        </div>
      </div>
      <p className="text-xs text-[#556F8C] dark:text-[#9FB8D6] -mt-2">
        Machine hour rate: what one hour of the machine costs to run (power, tooling, maintenance and the operator's
        wage share).
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]">
              <th className="py-2.5 px-4">Part</th>
              <th className="py-2.5 px-3 text-right">Material cost per piece (₹)</th>
              <th className="py-2.5 px-4 text-right">Selling price per piece (₹)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {jobs.map((j) => (
              <tr key={j.id}>
                <td className="py-2 px-4">
                  <div className="font-medium">{j.part_name}</div>
                  <div className="font-mono text-xs text-[#556F8C] dark:text-[#9FB8D6]">{j.job_code}</div>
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
            ))}
          </tbody>
        </table>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-semibold disabled:opacity-60"
      >
        {saving ? 'Saving...' : 'Save Cost Rates'}
      </button>
    </form>
  );
}
