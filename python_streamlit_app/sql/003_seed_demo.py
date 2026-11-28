"""
Idempotent Plant 1 initialization seeder for Aavishkar Engineering Private Limited.
Run once after executing sql/001_init_schema.sql and sql/002_create_app_user.sql:
    python sql/003_seed_demo.py
"""
from datetime import date, timedelta
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.auth import hash_password
from app.calculations import calculate_target_quantity
from app.db import db_connection


def run_seed() -> None:
    with db_connection() as conn:
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT COUNT(*) AS cnt FROM roles")
        if cursor.fetchone()["cnt"] > 0:
            print("Database already initialized. Skipping initial seed.")
            cursor.close()
            return

        roles = [
            ("operator", "Operator", "Submits shift entries and views only own production records"),
            ("supervisor", "Supervisor", "Reviews operator correction requests, allocates split-shift hours, and monitors shop-floor status"),
            ("plant_head", "Plant Head", "Oversees assigned plant production performance, charts, records, and generates CSV reports"),
            ("owner", "Owner", "Full company visibility across production, supervisor permissions, activity logs, and plant setup"),
        ]
        cursor.executemany(
            "INSERT INTO roles (role_key, display_name, description) VALUES (%s, %s, %s)",
            roles,
        )

        cursor.execute(
            """
            INSERT INTO system_settings (id, company_name, productive_hours_per_shift, shift_duration_hours, retention_months)
            VALUES (1, 'Aavishkar Engineering Private Limited', 8.00, 12.00, 18)
            """
        )

        cursor.execute("SELECT id, role_key FROM roles")
        role_map = {r["role_key"]: r["id"] for r in cursor.fetchall()}

        staff_users = [
            ("op01", "EMP-101", "Rajesh Patil", "operator"),
            ("op02", "EMP-102", "Suresh Kulkarni", "operator"),
            ("op03", "EMP-103", "Ganesh Shinde", "operator"),
            ("op04", "EMP-104", "Ramesh Jadhav", "operator"),
            ("op05", "EMP-105", "Deepak More", "operator"),
            ("op06", "EMP-106", "Nitin Pawar", "operator"),
            ("op07", "EMP-107", "Santosh Chavan", "operator"),
            ("op08", "EMP-108", "Amol Kadam", "operator"),
            ("op09", "EMP-109", "Sachin Mane", "operator"),
            ("op10", "EMP-110", "Vikas Bhosale", "operator"),
            ("op11", "EMP-111", "Kiran Gaikwad", "operator"),
            ("op12", "EMP-112", "Manoj Salunkhe", "operator"),
            ("op13", "EMP-113", "Pravin Deshpande", "operator"),
            ("op14", "EMP-114", "Tushar Nikam", "operator"),
            ("sup01", "SUP-201", "Vikram Deshmukh", "supervisor"),
            ("sup02", "SUP-202", "Anjali Joshi", "supervisor"),
            ("head01", "PHD-401", "Mahesh Kulkarni", "plant_head"),
            ("owner01", "OWN-501", "Arvind Sawant", "owner"),
        ]
        default_pw_hash = hash_password("demo123")
        for username, emp_code, full_name, role_key in staff_users:
            cursor.execute(
                """
                INSERT INTO users (username, employee_code, full_name, role_id, password_hash, is_active, is_demo)
                VALUES (%s, %s, %s, %s, %s, 1, 0)
                """,
                (username, emp_code, full_name, role_map[role_key], default_pw_hash),
            )

        # Plant 1 Fleet: 8 CNC + 2 VMC
        plant1_machines = [
            ("CNC-1", "ACE Micromatic J300LM (Jobber Elite) — CNC-1", "CNC"),
            ("CNC-2", "ACE Micromatic J300LM (Jobber Elite) — CNC-2", "CNC"),
            ("CNC-3", "ACE Micromatic J300LM (Jobber Elite) — CNC-3", "CNC"),
            ("CNC-4", "ACE Micromatic J300LM (Jobber Elite) — CNC-4", "CNC"),
            ("CNC-5", "Jaewoo ART-350 — CNC-5", "CNC"),
            ("CNC-6", "Jaewoo ART-350 — CNC-6", "CNC"),
            ("CNC-7", "ACE Micromatic J400LM (Jobber Elite) — CNC-7", "CNC"),
            ("CNC-8", "ACE Micromatic J400LM (Jobber Elite) — CNC-8", "CNC"),
            ("VMC-1", "Jaewoo ARV-800 — VMC-1", "VMC"),
            ("VMC-2", "ACE Micromatic Challenger+ — VMC-2", "VMC"),
        ]
        for code, name, mtype in plant1_machines:
            cursor.execute(
                "INSERT INTO machines (machine_code, machine_name, machine_type, is_active, is_demo) VALUES (%s, %s, %s, 1, 0)",
                (code, name, mtype),
            )

        jobs = [
            ("THF-01", "Threaded Hub Flange", "Shared"),
            ("MMF-02", "Multi-Hole Mounting Flange", "Two-Wheeler"),
            ("PBW-03", "Plain Bushing / Thrust Washer", "Two-Wheeler"),
            ("FRD-04", "Forged Recessed Disc / Hub", "Two-Wheeler"),
            ("PCP-05", "Pocketed Cam / Clutch Plate", "Two-Wheeler"),
            ("GFS-06", "Grooved Flanged Stub Shaft", "Three-Wheeler"),
            ("HSR-07", "Heavy Stepped Rotor Shaft", "Three-Wheeler"),
            ("SSS-08", "Slender Stepped Shaft (Grooved)", "Two-Wheeler"),
            ("ESD-09", "External Splined Drive Shaft", "Three-Wheeler"),
        ]
        for jc, pn, seg in jobs:
            cursor.execute(
                "INSERT INTO jobs (job_code, part_name, vehicle_segment, is_active, is_demo) VALUES (%s, %s, %s, 1, 0)",
                (jc, pn, seg),
            )

        ops = [
            ("OP-10", "CNC Setup 1 (Facing & Turning)", "CNC", 135, 10),
            ("OP-20", "CNC Setup 2 (Flip / Back-Face & Chamfer)", "CNC", 95, 20),
            ("OP-30", "VMC Secondary Op (PCD Drilling / Pockets / Spline)", "VMC", 240, 30),
        ]
        cursor.executemany(
            "INSERT INTO operations (operation_code, operation_name, machine_type, default_cycle_seconds, sort_order, is_active) VALUES (%s, %s, %s, %s, %s, 1)",
            ops,
        )

        # Downtime reasons aligned with Plant 1 form (excluding Lunch Time & Normal)
        reasons = [
            ("NO_LOAD", "No Load", 0),
            ("POWER_OFF", "Power Off", 0),
            ("NEW_JOB_SETUP", "New Job Setup", 0),
            ("TOOL_CHANGE", "Tool Change", 0),
            ("MACHINE_MAINTENANCE", "Machine Maintenance", 0),
            ("OTHER", "Other", 1),
        ]
        cursor.executemany(
            "INSERT INTO downtime_reasons (reason_code, reason_name, requires_note, is_active) VALUES (%s, %s, %s, 1)",
            reasons,
        )

        cursor.execute("SELECT id, username FROM users")
        user_map = {r["username"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, machine_code FROM machines")
        machine_map = {r["machine_code"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, job_code FROM jobs")
        job_map = {r["job_code"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, operation_code FROM operations")
        op_map = {r["operation_code"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, reason_code FROM downtime_reasons")
        reason_map = {r["reason_code"]: r["id"] for r in cursor.fetchall()}

        # Standard cycle times (seconds/part) per Job + Operation (CNC OP-10/OP-20, VMC OP-30)
        standards = [
            (job_map["THF-01"], op_map["OP-10"], 180),
            (job_map["THF-01"], op_map["OP-20"], 75),
            (job_map["MMF-02"], op_map["OP-10"], 150),
            (job_map["MMF-02"], op_map["OP-20"], 75),
            (job_map["MMF-02"], op_map["OP-30"], 195),
            (job_map["PBW-03"], op_map["OP-10"], 75),
            (job_map["PBW-03"], op_map["OP-20"], 45),
            (job_map["FRD-04"], op_map["OP-10"], 95),
            (job_map["FRD-04"], op_map["OP-20"], 50),
            (job_map["PCP-05"], op_map["OP-10"], 105),
            (job_map["PCP-05"], op_map["OP-20"], 75),
            (job_map["PCP-05"], op_map["OP-30"], 345),
            (job_map["GFS-06"], op_map["OP-10"], 155),
            (job_map["GFS-06"], op_map["OP-20"], 100),
            (job_map["HSR-07"], op_map["OP-10"], 150),
            (job_map["HSR-07"], op_map["OP-20"], 150),
            (job_map["SSS-08"], op_map["OP-10"], 135),
            (job_map["SSS-08"], op_map["OP-20"], 135),
            (job_map["SSS-08"], op_map["OP-30"], 60),
            (job_map["ESD-09"], op_map["OP-10"], 145),
            (job_map["ESD-09"], op_map["OP-20"], 140),
            (job_map["ESD-09"], op_map["OP-30"], 390),
        ]
        cursor.executemany(
            "INSERT INTO job_operation_standards (job_id, operation_id, cycle_time_seconds, is_active) VALUES (%s, %s, %s, 1)",
            standards,
        )

        today = date.today()
        split_date = (today - timedelta(days=1)).isoformat()
        cursor.execute(
            """
            INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note)
            VALUES (%s, 'DAY', %s, %s, %s, 4.00, %s, 'Split shift batch 1')
            """,
            (split_date, machine_map["CNC-3"], job_map["THF-01"], op_map["OP-10"], user_map["sup01"]),
        )
        cursor.execute(
            """
            INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note)
            VALUES (%s, 'DAY', %s, %s, %s, 4.00, %s, 'Split shift batch 2')
            """,
            (split_date, machine_map["CNC-3"], job_map["MMF-02"], op_map["OP-20"], user_map["sup01"]),
        )

        sample_entries = [
            (0, "DAY", "CNC-1", "THF-01", "OP-10", "op01", 8.0, 180, 152, 2, "External threading insert indexed at mid-shift.", [("TOOL_CHANGE", 18, "minutes", "Threading insert replaced")]),
            (0, "DAY", "CNC-2", "PBW-03", "OP-10", "op02", 8.0, 75, 374, 4, "Concentric boss step within tolerance.", [("NEW_JOB_SETUP", 15, "minutes", "Jaw alignment check")]),
            (0, "DAY", "VMC-1", "MMF-02", "OP-30", "op03", 8.0, 195, 138, 2, "6 PCD mounting holes peck-drilled & counterbored cleanly.", [("MACHINE_MAINTENANCE", 25, "minutes", "Coolant pump strainer cleaned")]),
            (1, "DAY", "CNC-3", "THF-01", "OP-10", "op01", 4.0, 180, 76, 1, "First half of split shift.", [("NEW_JOB_SETUP", 15, "minutes", "Chuck jaw changeover")]),
            (1, "DAY", "CNC-3", "MMF-02", "OP-20", "op05", 4.0, 75, 186, 2, "Second half of split shift.", []),
            (1, "NIGHT", "CNC-5", "FRD-04", "OP-10", "op06", 8.0, 95, 276, 5, "Night shift MIDC feeder voltage drop.", [("POWER_OFF", 40, "minutes", "Feeder trip at 01:15")]),
            (1, "NIGHT", "VMC-2", "PCP-05", "OP-30", "op07", 8.0, 345, 79, 1, "6 radial kidney slots finish-milled cleanly.", [("NO_LOAD", 20, "minutes", "Waiting for turned blanks")]),
            (2, "DAY", "CNC-6", "HSR-07", "OP-10", "op09", 8.0, 150, 174, 4, "Heavy roughing passes with tailstock support.", [("MACHINE_MAINTENANCE", 1.0, "hours", "Tailstock center alignment checked")]),
            (3, "DAY", "VMC-1", "ESD-09", "OP-30", "op04", 8.0, 390, 69, 1, "4th-axis rotary spline indexing run.", [("TOOL_CHANGE", 20, "minutes", "Form end mill inspected")]),
        ]

        for days_ago, shift, m_code, j_code, op_code, op_user, hrs, cyc, good, rej, note, stops in sample_entries:
            pdate = (today - timedelta(days=days_ago)).isoformat()
            target = calculate_target_quantity(cyc, hrs) or 0
            total_dt = sum(v * 60.0 if u == "hours" else v for _, v, u, _ in stops)
            is_pending = op_user == "op06" and days_ago == 1

            cursor.execute(
                """
                INSERT INTO production_records (
                  production_date, shift_code, machine_id, job_id, operation_id, operator_id,
                  allocated_hours, cycle_time_seconds, target_quantity, good_actual_qty, rejected_qty,
                  total_downtime_minutes, notes, is_demo, correction_request_used
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 0, %s)
                """,
                (
                    pdate,
                    shift,
                    machine_map[m_code],
                    job_map[j_code],
                    op_map[op_code],
                    user_map[op_user],
                    hrs,
                    cyc,
                    target,
                    good,
                    rej,
                    round(total_dt, 2),
                    note,
                    1 if is_pending else 0,
                ),
            )
            rec_id = cursor.lastrowid
            for r_code, val, unit, st_note in stops:
                mins = val * 60.0 if unit == "hours" else val
                cursor.execute(
                    """
                    INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    """,
                    (rec_id, reason_map[r_code], round(mins, 2), val, unit, st_note),
                )

            if is_pending:
                cursor.execute(
                    """
                    INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status)
                    VALUES (%s, %s, 'Count mismatch on shift tally sheet', 'Good actual qty should be 284 instead of 276', 'PENDING')
                    """,
                    (rec_id, user_map["op06"]),
                )

        cursor.execute(
            """
            INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
            VALUES ('system_settings', 1, 'PLANT_SETUP_INITIALIZED', %s, NULL, %s, 'Initialized Plant 1 fleet (8 CNC + 2 VMC), 9 components, and standard Job+Operation cycle times.')
            """,
            (user_map["owner01"], json.dumps({"machines": 10, "jobs": 9, "standards": 22, "operators": 14})),
        )
        conn.commit()
        cursor.close()
        print("Plant 1 initialization seed completed successfully.")


if __name__ == "__main__":
    run_seed()
