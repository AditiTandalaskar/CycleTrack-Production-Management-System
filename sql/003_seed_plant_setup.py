"""
One-time plant setup: roles, staff accounts, machines, parts, operations,
standard cycle times and downtime reasons.
Run once after executing sql/001_init_schema.sql and sql/002_create_app_user.sql:
    python sql/003_seed_plant_setup.py
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from plant_db import connect, hash_password, load_env, validate_new_password  # noqa: E402


def load_initial_password() -> str:
    load_env()
    pw = os.getenv("INITIAL_PASSWORD", "")
    problem = validate_new_password(pw)
    if pw.startswith("CHANGE_ME") or problem:
        sys.exit(
            "Set INITIAL_PASSWORD in .env before running setup "
            f"({problem or 'replace the placeholder value'})."
        )
    return pw


def run_seed() -> None:
    conn = connect()
    try:
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT COUNT(*) AS cnt FROM roles")
        if cursor.fetchone()["cnt"] > 0:
            print("Database already initialized. Skipping initial seed.")
            cursor.close()
            return

        roles = [
            ("operator", "Operator", "Submits shift entries and views only own production records"),
            ("supervisor", "Supervisor", "Reviews operator correction requests, allocates split-shift hours, and monitors shop-floor status"),
            ("manager", "Manager", "Reviews overall plant production charts, all operator records, and generates reports"),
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
            VALUES (1, 'CycleTrack Production Management System', 8.00, 12.00, 18)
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
            ("mgr01", "MGR-301", "Sanjay Deshmukh", "manager"),
            ("head01", "PHD-401", "Mahesh Kulkarni", "plant_head"),
            ("owner01", "OWN-501", "Arvind Sawant", "owner"),
        ]
        default_pw_hash = hash_password(load_initial_password())
        for username, emp_code, full_name, role_key in staff_users:
            cursor.execute(
                """
                INSERT INTO users (username, employee_code, full_name, role_id, password_hash, is_active, is_demo)
                VALUES (%s, %s, %s, %s, %s, 1, 0)
                """,
                (username, emp_code, full_name, role_map[role_key], default_pw_hash),
            )

        # Machine fleet: 8 CNC + 2 VMC
        plant_machines = [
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
        for code, name, mtype in plant_machines:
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

        # Common shop-floor downtime reasons
        reasons = [
            ("NO_LOAD", "No Load", 0),
            ("POWER_OFF", "Power Off", 0),
            ("NEW_JOB_SETUP", "New Job Setup", 0),
            ("TOOL_CHANGE", "Tool Change", 0),
            ("MACHINE_MAINTENANCE", "Machine Maintenance", 0),
            ("BREAKDOWN", "Machine Breakdown", 0),
            ("OTHER", "Other", 1),
        ]
        cursor.executemany(
            "INSERT INTO downtime_reasons (reason_code, reason_name, requires_note, is_active) VALUES (%s, %s, %s, 1)",
            reasons,
        )

        cursor.execute("SELECT id, username FROM users")
        user_map = {r["username"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, job_code FROM jobs")
        job_map = {r["job_code"]: r["id"] for r in cursor.fetchall()}
        cursor.execute("SELECT id, operation_code FROM operations")
        op_map = {r["operation_code"]: r["id"] for r in cursor.fetchall()}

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

        cursor.execute(
            """
            INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
            VALUES ('system_settings', 1, 'PLANT_SETUP_INITIALIZED', %s, NULL, %s, 'Initialized machine fleet (8 CNC + 2 VMC), 9 components, and standard Job+Operation cycle times.')
            """,
            (user_map["owner01"], json.dumps({"machines": 10, "jobs": 9, "standards": 22, "operators": 14, "supervisors": 2, "managers": 1})),
        )
        conn.commit()
        cursor.close()
        print("Plant setup completed. Every account must change the initial password at first sign-in.")
    finally:
        conn.close()


if __name__ == "__main__":
    run_seed()
