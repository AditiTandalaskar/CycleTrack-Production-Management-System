# CycleTrack Production Management System

CycleTrack is a shop-floor production logging and analytics system for a CNC/VMC machining plant, built during my manufacturing R&D internship for a plant with 8 CNC turning centres and 2 vertical machining centres. Operators log each shift's output, rejects and stoppages; supervisors approve corrections; managers see machine, part, operator and downtime analytics and export reports.

**Stack:** Python · Streamlit · MySQL 8 · pandas · Plotly · bcrypt · Gemini API

## What it does

| Role | Can do |
|---|---|
| Operator | Log a shift entry (date, shift, machine, part, operation, good qty, rejected qty, stoppages); see own records; request **one** correction per record |
| Supervisor | Approve/reject corrections; split a machine's 8 productive hours across several jobs; view analytics |
| Manager / Plant head | View all records and analytics; export CSV reports |
| Owner | Everything above, plus plant setup (machines, parts, cycle-time standards) and the audit log |

Key rules built into the system:

- **Target is calculated by the system, not typed by the operator:** `floor(productive hours × 3600 ÷ standard cycle time)`.
- **CNC → VMC routing is enforced:** an operation belongs to a machine type, so a VMC operation cannot be logged on a CNC machine.
- **Duplicate entries are blocked** by a unique key on (date, shift, machine, part, operation, operator).
- **Every change is audited** with before/after JSON snapshots.
- **Combined rates use summed counts** (`Σgood ÷ Σtarget`), never an average of row percentages.

## Sign-in and passwords

- Every person has their own account; there are no shared logins.
- Passwords are stored only as bcrypt hashes.
- Setup gives each account a starting password (set privately in `.env`). **Each person must replace it with their own password the first time they sign in**, and can change it any time from the sidebar.
- New passwords need at least 8 characters with letters and numbers.
- The owner can create new accounts and deactivate old ones (deactivated accounts cannot sign in, but their records are kept).

## Data-quality rules

Every shift entry is checked before it is saved (`app/validation.py`):

| Check | Result |
|---|---|
| Good + rejected > 1.3 × shift target | **Rejected**: physically impossible, probably a typing mistake |
| Total downtime > shift length (12 h) | **Rejected** |
| Efficiency > 120% | Saved, **flagged** for supervisor review |
| Reject rate > 20% | Saved, **flagged** |
| Downtime > planned productive time | Saved, **flagged** |

Supervisors see flagged entries at the top of **Review Corrections**. Flags are also in the CSV export.

## AI reports: how the AI is kept honest

Supervisors, managers, plant head and owner can generate a **daily report** or a **monthly comparison** (page: *AI Reports*). `app/ai_reports.py` follows one rule: **the code computes every number; the AI only explains.**

1. Python builds a JSON snapshot of computed metrics (totals, efficiency, rejects, downtime by reason, by shift/machine/part, month-on-month deltas).
2. Gemini receives only that snapshot, with "use only these numbers" instructions and a fixed response schema.
3. A **number check** scans the AI text and lists any figure not found in the snapshot.
4. Reports are cached by a signature of the snapshot, so unchanged data never costs a second API call.

Set `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`) in `.env`. Without a key the rest of the app works normally. Existing databases need `sql/005_add_ai_reports.sql`.

## Running the tests

```bash
pip install -r requirements-dev.txt
pytest
```

The tests cover the target formula, aggregate maths (summed counts vs. averaged percentages) and every validation rule. They also cover the password rules. They need no database and no API key (Gemini is replaced by a fake client).

## Project history

- **v0 (prototype):** built with Google AI Studio as a React + Express + SQLite app with Gemini summaries. Preserved on the [`archive/v0-typescript`](../../tree/archive/v0-typescript) branch.
- **v1 (current):** Python + Streamlit + MySQL rebuild, extended with data-quality rules, tests and analytics (see roadmap).

## Roadmap

- [x] Data-quality validation rules + automated tests
- [x] AI daily/monthly reports grounded in computed numbers (Gemini, key kept in `.env`)
- [x] Personal accounts with first-sign-in password change
- [ ] OEE (Availability × Performance × Quality) and downtime Pareto
- [ ] Next-month output forecast with a backtested baseline
- [ ] Docker Compose (MySQL + app) one-command setup

---

## 1. Windows Setup & Run Instructions (Beginner-Friendly)

### Step 1: Install Prerequisites
1. **Python 3.11+**: Download from [python.org](https://www.python.org/downloads/windows/) and check **"Add python.exe to PATH"** during installation.
2. **MySQL Server 8.0 & MySQL Workbench**: Install via the [MySQL Installer for Windows](https://dev.mysql.com/downloads/installer/). Choose **Server** + **MySQL Workbench**.

### Step 2: Create the Database & Least-Privilege App User
1. Open **MySQL Workbench** and connect to your local MySQL Server instance.
2. Open and execute `sql/001_init_schema.sql` (creates `production_mgmt` and all normalized tables).
3. Open `sql/002_create_app_user.sql`, replace `'REPLACE_WITH_STRONG_PASSWORD'` with a strong password of your choice, and execute it.
   - The application **never connects as MySQL `root`**; it connects only as `prod_app`@`localhost` with `SELECT, INSERT, UPDATE, DELETE` permissions on `production_mgmt`.

> **Upgrading an older database?** Run the newer files once, in order: `sql/004_add_review_flags.sql`, `sql/005_add_ai_reports.sql`, `sql/006_add_password_change.sql`.

### Step 3: Configure `.env` & Install Python Dependencies
Open **PowerShell** in the project folder:

```powershell
# 1. Create and activate a Python virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install required Python packages
pip install -r requirements.txt

# 3. Create your local .env file from the safe template
Copy-Item .env.example .env
```

Edit `.env` in Notepad and set:
- `DB_PASSWORD`: the password you chose in Step 2
- `INITIAL_PASSWORD`: the starting password for all staff accounts (8+ characters, letters and numbers). Share it privately; everyone must change it at first sign-in.

### Step 4: Set Up the Plant & Staff Accounts
```powershell
python sql/003_seed_plant_setup.py
```

This initializes:
- 14 individual operator accounts (`op01`–`op14`), 2 supervisors (`sup01`, `sup02`), 1 manager (`mgr01`), 1 plant head (`head01`), and 1 owner (`owner01`), all using `INITIAL_PASSWORD` and required to change it at first sign-in.
- **Machine fleet (`8 CNC + 2 VMC`)**: `CNC-1` to `CNC-8` and `VMC-1` to `VMC-2`.
- 9 machined components (`THF-01` to `ESD-09`), operations (`OP-10`, `OP-20` on CNC; `OP-30` on VMC), 22 standard cycle times per Job + Operation, and common downtime reasons (`No Load`, `Power Off`, `New Job Setup`, `Tool Change`, `Machine Maintenance`, and `Other` requiring a note).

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
| `users` | Individual user accounts with employee codes, role, `bcrypt` password hash, active switch and first-sign-in password flag. |
| `system_settings` | Configurable plant rules: `productive_hours_per_shift` (default `8.00`), `shift_duration_hours` (default `12.00`), `retention_months` (default `18`). |
| `machines` | Configurable CNC and VMC machine master list (`CNC-1`..`CNC-8`, `VMC-1`, `VMC-2`). |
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
- **Annual Restore Drill**: Test recovery once a year into a separate test schema (`production_mgmt_restore_test`) using:
  ```powershell
  .\scripts\restore_db.ps1 -BackupFile ".\backups\production_mgmt_YYYY-MM-DD_HHMM.sql"
  ```
