/**
 * Production formulas. Every expected number is worked out by hand in the
 * comment above it, so a reader can check the test itself.
 */
import { describe, expect, it } from 'vitest';
import {
  aggregateMetrics,
  buildPareto,
  calculateAboveTarget,
  calculateHourlyTargetRate,
  calculateProductionEfficiency,
  calculateRejectRate,
  calculateReliability,
  calculateShortfall,
  calculateTargetQuantity,
  calculateTotalProduced,
  convertDurationToMinutes,
  type AggregatableRecord,
} from '../server/calculations.ts';

describe('target quantity', () => {
  it('is productive seconds ÷ cycle time, rounded down', () => {
    // 8 h × 3600 = 28,800 s ÷ 75 s = 384
    expect(calculateTargetQuantity(75, 8)).toBe(384);
    // 28,800 ÷ 70 = 411.43 → a part that is not finished does not count → 411
    expect(calculateTargetQuantity(70, 8)).toBe(411);
    // split shift: 3.5 h × 3600 = 12,600 ÷ 75 = 168
    expect(calculateTargetQuantity(75, 3.5)).toBe(168);
  });

  it('has no target for a zero or negative cycle time or hours', () => {
    expect(calculateTargetQuantity(0, 8)).toBeNull();
    expect(calculateTargetQuantity(75, 0)).toBeNull();
    expect(calculateTargetQuantity(-75, 8)).toBeNull();
    expect(calculateTargetQuantity(Number.NaN, 8)).toBeNull();
  });

  it('gives the hourly rate', () => {
    expect(calculateHourlyTargetRate(384, 8)).toBe(48);
    // 100 ÷ 3 = 33.333 → 33.33
    expect(calculateHourlyTargetRate(100, 3)).toBe(33.33);
    expect(calculateHourlyTargetRate(null, 8)).toBeNull();
  });
});

describe('single-entry measures', () => {
  it('total produced = good + rejected, never negative or fractional', () => {
    expect(calculateTotalProduced(350, 4)).toBe(354);
    expect(calculateTotalProduced(-5, 3)).toBe(3);
    expect(calculateTotalProduced(10.7, 2)).toBe(12);
  });

  it('efficiency = good ÷ target × 100', () => {
    // 350 ÷ 384 = 0.91146 → 91.15%
    expect(calculateProductionEfficiency(350, 384)).toBe(91.15);
    // 300 ÷ 384 = 0.78125 → 78.13%
    expect(calculateProductionEfficiency(300, 384)).toBe(78.13);
    expect(calculateProductionEfficiency(0, 384)).toBe(0);
    expect(calculateProductionEfficiency(10, 0)).toBeNull();
    expect(calculateProductionEfficiency(10, null)).toBeNull();
  });

  it('shortfall and above-target never go below zero', () => {
    expect(calculateShortfall(350, 384)).toBe(34);
    expect(calculateShortfall(400, 384)).toBe(0);
    expect(calculateAboveTarget(400, 384)).toBe(16);
    expect(calculateAboveTarget(350, 384)).toBe(0);
    expect(calculateShortfall(10, null)).toBe(0);
  });

  it('reject rate = rejected ÷ (good + rejected) × 100', () => {
    // 4 ÷ 354 = 0.0113 → 1.13%
    expect(calculateRejectRate(350, 4)).toBe(1.13);
    expect(calculateRejectRate(0, 5)).toBe(100);
    expect(calculateRejectRate(0, 0)).toBeNull();
  });

  it('converts stoppage durations to minutes', () => {
    expect(convertDurationToMinutes(1.5, 'hours')).toBe(90);
    expect(convertDurationToMinutes(45, 'minutes')).toBe(45);
    expect(convertDurationToMinutes(-5, 'minutes')).toBe(0);
    expect(convertDurationToMinutes(Number.NaN, 'hours')).toBe(0);
  });
});

/** One shift entry with the plant's usual 8 productive hours and a 75 s cycle (target 384). */
function entry(over: Partial<AggregatableRecord>): AggregatableRecord {
  return {
    target_quantity: 384,
    good_actual_qty: 0,
    rejected_qty: 0,
    total_downtime_minutes: 0,
    allocated_hours: 8,
    cycle_time_seconds: 75,
    ...over,
  };
}

describe('aggregateMetrics: the CNC-3 example from 10 Nov', () => {
  // Day:   good 350, rejected 4, downtime 40 min
  // Night: good 300, rejected 8, downtime 60 min
  const m = aggregateMetrics([
    entry({ good_actual_qty: 350, rejected_qty: 4, total_downtime_minutes: 40 }),
    entry({ good_actual_qty: 300, rejected_qty: 8, total_downtime_minutes: 60 }),
  ]);

  it('adds up the counts', () => {
    expect(m.record_count).toBe(2);
    expect(m.total_target).toBe(768);
    expect(m.total_good_output).toBe(650);
    expect(m.total_rejects).toBe(12);
    expect(m.total_produced).toBe(662);
    expect(m.total_downtime_minutes).toBe(100);
    // 34 + 84
    expect(m.total_shortfall).toBe(118);
  });

  it('works out efficiency and reject rate from the sums', () => {
    // 650 ÷ 768 = 0.84635 → 84.64%
    expect(m.overall_production_efficiency).toBe(84.64);
    // 12 ÷ 662 = 0.01813 → 1.81%
    expect(m.overall_reject_rate).toBe(1.81);
  });

  it('works out OEE = Availability × Performance × Quality', () => {
    // planned = 2 × 8 × 60 = 960 min; run = 960 − 100 = 860 min
    expect(m.planned_minutes).toBe(960);
    expect(m.run_minutes).toBe(860);
    // A = 860 ÷ 960 = 0.89583 → 89.58%
    expect(m.availability).toBe(89.58);
    // P = (662 × 75 s ÷ 60) ÷ 860 = 827.5 ÷ 860 = 0.96221 → 96.22%
    expect(m.performance).toBe(96.22);
    // Q = 650 ÷ 662 = 0.98187 → 98.19%
    expect(m.quality).toBe(98.19);
    // A × P × Q = (650 × 75 ÷ 60) ÷ 960 = 812.5 ÷ 960 = 0.84635 → 84.64%
    expect(m.oee).toBe(84.64);
  });
});

describe('aggregateMetrics: rules that are easy to get wrong', () => {
  it('combines rates from summed counts, never by averaging percentages', () => {
    // Entry 1: 50 of 100 (50%). Entry 2: 300 of 300 (100%).
    // Average of the two percentages would be 75%. Correct: 350 ÷ 400 = 87.5%.
    const m = aggregateMetrics([
      entry({ target_quantity: 100, good_actual_qty: 50 }),
      entry({ target_quantity: 300, good_actual_qty: 300 }),
    ]);
    expect(m.overall_production_efficiency).toBe(87.5);
  });

  it('does not let one machine above target hide another machine short of target', () => {
    // 400 of 384 (16 above) and 300 of 384 (84 short): shortfall stays 84, not 84 − 16 = 68
    const m = aggregateMetrics([entry({ good_actual_qty: 400 }), entry({ good_actual_qty: 300 })]);
    expect(m.total_shortfall).toBe(84);
    expect(m.total_above_target).toBe(16);
  });

  it('gives OEE 0 when the machine was down for all planned time', () => {
    // 600 min downtime counts as 480 (the planned time); run time = 0
    const m = aggregateMetrics([entry({ total_downtime_minutes: 600 })]);
    expect(m.planned_minutes).toBe(480);
    expect(m.run_minutes).toBe(0);
    expect(m.availability).toBe(0);
    expect(m.oee).toBe(0);
    // the real downtime is still reported in full
    expect(m.total_downtime_minutes).toBe(600);
  });

  it('gives OEE 0 when the machine ran but made nothing', () => {
    const m = aggregateMetrics([entry({})]);
    expect(m.availability).toBe(100);
    expect(m.performance).toBe(0);
    expect(m.quality).toBeNull();
    expect(m.oee).toBe(0);
  });

  it('caps performance at 100% when parts were made faster than the standard time', () => {
    // 450 × 75 ÷ 60 = 562.5 min of standard time in 480 min of run time → capped at 100%
    const m = aggregateMetrics([entry({ good_actual_qty: 450 })]);
    expect(m.performance).toBe(100);
    expect(m.oee).toBe(100);
    // 450 ÷ 384 = 1.17188 → efficiency still shows the real 117.19%
    expect(m.overall_production_efficiency).toBe(117.19);
  });

  it('uses the split-shift hours as the planned time', () => {
    // 3.5 h → 210 planned min, target 168; good 150, rejected 2, downtime 15
    const m = aggregateMetrics([
      entry({ allocated_hours: 3.5, target_quantity: 168, good_actual_qty: 150, rejected_qty: 2, total_downtime_minutes: 15 }),
    ]);
    expect(m.planned_minutes).toBe(210);
    expect(m.run_minutes).toBe(195);
    // A = 195 ÷ 210 = 0.92857 → 92.86%
    expect(m.availability).toBe(92.86);
    // P = (152 × 75 ÷ 60) ÷ 195 = 190 ÷ 195 = 0.97436 → 97.44%
    expect(m.performance).toBe(97.44);
    // OEE = (150 × 75 ÷ 60) ÷ 210 = 187.5 ÷ 210 = 0.89286 → 89.29%
    expect(m.oee).toBe(89.29);
  });

  it('has no OEE when hours or cycle time are missing', () => {
    const m = aggregateMetrics([
      { target_quantity: 384, good_actual_qty: 300, rejected_qty: 0, total_downtime_minutes: 0 },
    ]);
    expect(m.availability).toBeNull();
    expect(m.oee).toBeNull();
    expect(m.overall_production_efficiency).toBe(78.13);
  });

  it('returns zeros and blanks for no records', () => {
    const m = aggregateMetrics([]);
    expect(m.record_count).toBe(0);
    expect(m.total_target).toBe(0);
    expect(m.overall_production_efficiency).toBeNull();
    expect(m.overall_reject_rate).toBeNull();
    expect(m.oee).toBeNull();
  });
});

describe('aggregateMetrics: totals reconcile across groupings', () => {
  // 300 entries made with a fixed pseudo-random sequence, so the test is the same every run.
  let seed = 42;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const records = Array.from({ length: 300 }, () => {
    const cycle = [45, 60, 75, 90, 120][rand(5)];
    const hours = [8, 8, 8, 4, 3.5][rand(5)];
    const target = Math.floor((hours * 3600) / cycle);
    return {
      ...entry({
        target_quantity: target,
        good_actual_qty: rand(target + 20),
        rejected_qty: rand(10),
        total_downtime_minutes: rand(200),
        allocated_hours: hours,
        cycle_time_seconds: cycle,
      }),
      shift: rand(2) === 0 ? 'DAY' : 'NIGHT',
      machine: `CNC-${rand(8) + 1}`,
    };
  });
  const whole = aggregateMetrics(records);

  it('Day + Night add up to the whole plant', () => {
    const day = aggregateMetrics(records.filter((r) => r.shift === 'DAY'));
    const night = aggregateMetrics(records.filter((r) => r.shift === 'NIGHT'));
    expect(day.record_count + night.record_count).toBe(whole.record_count);
    expect(day.total_target + night.total_target).toBe(whole.total_target);
    expect(day.total_good_output + night.total_good_output).toBe(whole.total_good_output);
    expect(day.total_rejects + night.total_rejects).toBe(whole.total_rejects);
    expect(day.total_shortfall + night.total_shortfall).toBe(whole.total_shortfall);
    expect(day.planned_minutes + night.planned_minutes).toBeCloseTo(whole.planned_minutes, 2);
    expect(day.run_minutes + night.run_minutes).toBeCloseTo(whole.run_minutes, 2);
  });

  it('the machine rows add up to the whole plant', () => {
    const machines = [...new Set(records.map((r) => r.machine))].map((code) =>
      aggregateMetrics(records.filter((r) => r.machine === code))
    );
    const sum = (k: 'total_good_output' | 'total_target' | 'total_downtime_minutes') =>
      machines.reduce((s, m) => s + m[k], 0);
    expect(sum('total_good_output')).toBe(whole.total_good_output);
    expect(sum('total_target')).toBe(whole.total_target);
    expect(sum('total_downtime_minutes')).toBeCloseTo(whole.total_downtime_minutes, 2);
  });

  it('every percentage stays between 0 and 100 where it must', () => {
    for (const k of ['availability', 'performance', 'quality', 'oee', 'overall_reject_rate'] as const) {
      expect(whole[k]).not.toBeNull();
      expect(whole[k]!).toBeGreaterThanOrEqual(0);
      expect(whole[k]!).toBeLessThanOrEqual(100);
    }
    // OEE can never be higher than any one of its three factors
    expect(whole.oee!).toBeLessThanOrEqual(Math.min(whole.availability!, whole.performance!, whole.quality!));
  });
});

describe('MTTR and MTBF', () => {
  it('uses breakdowns only', () => {
    // run time 775 min, two breakdowns of 75 and 60 min
    const r = calculateReliability(775, [{ duration_minutes: 75 }, { duration_minutes: 60 }]);
    expect(r.breakdown_count).toBe(2);
    expect(r.breakdown_minutes).toBe(135);
    // MTTR = 135 ÷ 2 = 67.5 min
    expect(r.mttr_minutes).toBe(67.5);
    // MTBF = 775 ÷ 2 = 387.5 min
    expect(r.mtbf_minutes).toBe(387.5);
  });

  it('is blank when there were no breakdowns', () => {
    const r = calculateReliability(960, []);
    expect(r.breakdown_count).toBe(0);
    expect(r.mttr_minutes).toBeNull();
    expect(r.mtbf_minutes).toBeNull();
  });
});

describe('downtime Pareto', () => {
  it('sorts by minutes and adds share and running total', () => {
    const rows = buildPareto([
      { reason_code: 'NO_LOAD', reason_name: 'No Load', stoppage_count: 1, total_minutes: 30 },
      { reason_code: 'BREAKDOWN', reason_name: 'Machine Breakdown', stoppage_count: 2, total_minutes: 135 },
      { reason_code: 'TOOL_CHANGE', reason_name: 'Tool Change', stoppage_count: 1, total_minutes: 20 },
    ]);
    // total = 185 min
    expect(rows.map((r) => r.reason_code)).toEqual(['BREAKDOWN', 'NO_LOAD', 'TOOL_CHANGE']);
    // 135 ÷ 185 = 72.97% → 73.0; 30 ÷ 185 = 16.2; 20 ÷ 185 = 10.8
    expect(rows.map((r) => r.share_percent)).toEqual([73, 16.2, 10.8]);
    // 73.0, then 165 ÷ 185 = 89.2, then 100
    expect(rows.map((r) => r.cumulative_percent)).toEqual([73, 89.2, 100]);
  });

  it('handles no downtime', () => {
    expect(buildPareto([])).toEqual([]);
    const rows = buildPareto([{ reason_code: 'X', reason_name: 'X', stoppage_count: 0, total_minutes: 0 }]);
    expect(rows[0].share_percent).toBe(0);
  });
});
