/**
 * Data-quality rules for a shift production entry.
 *
 * Two levels:
 *  - errors: numbers that cannot be true. The entry is refused and the
 *    operator is told what to fix.
 *  - flags:  numbers that can be true but are unusual. The entry is saved,
 *    and it appears on the supervisor's "Entries to Check" page.
 *
 * Pure functions (no database), so they are easy to test.
 */

export interface RecordCheckInput {
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  /** Hours the target was calculated for (8 by default, less for a split shift). */
  allocated_hours: number;
  /** Full shift length in hours (12). */
  shift_duration_hours: number;
}

export interface RecordCheckResult {
  errors: string[];
  flags: string[];
}

/** Output above target × this is physically impossible at the standard cycle time. */
export const MAX_OUTPUT_FACTOR = 1.3;
/** Efficiency above this is possible but worth a supervisor's look. */
export const HIGH_EFFICIENCY_LIMIT = 1.2;
/** Reject rate above this is possible but worth a supervisor's look. */
export const HIGH_REJECT_LIMIT = 0.2;

export const FLAG_LABELS: Record<string, string> = {
  HIGH_EFFICIENCY: 'Good output is more than 120% of target',
  HIGH_REJECTS: 'More than 20% of the parts were rejected',
  DOWNTIME_OVER_PRODUCTIVE: 'Downtime is longer than the productive hours',
  OUTPUT_DESPITE_FULL_DOWNTIME: 'Parts recorded although the machine was down all productive hours',
  NO_OUTPUT_NO_DOWNTIME: 'No parts and no stoppage recorded',
};

export function describeFlags(stored: string | null | undefined): Array<{ code: string; label: string }> {
  if (!stored) return [];
  return stored
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((code) => ({ code, label: FLAG_LABELS[code] ?? code }));
}

export function checkRecord(input: RecordCheckInput): RecordCheckResult {
  const errors: string[] = [];
  const flags: string[] = [];
  const produced = input.good_actual_qty + input.rejected_qty;
  const shiftMinutes = input.shift_duration_hours * 60;
  const productiveMinutes = input.allocated_hours * 60;

  if (input.target_quantity > 0) {
    const maxPossible = Math.ceil(input.target_quantity * MAX_OUTPUT_FACTOR);
    if (produced > maxPossible) {
      errors.push(
        `Good + rejected parts (${produced}) is more than this machine can make in ${input.allocated_hours} hours at the standard cycle time (at most ${maxPossible}). Please check the quantities.`
      );
    }
  }
  if (input.total_downtime_minutes > shiftMinutes) {
    errors.push(
      `Total downtime (${input.total_downtime_minutes} min) is longer than the whole shift (${shiftMinutes} min). Please check the stoppage durations.`
    );
  }
  if (errors.length > 0) {
    return { errors, flags };
  }

  if (input.target_quantity > 0 && input.good_actual_qty > input.target_quantity * HIGH_EFFICIENCY_LIMIT) {
    flags.push('HIGH_EFFICIENCY');
  }
  if (produced > 0 && input.rejected_qty / produced > HIGH_REJECT_LIMIT) {
    flags.push('HIGH_REJECTS');
  }
  if (input.total_downtime_minutes > productiveMinutes) {
    flags.push('DOWNTIME_OVER_PRODUCTIVE');
  }
  if (input.total_downtime_minutes >= productiveMinutes && produced > 0) {
    flags.push('OUTPUT_DESPITE_FULL_DOWNTIME');
  }
  if (produced === 0 && input.total_downtime_minutes === 0) {
    flags.push('NO_OUTPUT_NO_DOWNTIME');
  }
  return { errors, flags };
}
