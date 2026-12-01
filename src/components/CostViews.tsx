import type { CostMetrics, DashboardCosts } from '../types.ts';

const card = 'bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl';
const head =
  'border-b border-[#DCE7F3] dark:border-[#1A3152] text-xs font-semibold text-[#556F8C] dark:text-[#9FB8D6] bg-[#F4F8FC] dark:bg-[#09182D]';
const muted = 'text-[#556F8C] dark:text-[#9FB8D6]';
const num = 'py-2 px-3 text-right font-mono tabular-nums';

export function rupees(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined) return '–';
  return value.toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function MissingRatesNote({ costs }: { costs: CostMetrics }) {
  if (costs.records_missing_rates === 0) return null;
  return (
    <div
      role="status"
      className="mx-6 mt-4 p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200"
    >
      {costs.records_missing_rates.toLocaleString('en-IN')} records use a part or machine type without a cost rate, so
      these figures are lower than the real cost. The owner can fill the rates in Master Data & Settings → Cost Rates.
    </div>
  );
}

/** A rupee change with an arrow; the words carry the meaning, the colour only helps. */
function Change({ value }: { value: number | null }) {
  if (value === null) return <span className={muted}>–</span>;
  if (Math.round(value) === 0) return <span className={muted}>no change</span>;
  const up = value > 0;
  return (
    <span className={up ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
      {up ? '▲ +' : '▼ −'}
      {rupees(Math.abs(value))}
    </span>
  );
}

function Tile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="p-4 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D]">
      <div className={`text-xs font-medium ${muted}`}>{label}</div>
      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0B1F3A] dark:text-white">{value}</div>
      <div className={`mt-1 text-xs ${muted}`}>{detail}</div>
    </div>
  );
}

/** Production Overview: what losses cost, plus the monthly trend. */
export function CostOverview({ costs }: { costs: DashboardCosts }) {
  const s = costs.summary;
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
        <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Cost of Losses (₹)</h3>
        <p className={`text-xs mt-0.5 ${muted}`}>
          What the plant produced in money, and what scrap and stopped machines cost, for the filtered records. Output
          value is finished parts × selling price: the value of what was made, not invoiced sales (the system does not
          record dispatches or payments). Downtime cost and lost sales value look at the
          same lost time from two sides (what the idle machine cost, and what the missing parts would have sold for),
          so never add them together. A part passes several operations, so its material is counted once (first
          operation) and its lost sales once (last operation). Visible only to the owner, plant head and manager.
        </p>
      </div>
      <MissingRatesNote costs={s} />
      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Tile
          label="Output value"
          value={rupees(s.output_value)}
          detail="Finished parts (last operation) × selling price"
        />
        <Tile label="Scrap cost" value={rupees(s.scrap_cost)} detail="Rejected pieces × (material + machine time)" />
        <Tile label="Downtime cost" value={rupees(s.downtime_cost)} detail="Hours stopped × machine hour rate" />
        <Tile label="Lost sales value" value={rupees(s.lost_sales_value)} detail="Finished-part shortfall (last operation) × selling price" />
        <Tile
          label="Cost per finished part"
          value={rupees(s.cost_per_good_piece, 2)}
          detail="Each operation's cost per good piece, added up per part, averaged over finished parts"
        />
      </div>
      <div className="overflow-x-auto border-t border-[#DCE7F3] dark:border-[#1A3152]">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className={head}>
              <th className="py-2.5 px-4">Month</th>
              <th className="py-2.5 px-3 text-right">Output value</th>
              <th className="py-2.5 px-3 text-right">Change vs previous month</th>
              <th className="py-2.5 px-3 text-right">Scrap cost</th>
              <th className="py-2.5 px-3 text-right">Downtime cost</th>
              <th className="py-2.5 px-3 text-right">Lost sales value</th>
              <th className="py-2.5 px-4 text-right">Cost per finished part</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {costs.by_month.map((m, i) => (
              <tr key={m.month}>
                <td className="py-2 px-4 font-mono text-xs">{monthLabel(m.month)}</td>
                <td className={num}>{rupees(m.output_value)}</td>
                <td className={num}>
                  <Change value={i > 0 ? m.output_value - costs.by_month[i - 1].output_value : null} />
                </td>
                <td className={num}>{rupees(m.scrap_cost)}</td>
                <td className={num}>{rupees(m.downtime_cost)}</td>
                <td className={num}>{rupees(m.lost_sales_value)}</td>
                <td className="py-2 px-4 text-right font-mono tabular-nums">{rupees(m.cost_per_good_piece, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Machine Performance: which machines lose the most money. */
export function MachineCostTable({ costs }: { costs: DashboardCosts }) {
  const rows = costs.by_machine.slice().sort((a, b) => b.downtime_cost + b.scrap_cost - (a.downtime_cost + a.scrap_cost));
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
        <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Machine Costs (₹)</h3>
        <p className={`text-xs mt-0.5 ${muted}`}>
          Downtime cost and scrap cost per machine, highest first, for machines with records. Use it to decide which
          machine's repairs or tooling pay back first. Lost sales show only on machines running a part's last
          operation; cost per good piece is for the operation the machine runs.
        </p>
      </div>
      <MissingRatesNote costs={costs.summary} />
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className={head}>
              <th className="py-2.5 px-4">Machine</th>
              <th className="py-2.5 px-3 text-right">Downtime cost</th>
              <th className="py-2.5 px-3 text-right">Scrap cost</th>
              <th className="py-2.5 px-3 text-right">Lost sales value</th>
              <th className="py-2.5 px-4 text-right">Cost per good piece</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {rows.map((m) => (
              <tr key={m.machine_code}>
                <td className="py-2 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                  {m.machine_code} · {m.machine_type}
                </td>
                <td className={num}>{rupees(m.downtime_cost)}</td>
                <td className={num}>{rupees(m.scrap_cost)}</td>
                <td className={num}>{rupees(m.lost_sales_value)}</td>
                <td className="py-2 px-4 text-right font-mono tabular-nums">{rupees(m.cost_per_good_piece, 2)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className={`py-8 text-center text-sm ${muted}`}>
                  No records for the selected filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Job & Operations: what each part and operation costs to make. */
export function PartCostTable({ costs }: { costs: DashboardCosts }) {
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
        <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Part Costs (₹)</h3>
        <p className={`text-xs mt-0.5 ${muted}`}>
          Cost per good piece for each part and operation, with the scrap and shortfall it caused. Material is in the
          first operation's cost and lost sales in the last operation's, so a part's operations add up to its cost per
          finished part. A rising cost means more machine time or material per good piece.
        </p>
      </div>
      <MissingRatesNote costs={costs.summary} />
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className={head}>
              <th className="py-2.5 px-4">Part & Operation</th>
              <th className="py-2.5 px-3 text-right">Cost per good piece</th>
              <th className="py-2.5 px-3 text-right">Scrap cost</th>
              <th className="py-2.5 px-3 text-right">Downtime cost</th>
              <th className="py-2.5 px-4 text-right">Lost sales value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {costs.by_job_operation.map((r) => (
              <tr key={`${r.job_code}_${r.operation_code}`}>
                <td className="py-2 px-4">
                  <div className="font-medium text-[#0B1F3A] dark:text-white">{r.part_name}</div>
                  <div className={`font-mono text-xs ${muted}`}>
                    {r.job_code} · {r.operation_code}
                  </div>
                </td>
                <td className={`${num} font-semibold`}>{rupees(r.cost_per_good_piece, 2)}</td>
                <td className={num}>{rupees(r.scrap_cost)}</td>
                <td className={num}>{rupees(r.downtime_cost)}</td>
                <td className="py-2 px-4 text-right font-mono tabular-nums">{rupees(r.lost_sales_value)}</td>
              </tr>
            ))}
            {costs.by_job_operation.length === 0 && (
              <tr>
                <td colSpan={5} className={`py-8 text-center text-sm ${muted}`}>
                  No records for the selected filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Job & Operations: what each part earns per piece after its cost. */
export function PartMarginTable({ costs }: { costs: DashboardCosts }) {
  const rows = costs.by_part.slice().sort((a, b) => (a.margin_percent ?? Infinity) - (b.margin_percent ?? Infinity));
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="px-6 py-4 border-b border-[#DCE7F3] dark:border-[#1A3152]">
        <h3 className="text-base font-bold text-[#0B1F3A] dark:text-white">Part Margins (₹)</h3>
        <p className={`text-xs mt-0.5 ${muted}`}>
          Margin = selling price − cost to make one finished part: what each part earns after paying for its material
          and machine time. Lowest margin first; a negative margin (marked "loss") means every piece costs more to make
          than it sells for. Each month uses its own prices, so when a price changed during the filtered period the selling
          price shown is the average over the finished parts. Parts with no finished pieces in the period show "–".
        </p>
      </div>
      <MissingRatesNote costs={costs.summary} />
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className={head}>
              <th className="py-2.5 px-4">Part</th>
              <th className="py-2.5 px-3 text-right">Selling price</th>
              <th className="py-2.5 px-3 text-right">Cost per finished part</th>
              <th className="py-2.5 px-3 text-right">Margin</th>
              <th className="py-2.5 px-3 text-right">Margin %</th>
              <th className="py-2.5 px-4 text-right">Output value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE7F3] dark:divide-[#1A3152]">
            {rows.map((r) => {
              const loss = r.margin !== null && r.margin < 0;
              return (
                <tr key={r.job_code}>
                  <td className="py-2 px-4">
                    <div className="font-medium text-[#0B1F3A] dark:text-white">{r.part_name}</div>
                    <div className={`font-mono text-xs ${muted}`}>{r.job_code}</div>
                  </td>
                  <td className={num}>{rupees(r.selling_price_per_piece, 2)}</td>
                  <td className={num}>{rupees(r.cost_per_good_piece, 2)}</td>
                  <td className={`${num} font-semibold ${loss ? 'text-red-700 dark:text-red-400' : ''}`}>
                    {rupees(r.margin, 2)}
                    {loss ? ' (loss)' : ''}
                  </td>
                  <td className={`${num} ${loss ? 'text-red-700 dark:text-red-400' : ''}`}>
                    {r.margin_percent === null ? '–' : `${r.margin_percent.toFixed(1)}%`}
                  </td>
                  <td className="py-2 px-4 text-right font-mono tabular-nums">{rupees(r.output_value)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className={`py-8 text-center text-sm ${muted}`}>
                  No records for the selected filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
