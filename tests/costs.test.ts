/** Cost formulas, in rupees. Expected numbers are worked out by hand in the comments. */
import { describe, expect, it } from 'vitest';
import { calculateCosts, partMargin, rateForMonth, type CostRates, type CostableRecord } from '../server/costs.ts';

// Rates in force from January 2026 (all test shifts below are in June unless a date is given).
// CNC hour rate ₹600; part 1 has ONE operation (10): material ₹50 a piece, sells for ₹200 a piece.
// Part 3 has TWO operations, 10 then 20 (like OP-10 → OP-20): material ₹50, sells for ₹200.
const FROM_JAN = { effective_month: '2026-01', material_cost_per_piece: 50, selling_price_per_piece: 200 };
const rates: CostRates = {
  hourRates: { CNC: [{ effective_month: '2026-01', hour_rate: 600 }] },
  partRates: new Map([
    [1, { operation_ids: [10], history: [FROM_JAN] }],
    [3, { operation_ids: [10, 20], history: [FROM_JAN] }],
  ]),
};

function rec(over: Partial<CostableRecord>): CostableRecord {
  return {
    production_date: '2026-06-15',
    job_id: 1,
    operation_id: 10,
    machine_type: 'CNC',
    target_quantity: 384,
    good_actual_qty: 350,
    rejected_qty: 4,
    total_downtime_minutes: 40,
    allocated_hours: 8,
    cycle_time_seconds: 75,
    ...over,
  };
}

describe('costs for one shift', () => {
  const c = calculateCosts([rec({})], rates);

  it('scrap cost = rejected × (material + machine time per piece × hour rate)', () => {
    // machine time per piece = 75 s ÷ 3600 × ₹600 = ₹12.50
    // 4 × (₹50 + ₹12.50) = ₹250
    expect(c.scrap_cost).toBe(250);
  });

  it('downtime cost = downtime hours × hour rate', () => {
    // 40 min ÷ 60 × ₹600 = ₹400
    expect(c.downtime_cost).toBe(400);
  });

  it('lost sales value = shortfall × selling price', () => {
    // (384 − 350) × ₹200 = 34 × 200 = ₹6,800
    expect(c.lost_sales_value).toBe(6800);
  });

  it('cost per good piece = (planned hours × rate + pieces made × material) ÷ good', () => {
    // 8 × ₹600 + 354 × ₹50 = ₹4,800 + ₹17,700 = ₹22,500
    expect(c.production_cost).toBe(22500);
    // ₹22,500 ÷ 350 = ₹64.2857 → ₹64.29
    expect(c.cost_per_good_piece).toBe(64.29);
    expect(c.records_missing_rates).toBe(0);
  });
});

describe('a part with two operations is costed once per part', () => {
  // The same 350 good pieces pass OP-10 and then OP-20: two shift entries, one finished part each.
  const op10 = rec({ job_id: 3, operation_id: 10 });
  const op20 = rec({ job_id: 3, operation_id: 20 });
  const both = calculateCosts([op10, op20], rates);

  it('counts lost sales only at the last operation', () => {
    // a shortfall of 34 at OP-10 and 34 at OP-20 is still only 34 missing finished parts: 34 × ₹200 = ₹6,800
    // (counting both operations gave ₹13,600, twice the real value)
    expect(both.lost_sales_value).toBe(6800);
    expect(calculateCosts([op10], rates).lost_sales_value).toBe(0);
  });

  it('counts material only at the first operation', () => {
    // machine time 2 × 8 h × ₹600 = ₹9,600; material once: 354 × ₹50 = ₹17,700 → ₹27,300
    // (counting material at both operations gave ₹45,000)
    expect(both.production_cost).toBe(27300);
    expect(calculateCosts([op20], rates).production_cost).toBe(4800);
  });

  it('cost per finished part adds up the cost per good piece of each operation', () => {
    // OP-10: (₹4,800 + ₹17,700) ÷ 350 = ₹64.2857; OP-20: ₹4,800 ÷ 350 = ₹13.7143; total ₹78.00
    // (₹27,300 ÷ 700 "good pieces" across both operations gave ₹39.00, half the real cost)
    expect(both.cost_per_good_piece).toBe(78);
    // only OP-10 entries: the part is not complete in this period
    expect(calculateCosts([op10], rates).cost_per_good_piece).toBeNull();
  });

  it('is not distorted when a faster operation makes more pieces than the one before it', () => {
    // OP-20 runs twice as fast: 700 good from the same 8 h (it also works on pieces from stock)
    // OP-10 ₹64.2857 + OP-20 ₹4,800 ÷ 700 = ₹6.8571 → ₹71.14 per finished part
    // (total ₹27,300 ÷ 700 finished parts would give ₹39.00, as if OP-10 were half price)
    const fast = calculateCosts([op10, rec({ job_id: 3, operation_id: 20, good_actual_qty: 700 })], rates);
    expect(fast.cost_per_good_piece).toBe(71.14);
  });

  it('averages parts weighted by finished parts', () => {
    // part 1 (one operation): ₹22,500 ÷ 350 = ₹64.2857, 350 finished; part 3: ₹78.00, 350 finished
    // (64.2857 × 350 + 78 × 350) ÷ 700 = ₹71.14
    expect(calculateCosts([rec({}), op10, op20], rates).cost_per_good_piece).toBe(71.14);
  });

  it('per operation, each stage carries its own cost, and the stages add up to the part', () => {
    // OP-10: (₹4,800 + ₹17,700) ÷ 350 = ₹64.29; OP-20: ₹4,800 ÷ 350 = ₹13.71; together ₹78.00
    expect(calculateCosts([op10], rates, 'operation_pieces').cost_per_good_piece).toBe(64.29);
    expect(calculateCosts([op20], rates, 'operation_pieces').cost_per_good_piece).toBe(13.71);
  });

  it('a scrapped piece wastes its material at any operation', () => {
    // 4 rejects × (₹50 + ₹12.50) = ₹250 at OP-10 and again ₹250 at OP-20 (different pieces)
    expect(both.scrap_cost).toBe(500);
  });
});

describe('output value and margin', () => {
  it('output value = finished good pieces × selling price, counted once per part', () => {
    // one-operation part: 350 × ₹200 = ₹70,000
    expect(calculateCosts([rec({})], rates).output_value).toBe(70000);
    // two-operation part: only OP-20's 350 finished pieces count, not OP-10's as well
    const both = calculateCosts([rec({ job_id: 3, operation_id: 10 }), rec({ job_id: 3, operation_id: 20 })], rates);
    expect(both.output_value).toBe(70000);
  });

  it('output value + lost sales value = target × selling price', () => {
    // 350 made + 34 short = 384 target; 384 × ₹200 = ₹76,800
    const c = calculateCosts([rec({})], rates);
    expect(c.output_value + c.lost_sales_value).toBe(76800);
  });

  it('margin = selling price − cost per finished part', () => {
    // sells for ₹150, costs ₹78 → ₹72, which is 72 ÷ 150 = 48%
    expect(partMargin(150, 78)).toEqual({ margin: 72, margin_percent: 48 });
  });

  it('shows a loss as a negative margin', () => {
    // sells for ₹60, costs ₹66 → −₹6, which is −6 ÷ 60 = −10%
    expect(partMargin(60, 66)).toEqual({ margin: -6, margin_percent: -10 });
  });

  it('has no margin without a price or a cost', () => {
    expect(partMargin(null, 78)).toEqual({ margin: null, margin_percent: null });
    expect(partMargin(150, null)).toEqual({ margin: null, margin_percent: null });
  });
});

describe('rates by month (effective from)', () => {
  // Price of part 1: ₹150 from Nov 2025, ₹170 from Jan 2026. CNC: ₹600 from Nov 2025, ₹700 from Mar 2026.
  const monthly: CostRates = {
    hourRates: {
      CNC: [
        { effective_month: '2026-03', hour_rate: 700 },
        { effective_month: '2025-11', hour_rate: 600 },
      ],
    },
    partRates: new Map([
      [
        1,
        {
          operation_ids: [10],
          history: [
            { effective_month: '2025-11', material_cost_per_piece: 50, selling_price_per_piece: 150 },
            { effective_month: '2026-01', material_cost_per_piece: 50, selling_price_per_piece: 170 },
          ],
        },
      ],
    ]),
  };

  it('uses the latest rate on or before the month, in any order', () => {
    const cnc = monthly.hourRates.CNC;
    expect(rateForMonth(cnc, '2025-11')?.hour_rate).toBe(600);
    expect(rateForMonth(cnc, '2026-02')?.hour_rate).toBe(600); // carried forward, nothing re-typed
    expect(rateForMonth(cnc, '2026-03')?.hour_rate).toBe(700);
    expect(rateForMonth(cnc, '2026-12')?.hour_rate).toBe(700);
    expect(rateForMonth(cnc, '2025-10')).toBeNull(); // before the first rate
  });

  it('values each month at its own price: a later change does not touch earlier months', () => {
    // November: 350 × ₹150 = ₹52,500 — the same before and after the January price change exists
    const nov = rec({ production_date: '2025-11-20' });
    expect(calculateCosts([nov], monthly).output_value).toBe(52500);
    // January: 350 × ₹170 = ₹59,500
    const jan = rec({ production_date: '2026-01-20' });
    expect(calculateCosts([jan], monthly).output_value).toBe(59500);
    // both together: ₹52,500 + ₹59,500 = ₹1,12,000 (not 700 × ₹170 = ₹1,19,000)
    expect(calculateCosts([nov, jan], monthly).output_value).toBe(112000);
  });

  it('uses each month\'s machine hour rate for downtime cost', () => {
    // 40 min ÷ 60 × ₹600 = ₹400 in February; × ₹700 = ₹466.67 in March
    expect(calculateCosts([rec({ production_date: '2026-02-10' })], monthly).downtime_cost).toBe(400);
    expect(calculateCosts([rec({ production_date: '2026-03-10' })], monthly).downtime_cost).toBe(466.67);
  });

  it('counts an entry from before the first rate as missing a rate', () => {
    expect(calculateCosts([rec({ production_date: '2025-10-15' })], monthly).records_missing_rates).toBe(1);
  });
});

describe('cost rules', () => {
  it('counts downtime only up to the planned hours', () => {
    // 600 min of downtime in an 8 h (480 min) plan → 480 ÷ 60 × ₹600 = ₹4,800, not ₹6,000
    expect(calculateCosts([rec({ total_downtime_minutes: 600 })], rates).downtime_cost).toBe(4800);
  });

  it('has no lost sales when the target was met or beaten', () => {
    expect(calculateCosts([rec({ good_actual_qty: 400 })], rates).lost_sales_value).toBe(0);
  });

  it('adds up several shifts', () => {
    // two identical shifts → twice each cost; cost per good piece stays the same
    const c = calculateCosts([rec({}), rec({})], rates);
    expect(c.scrap_cost).toBe(500);
    expect(c.downtime_cost).toBe(800);
    expect(c.lost_sales_value).toBe(13600);
    expect(c.cost_per_good_piece).toBe(64.29);
  });

  it('counts records with a missing rate instead of hiding them', () => {
    // VMC has no hour rate, part 2 has no rates at all
    const c = calculateCosts([rec({ machine_type: 'VMC' }), rec({ job_id: 2 }), rec({})], rates);
    expect(c.records_missing_rates).toBe(2);
    // the VMC record still adds its material cost to scrap: 4 × ₹50 = ₹200; the full CNC record adds ₹250;
    // part 2 on CNC adds machine time only: 4 × ₹12.50 = ₹50
    expect(c.scrap_cost).toBe(500);
  });

  it('has no cost per good piece when nothing good was made', () => {
    const c = calculateCosts([rec({ good_actual_qty: 0, rejected_qty: 0 })], rates);
    expect(c.cost_per_good_piece).toBeNull();
  });

  it('keeps downtime cost and lost sales value separate (they are never added)', () => {
    const c = calculateCosts([rec({})], rates);
    expect(Object.keys(c)).not.toContain('total_loss');
    expect(c.downtime_cost).not.toBe(c.downtime_cost + c.lost_sales_value);
  });

  it('returns zeros for no records', () => {
    expect(calculateCosts([], rates)).toEqual({
      output_value: 0,
      finished_parts: 0,
      scrap_cost: 0,
      downtime_cost: 0,
      lost_sales_value: 0,
      production_cost: 0,
      cost_per_good_piece: null,
      records_missing_rates: 0,
    });
  });
});
