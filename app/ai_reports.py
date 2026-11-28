"""AI-written daily and monthly production reports (Gemini).

Design rule: **the code computes every number; the AI only explains them.**

1. build_*_snapshot() turns production records into a JSON snapshot of
   already-computed metrics (pure functions, no database, easy to test).
2. The snapshot is sent to Gemini with strict "use only these numbers"
   instructions and a fixed response schema.
3. audit_numbers() checks every number in the AI text against the snapshot
   and lists any figure it cannot find, so a reader can spot hallucinations.
4. Reports are cached in the ai_reports table by a signature of the snapshot,
   so the same data never triggers a second (paid) API call.

The Gemini key and model come from .env (GEMINI_API_KEY, GEMINI_MODEL) and
never reach the browser.
"""
from __future__ import annotations

from collections import defaultdict
import hashlib
import json
import os
import re
from datetime import date
from typing import Any, Callable, Optional

from dotenv import load_dotenv
from pydantic import BaseModel, Field

from app.calculations import aggregate_metrics

load_dotenv()

DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite"


class ReportError(Exception):
    """A problem the user can fix or retry (missing key, no data, API busy)."""


# --------------------------------------------------------------------------
# Response schemas (sent to Gemini so it must answer in this exact shape)
# --------------------------------------------------------------------------
class DailyReport(BaseModel):
    headline: str = Field(description="Short one-line title for the production date.")
    summary_lines: list[str] = Field(
        description="3 or 4 information-dense sentences: output vs target, shift/machine "
        "highlights, top downtime reasons and rejects, immediate focus."
    )
    priority_actions: list[str] = Field(description="2 or 3 practical actions for the next shift.")


class DowntimeCause(BaseModel):
    reason_name: str
    impact_summary: str
    recommended_fix: str


class GrowthSuggestion(BaseModel):
    focus_area: str
    suggestion: str
    expected_impact: str
    owner_role: str


class MonthlyReport(BaseModel):
    executive_summary: str = Field(
        description="3 or 4 sentences comparing this month with the comparison month."
    )
    what_went_well: list[str] = Field(description="3 to 5 wins backed by exact numbers.")
    what_went_wrong: list[str] = Field(description="3 to 5 issues backed by exact numbers.")
    downtime_root_causes: list[DowntimeCause]
    growth_suggestions: list[GrowthSuggestion] = Field(description="3 to 5 suggestions.")


# --------------------------------------------------------------------------
# Snapshots (pure functions)
# --------------------------------------------------------------------------
def _metrics(rows: list[dict]) -> dict:
    return aggregate_metrics(rows)


def _downtime_by_reason(rows: list[dict]) -> list[dict]:
    agg: dict[str, dict] = {}
    for r in rows:
        for s in r.get("stoppages", []):
            item = agg.setdefault(
                s["reason_code"],
                {"reason_code": s["reason_code"], "reason_name": s["reason_name"], "stoppage_count": 0, "total_minutes": 0.0},
            )
            item["stoppage_count"] += 1
            item["total_minutes"] += float(s["duration_minutes"])
    out = sorted(agg.values(), key=lambda x: x["total_minutes"], reverse=True)
    for item in out:
        item["total_minutes"] = round(item["total_minutes"], 2)
    return out


def _group(rows: list[dict], key: Callable[[dict], Any]) -> dict[Any, list[dict]]:
    groups: dict[Any, list[dict]] = defaultdict(list)
    for r in rows:
        groups[key(r)].append(r)
    return groups


def _signature(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:16]


def build_daily_snapshot(date_str: str, records: list[dict]) -> dict:
    rows = [r for r in records if str(r["production_date"]) == date_str]
    summary = _metrics(rows)
    summary["machines_active"] = len({r["machine_code"] for r in rows})
    summary["operators_active"] = len({r["operator_code"] for r in rows})

    shifts = [
        {"shift_code": sh, **_metrics(g), "machines_active": len({r["machine_code"] for r in g})}
        for sh, g in sorted(_group(rows, lambda r: r["shift_code"]).items())
    ]
    machines = [
        {
            "machine_code": mc,
            "machine_type": g[0]["machine_type"],
            "jobs_run": ", ".join(sorted({r["job_code"] for r in g})),
            **_metrics(g),
        }
        for mc, g in sorted(_group(rows, lambda r: r["machine_code"]).items())
    ]
    jobs = [
        {"job_code": jc, "part_name": g[0]["part_name"], "operation_code": op, **_metrics(g)}
        for (jc, op), g in sorted(_group(rows, lambda r: (r["job_code"], r["operation_code"])).items())
    ]
    notes = [
        {"shift_code": r["shift_code"], "machine_code": r["machine_code"], "job_code": r["job_code"], "note": r["notes"]}
        for r in rows
        if (r.get("notes") or "").strip()
    ][:10]

    snapshot = {
        "date": date_str,
        "summary": summary,
        "shift_breakdown": shifts,
        "machine_breakdown": machines,
        "job_breakdown": jobs,
        "downtime_by_reason": _downtime_by_reason(rows),
        "notable_notes": notes,
    }
    snapshot["source_signature"] = _signature(snapshot)
    return snapshot


def _month_summary(month: str, rows: list[dict]) -> dict:
    summary = _metrics(rows)
    summary["active_days"] = len({str(r["production_date"]) for r in rows})
    summary["machines_active"] = len({r["machine_code"] for r in rows})
    summary["operators_active"] = len({r["operator_code"] for r in rows})
    return {
        "month": month,
        "summary": summary,
        "shift_breakdown": [
            {"shift_code": sh, **_metrics(g)} for sh, g in sorted(_group(rows, lambda r: r["shift_code"]).items())
        ],
        "downtime_by_reason": _downtime_by_reason(rows),
        "machine_performance": [
            {"machine_code": mc, "machine_type": g[0]["machine_type"], **_metrics(g)}
            for mc, g in sorted(_group(rows, lambda r: r["machine_code"]).items())
        ],
        "job_performance": [
            {"job_code": jc, "part_name": g[0]["part_name"], **_metrics(g)}
            for jc, g in sorted(_group(rows, lambda r: r["job_code"]).items())
        ],
    }


def _delta(a: Optional[float], b: Optional[float]) -> Optional[float]:
    if a is None or b is None:
        return None
    return round(a - b, 2)


def build_monthly_snapshot(month: str, compare_month: str, records: list[dict]) -> dict:
    cur_rows = [r for r in records if str(r["production_date"]).startswith(month)]
    prev_rows = [r for r in records if str(r["production_date"]).startswith(compare_month)]
    cur = _month_summary(month, cur_rows)
    prev = _month_summary(compare_month, prev_rows)
    cs, ps = cur["summary"], prev["summary"]

    deltas = {
        "good_output_delta": cs["total_good_output"] - ps["total_good_output"],
        "target_delta": cs["total_target"] - ps["total_target"],
        "rejects_delta": cs["total_rejects"] - ps["total_rejects"],
        "shortfall_delta": cs["total_shortfall"] - ps["total_shortfall"],
        "downtime_minutes_delta": round(cs["total_downtime_minutes"] - ps["total_downtime_minutes"], 2),
        "efficiency_pts_delta": _delta(cs["overall_production_efficiency"], ps["overall_production_efficiency"]),
        "reject_rate_pts_delta": _delta(cs["overall_reject_rate"], ps["overall_reject_rate"]),
        "record_count_delta": cs["record_count"] - ps["record_count"],
    }

    cur_dt = {d["reason_code"]: d for d in cur["downtime_by_reason"]}
    prev_dt = {d["reason_code"]: d for d in prev["downtime_by_reason"]}
    downtime_comparison = []
    for code in sorted(set(cur_dt) | set(prev_dt)):
        c, p = cur_dt.get(code), prev_dt.get(code)
        downtime_comparison.append(
            {
                "reason_code": code,
                "reason_name": (c or p)["reason_name"],
                "current_minutes": c["total_minutes"] if c else 0,
                "previous_minutes": p["total_minutes"] if p else 0,
                "delta_minutes": round((c["total_minutes"] if c else 0) - (p["total_minutes"] if p else 0), 2),
            }
        )

    cur_m = {m["machine_code"]: m for m in cur["machine_performance"]}
    prev_m = {m["machine_code"]: m for m in prev["machine_performance"]}
    machine_comparison = []
    for code in sorted(set(cur_m) | set(prev_m)):
        c, p = cur_m.get(code), prev_m.get(code)
        ce = c["overall_production_efficiency"] if c else None
        pe = p["overall_production_efficiency"] if p else None
        machine_comparison.append(
            {
                "machine_code": code,
                "current_good": c["total_good_output"] if c else 0,
                "current_efficiency": ce,
                "current_downtime_min": c["total_downtime_minutes"] if c else 0,
                "previous_good": p["total_good_output"] if p else 0,
                "previous_efficiency": pe,
                "previous_downtime_min": p["total_downtime_minutes"] if p else 0,
                "efficiency_delta_pts": _delta(ce, pe),
            }
        )

    snapshot = {
        "month": month,
        "compare_month": compare_month,
        "current": cur,
        "previous": prev,
        "deltas": deltas,
        "downtime_comparison": downtime_comparison,
        "machine_comparison": machine_comparison,
    }
    snapshot["source_signature"] = _signature(snapshot)
    return snapshot


def previous_month(month: str) -> str:
    y, m = (int(x) for x in month.split("-"))
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


# --------------------------------------------------------------------------
# Prompts
# --------------------------------------------------------------------------
DAILY_SYSTEM = (
    "You are an industrial manufacturing operations analyst for a CNC/VMC machining plant. "
    "Write crisp, factual shop-floor shift summaries in plain English, strictly grounded in "
    "the provided JSON numbers."
)
MONTHLY_SYSTEM = (
    "You are a manufacturing operations and continuous-improvement advisor for an automotive "
    "CNC/VMC precision machining plant. Give concrete, data-backed analysis and practical "
    "improvement suggestions."
)


def daily_prompt(snapshot: dict) -> str:
    return "\n".join(
        [
            f"Prepare a concise daily production report for {snapshot['date']} "
            "(8 CNC + 2 VMC machines, Day and Night 12-hour shifts, 8 productive target hours).",
            "Strict rules:",
            "- Use ONLY the exact numbers in the JSON below. Never invent, estimate or round to new figures.",
            "- 'Production efficiency' means good output / target. Do not call it OEE.",
            "- Downtime is reported as entered; do not claim an exact number of parts lost to a cause.",
            "",
            "Verified daily production data JSON:",
            json.dumps(snapshot, indent=2, default=str),
        ]
    )


def monthly_prompt(snapshot: dict) -> str:
    has_prev = snapshot["previous"]["summary"]["record_count"] > 0
    comparison = (
        f"Both months have records; compare {snapshot['month']} with {snapshot['compare_month']} "
        "using the exact deltas provided."
        if has_prev
        else f"{snapshot['compare_month']} has 0 records. Say clearly there is no baseline yet and "
        f"evaluate {snapshot['month']} on its own, without inventing prior-month numbers."
    )
    return "\n".join(
        [
            f"Analyse monthly CNC/VMC performance: {snapshot['month']} vs {snapshot['compare_month']}.",
            comparison,
            "Strict rules:",
            "- Reference ONLY machine codes, job codes, downtime reasons and numbers from the JSON below.",
            "- 'Production efficiency' means good output / target. Do not call it OEE.",
            "- Downtime is reported as entered; do not claim an exact number of parts lost to a cause.",
            "",
            "Verified monthly comparison JSON:",
            json.dumps(snapshot, indent=2, default=str),
        ]
    )


# --------------------------------------------------------------------------
# Hallucination check
# --------------------------------------------------------------------------
_NUM_RE = re.compile(r"(?<![A-Za-z\-])-?\d[\d,]*(?:\.\d+)?")


def _numbers_in(value: Any) -> set[float]:
    found: set[float] = set()
    if isinstance(value, bool):
        return found
    if isinstance(value, (int, float)):
        found.add(round(float(value), 2))
        found.add(round(abs(float(value)), 2))
    elif isinstance(value, str):
        for m in _NUM_RE.findall(value):
            try:
                n = float(m.replace(",", ""))
            except ValueError:
                continue
            found.add(round(n, 2))
            found.add(round(abs(n), 2))
    elif isinstance(value, dict):
        for v in value.values():
            found |= _numbers_in(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            found |= _numbers_in(v)
    return found


def audit_numbers(report: dict, snapshot: dict) -> list[str]:
    """Return numbers in the AI text that cannot be found in the snapshot.

    Codes like CNC-1, OP-10 or 2026-11 are ignored, and so are small counting
    words (0-10) and one-decimal roundings of a real snapshot value.
    """
    allowed = _numbers_in(snapshot)
    allowed |= {round(a, 1) for a in allowed} | {float(round(a)) for a in allowed}
    unknown: list[str] = []
    for text in _strings(report):
        cleaned = re.sub(r"\b[A-Z]{2,}-\d+\b|\b\d{4}-\d{2}(-\d{2})?\b", " ", text)
        for m in _NUM_RE.findall(cleaned):
            n = round(abs(float(m.replace(",", ""))), 2)
            if n <= 10 or n in allowed:
                continue
            if m not in unknown:
                unknown.append(m)
    return unknown


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


# --------------------------------------------------------------------------
# Gemini call
# --------------------------------------------------------------------------
def gemini_model_name() -> str:
    return os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL


def _gemini_client():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key.startswith("CHANGE_ME"):
        raise ReportError("GEMINI_API_KEY is not set. Add it to .env to generate AI reports.")
    from google import genai

    return genai.Client(api_key=api_key)


def call_gemini(prompt: str, system: str, schema: type[BaseModel], client=None) -> dict:
    """Ask Gemini for a JSON answer matching `schema`. Retries once on a busy/limit error."""
    from google.genai import errors, types

    client = client or _gemini_client()
    config = types.GenerateContentConfig(
        system_instruction=system,
        response_mime_type="application/json",
        response_schema=schema,
        temperature=0.2,
    )
    last_err: Exception | None = None
    for _attempt in range(2):
        try:
            resp = client.models.generate_content(model=gemini_model_name(), contents=prompt, config=config)
            text = (resp.text or "").strip()
            if not text:
                raise ReportError("Gemini returned an empty response. Please try again.")
            return schema.model_validate_json(text).model_dump()
        except errors.APIError as err:
            last_err = err
            if getattr(err, "code", None) in (429, 500, 503):
                continue
            if getattr(err, "code", None) in (401, 403):
                raise ReportError("Gemini rejected the API key. Check GEMINI_API_KEY in .env.") from err
            if getattr(err, "code", None) == 404:
                raise ReportError(f"Gemini model '{gemini_model_name()}' was not found. Check GEMINI_MODEL in .env.") from err
            raise ReportError(f"Gemini request failed: {err}") from err
        except ValueError as err:  # schema validation failed
            raise ReportError("Gemini returned an answer in the wrong format. Please try again.") from err
    raise ReportError("Gemini is busy or the quota was reached. Please wait a minute and try again.") from last_err


# --------------------------------------------------------------------------
# Cache + orchestration (database)
# --------------------------------------------------------------------------
def _load_cached(report_type: str, period: str, compare: str, signature: str) -> Optional[dict]:
    from app.db import db_connection

    with db_connection() as conn:
        cur = conn.cursor(dictionary=True)
        cur.execute(
            """SELECT * FROM ai_reports WHERE report_type=%s AND period_key=%s
               AND compare_period_key=%s AND source_signature=%s""",
            (report_type, period, compare, signature),
        )
        row = cur.fetchone()
        cur.close()
    if not row:
        return None
    row["report"] = json.loads(row["report_json"])
    return row


def _save(report_type: str, period: str, compare: str, snapshot: dict, report: dict, user_id: int) -> None:
    from app.db import db_connection

    with db_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO ai_reports (report_type, period_key, compare_period_key, source_signature,
                                    snapshot_json, report_json, model_name, generated_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE source_signature=VALUES(source_signature),
              snapshot_json=VALUES(snapshot_json), report_json=VALUES(report_json),
              model_name=VALUES(model_name), generated_by=VALUES(generated_by), generated_at=NOW()
            """,
            (
                report_type, period, compare, snapshot["source_signature"],
                json.dumps(snapshot, default=str), json.dumps(report), gemini_model_name(), user_id,
            ),
        )
        cur.execute(
            """INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
               VALUES ('ai_report', 0, %s, %s, NULL, %s, 'AI report generated from computed snapshot.')""",
            (f"{report_type}_AI_REPORT_GENERATED", user_id,
             json.dumps({"period": period, "compare": compare, "model": gemini_model_name()})),
        )
        conn.commit()
        cur.close()


def generate_daily_report(user: dict, date_str: str, records: list[dict], force: bool = False) -> dict:
    date.fromisoformat(date_str)
    snapshot = build_daily_snapshot(date_str, records)
    if snapshot["summary"]["record_count"] == 0:
        raise ReportError(f"No production records exist for {date_str}.")
    cached = None if force else _load_cached("DAILY", date_str, "", snapshot["source_signature"])
    if cached:
        report, cached_flag = cached["report"], True
    else:
        report = call_gemini(daily_prompt(snapshot), DAILY_SYSTEM, DailyReport)
        _save("DAILY", date_str, "", snapshot, report, user["id"])
        cached_flag = False
    return {"snapshot": snapshot, "report": report, "cached": cached_flag,
            "unverified_numbers": audit_numbers(report, snapshot)}


def generate_monthly_report(user: dict, month: str, records: list[dict], force: bool = False) -> dict:
    compare = previous_month(month)
    snapshot = build_monthly_snapshot(month, compare, records)
    if snapshot["current"]["summary"]["record_count"] == 0:
        raise ReportError(f"No production records exist for {month}.")
    cached = None if force else _load_cached("MONTHLY", month, compare, snapshot["source_signature"])
    if cached:
        report, cached_flag = cached["report"], True
    else:
        report = call_gemini(monthly_prompt(snapshot), MONTHLY_SYSTEM, MonthlyReport)
        _save("MONTHLY", month, compare, snapshot, report, user["id"])
        cached_flag = False
    return {"snapshot": snapshot, "report": report, "cached": cached_flag,
            "unverified_numbers": audit_numbers(report, snapshot)}
