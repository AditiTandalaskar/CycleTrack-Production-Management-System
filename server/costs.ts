/**
 * Cost metrics, in rupees. Pure functions (no database), so they are easy to test.
 *
 * Rates the owner sets in Master Data & Settings:
 *  - machine hour rate for CNC and for VMC (running cost of one machine hour:
 *    power, tooling, maintenance, operator wage share);
 *  - material cost per piece and selling price per piece for each part.
 *
 * Measures:
 *  - Scrap cost       = rejected pieces × (material cost + machine time per piece × hour rate)
 *  - Downtime cost    = downtime hours (up to the planned hours) × hour rate
 *  - Lost sales value = shortfall pieces × selling price
 *  - Production cost  = planned hours × hour rate + pieces made × material cost
 *  - Cost per good piece = production cost ÷ good pieces
 *
 * Downtime cost and lost sales value describe the SAME lost time from two
 * sides (what the idle machine cost vs. what the missing parts would have
 * sold for), so they must never be added together.
 */

export interface CostRates {
  hourRateByMachineType: Record<string, number | null>;
  /** job_id -> rates for that part */
  partRates: Map<number, { material_cost_per_piece: number | null; selling_price_per_piece: number | null }>;
}

export interface CostableRecord {
  job_id: number;
  machine_type: string;
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  allocated_hours: number;
  cycle_time_seconds: number;
}

export interface CostMetrics {
  scrap_cost: number;
  downtime_cost: number;
  lost_sales_value: number;
  production_cost: number;
  cost_per_good_piece: number | null;
  /** Records that could not be fully costed because a rate is missing. */
  records_missing_rates: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateCosts(records: CostableRecord[], rates: CostRates): CostMetrics {
  let scrap = 0;
  let downtime = 0;
  let lostSales = 0;
  let production = 0;
  let good = 0;
  let missing = 0;

  for (const r of records) {
    const hourRate = rates.hourRateByMachineType[r.machine_type] ?? null;
    const part = rates.partRates.get(r.job_id);
    const material = part?.material_cost_per_piece ?? null;
    const price = part?.selling_price_per_piece ?? null;
    if (hourRate === null || material === null || price === null) {
      missing += 1;
    }
    const rate = hourRate ?? 0;
    const mat = material ?? 0;
    const plannedMinutes = r.allocated_hours * 60;
    const produced = r.good_actual_qty + r.rejected_qty;

    scrap += r.rejected_qty * (mat + (r.cycle_time_seconds / 3600) * rate);
    downtime += (Math.min(r.total_downtime_minutes, plannedMinutes) / 60) * rate;
    lostSales += Math.max(r.target_quantity - r.good_actual_qty, 0) * (price ?? 0);
    production += (plannedMinutes / 60) * rate + produced * mat;
    good += r.good_actual_qty;
  }

  return {
    scrap_cost: round2(scrap),
    downtime_cost: round2(downtime),
    lost_sales_value: round2(lostSales),
    production_cost: round2(production),
    cost_per_good_piece: good > 0 ? round2(production / good) : null,
    records_missing_rates: missing,
  };
}
