import pytest

from app.validation import (
    FLAG_DOWNTIME_EXCEEDS_PRODUCTIVE_TIME,
    FLAG_HIGH_EFFICIENCY,
    FLAG_HIGH_REJECT_RATE,
    check_shift_entry,
    max_plausible_output,
)

# A normal shift: 8 productive hours in a 12-hour window, target 160 pcs
BASE = dict(target_quantity=160, allocated_hours=8.0, shift_duration_hours=12.0)


def check(**kw):
    args = {**BASE, "good_actual_qty": 150, "rejected_qty": 3, "total_downtime_minutes": 30.0}
    args.update(kw)
    return check_shift_entry(**args)


def test_normal_entry_passes_without_flags():
    result = check()
    assert result.ok
    assert result.warnings == []
    assert result.flags_text() is None


def test_impossible_quantity_is_rejected():
    # The real bug found in review: 99,999 parts against a target of 160
    result = check(good_actual_qty=99_999, rejected_qty=0)
    assert not result.ok
    assert "re-check the count" in result.errors[0]


def test_limit_includes_rejected_parts():
    limit = max_plausible_output(160)  # 208
    assert check(good_actual_qty=limit - 10, rejected_qty=10).ok
    assert not check(good_actual_qty=limit - 10, rejected_qty=11).ok


def test_downtime_longer_than_shift_is_rejected():
    result = check(total_downtime_minutes=20 * 60)  # 20 h in a 12 h shift
    assert not result.ok
    assert "longer than the whole" in result.errors[0]


def test_downtime_equal_to_shift_is_allowed():
    assert check(good_actual_qty=0, rejected_qty=0, total_downtime_minutes=12 * 60).ok


def test_negative_values_are_rejected():
    assert not check(good_actual_qty=-1).ok
    assert not check(total_downtime_minutes=-5).ok


def test_high_efficiency_is_saved_but_flagged():
    result = check(good_actual_qty=200, rejected_qty=0)  # 125%
    assert result.ok
    assert FLAG_HIGH_EFFICIENCY in result.flags


def test_exactly_120_percent_is_not_flagged():
    result = check(good_actual_qty=192, rejected_qty=0)  # 120.0%
    assert result.ok
    assert FLAG_HIGH_EFFICIENCY not in result.flags


def test_high_reject_rate_is_flagged():
    result = check(good_actual_qty=70, rejected_qty=30)  # 30% rejects
    assert result.ok
    assert FLAG_HIGH_REJECT_RATE in result.flags


def test_downtime_longer_than_productive_time_is_flagged():
    result = check(good_actual_qty=20, rejected_qty=0, total_downtime_minutes=9 * 60)
    assert result.ok
    assert FLAG_DOWNTIME_EXCEEDS_PRODUCTIVE_TIME in result.flags


def test_multiple_flags_are_joined():
    result = check(good_actual_qty=150, rejected_qty=55, total_downtime_minutes=9 * 60)
    assert result.ok
    assert result.flags_text() == f"{FLAG_HIGH_REJECT_RATE},{FLAG_DOWNTIME_EXCEEDS_PRODUCTIVE_TIME}"


@pytest.mark.parametrize("target", [0, 1, 50, 480])
def test_zero_output_is_always_accepted(target):
    assert check(target_quantity=target, good_actual_qty=0, rejected_qty=0).ok
