"""Data-quality rules for shift production entries.

Pure functions with no database access, so they are easy to unit test.

Two kinds of result:
- errors   -> the entry is physically impossible and is rejected
- warnings -> the entry is possible but unusual; it is saved and flagged
              for supervisor review
"""
from dataclasses import dataclass, field
import math
from typing import Optional

# A machine can beat its standard cycle time a little (standards are often
# conservative), but not by much. Above this factor of the shift target, the
# count is treated as a typing mistake.
MAX_OUTPUT_FACTOR = 1.3

# Above this attainment the entry is saved but flagged for review.
REVIEW_EFFICIENCY_PCT = 120.0

# Above this reject rate the entry is saved but flagged for review.
REVIEW_REJECT_RATE_PCT = 20.0

FLAG_HIGH_EFFICIENCY = "HIGH_EFFICIENCY"
FLAG_HIGH_REJECT_RATE = "HIGH_REJECT_RATE"
FLAG_DOWNTIME_EXCEEDS_PRODUCTIVE_TIME = "DOWNTIME_EXCEEDS_PRODUCTIVE_TIME"
FLAG_OUTPUT_WITH_FULL_DOWNTIME = "OUTPUT_DESPITE_FULL_DOWNTIME"


@dataclass
class EntryCheck:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors

    def flags_text(self) -> Optional[str]:
        return ",".join(self.flags) if self.flags else None


def max_plausible_output(target_quantity: int) -> int:
    """Largest good + rejected count accepted for a shift with this target."""
    return math.ceil(target_quantity * MAX_OUTPUT_FACTOR)


def check_shift_entry(
    *,
    good_actual_qty: int,
    rejected_qty: int,
    target_quantity: int,
    allocated_hours: float,
    shift_duration_hours: float,
    total_downtime_minutes: float,
) -> EntryCheck:
    result = EntryCheck()

    if good_actual_qty < 0 or rejected_qty < 0:
        result.errors.append("Good and rejected quantities cannot be negative.")
        return result
    if total_downtime_minutes < 0:
        result.errors.append("Downtime cannot be negative.")
        return result

    total_produced = good_actual_qty + rejected_qty
    shift_minutes = shift_duration_hours * 60.0
    productive_minutes = allocated_hours * 60.0

    # --- Hard errors: physically impossible -------------------------------
    limit = max_plausible_output(target_quantity)
    if total_produced > limit:
        result.errors.append(
            f"Good + rejected = {total_produced} pcs, but the most this machine can make in "
            f"{allocated_hours:g} productive hours is about {limit} pcs "
            f"(target {target_quantity} × {MAX_OUTPUT_FACTOR}). Please re-check the count."
        )

    if total_downtime_minutes > shift_minutes:
        result.errors.append(
            f"Total downtime is {total_downtime_minutes:g} min, which is longer than the whole "
            f"{shift_duration_hours:g}-hour shift ({shift_minutes:g} min). Please re-check the stoppages."
        )

    if result.errors:
        return result

    # --- Warnings: possible, but a supervisor should look -----------------
    if target_quantity > 0:
        efficiency = good_actual_qty / target_quantity * 100.0
        if efficiency > REVIEW_EFFICIENCY_PCT:
            result.warnings.append(
                f"Efficiency is {efficiency:.0f}% (above {REVIEW_EFFICIENCY_PCT:.0f}%). "
                "The entry is saved and flagged for supervisor review."
            )
            result.flags.append(FLAG_HIGH_EFFICIENCY)

    if total_produced > 0:
        reject_rate = rejected_qty / total_produced * 100.0
        if reject_rate > REVIEW_REJECT_RATE_PCT:
            result.warnings.append(
                f"Reject rate is {reject_rate:.0f}% (above {REVIEW_REJECT_RATE_PCT:.0f}%). "
                "The entry is saved and flagged for supervisor review."
            )
            result.flags.append(FLAG_HIGH_REJECT_RATE)

    if total_downtime_minutes > productive_minutes:
        result.warnings.append(
            f"Downtime ({total_downtime_minutes:g} min) is longer than the {productive_minutes:g} "
            "productive minutes planned for this job. Flagged for supervisor review."
        )
        result.flags.append(FLAG_DOWNTIME_EXCEEDS_PRODUCTIVE_TIME)

    if total_downtime_minutes >= shift_minutes and total_produced > 0:
        result.warnings.append("Parts were reported although the machine was down the whole shift.")
        result.flags.append(FLAG_OUTPUT_WITH_FULL_DOWNTIME)

    return result
