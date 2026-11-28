from datetime import date
import json
from typing import Any, Optional
import mysql.connector
from app.calculations import (
    calculate_above_target,
    calculate_hourly_target_rate,
    calculate_production_efficiency,
    calculate_reject_rate,
    calculate_shortfall,
    calculate_target_quantity,
    calculate_total_produced,
    convert_duration_to_minutes,
)
from app.branding import APP_FULL_NAME
from app.db import db_connection
from app.validation import check_shift_entry


def get_system_settings() -> dict:
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT * FROM system_settings WHERE id = 1")
        row = cursor.fetchone()
        cursor.close()
        return row or {
            "id": 1,
            "company_name": APP_FULL_NAME,
            "productive_hours_per_shift": 8.0,
            "shift_duration_hours": 12.0,
            "retention_months": 18,
        }


def get_master_data(active_only: bool = True) -> dict:
    where = "WHERE is_active = 1" if active_only else ""
    std_where = "WHERE jos.is_active = 1 AND j.is_active = 1 AND op.is_active = 1" if active_only else ""
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(f"SELECT * FROM machines {where} ORDER BY machine_type ASC, machine_code ASC")
        machines = cursor.fetchall()
        cursor.execute(f"SELECT * FROM jobs {where} ORDER BY job_code ASC")
        jobs = cursor.fetchall()
        cursor.execute(f"SELECT * FROM operations {where} ORDER BY sort_order ASC, operation_code ASC")
        operations = cursor.fetchall()
        cursor.execute(
            f"""
            SELECT jos.*, j.job_code, j.part_name, op.operation_code, op.operation_name,
                   op.machine_type AS operation_machine_type
            FROM job_operation_standards jos
            JOIN jobs j ON j.id = jos.job_id
            JOIN operations op ON op.id = jos.operation_id
            {std_where}
            ORDER BY j.job_code ASC, op.sort_order ASC, op.operation_code ASC
            """
        )
        job_operation_standards = cursor.fetchall()
        cursor.execute(f"SELECT * FROM downtime_reasons {where} ORDER BY id ASC")
        reasons = cursor.fetchall()
        cursor.close()
    return {
        "machines": machines,
        "jobs": jobs,
        "operations": operations,
        "job_operation_standards": job_operation_standards,
        "downtime_reasons": reasons,
        "settings": get_system_settings(),
    }


def upsert_job_operation_standard(
    user: dict, job_id: int, operation_id: int, cycle_time_seconds: int
) -> tuple[bool, str]:
    if user["role"] != "owner":
        return False, "Only the plant owner can configure standard cycle times."
    if cycle_time_seconds <= 0:
        return False, "Cycle time must be greater than zero seconds per part."
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(
                """
                INSERT INTO job_operation_standards (job_id, operation_id, cycle_time_seconds, is_active)
                VALUES (%s, %s, %s, 1)
                ON DUPLICATE KEY UPDATE cycle_time_seconds = VALUES(cycle_time_seconds), is_active = 1
                """,
                (job_id, operation_id, cycle_time_seconds),
            )
            cursor.execute(
                "SELECT id FROM job_operation_standards WHERE job_id = %s AND operation_id = %s",
                (job_id, operation_id),
            )
            std_row = cursor.fetchone()
            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('job_operation_standard', %s, 'JOB_OPERATION_STANDARD_SAVED', %s, NULL, %s,
                        'Configured standard cycle time for Job + Operation.')
                """,
                (
                    std_row["id"],
                    user["id"],
                    json.dumps(
                        {
                            "job_id": job_id,
                            "operation_id": operation_id,
                            "cycle_time_seconds": cycle_time_seconds,
                        }
                    ),
                ),
            )
            conn.commit()
            return True, "Standard cycle time saved for Job + Operation."
        finally:
            cursor.close()


def get_slot_allocations(production_date: str, shift_code: str, machine_id: int) -> list[dict]:
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT sa.*, j.job_code, j.part_name, op.operation_code, op.operation_name
            FROM shift_allocations sa
            JOIN jobs j ON j.id = sa.job_id
            JOIN operations op ON op.id = sa.operation_id
            WHERE sa.production_date = %s AND sa.shift_code = %s AND sa.machine_id = %s
            ORDER BY sa.id ASC
            """,
            (production_date, shift_code, machine_id),
        )
        rows = cursor.fetchall()
        cursor.close()
    return rows


def list_all_allocations() -> list[dict]:
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT sa.*, m.machine_code, m.machine_type, j.job_code, j.part_name,
                   op.operation_code, op.operation_name, u.full_name AS allocated_by_name
            FROM shift_allocations sa
            JOIN machines m ON m.id = sa.machine_id
            JOIN jobs j ON j.id = sa.job_id
            JOIN operations op ON op.id = sa.operation_id
            JOIN users u ON u.id = sa.allocated_by
            ORDER BY sa.production_date DESC, sa.shift_code ASC, m.machine_code ASC
            """
        )
        rows = cursor.fetchall()
        cursor.close()
    return rows


def create_shift_allocation(
    user: dict,
    production_date: str,
    shift_code: str,
    machine_id: int,
    job_id: int,
    operation_id: int,
    allocated_hours: float,
    note: str,
) -> tuple[bool, str]:
    if user["role"] not in ("supervisor", "owner"):
        return False, "Access denied. Only supervisors or the owner can allocate shift hours."

    settings = get_system_settings()
    max_hours = float(settings["productive_hours_per_shift"])
    if allocated_hours <= 0 or allocated_hours > max_hours:
        return False, f"Allocated hours must be greater than 0 and at most {max_hours} productive hours."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute("SELECT id, machine_type, is_active FROM machines WHERE id = %s", (machine_id,))
            m_row = cursor.fetchone()
            cursor.execute("SELECT id, operation_code, machine_type, is_active FROM operations WHERE id = %s", (operation_id,))
            o_row = cursor.fetchone()
            if not m_row or not m_row["is_active"] or not o_row or not o_row["is_active"]:
                return False, "Selected machine or operation is inactive."
            if o_row["machine_type"] != "ANY" and m_row["machine_type"] != o_row["machine_type"]:
                return (
                    False,
                    f"{o_row['operation_code']} is a {o_row['machine_type']} operation and cannot be allocated to a {m_row['machine_type']} machine.",
                )

            cursor.execute(
                """
                SELECT COALESCE(SUM(allocated_hours), 0) AS used_hours
                FROM shift_allocations
                WHERE production_date = %s AND shift_code = %s AND machine_id = %s
                """,
                (production_date, shift_code, machine_id),
            )
            used = float(cursor.fetchone()["used_hours"])
            if used + allocated_hours > max_hours + 0.001:
                return (
                    False,
                    f"Total allocated hours ({used + allocated_hours}) exceeds configured {max_hours} productive hours.",
                )

            cursor.execute(
                """
                INSERT INTO shift_allocations (
                  production_date, shift_code, machine_id, job_id, operation_id,
                  allocated_hours, allocated_by, note
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    production_date,
                    shift_code,
                    machine_id,
                    job_id,
                    operation_id,
                    allocated_hours,
                    user["id"],
                    note.strip(),
                ),
            )
            alloc_id = cursor.lastrowid
            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('shift_allocation', %s, 'ALLOCATION_CREATED', %s, NULL, %s, %s)
                """,
                (
                    alloc_id,
                    user["id"],
                    json.dumps(
                        {
                            "production_date": production_date,
                            "shift_code": shift_code,
                            "machine_id": machine_id,
                            "job_id": job_id,
                            "operation_id": operation_id,
                            "allocated_hours": allocated_hours,
                        }
                    ),
                    note.strip() or "Supervisor split-shift target allocation.",
                ),
            )
            conn.commit()
            return True, "Split-shift allocation saved."
        except mysql.connector.IntegrityError:
            conn.rollback()
            return False, "An allocation already exists for this machine, shift, job, and operation."
        finally:
            cursor.close()


def fetch_production_records(
    user: dict,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    shift_code: Optional[str] = None,
    machine_id: Optional[int] = None,
    job_id: Optional[int] = None,
    search_text: str = "",
) -> list[dict]:
    conditions = ["1=1"]
    params: list[Any] = []

    # Server-side enforcement: operators see ONLY their own records
    if user["role"] == "operator":
        conditions.append("pr.operator_id = %s")
        params.append(user["id"])

    if date_from:
        conditions.append("pr.production_date >= %s")
        params.append(date_from)
    if date_to:
        conditions.append("pr.production_date <= %s")
        params.append(date_to)
    if shift_code in ("DAY", "NIGHT"):
        conditions.append("pr.shift_code = %s")
        params.append(shift_code)
    if machine_id:
        conditions.append("pr.machine_id = %s")
        params.append(machine_id)
    if job_id:
        conditions.append("pr.job_id = %s")
        params.append(job_id)
    if search_text.strip():
        like = f"%{search_text.strip()}%"
        conditions.append(
            "(m.machine_code LIKE %s OR j.job_code LIKE %s OR j.part_name LIKE %s "
            "OR op.operation_code LIKE %s OR u.full_name LIKE %s OR COALESCE(pr.notes, '') LIKE %s)"
        )
        params.extend([like, like, like, like, like, like])

    where_sql = " AND ".join(conditions)
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            f"""
            SELECT pr.*,
                   m.machine_code, m.machine_name, m.machine_type,
                   j.job_code, j.part_name, j.vehicle_segment,
                   op.operation_code, op.operation_name,
                   u.username AS operator_username, u.employee_code AS operator_code,
                   u.full_name AS operator_name
            FROM production_records pr
            JOIN machines m ON m.id = pr.machine_id
            JOIN jobs j ON j.id = pr.job_id
            JOIN operations op ON op.id = pr.operation_id
            JOIN users u ON u.id = pr.operator_id
            WHERE {where_sql}
            ORDER BY pr.production_date DESC, pr.shift_code ASC, pr.id DESC
            """,
            tuple(params),
        )
        rows = cursor.fetchall()

        for r in rows:
            r["production_date"] = str(r["production_date"])
            r["allocated_hours"] = float(r["allocated_hours"])
            r["total_downtime_minutes"] = float(r["total_downtime_minutes"])
            r["total_produced"] = calculate_total_produced(r["good_actual_qty"], r["rejected_qty"])
            r["production_efficiency"] = calculate_production_efficiency(
                r["good_actual_qty"], r["target_quantity"]
            )
            r["shortfall"] = calculate_shortfall(r["good_actual_qty"], r["target_quantity"])
            r["above_target"] = calculate_above_target(r["good_actual_qty"], r["target_quantity"])
            r["reject_rate"] = calculate_reject_rate(r["good_actual_qty"], r["rejected_qty"])
            r["hourly_target_rate"] = calculate_hourly_target_rate(
                r["target_quantity"], r["allocated_hours"]
            )

            cursor.execute(
                """
                SELECT de.*, dr.reason_code, dr.reason_name, dr.requires_note
                FROM downtime_events de
                JOIN downtime_reasons dr ON dr.id = de.reason_id
                WHERE de.record_id = %s
                ORDER BY de.id ASC
                """,
                (r["id"],),
            )
            r["stoppages"] = cursor.fetchall()

            cursor.execute(
                """
                SELECT cr.*, rev.full_name AS reviewed_by_name
                FROM correction_requests cr
                LEFT JOIN users rev ON rev.id = cr.reviewed_by
                WHERE cr.record_id = %s
                LIMIT 1
                """,
                (r["id"],),
            )
            r["correction_request"] = cursor.fetchone()

        cursor.close()
    return rows


def create_production_record(
    user: dict,
    production_date: str,
    shift_code: str,
    machine_id: int,
    job_id: int,
    operation_id: int,
    cycle_time_seconds: int,
    good_actual_qty: int,
    rejected_qty: int,
    stoppages: list[dict],
    notes: str,
) -> tuple[bool, str]:
    if user["role"] != "operator":
        return False, "Only operator accounts can submit shift production records."

    try:
        parsed_date = date.fromisoformat(production_date)
    except ValueError:
        return False, "Please select a valid production date (YYYY-MM-DD)."
    if parsed_date > date.today():
        return (
            False,
            f"Production date cannot be in the future ({production_date}). Latest allowed date is {date.today().isoformat()}.",
        )

    if shift_code not in ("DAY", "NIGHT"):
        return False, "Please select Day or Night shift."
    if good_actual_qty < 0 or rejected_qty < 0:
        return False, "Good and rejected quantities cannot be negative."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT id, is_active FROM jobs WHERE id = %s", (job_id,))
        j_row = cursor.fetchone()
        if not j_row or not j_row["is_active"]:
            cursor.close()
            return False, "Selected job/part is inactive or invalid."
        cursor.execute("SELECT id, machine_type, is_active FROM machines WHERE id = %s", (machine_id,))
        m_row = cursor.fetchone()
        cursor.execute("SELECT id, operation_code, machine_type, is_active FROM operations WHERE id = %s", (operation_id,))
        o_row = cursor.fetchone()
        if not m_row or not m_row["is_active"] or not o_row or not o_row["is_active"]:
            cursor.close()
            return False, "Selected machine or operation is inactive or invalid."
        if o_row["machine_type"] != "ANY" and m_row["machine_type"] != o_row["machine_type"]:
            cursor.close()
            return (
                False,
                f"{o_row['operation_code']} is a {o_row['machine_type']} operation and cannot be logged on a {m_row['machine_type']} machine.",
            )

        cursor.execute(
            """
            SELECT cycle_time_seconds FROM job_operation_standards
            WHERE job_id = %s AND operation_id = %s AND is_active = 1
            """,
            (job_id, operation_id),
        )
        std_row = cursor.fetchone()
        cursor.close()

    effective_cycle_time = int(std_row["cycle_time_seconds"]) if std_row else cycle_time_seconds
    if effective_cycle_time <= 0:
        return False, "Cycle time must be greater than zero seconds per part."

    settings = get_system_settings()
    allocations = get_slot_allocations(production_date, shift_code, machine_id)
    if allocations:
        matched = next(
            (a for a in allocations if a["job_id"] == job_id and a["operation_id"] == operation_id),
            None,
        )
        if not matched:
            return (
                False,
                "This machine has supervisor split-shift allocations. Select an allocated job and operation.",
            )
        allocated_hours = float(matched["allocated_hours"])
    else:
        allocated_hours = float(settings["productive_hours_per_shift"])

    target_qty = calculate_target_quantity(effective_cycle_time, allocated_hours)
    if target_qty is None:
        return False, "Unable to calculate target quantity."

    normalized_stoppages = []
    total_downtime = 0.0
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            for idx, s in enumerate(stoppages, start=1):
                cursor.execute(
                    "SELECT id, reason_name, requires_note, is_active FROM downtime_reasons WHERE id = %s",
                    (s["reason_id"],),
                )
                reason_row = cursor.fetchone()
                if not reason_row or not reason_row["is_active"]:
                    return False, f"Stoppage #{idx}: Invalid downtime reason."
                val = float(s["entered_value"])
                if val <= 0:
                    return False, f"Stoppage #{idx}: Duration must be greater than zero."
                note = str(s.get("note", "")).strip()
                if reason_row["requires_note"] == 1 and len(note) < 3:
                    return False, f"Stoppage #{idx} ({reason_row['reason_name']}): Note is required."
                mins = convert_duration_to_minutes(val, s["entered_unit"])
                total_downtime += mins
                normalized_stoppages.append(
                    {
                        "reason_id": s["reason_id"],
                        "duration_minutes": mins,
                        "entered_value": val,
                        "entered_unit": s["entered_unit"],
                        "note": note,
                    }
                )

            check = check_shift_entry(
                good_actual_qty=good_actual_qty,
                rejected_qty=rejected_qty,
                target_quantity=target_qty,
                allocated_hours=allocated_hours,
                shift_duration_hours=float(settings["shift_duration_hours"]),
                total_downtime_minutes=total_downtime,
            )
            if not check.ok:
                return False, " ".join(check.errors)

            cursor.execute(
                """
                INSERT INTO production_records (
                  production_date, shift_code, machine_id, job_id, operation_id, operator_id,
                  allocated_hours, cycle_time_seconds, target_quantity, good_actual_qty, rejected_qty,
                  total_downtime_minutes, notes, review_flags, is_demo
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 0)
                """,
                (
                    production_date,
                    shift_code,
                    machine_id,
                    job_id,
                    operation_id,
                    user["id"],
                    allocated_hours,
                    effective_cycle_time,
                    target_qty,
                    good_actual_qty,
                    rejected_qty,
                    round(total_downtime, 2),
                    notes.strip(),
                    check.flags_text(),
                ),
            )
            record_id = cursor.lastrowid
            for stp in normalized_stoppages:
                cursor.execute(
                    """
                    INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    """,
                    (
                        record_id,
                        stp["reason_id"],
                        stp["duration_minutes"],
                        stp["entered_value"],
                        stp["entered_unit"],
                        stp["note"],
                    ),
                )

            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('production_record', %s, 'RECORD_SUBMITTED', %s, NULL, %s, 'Operator submitted shift production record.')
                """,
                (
                    record_id,
                    user["id"],
                    json.dumps(
                        {
                            "production_date": production_date,
                            "shift_code": shift_code,
                            "target_quantity": target_qty,
                            "good_actual_qty": good_actual_qty,
                            "rejected_qty": rejected_qty,
                            "total_downtime_minutes": round(total_downtime, 2),
                        }
                    ),
                ),
            )
            conn.commit()
            message = f"Production record #{record_id} saved. Target quantity: {target_qty} pieces."
            if check.warnings:
                message += " Note: " + " ".join(check.warnings)
            return True, message
        except mysql.connector.IntegrityError:
            conn.rollback()
            return (
                False,
                "A record already exists for your account on this date, shift, machine, job, and operation.",
            )
        finally:
            cursor.close()


def request_correction(
    user: dict, record_id: int, request_reason: str, proposed_summary: str
) -> tuple[bool, str]:
    if user["role"] != "operator":
        return False, "Only operators can submit correction requests."
    if len(request_reason.strip()) < 5 or len(proposed_summary.strip()) < 5:
        return False, "Please provide both a clear reason and proposed changes summary."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute(
                "SELECT id, operator_id, correction_request_used, is_locked FROM production_records WHERE id = %s",
                (record_id,),
            )
            rec = cursor.fetchone()
            if not rec or rec["operator_id"] != user["id"]:
                return False, "You can only request corrections for your own records."
            if rec["correction_request_used"] == 1 or rec["is_locked"] == 1:
                return False, "Only one correction request is permitted per production record."

            cursor.execute(
                """
                INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status)
                VALUES (%s, %s, %s, %s, 'PENDING')
                """,
                (record_id, user["id"], request_reason.strip(), proposed_summary.strip()),
            )
            req_id = cursor.lastrowid
            cursor.execute(
                "UPDATE production_records SET correction_request_used = 1 WHERE id = %s",
                (record_id,),
            )
            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('correction_request', %s, 'CORRECTION_REQUESTED', %s, NULL, %s, %s)
                """,
                (
                    req_id,
                    user["id"],
                    json.dumps({"record_id": record_id, "proposed": proposed_summary.strip()}),
                    request_reason.strip(),
                ),
            )
            conn.commit()
            return True, "Correction request sent to supervisor."
        finally:
            cursor.close()


def review_correction_request(
    user: dict, request_id: int, decision: str, review_note: str
) -> tuple[bool, str]:
    if user["role"] != "supervisor":
        return False, "Only supervisors can approve or reject correction requests."
    if decision not in ("APPROVED", "REJECTED"):
        return False, "Decision must be APPROVED or REJECTED."
    if len(review_note.strip()) < 3:
        return False, "Supervisor review note is required."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute("SELECT * FROM correction_requests WHERE id = %s", (request_id,))
            req_row = cursor.fetchone()
            if not req_row or req_row["status"] != "PENDING":
                return False, "Correction request is not pending."

            cursor.execute(
                """
                UPDATE correction_requests
                SET status = %s, reviewed_by = %s, review_note = %s, reviewed_at = NOW()
                WHERE id = %s
                """,
                (decision, user["id"], review_note.strip(), request_id),
            )
            if decision == "APPROVED":
                cursor.execute(
                    "UPDATE production_records SET edit_window_open = 1 WHERE id = %s",
                    (req_row["record_id"],),
                )
            else:
                cursor.execute(
                    "UPDATE production_records SET edit_window_open = 0, is_locked = 1 WHERE id = %s",
                    (req_row["record_id"],),
                )

            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('correction_request', %s, %s, %s, %s, %s, %s)
                """,
                (
                    request_id,
                    "CORRECTION_APPROVED" if decision == "APPROVED" else "CORRECTION_REJECTED",
                    user["id"],
                    json.dumps({"status": "PENDING"}),
                    json.dumps({"status": decision, "record_id": req_row["record_id"]}),
                    review_note.strip(),
                ),
            )
            conn.commit()
            return True, f"Correction request marked {decision}."
        finally:
            cursor.close()


def resubmit_approved_record(
    user: dict,
    record_id: int,
    cycle_time_seconds: int,
    good_actual_qty: int,
    rejected_qty: int,
    notes: str,
) -> tuple[bool, str]:
    if user["role"] != "operator":
        return False, "Only the record's operator can complete an approved correction edit."
    if cycle_time_seconds <= 0 or good_actual_qty < 0 or rejected_qty < 0:
        return False, "Cycle time must be positive and quantities must be zero or positive."

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        try:
            cursor.execute("SELECT * FROM production_records WHERE id = %s", (record_id,))
            existing = cursor.fetchone()
            if not existing or existing["operator_id"] != user["id"]:
                return False, "Record not found for your account."
            if existing["is_locked"] == 1 or existing["edit_window_open"] != 1:
                return False, "Record is locked and cannot be edited."

            cursor.execute(
                """
                SELECT cycle_time_seconds FROM job_operation_standards
                WHERE job_id = %s AND operation_id = %s AND is_active = 1
                """,
                (existing["job_id"], existing["operation_id"]),
            )
            std_row = cursor.fetchone()
            effective_cycle_time = int(std_row["cycle_time_seconds"]) if std_row else cycle_time_seconds

            target_qty = calculate_target_quantity(effective_cycle_time, float(existing["allocated_hours"]))
            settings = get_system_settings()
            check = check_shift_entry(
                good_actual_qty=good_actual_qty,
                rejected_qty=rejected_qty,
                target_quantity=target_qty or 0,
                allocated_hours=float(existing["allocated_hours"]),
                shift_duration_hours=float(settings["shift_duration_hours"]),
                total_downtime_minutes=float(existing["total_downtime_minutes"]),
            )
            if not check.ok:
                return False, " ".join(check.errors)
            before_json = json.dumps(
                {
                    "cycle_time_seconds": existing["cycle_time_seconds"],
                    "target_quantity": existing["target_quantity"],
                    "good_actual_qty": existing["good_actual_qty"],
                    "rejected_qty": existing["rejected_qty"],
                    "notes": existing["notes"],
                }
            )
            after_json = json.dumps(
                {
                    "cycle_time_seconds": effective_cycle_time,
                    "target_quantity": target_qty,
                    "good_actual_qty": good_actual_qty,
                    "rejected_qty": rejected_qty,
                    "notes": notes.strip(),
                }
            )

            cursor.execute(
                """
                UPDATE production_records
                SET cycle_time_seconds = %s, target_quantity = %s, good_actual_qty = %s,
                    rejected_qty = %s, notes = %s, review_flags = %s, edit_window_open = 0, is_locked = 1
                WHERE id = %s
                """,
                (
                    effective_cycle_time,
                    target_qty,
                    good_actual_qty,
                    rejected_qty,
                    notes.strip(),
                    check.flags_text(),
                    record_id,
                ),
            )
            cursor.execute(
                """
                UPDATE correction_requests
                SET status = 'COMPLETED', completed_at = NOW()
                WHERE record_id = %s AND status = 'APPROVED'
                """,
                (record_id,),
            )
            cursor.execute(
                """
                INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
                VALUES ('production_record', %s, 'OPERATOR_CORRECTION_RESUBMIT', %s, %s, %s,
                        'Operator completed approved one-time correction; record permanently locked.')
                """,
                (record_id, user["id"], before_json, after_json),
            )
            conn.commit()
            message = "Correction saved and record is now permanently locked."
            if check.warnings:
                message += " Note: " + " ".join(check.warnings)
            return True, message
        finally:
            cursor.close()


def fetch_correction_requests(user: dict, status_filter: str = "ALL") -> list[dict]:
    if user["role"] not in ("operator", "supervisor", "manager", "owner"):
        return []
    conditions = ["1=1"]
    params: list[Any] = []
    if user["role"] == "operator":
        conditions.append("cr.requested_by = %s")
        params.append(user["id"])
    if status_filter in ("PENDING", "APPROVED", "REJECTED", "COMPLETED"):
        conditions.append("cr.status = %s")
        params.append(status_filter)

    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            f"""
            SELECT cr.*,
                   pr.production_date, pr.shift_code, pr.target_quantity,
                   pr.good_actual_qty, pr.rejected_qty, pr.total_downtime_minutes,
                   pr.is_locked, pr.edit_window_open,
                   m.machine_code, j.job_code, j.part_name, op.operation_code,
                   req_u.full_name AS requested_by_name, req_u.employee_code AS requested_by_code,
                   rev_u.full_name AS reviewed_by_name
            FROM correction_requests cr
            JOIN production_records pr ON pr.id = cr.record_id
            JOIN machines m ON m.id = pr.machine_id
            JOIN jobs j ON j.id = pr.job_id
            JOIN operations op ON op.id = pr.operation_id
            JOIN users req_u ON req_u.id = cr.requested_by
            LEFT JOIN users rev_u ON rev_u.id = cr.reviewed_by
            WHERE {" AND ".join(conditions)}
            ORDER BY FIELD(cr.status, 'PENDING', 'APPROVED', 'COMPLETED', 'REJECTED'), cr.requested_at DESC
            """,
            tuple(params),
        )
        rows = cursor.fetchall()
        cursor.close()
    return rows


def fetch_audit_logs(user: dict, limit: int = 100) -> list[dict]:
    if user["role"] != "owner":
        return []
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT al.*, u.username AS actor_username, u.full_name AS actor_name, r.display_name AS actor_role
            FROM audit_logs al
            JOIN users u ON u.id = al.actor_user_id
            JOIN roles r ON r.id = u.role_id
            ORDER BY al.id DESC
            LIMIT %s
            """,
            (limit,),
        )
        rows = cursor.fetchall()
        cursor.close()
    return rows


def fetch_owner_supervisor_oversight(user: dict) -> dict:
    if user["role"] != "owner":
        return {
            "supervisor_summary": [],
            "supervisor_operator_matrix": [],
            "operator_permission_summary": [],
        }
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT u.id AS supervisor_id,
                   u.employee_code,
                   u.full_name,
                   u.is_active,
                   COALESCE(SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END), 0) AS permissions_granted,
                   COALESCE(SUM(CASE WHEN cr.status = 'APPROVED' THEN 1 ELSE 0 END), 0) AS open_edit_windows,
                   COALESCE(SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_edits,
                   COALESCE(SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END), 0) AS rejected_count,
                   COALESCE(COUNT(cr.id), 0) AS total_reviewed,
                   (SELECT COUNT(*) FROM shift_allocations sa WHERE sa.allocated_by = u.id) AS allocations_count
            FROM users u
            JOIN roles r ON r.id = u.role_id
            LEFT JOIN correction_requests cr ON cr.reviewed_by = u.id
            WHERE r.role_key = 'supervisor'
            GROUP BY u.id, u.employee_code, u.full_name, u.is_active
            ORDER BY permissions_granted DESC, u.employee_code ASC
            """
        )
        supervisor_summary = cursor.fetchall()

        cursor.execute(
            """
            SELECT rev_u.employee_code AS supervisor_code,
                   rev_u.full_name AS supervisor_name,
                   req_u.employee_code AS operator_code,
                   req_u.full_name AS operator_name,
                   SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END) AS permissions_granted,
                   SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_edits,
                   SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
                   COUNT(cr.id) AS total_reviewed
            FROM correction_requests cr
            JOIN users rev_u ON rev_u.id = cr.reviewed_by
            JOIN users req_u ON req_u.id = cr.requested_by
            WHERE cr.reviewed_by IS NOT NULL
            GROUP BY rev_u.id, rev_u.employee_code, rev_u.full_name, req_u.id, req_u.employee_code, req_u.full_name
            ORDER BY rev_u.employee_code ASC, permissions_granted DESC
            """
        )
        supervisor_operator_matrix = cursor.fetchall()

        cursor.execute(
            """
            SELECT u.employee_code,
                   u.full_name,
                   COUNT(cr.id) AS total_requests,
                   SUM(CASE WHEN cr.status = 'PENDING' THEN 1 ELSE 0 END) AS pending_count,
                   SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END) AS permissions_granted,
                   SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_edits,
                   SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count
            FROM users u
            JOIN roles r ON r.id = u.role_id
            JOIN correction_requests cr ON cr.requested_by = u.id
            WHERE r.role_key = 'operator'
            GROUP BY u.id, u.employee_code, u.full_name
            ORDER BY total_requests DESC, u.employee_code ASC
            """
        )
        operator_permission_summary = cursor.fetchall()
        cursor.close()

    return {
        "supervisor_summary": supervisor_summary,
        "supervisor_operator_matrix": supervisor_operator_matrix,
        "operator_permission_summary": operator_permission_summary,
    }
