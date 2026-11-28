# Aavishkar Engineering Private Limited — Production Management System

Internal CNC and VMC shift production logging, efficiency tracking, downtime analysis, one-time correction workflow, and on-demand CSV reporting system for Plant 1 (Plot No. M-75, MIDC Waluj, Chhatrapati Sambhajinagar), designed for local Windows PC deployment using **Python**, **Streamlit**, and **MySQL Server 8.0**.

---

## 1. Windows Setup & Run Instructions (Beginner-Friendly)

### Step 1: Install Prerequisites
1. **Python 3.11+**: Download from [python.org](https://www.python.org/downloads/windows/) and check **"Add python.exe to PATH"** during installation.
2. **MySQL Server 8.0 & MySQL Workbench**: Install via the [MySQL Installer for Windows](https://dev.mysql.com/downloads/installer/). Choose **Server** + **MySQL Workbench**.

### Step 2: Create the Database & Least-Privilege App User
1. Open **MySQL Workbench** and connect to your local MySQL Server instance.
2. Open and execute `sql/001_init_schema.sql` (creates `aavishkar_production` and all normalized tables).
3. Open `sql/002_create_app_user.sql`, replace `'REPLACE_WITH_STRONG_PASSWORD'` with a strong password of your choice, and execute it.
   - The application **never connects as MySQL `root`**; it connects only as `aavishkar_app`@`localhost` with `SELECT, INSERT, UPDATE, DELETE` permissions on `aavishkar_production`.

### Step 3: Configure `.env` & Install Python Dependencies
Open **PowerShell** inside the `python_streamlit_app` folder:

```powershell
# 1. Create and activate a Python virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install required Python packages
pip install -r requirements.txt

# 3. Create your local .env file from the safe template
Copy-Item .env.example .env
```

Edit `.env` in Notepad and set `DB_PASSWORD` to the password you chose in Step 2.

### Step 4: Initialize Plant 1 Configuration & Staff Accounts
```powershell
python sql/003_seed_demo.py
```

This initializes:
- 14 individual operator accounts (`op01`–`op14`), 2 supervisors (`sup01`, `sup02`), 1 manager (`mgr01`), 1 plant head (`head01`), and 1 owner (`owner01`) with `bcrypt`-hashed passwords.
- **Plant 1 Fleet (`8 CNC + 2 VMC`)**: `CNC-1` to `CNC-8` and `VMC-1` to `VMC-2`.
- 9 machined components (`THF-01` to `ESD-09`), operations (`OP-10`, `OP-20` on CNC; `OP-30` on VMC), 22 standard cycle times per Job + Operation, and Plant 1 downtime reasons (`No Load`, `Power Off`, `New Job Setup`, `Tool Change`, `Machine Maintenance`, and `Other` requiring a note).

### Step 5: Start the Streamlit Application
```powershell
streamlit run app.py
```

Your browser will open automatically at `http://localhost:8501`.

---

## 2. Database Tables Overview

| Table | Purpose |
| :--- | :--- |
| `roles` | Defines the 5 system roles (`operator`, `supervisor`, `manager`, `plant_head`, `owner`). |
| `users` | Individual user accounts with employee codes, role foreign key, and `bcrypt` password hash. |
| `system_settings` | Configurable plant rules: `productive_hours_per_shift` (default `8.00`), `shift_duration_hours` (default `12.00`), `retention_months` (default `18`). |
| `machines` | Configurable Plant 1 CNC and VMC machine master list (`CNC-1`..`CNC-8`, `VMC-1`, `VMC-2`). |
| `jobs` | Configurable 2-Wheeler / 3-Wheeler component master list (`job_code`, `part_name`, `vehicle_segment`). |
| `operations` | Standard operation codes (`OP-10`, `OP-20`, etc.). |
| `job_operation_standards` | Standard cycle time (seconds/part) mapped per `Job + Operation` (`UNIQUE(job_id, operation_id)`). |
| `downtime_reasons` | Configurable stoppage reasons; `requires_note = 1` forces an operator note (e.g. `Other`). |
| `shift_allocations` | Supervisor split-shift target hours when multiple jobs share one machine in a shift. |
| `production_records` | One row per `(production_date, shift_code, machine_id, job_id, operation_id, operator_id)` with unique duplicate prevention, `target_quantity`, `good_actual_qty`, `rejected_qty`, `total_downtime_minutes`, and correction lock flags. |
| `downtime_events` | Multiple stoppages per shift record, storing both the entered value/unit (`minutes` or `hours`) and normalized `duration_minutes`. |
| `correction_requests` | Enforces strictly one correction request per record (`UNIQUE(record_id)`), tracking supervisor review status and notes. |
| `audit_logs` | Immutable history of submissions, correction decisions, one-time resubmissions, administrative edits, and master-data changes with JSON before/after snapshots. |

---

## 3. Agreed Production Calculations

- **Target quantity** = `floor((allocated_productive_hours * 3600) / cycle_time_seconds)` (default 8.0 productive hours; or supervisor-allocated hours if split across multiple jobs on one machine).
- **Planning hourly average** = `target_quantity / allocated_productive_hours`.
- **Total produced** = `good_actual_qty + rejected_qty`.
- **Production efficiency (%)** = `(good_actual_qty / target_quantity) * 100` (displays `Unavailable` if target is 0).
- **Shortfall (pieces)** = `max(target_quantity - good_actual_qty, 0)` (never negative).
- **Above-target output (pieces)** = `max(good_actual_qty - target_quantity, 0)` (shown separately).
- **Reject rate (%)** = `rejected_qty / (good_actual_qty + rejected_qty) * 100` (displays `Unavailable` if total produced is 0).
- **Total downtime (minutes)** = sum of stoppage durations converted to minutes. Tracked separately without reducing the shift target or claiming exact parts lost.
- **Multi-record summaries**: Aggregated from summed counts (`sum(good) / sum(target)`, `sum(rejected) / sum(total_produced)`), never averaged row percentages.

---

## 4. Local Backup & Restore Procedure (18-Month Retention)

- **Monthly Backup**: Run `.\scripts\backup_db.ps1` once a month (or register it in **Windows Task Scheduler**). It uses `mysqldump --single-transaction` to write timestamped `.sql` backups into `backups/` and prunes backups older than 18 months (~550 days).
- **Annual Restore Drill**: Test recovery once a year into a separate test schema (`aavishkar_restore_test`) using:
  ```powershell
  .\scripts\restore_db.ps1 -BackupFile ".\backups\aavishkar_production_YYYY-MM-DD_HHMM.sql"
  ```

---

## 5. Master Data Expansion Pending Confirmation

1. Complete Plant 1 job list (`job_code`, `part_name`, `vehicle_segment`) and exact standard cycle times per operation (`OP 10`, `OP 20`, etc.).
2. Real employee roster (names, employee IDs, roles) and individual password onboarding procedure.
3. Monthly Windows Task Scheduler backup drive location on the plant PC.
