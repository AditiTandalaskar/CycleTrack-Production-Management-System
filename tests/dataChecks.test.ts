/** Data checks on a shift entry: which numbers are refused and which are flagged. */
import { describe, expect, it } from 'vitest';
import { checkRecord, describeFlags, type RecordCheckInput } from '../server/dataChecks.ts';

// Usual shift: target 384 in 8 productive hours of a 12-hour shift.
function input(over: Partial<RecordCheckInput>): RecordCheckInput {
  return {
    target_quantity: 384,
    good_actual_qty: 350,
    rejected_qty: 4,
    total_downtime_minutes: 40,
    allocated_hours: 8,
    shift_duration_hours: 12,
    ...over,
  };
}

describe('refused entries', () => {
  it('allows output up to 130% of target and refuses one part more', () => {
    // 384 × 1.3 = 499.2 → at most 500 parts (rounded up)
    expect(checkRecord(input({ good_actual_qty: 496, rejected_qty: 4 })).errors).toEqual([]);
    const r = checkRecord(input({ good_actual_qty: 497, rejected_qty: 4 }));
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('at most 500');
  });

  it('allows downtime up to the whole 12-hour shift and refuses more', () => {
    expect(checkRecord(input({ total_downtime_minutes: 720, good_actual_qty: 0, rejected_qty: 0 })).errors).toEqual([]);
    expect(checkRecord(input({ total_downtime_minutes: 721 })).errors).toHaveLength(1);
  });

  it('does not flag a refused entry (it must be fixed first)', () => {
    const r = checkRecord(input({ good_actual_qty: 600, total_downtime_minutes: 800 }));
    expect(r.errors).toHaveLength(2);
    expect(r.flags).toEqual([]);
  });

  it('has no output limit when there is no target', () => {
    expect(checkRecord(input({ target_quantity: 0, good_actual_qty: 1000 })).errors).toEqual([]);
  });
});

describe('flagged entries', () => {
  it('a normal entry has no flags', () => {
    expect(checkRecord(input({}))).toEqual({ errors: [], flags: [] });
  });

  it('flags good output above 120% of target', () => {
    // 384 × 1.2 = 460.8 → 460 is fine, 461 is flagged
    expect(checkRecord(input({ good_actual_qty: 460, rejected_qty: 0 })).flags).toEqual([]);
    expect(checkRecord(input({ good_actual_qty: 461, rejected_qty: 0 })).flags).toEqual(['HIGH_EFFICIENCY']);
  });

  it('flags rejects above 20% of parts made', () => {
    // 20 of 100 = exactly 20% → not flagged; 21 of 101 = 20.8% → flagged
    expect(checkRecord(input({ good_actual_qty: 80, rejected_qty: 20 })).flags).toEqual([]);
    expect(checkRecord(input({ good_actual_qty: 80, rejected_qty: 21 })).flags).toEqual(['HIGH_REJECTS']);
  });

  it('flags downtime longer than the productive hours', () => {
    // productive time = 8 × 60 = 480 min
    expect(checkRecord(input({ total_downtime_minutes: 481, good_actual_qty: 0, rejected_qty: 0 })).flags).toEqual([
      'DOWNTIME_OVER_PRODUCTIVE',
    ]);
  });

  it('flags parts recorded while the machine was down all productive hours', () => {
    expect(checkRecord(input({ total_downtime_minutes: 480 })).flags).toEqual(['OUTPUT_DESPITE_FULL_DOWNTIME']);
    expect(checkRecord(input({ total_downtime_minutes: 500 })).flags).toEqual([
      'DOWNTIME_OVER_PRODUCTIVE',
      'OUTPUT_DESPITE_FULL_DOWNTIME',
    ]);
  });

  it('uses the split-shift hours as the productive time', () => {
    // 3.5 h = 210 min, target 168
    const r = checkRecord(input({ allocated_hours: 3.5, target_quantity: 168, good_actual_qty: 100, total_downtime_minutes: 220 }));
    expect(r.flags).toContain('DOWNTIME_OVER_PRODUCTIVE');
  });

  it('flags an entry with no parts and no stoppage', () => {
    expect(checkRecord(input({ good_actual_qty: 0, rejected_qty: 0, total_downtime_minutes: 0 })).flags).toEqual([
      'NO_OUTPUT_NO_DOWNTIME',
    ]);
  });
});

describe('flag labels', () => {
  it('turns stored codes into readable labels', () => {
    expect(describeFlags('HIGH_REJECTS, NEW_CODE')).toEqual([
      { code: 'HIGH_REJECTS', label: 'More than 20% of the parts were rejected' },
      { code: 'NEW_CODE', label: 'NEW_CODE' },
    ]);
    expect(describeFlags(null)).toEqual([]);
    expect(describeFlags('')).toEqual([]);
  });
});
