import math
from typing import Iterable, Optional


def calculate_target_quantity(cycle_time_seconds: int, allocated_hours: float) -> Optional[int]:
    if cycle_time_seconds <= 0 or allocated_hours <= 0:
        return None
    return math.floor((allocated_hours * 3600.0) / cycle_time_seconds)


def calculate_hourly_target_rate(
    target_quantity: Optional[int], allocated_hours: float
) -> Optional[float]:
    if target_quantity is None or allocated_hours <= 0:
        return None
    return round(target_quantity / allocated_hours, 2)


def calculate_total_produced(good_actual_qty: int, rejected_qty: int) -> int:
    return max(0, int(good_actual_qty)) + max(0, int(rejected_qty))


def calculate_production_efficiency(
    good_actual_qty: int, target_quantity: Optional[int]
) -> Optional[float]:
    if target_quantity is None or target_quantity <= 0:
        return None
    return round((good_actual_qty / target_quantity) * 100.0, 2)


def calculate_shortfall(good_actual_qty: int, target_quantity: Optional[int]) -> int:
    if target_quantity is None:
        return 0
    return max(target_quantity - good_actual_qty, 0)


def calculate_above_target(good_actual_qty: int, target_quantity: Optional[int]) -> int:
    if target_quantity is None:
        return 0
    return max(good_actual_qty - target_quantity, 0)


def calculate_reject_rate(good_actual_qty: int, rejected_qty: int) -> Optional[float]:
    total = good_actual_qty + rejected_qty
    if total <= 0:
        return None
    return round((rejected_qty / total) * 100.0, 2)


def convert_duration_to_minutes(value: float, unit: str) -> float:
    if value < 0:
        return 0.0
    minutes = value * 60.0 if unit == "hours" else value
    return round(minutes, 2)


def aggregate_metrics(rows: Iterable[dict]) -> dict:
    total_target = 0
    total_good = 0
    total_rejects = 0
    total_shortfall = 0
    total_above_target = 0
    total_downtime = 0.0
    count = 0

    for row in rows:
        count += 1
        tgt = int(row["target_quantity"])
        good = int(row["good_actual_qty"])
        rej = int(row["rejected_qty"])
        dt = float(row["total_downtime_minutes"])

        total_target += tgt
        total_good += good
        total_rejects += rej
        total_shortfall += max(tgt - good, 0)
        total_above_target += max(good - tgt, 0)
        total_downtime += dt

    total_produced = total_good + total_rejects
    efficiency = round((total_good / total_target) * 100.0, 2) if total_target > 0 else None
    reject_rate = round((total_rejects / total_produced) * 100.0, 2) if total_produced > 0 else None

    return {
        "record_count": count,
        "total_target": total_target,
        "total_good_output": total_good,
        "total_rejects": total_rejects,
        "total_produced": total_produced,
        "overall_production_efficiency": efficiency,
        "overall_reject_rate": reject_rate,
        "total_shortfall": total_shortfall,
        "total_above_target": total_above_target,
        "total_downtime_minutes": round(total_downtime, 2),
    }
