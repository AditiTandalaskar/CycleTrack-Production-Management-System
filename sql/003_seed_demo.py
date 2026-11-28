"""
Idempotent demo-plant initialization seeder (fictional plant, synthetic master data).
Run once after executing sql/001_init_schema.sql and sql/002_create_app_user.sql:
    python sql/003_seed_demo.py
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.auth import hash_password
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
            VALUES (1, 'Demo Precision Machining Co.', 8.00, 12.00, 18)
            """
        )

        cursor.execute("SELECT id, role_key FROM roles")
        role_map = {r["role_key"]: r["id"] for r in cursor.fetchall()}

        staff_users = [
            ("op01", "EMP-101", "Demo Operator 01", "operator"),
            ("op02", "EMP-102", "Demo Operator 02", "operator"),
            ("op03", "EMP-103", "Demo Operator 03", "operator"),
            ("op04", "EMP-104", "Demo Operator 04", "operator"),
            ("op05", "EMP-105", "Demo Operator 05", "operator"),
            ("op06", "EMP-106", "Demo Operator 06", "operator"),
            ("op07", "EMP-107", "Demo Operator 07", "operator"),
            ("op08", "EMP-108", "Demo Operator 08", "operator"),
            ("op09", "EMP-109", "Demo Operator 09", "operator"),
            ("op10", "EMP-110", "Demo Operator 10", "operator"),
            ("op11", "EMP-111", "Demo Operator 11", "operator"),
            ("op12", "EMP-112", "Demo Operator 12", "operator"),
            ("op13", "EMP-113", "Demo Operator 13", "operator"),
            ("op14", "EMP-114", "Demo Operator 14", "operator"),
            ("sup01", "SUP-201", "Demo Supervisor 01", "supervisor"),
            ("sup02", "SUP-202", "Demo Supervisor 02", "supervisor"),
            ("mgr01", "MGR-301", "Demo Manager 01", "manager"),
            ("head01", "PHD-401", "Demo Plant Head 01", "plant_head"),
            ("owner01", "OWN-501", "Demo Owner 01", "owner"),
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

        # Demo fleet: 8 CNC + 2 VMC (generic names, no real machine models)
        demo_machines = [
            ("CNC-1", "CNC Turning Centre 1", "CNC"),
            ("CNC-2", "CNC Turning Centre 2", "CNC"),
            ("CNC-3", "CNC Turning Centre 3", "CNC"),
            ("CNC-4", "CNC Turning Centre 4", "CNC"),
            ("CNC-5", "CNC Turning Centre 5", "CNC"),
            ("CNC-6", "CNC Turning Centre 6", "CNC"),
            ("CNC-7", "CNC Turning Centre 7", "CNC"),
            ("CNC-8", "CNC Turning Centre 8", "CNC"),
            ("VMC-1", "Vertical Machining Centre 1", "VMC"),
            ("VMC-2", "Vertical Machining Centre 2", "VMC"),
        ]
        for code, name, mtype in demo_machines:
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
            VALUES ('system_settings', 1, 'PLANT_SETUP_INITIALIZED', %s, NULL, %s, 'Initialized demo fleet (8 CNC + 2 VMC), 9 components, and standard Job+Operation cycle times.')
            """,
            (user_map["owner01"], json.dumps({"machines": 10, "jobs": 9, "standards": 22, "operators": 14, "supervisors": 2, "managers": 1})),
        )
        conn.commit()
        cursor.close()
        print("Demo plant initialization seed completed successfully.")


if __name__ == "__main__":
    run_seed()
