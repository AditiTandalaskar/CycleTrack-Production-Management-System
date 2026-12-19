# CycleTrack setup (Windows)

### Step 1: Install Prerequisites
1. **Node.js 22 LTS**: Download the Windows installer from [nodejs.org](https://nodejs.org/) and keep the default options. This runs the app.
2. **Python 3.11+**: Download from [python.org](https://www.python.org/downloads/windows/) and check **"Add python.exe to PATH"** during installation. Only used once, for the plant setup script.
3. **MySQL Server 8.0 & MySQL Workbench**: Install via the [MySQL Installer for Windows](https://dev.mysql.com/downloads/installer/). Choose **Server** + **MySQL Workbench**.

### Step 2: Create the Database & Least-Privilege App User
1. Open **MySQL Workbench** and connect to your local MySQL Server instance.
2. Open and execute `sql/001_init_schema.sql` (creates `production_mgmt` and all tables).
3. Open `sql/002_create_app_user.sql`, replace `'REPLACE_WITH_STRONG_PASSWORD'` with a strong password of your choice, and execute it.
   - The application **never connects as MySQL `root`**; it connects only as `prod_app`@`localhost` with `SELECT, INSERT, UPDATE, DELETE` permissions on `production_mgmt`.

> **Upgrading an older database?** Run the newer files once, in order: `sql/004_add_review_flags.sql`, `sql/005_add_ai_reports.sql`, `sql/006_add_password_change.sql`, `sql/007_add_password_reset_requests.sql`, `sql/008_add_flag_review.sql`, `sql/009_add_breakdown_reason.sql`, `sql/010_add_cost_rates.sql`, `sql/011_add_synthetic_batches.sql`, `sql/012_add_rate_history.sql`.

### Step 3: Configure `.env`
Open **PowerShell** in the project folder:

```powershell
Copy-Item .env.example .env
notepad .env
```

Set:
- `DB_PASSWORD`: the password you chose in Step 2
- `INITIAL_PASSWORD`: the starting password for all staff accounts (8+ characters, letters and numbers)
- `SESSION_SECRET`: any long random text (32+ characters)
- `GEMINI_API_KEY` (optional): only needed for AI reports

### Step 4: Set Up the Plant & Staff Accounts (once)
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python sql/003_seed_plant_setup.py
```

This creates:
- 14 operator accounts (`op01`–`op14`), 2 supervisors (`sup01`, `sup02`), 1 manager (`mgr01`), 1 plant head (`head01`) and 1 owner (`owner01`), all using `INITIAL_PASSWORD`.
- **Machine fleet (`8 CNC + 2 VMC`)**: `CNC-1` to `CNC-8` and `VMC-1` to `VMC-2`.
- 9 machined components (`THF-01` to `ESD-09`), operations (`OP-10`, `OP-20` on CNC; `OP-30` on VMC), 22 standard cycle times per Job + Operation, and common downtime reasons.

### Step 5: Install and Start the App
```powershell
npm install --legacy-peer-deps
npm run dev
```

Open **http://localhost:3000** in your browser. Stop the app with **Ctrl + C**.

### Step 6 (optional): Fill one year of synthetic data
The data shown in this project's screenshots is **synthetic**: made by a model of the shop floor, not taken from a real plant. To create it on an empty database (with the virtual environment from Step 4 active):

```powershell
python scripts/generate_synthetic_data.py --dry-run     # shows what it would create, writes nothing
python scripts/generate_synthetic_data.py               # one year ending yesterday
python scripts/generate_synthetic_data.py --list-batches
python scripts/generate_synthetic_data.py --delete-batch 1
```

It refuses to run if real shift entries already exist (they would mix), unless `--allow-existing` is given. See [SYNTHETIC_DATA.md](SYNTHETIC_DATA.md) for how the data is made.

### If the Plant Owner forgets their password
Nobody can reset the owner from the web page, on purpose. On the computer that runs CycleTrack, open PowerShell in the project folder and run:

```powershell
npm run reset-owner-password
```

Type a new starting password twice (it is not shown on screen). The owner signs in with it and is asked to choose their own password. The reset is written to the audit log as `OWNER_PASSWORD_RECOVERED`. Only someone with access to that computer and its `.env` file can do this, which is the security boundary.

## Local Backup & Restore Procedure (18-Month Retention)

- **Monthly Backup**: Run `.\scripts\backup_db.ps1` once a month (or register it in **Windows Task Scheduler**). It uses `mysqldump --single-transaction` to write timestamped `.sql` backups into `backups/` and prunes backups older than 18 months (~550 days).
- **Annual Restore Drill**: Test recovery once a year into a separate test schema (`production_mgmt_restore_test`) using:
  ```powershell
  .\scripts\restore_db.ps1 -BackupFile ".\backups\production_mgmt_YYYY-MM-DD_HHMM.sql"
  ```
