/**
 * Cost metrics, in rupees. Pure functions (no database), so they are easy to test.
 *
 * Rates the owner sets in Master Data & Settings:
 *  - machine hour rate for CNC and for VMC (running cost of one machine hour:
 *    power, tooling, maintenance, operator wage share);
 *  - material cost per piece and selling price per piece for each part.
 *
 * Every rate is stored with the month it starts from ("effective from"). An entry is
 * costed with the rates of ITS OWN month: the latest rate whose effective month is on
 * or before the entry's month. A rate carries forward until it is changed, and a later
 * change never re-values earlier months. A month before a rate's first effective
 * month has no rate for it (the entry is counted as missing a rate).
 *
 * A part goes through several operations (OP-10 → OP-20 → OP-30). The same
 * piece appears in one shift entry per operation, so material and selling
 * price must be counted ONCE per part, not once per operation:
 *  - material is bought once: it is counted at the part's FIRST operation;
 *  - a part is sold once, after its LAST operation: lost sales are counted there.
 *
 * Measures:
 *  - Scrap cost       = rejected pieces × (material cost + machine time per piece × hour rate)
 *                       (a scrapped piece always wastes its material, at any operation)
 *  - Downtime cost    = downtime hours (up to the planned hours) × hour rate
 *  - Output value     = good pieces × selling price, LAST operation only (value of what was finished,
 *                       at the owner's selling price; not invoiced sales, which the system does not record)
 *  - Lost sales value = shortfall pieces × selling price, LAST operation only
 *  - Production cost  = planned hours × hour rate + pieces made × material cost (material at the FIRST operation only)
 *  - Cost per good piece, two bases:
 *      'operation_pieces' (machine, part & operation): production cost ÷ good pieces of those entries
 *                         = what one good piece costs at that stage.
 *      'finished_parts' (plant, month): a rolled-up unit cost. For each part, add up the cost per good
 *                         piece of each of its operations (material sits in the first one); then average
 *                         the parts, weighted by how many finished parts came out of the last operation.
 *                         Pieces in between operations (work in progress) and operations that run faster
 *                         than the one before them do not distort it, unlike total cost ÷ finished parts.
 *                         A part is left out of the average when one of its operations made no good
 *                         pieces in the period (its unit cost would be incomplete).
 *
 * Downtime cost and lost sales value describe the SAME lost time from two
 * sides (what the idle machine cost vs. what the missing parts would have
 * sold for), so they must never be added together.
 */

/** One rate change: from `effective_month` (YYYY-MM) on, until the next change. */
export interface Effective {
  effective_month: string;
}

export interface PartRatePoint extends Effective {
  material_cost_per_piece: number | null;
  selling_price_per_piece: number | null;
}

export interface CostRates {
  /** machine type -> hour rate history, any order */
  hourRates: Record<string, Array<Effective & { hour_rate: number }>>;
  /** job_id -> the part's routing and rate history */
  partRates: Map<
    number,
    {
      /** The part's operations in routing order (from its active cycle-time standards). */
      operation_ids: number[];
      history: PartRatePoint[];
    }
  >;
}

/** The rate that applies in `month` (YYYY-MM): the latest one whose effective month is on or before it. */
export function rateForMonth<T extends Effective>(history: T[] | undefined, month: string): T | null {
  let best: T | null = null;
  for (const h of history ?? []) {
    if (h.effective_month <= month && (best === null || h.effective_month > best.effective_month)) best = h;
  }
  return best;
}

export type CostPerPieceBasis = 'finished_parts' | 'operation_pieces';

export interface CostableRecord {
  production_date: string;
  job_id: number;
  operation_id: number;
  machine_type: string;
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  allocated_hours: number;
  cycle_time_seconds: number;
}

export interface CostMetrics {
  output_value: number;
  /** good pieces out of each part's last operation */
  finished_parts: number;
  scrap_cost: number;
  downtime_cost: number;
  lost_sales_value: number;
  production_cost: number;
  cost_per_good_piece: number | null;
  /** Records that could not be fully costed because a rate is missing. */
  records_missing_rates: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateCosts(
  records: CostableRecord[],
  rates: CostRates,
  basis: CostPerPieceBasis = 'finished_parts'
): CostMetrics {
  let scrap = 0;
  let downtime = 0;
  let lostSales = 0;
  let outputValue = 0;
  let finishedParts = 0;
  let production = 0;
  let good = 0;
  let missing = 0;
  // job_id -> operation_id -> production cost and good pieces (for the rolled-up unit cost)
  const byPartOp = new Map<number, Map<number, { cost: number; good: number }>>();

  for (const r of records) {
    const month = r.production_date.slice(0, 7);
    const hourRate = rateForMonth(rates.hourRates[r.machine_type], month)?.hour_rate ?? null;
    const part = rates.partRates.get(r.job_id);
    const partRate = rateForMonth(part?.history, month);
    const material = partRate?.material_cost_per_piece ?? null;
    const price = partRate?.selling_price_per_piece ?? null;
    if (hourRate === null || material === null || price === null) {
      missing += 1;
    }
    const rate = hourRate ?? 0;
    const mat = material ?? 0;
    const plannedMinutes = r.allocated_hours * 60;
    const produced = r.good_actual_qty + r.rejected_qty;
    // A part with no known routing is treated as a single operation (first and last).
    const routing = part?.operation_ids.length ? part.operation_ids : [r.operation_id];
    const isFirst = routing[0] === r.operation_id;
    const isLast = routing[routing.length - 1] === r.operation_id;
    const cost = (plannedMinutes / 60) * rate + (isFirst ? produced * mat : 0);

    scrap += r.rejected_qty * (mat + (r.cycle_time_seconds / 3600) * rate);
    downtime += (Math.min(r.total_downtime_minutes, plannedMinutes) / 60) * rate;
    if (isLast) {
      lostSales += Math.max(r.target_quantity - r.good_actual_qty, 0) * (price ?? 0);
      outputValue += r.good_actual_qty * (price ?? 0);
      finishedParts += r.good_actual_qty;
    }
    production += cost;
    good += r.good_actual_qty;
    const ops = byPartOp.get(r.job_id) ?? new Map<number, { cost: number; good: number }>();
    const op = ops.get(r.operation_id) ?? { cost: 0, good: 0 };
    op.cost += cost;
    op.good += r.good_actual_qty;
    ops.set(r.operation_id, op);
    byPartOp.set(r.job_id, ops);
  }

  let costPerPiece: number | null = good > 0 ? production / good : null;
  if (basis === 'finished_parts') {
    let weighted = 0;
    let finished = 0;
    for (const [jobId, ops] of byPartOp) {
      const ids = rates.partRates.get(jobId)?.operation_ids;
      const routing = ids?.length ? ids : Array.from(ops.keys());
      const steps = routing.map((id) => ops.get(id));
      if (steps.some((st) => !st || st.good <= 0)) continue; // incomplete in this period
      const unitCost = steps.reduce((sum, st) => sum + st!.cost / st!.good, 0);
      const finishedParts = steps[steps.length - 1]!.good;
      weighted += unitCost * finishedParts;
      finished += finishedParts;
    }
    costPerPiece = finished > 0 ? weighted / finished : null;
  }

  return {
    output_value: round2(outputValue),
    finished_parts: finishedParts,
    scrap_cost: round2(scrap),
    downtime_cost: round2(downtime),
    lost_sales_value: round2(lostSales),
    production_cost: round2(production),
    cost_per_good_piece: costPerPiece === null ? null : round2(costPerPiece),
    records_missing_rates: missing,
  };
}

export interface PartMargin {
  /** selling price − cost per finished part, in ₹ */
  margin: number | null;
  /** margin ÷ selling price, in % */
  margin_percent: number | null;
}

/**
 * Margin = what one part earns after paying what it cost to make.
 * Example: sells for ₹150, costs ₹78 → margin ₹72, which is 48% of the price.
 * Negative when a part costs more to make than it sells for.
 */
export function partMargin(sellingPrice: number | null, costPerFinishedPart: number | null): PartMargin {
  if (sellingPrice === null || costPerFinishedPart === null || sellingPrice <= 0) {
    return { margin: null, margin_percent: null };
  }
  const margin = sellingPrice - costPerFinishedPart;
  return { margin: round2(margin), margin_percent: round2((margin / sellingPrice) * 100) };
}
