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
}

export function aggregateMetrics(records: AggregatableRecord[]): AggregatedMetrics {
  let totalTarget = 0;
  let totalGood = 0;
  let totalRejects = 0;
  let totalShortfall = 0;
  let totalAboveTarget = 0;
  let totalDowntime = 0;

  for (const r of records) {
    totalTarget += r.target_quantity;
    totalGood += r.good_actual_qty;
    totalRejects += r.rejected_qty;
    totalShortfall += Math.max(r.target_quantity - r.good_actual_qty, 0);
    totalAboveTarget += Math.max(r.good_actual_qty - r.target_quantity, 0);
    totalDowntime += r.total_downtime_minutes;
  }

  const totalProduced = totalGood + totalRejects;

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
  };
}
