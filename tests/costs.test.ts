/** Cost formulas, in rupees. Expected numbers are worked out by hand in the comments. */
import { describe, expect, it } from 'vitest';
import { calculateCosts, type CostRates, type CostableRecord } from '../server/costs.ts';

// CNC hour rate ₹600; part 1: material ₹50 a piece, sells for ₹200 a piece.
const rates: CostRates = {
  hourRateByMachineType: { CNC: 600, VMC: null },
  partRates: new Map([[1, { material_cost_per_piece: 50, selling_price_per_piece: 200 }]]),
};

function rec(over: Partial<CostableRecord>): CostableRecord {
  return {
    job_id: 1,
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
      scrap_cost: 0,
      downtime_cost: 0,
      lost_sales_value: 0,
      production_cost: 0,
      cost_per_good_piece: null,
      records_missing_rates: 0,
    });
  });
});
