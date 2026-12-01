export type DurationUnit = 'minutes' | 'hours';

export function calculateTargetQuantity(
  cycleTimeSeconds: number,
  allocatedHours: number
): number | null {
  if (
    !Number.isFinite(cycleTimeSeconds) ||
    !Number.isFinite(allocatedHours) ||
    cycleTimeSeconds <= 0 ||
    allocatedHours <= 0
  ) {
    return null;
  }
  return Math.floor((allocatedHours * 3600) / cycleTimeSeconds);
}

export function calculateHourlyTargetRate(
  targetQuantity: number | null,
  allocatedHours: number
): number | null {
  if (targetQuantity === null || !Number.isFinite(allocatedHours) || allocatedHours <= 0) {
    return null;
  }
  return Number((targetQuantity / allocatedHours).toFixed(2));
}

export function calculateTotalProduced(goodActualQty: number, rejectedQty: number): number {
  return Math.max(0, Math.trunc(goodActualQty)) + Math.max(0, Math.trunc(rejectedQty));
}

export function calculateProductionEfficiency(
  goodActualQty: number,
  targetQuantity: number | null
): number | null {
  if (targetQuantity === null || targetQuantity <= 0) {
    return null;
  }
  return Number(((goodActualQty / targetQuantity) * 100).toFixed(2));
}

export function calculateShortfall(
  goodActualQty: number,
  targetQuantity: number | null
): number {
  if (targetQuantity === null) {
    return 0;
  }
  return Math.max(targetQuantity - goodActualQty, 0);
}

export function calculateAboveTarget(
  goodActualQty: number,
  targetQuantity: number | null
): number {
  if (targetQuantity === null) {
    return 0;
  }
  return Math.max(goodActualQty - targetQuantity, 0);
}

export function calculateRejectRate(
  goodActualQty: number,
  rejectedQty: number
): number | null {
  const totalProduced = goodActualQty + rejectedQty;
  if (totalProduced <= 0) {
    return null;
  }
  return Number(((rejectedQty / totalProduced) * 100).toFixed(2));
}

export function convertDurationToMinutes(value: number, unit: DurationUnit): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  const minutes = unit === 'hours' ? value * 60 : value;
  return Number(minutes.toFixed(2));
}

export interface AggregatableRecord {
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  /** Planned productive hours for the entry (8, or less for a split shift). Needed for OEE. */
  allocated_hours?: number;
  /** Standard seconds per part. Needed for OEE. */
  cycle_time_seconds?: number;
}

export interface AggregatedMetrics {
  record_count: number;
  total_target: number;
  total_good_output: number;
  total_rejects: number;
  total_produced: number;
  overall_production_efficiency: number | null;
  overall_reject_rate: number | null;
  total_shortfall: number;
  total_above_target: number;
  total_downtime_minutes: number;
  /** Planned productive minutes (allocated hours × 60). */
  planned_minutes: number;
  /** Planned minutes minus downtime (downtime counted up to the planned minutes). */
  run_minutes: number;
  /** Run time ÷ planned time, %. */
  availability: number | null;
  /** Standard time for the parts made ÷ run time, %, capped at 100. */
  performance: number | null;
  /** Good parts ÷ all parts made, %. */
  quality: number | null;
  /** Availability × Performance × Quality, %. */
  oee: number | null;
}

const pct = (value: number) => Number((value * 100).toFixed(2));

export function aggregateMetrics(records: AggregatableRecord[]): AggregatedMetrics {
  let totalTarget = 0;
  let totalGood = 0;
  let totalRejects = 0;
  let totalShortfall = 0;
  let totalAboveTarget = 0;
  let totalDowntime = 0;
  let plannedMinutes = 0;
  let lostMinutes = 0;
  let standardMinutes = 0;

  for (const r of records) {
    totalTarget += r.target_quantity;
    totalGood += r.good_actual_qty;
    totalRejects += r.rejected_qty;
    totalShortfall += Math.max(r.target_quantity - r.good_actual_qty, 0);
    totalAboveTarget += Math.max(r.good_actual_qty - r.target_quantity, 0);
    totalDowntime += r.total_downtime_minutes;
    if (r.allocated_hours && r.cycle_time_seconds) {
      const planned = r.allocated_hours * 60;
      plannedMinutes += planned;
      lostMinutes += Math.min(r.total_downtime_minutes, planned);
      standardMinutes += ((r.good_actual_qty + r.rejected_qty) * r.cycle_time_seconds) / 60;
    }
  }

  const totalProduced = totalGood + totalRejects;
  const runMinutes = plannedMinutes - lostMinutes;
  const availability = plannedMinutes > 0 ? runMinutes / plannedMinutes : null;
  const performance = runMinutes > 0 ? Math.min(standardMinutes / runMinutes, 1) : null;
  const quality = totalProduced > 0 ? totalGood / totalProduced : null;
  let oee: number | null = null;
  if (availability !== null) {
    // Down for all its planned time, or running but making nothing: OEE is 0.
    if (availability === 0 || performance === 0) oee = 0;
    else if (performance !== null && quality !== null) oee = availability * performance * quality;
  }

  return {
    record_count: records.length,
    total_target: totalTarget,
    total_good_output: totalGood,
    total_rejects: totalRejects,
    total_produced: totalProduced,
    overall_production_efficiency:
      totalTarget > 0 ? Number(((totalGood / totalTarget) * 100).toFixed(2)) : null,
    overall_reject_rate:
      totalProduced > 0 ? Number(((totalRejects / totalProduced) * 100).toFixed(2)) : null,
    total_shortfall: totalShortfall,
    total_above_target: totalAboveTarget,
    total_downtime_minutes: Number(totalDowntime.toFixed(2)),
    planned_minutes: Number(plannedMinutes.toFixed(2)),
    run_minutes: Number(runMinutes.toFixed(2)),
    availability: availability === null ? null : pct(availability),
    performance: performance === null ? null : pct(performance),
    quality: quality === null ? null : pct(quality),
    oee: oee === null ? null : pct(oee),
  };
}

/** Stoppage reason that counts as a machine failure for MTTR and MTBF. */
export const BREAKDOWN_REASON_CODE = 'BREAKDOWN';

export interface ReliabilityMetrics {
  breakdown_count: number;
  breakdown_minutes: number;
  /** Mean time to repair: breakdown minutes ÷ breakdowns. */
  mttr_minutes: number | null;
  /** Mean time between failures: run minutes ÷ breakdowns. */
  mtbf_minutes: number | null;
}

export function calculateReliability(
  runMinutes: number,
  breakdowns: Array<{ duration_minutes: number }>
): ReliabilityMetrics {
  const count = breakdowns.length;
  const minutes = breakdowns.reduce((sum, b) => sum + b.duration_minutes, 0);
  return {
    breakdown_count: count,
    breakdown_minutes: Number(minutes.toFixed(2)),
    mttr_minutes: count > 0 ? Number((minutes / count).toFixed(1)) : null,
    mtbf_minutes: count > 0 ? Number((runMinutes / count).toFixed(1)) : null,
  };
}

export interface ParetoRow {
  reason_code: string;
  reason_name: string;
  stoppage_count: number;
  total_minutes: number;
  share_percent: number;
  cumulative_percent: number;
}

/** Sorts reasons by minutes (largest first) and adds each one's share and the running total. */
export function buildPareto(
  rows: Array<{ reason_code: string; reason_name: string; stoppage_count: number; total_minutes: number }>
): ParetoRow[] {
  const sorted = rows.slice().sort((a, b) => b.total_minutes - a.total_minutes);
  const total = sorted.reduce((sum, r) => sum + r.total_minutes, 0);
  let running = 0;
  return sorted.map((r) => {
    running += r.total_minutes;
    return {
      ...r,
      share_percent: total > 0 ? Number(((r.total_minutes / total) * 100).toFixed(1)) : 0,
      cumulative_percent: total > 0 ? Number(((running / total) * 100).toFixed(1)) : 0,
    };
  });
}
