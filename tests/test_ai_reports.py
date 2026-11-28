import json

import pytest

from app.ai_reports import (
    DailyReport,
    ReportError,
    audit_numbers,
    build_daily_snapshot,
    build_monthly_snapshot,
    call_gemini,
    previous_month,
)


def rec(d, shift, machine, good, target, rej=0, downtime=0.0, stops=()):
    return {
        "production_date": d, "shift_code": shift, "machine_code": machine,
        "machine_type": "VMC" if machine.startswith("VMC") else "CNC",
        "job_code": "THF-01", "part_name": "Threaded Hub Flange", "operation_code": "OP-10",
        "operator_code": "EMP-101", "target_quantity": target, "good_actual_qty": good,
        "rejected_qty": rej, "total_downtime_minutes": downtime, "notes": "",
        "stoppages": [
            {"reason_code": c, "reason_name": c.title(), "duration_minutes": m} for c, m in stops
        ],
    }


RECORDS = [
    rec("2026-10-05", "DAY", "CNC-1", 140, 160, 2, 30, [("TOOL_CHANGE", 30)]),
    rec("2026-11-02", "DAY", "CNC-1", 150, 160, 3, 25, [("TOOL_CHANGE", 25)]),
    rec("2026-11-02", "NIGHT", "VMC-1", 100, 120, 5, 60, [("NO_LOAD", 45), ("TOOL_CHANGE", 15)]),
]


def test_daily_snapshot_only_uses_that_day():
    snap = build_daily_snapshot("2026-11-02", RECORDS)
    assert snap["summary"]["record_count"] == 2
    assert snap["summary"]["total_good_output"] == 250
    assert snap["summary"]["machines_active"] == 2
    # Downtime sorted biggest first
    assert snap["downtime_by_reason"][0] == {
        "reason_code": "NO_LOAD", "reason_name": "No_Load", "stoppage_count": 1, "total_minutes": 45.0,
    }


def test_signature_changes_when_data_changes():
    a = build_daily_snapshot("2026-11-02", RECORDS)
    b = build_daily_snapshot("2026-11-02", RECORDS[:2])
    assert a["source_signature"] == build_daily_snapshot("2026-11-02", RECORDS)["source_signature"]
    assert a["source_signature"] != b["source_signature"]


def test_monthly_snapshot_deltas():
    snap = build_monthly_snapshot("2026-11", "2026-10", RECORDS)
    assert snap["deltas"]["good_output_delta"] == 250 - 140
    assert snap["deltas"]["record_count_delta"] == 1
    tool = next(d for d in snap["downtime_comparison"] if d["reason_code"] == "TOOL_CHANGE")
    assert tool["current_minutes"] == 40 and tool["previous_minutes"] == 30


def test_previous_month_wraps_year():
    assert previous_month("2026-01") == "2025-12"
    assert previous_month("2026-11") == "2026-10"


def test_audit_accepts_real_numbers_and_flags_invented_ones():
    snap = build_daily_snapshot("2026-11-02", RECORDS)
    good = {"headline": "CNC-1 made 150 pcs on 2026-11-02", "lines": ["Total good output was 250 pcs."]}
    assert audit_numbers(good, snap) == []
    bad = {"headline": "Output rose to 1,275 pcs"}
    assert audit_numbers(bad, snap) == ["1,275"]


def test_audit_accepts_rounded_percentages():
    snap = build_daily_snapshot("2026-11-02", RECORDS)
    eff = snap["summary"]["overall_production_efficiency"]  # 89.29
    assert audit_numbers({"t": f"Efficiency was {round(eff)}%"}, snap) == []


class FakeResponse:
    def __init__(self, text):
        self.text = text


class FakeModels:
    def __init__(self, text):
        self._text = text
        self.calls = []

    def generate_content(self, model, contents, config):
        self.calls.append({"model": model, "contents": contents})
        return FakeResponse(self._text)


class FakeClient:
    def __init__(self, text):
        self.models = FakeModels(text)


def test_call_gemini_parses_schema_and_uses_env_model(monkeypatch):
    monkeypatch.setenv("GEMINI_MODEL", "test-model")
    payload = {"headline": "h", "summary_lines": ["a"], "priority_actions": ["b"]}
    client = FakeClient(json.dumps(payload))
    out = call_gemini("prompt", "system", DailyReport, client=client)
    assert out == payload
    assert client.models.calls[0]["model"] == "test-model"


def test_call_gemini_rejects_wrong_shape():
    with pytest.raises(ReportError):
        call_gemini("p", "s", DailyReport, client=FakeClient('{"headline": "only"}'))


def test_missing_key_gives_clear_error(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    with pytest.raises(ReportError, match="GEMINI_API_KEY"):
        call_gemini("p", "s", DailyReport)
