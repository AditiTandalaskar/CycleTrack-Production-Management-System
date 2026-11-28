from app.calculations import (
    aggregate_metrics,
    calculate_production_efficiency,
    calculate_reject_rate,
    calculate_shortfall,
    calculate_target_quantity,
    convert_duration_to_minutes,
)


def test_target_uses_floor():
    # 8 h x 3600 / 180 s = 160 exactly; 8 h / 175 s = 164.57 -> 164
    assert calculate_target_quantity(180, 8.0) == 160
    assert calculate_target_quantity(175, 8.0) == 164


def test_target_rejects_bad_inputs():
    assert calculate_target_quantity(0, 8.0) is None
    assert calculate_target_quantity(60, 0) is None


def test_efficiency_and_reject_rate():
    assert calculate_production_efficiency(120, 160) == 75.0
    assert calculate_production_efficiency(10, 0) is None
    assert calculate_reject_rate(95, 5) == 5.0
    assert calculate_reject_rate(0, 0) is None


def test_shortfall_never_negative():
    assert calculate_shortfall(170, 160) == 0
    assert calculate_shortfall(150, 160) == 10


def test_hours_converted_to_minutes():
    assert convert_duration_to_minutes(1.5, "hours") == 90
    assert convert_duration_to_minutes(45, "minutes") == 45


def test_aggregate_uses_summed_counts_not_average_of_rows():
    rows = [
        {"target_quantity": 100, "good_actual_qty": 100, "rejected_qty": 0, "total_downtime_minutes": 0},
        {"target_quantity": 300, "good_actual_qty": 150, "rejected_qty": 50, "total_downtime_minutes": 60},
    ]
    agg = aggregate_metrics(rows)
    # Row average would be (100% + 50%) / 2 = 75%; correct summed value is 250/400 = 62.5%
    assert agg["overall_production_efficiency"] == 62.5
    # Reject rate: 50 / 300 = 16.67%
    assert agg["overall_reject_rate"] == 16.67
