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

export function formatMinutesAsHoursAndMins(totalMinutes: number): string {
  const rounded = Math.round(totalMinutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours} hr`;
  return `${hours} hr ${mins} min`;
}
