# CycleTrack Production Management System

CycleTrack is a shop-floor production logging and analytics system for a CNC/VMC machining plant, built during my manufacturing R&D internship for a plant with 8 CNC turning centres and 2 vertical machining centres. Operators log each shift's output, rejects and stoppages; supervisors approve corrections and split shift hours; managers and the owner see machine, part, operator and downtime analytics and export reports.

**Stack:** React · TypeScript · Tailwind CSS · Node.js (Express) · MySQL 8 · Gemini API · Vitest (tests) · GitHub Actions (runs the tests)

## What it does

| Role | Can do |
|---|---|
| Operator | Log a shift entry (date, shift, machine, part, operation, good qty, rejected qty, stoppages); see own records; request **one** correction per record |
| Supervisor | Approve/reject corrections; split a machine's 8 productive hours across several jobs; view analytics |
| Manager / Plant head | View all records and analytics; AI reports; export CSV reports |
| Owner | Everything above, plus supervisor oversight, audit trail, plant setup (machines, parts, cycle-time standards) and user accounts |

Key rules built into the system:

- **Target is calculated by the system, not typed by the operator:** `floor(productive hours × 3600 ÷ standard cycle time)`.
- **CNC → VMC routing is enforced:** an operation belongs to a machine type, so a VMC operation cannot be logged on a CNC machine.
- **Duplicate entries are blocked** by a unique key on (date, shift, machine, part, operation, operator).
- **Impossible numbers are refused, unusual ones are flagged.** Good + rejected above 130% of target, or downtime longer than the 12-hour shift, cannot be saved. Efficiency above 120%, rejects above 20%, downtime longer than the productive hours, parts made during full downtime, or an empty entry are saved but go to the supervisor's **Entries to Check** page.
- **Every change is audited** with before/after JSON snapshots.
- **Forgotten passwords** are handled inside the plant, no email needed: an operator's request goes to a supervisor, other staff go to the owner, and the owner sees a log of every reset. If the owner forgets their own password, a recovery script is run on the server computer (see below).
- **Combined rates use summed counts** (`Σgood ÷ Σtarget`), never an average of row percentages.
- **The AI only explains numbers the code has computed.** Daily and monthly Gemini reports are built from a JSON snapshot of verified metrics and cached so unchanged data never costs a second API call.
- **Every number the AI writes is checked.** After a report is generated, each figure in its factual sentences is compared with that snapshot; any figure that is not found is highlighted with a warning instead of being trusted silently.

## How it is built

```
browser (React + Tailwind)  ──HTTP/JSON──>  Node.js API (Express)  ──>  MySQL 8 (production_mgmt)
                                                   │
                                                   └──>  Gemini API (optional, AI reports)
```

- `src/`: the screens (login, operator workspace, supervisor console, management dashboard, reports, owner console)
- `server/`: the API, sign-in, calculations, AI reports and the MySQL access layer (`server/db.ts`)
- `sql/`: database schema, app user and the one-time plant setup script
- Passwords are stored only as bcrypt hashes; the app connects as a least-privilege MySQL user, never `root`.

## Project history

- **v0:** prototype generated with Google AI Studio (React + Express + SQLite). Preserved on the [`archive/v0-typescript`](../../tree/archive/v0-typescript) branch.
- **Streamlit experiment:** a Python + Streamlit rebuild was tried and dropped because it could not keep the clear, worker-friendly screens of v0.
- **v1 (current):** the v0 screens kept as they were, moved from SQLite to MySQL, with the database layer rewritten for a connection pool, transactions and batched queries.

## Change log (development notes)

A running record of what changed and why, newest first. It will be shortened once the project is finished.

**Fix: All Records & CSV page froze the browser**
- **Problem:** the page drew every filtered record at once. With the full year (about 6,200 records, around 70,000 table cells) the browser stopped responding as soon as the page opened.
- **Fix:** the table now shows 100 records per page with Previous and Next buttons, and goes back to page 1 when the filters change. The server and the records request are unchanged, and **Export CSV** still exports every filtered record.

**Fix: app would not start after MySQL restarted**
- **Problem:** `npm run dev` stopped with "Server requested authentication using caching_sha2_password, which needs the server's RSA public key". MySQL 8 asks for this key on the first sign-in after it restarts, and the newer `mysql2` refuses to fetch it by default.
- **Fix:** the app now allows it only when `DB_HOST` is this same computer (`localhost`, `127.0.0.1`, `::1`). A database on another computer still needs TLS, so nothing weakens for remote use.

**Owner testing round: small fixes**
- **Operation filter** on the Production Overview filters (All / OP-10 / OP-20 / OP-30, shown with the operation name). Without it, a machine and part filter could mix operations, and the screen did not say which one was being shown. The server takes a new `operation_id` parameter. Check: the three operations add up exactly to the whole year (15,80,170 target).
- The **shift summary** table shows the weekday next to each date, for example `2026-11-28 (Sat) · DAY`.
- The empty daily-report box on **Reports & AI Insights** no longer has a second "Generate" button; the button in the header is the only one.
- `sql/001_init_schema.sql` no longer uses the old integer display widths (`TINYINT(1)`, `INT(11)`), so MySQL 8 shows no warnings when it runs. `sql/002_create_app_user.sql` comment now names this application.

**Generator: parts flow through the routing, realistic prices (PR #24)**
- **Problem:** each machine of a CNC pair ran a full shift on its own operation, so OP-20 (usually faster) often made about twice as many pieces as OP-10 had fed it. Example: FRD-04 in January, 6,013 at OP-10 and 11,289 at OP-20. That is impossible on a real floor.
- **First fix:** work in progress between operations, so a later operation can only machine pieces the earlier one has made, and idle time is logged as No Load "Waiting for parts from OP-10". This was correct but harsh: OP-20 machines then stood idle 23–44% of the time, and efficiency fell to 54%.
- **Final fix:** line balancing, as a supervisor would do it. A starved OP-20 machine runs OP-20 for the hours its waiting pieces need, then OP-10 of the same part, recorded as split-shift allocations. VMC planning favours parts that are running low. CNC waiting fell to about 1% and efficiency is about 71.5%.
- **Sample prices recalculated** from each part's actual cost in the generated year: the earlier prices assumed full-speed machines and gave margins of only 3–8%, with two parts at a loss. Margins are now 16–28%. An **April 2026 rate revision** (machine hour rates and four prices) exercises the rate history.
- Split shifts now share a power cut by their hours, and a part's stops never exceed its own hours, so no false "downtime over productive time" flags.
- 2 new Python tests (19 in all): no operation ever machines more pieces than the previous one made, and line balancing keeps CNC waiting under 3%. Planted counting mistakes record how many pieces were over-counted, so they never pass on as real pieces.

**Cost rates by month (PR #23)**
- **Problem:** there was one current price per part. When the owner changed a price, every past month was re-valued at the new price, so last month's output value, margins and lost sales changed without anyone noticing.
- **Considered:** making the owner re-enter all rates every month. Rejected, because a forgotten month would show ₹0 and re-typing 20 numbers a month invites typing mistakes.
- **Chosen:** rates "effective from" a month, as in accounting software. A month uses the latest rate on or before it, rates carry forward, a change never touches earlier months, and correcting a past month needs an explicit tick and is audited.
- New tables `machine_hour_rates` and `part_rates` (migration `sql/012_add_rate_history.sql`, which copies existing rates and drops the old columns). Cost Rates form: a month picker, rates in force for that month, and the history under each rate.
- **Checked:** migrating the synthetic-year database gave the same figures to the rupee. A price correction from June changed June only, not April or May. Re-saving the same numbers stored nothing, a supervisor got 403, a fresh install plus the generator gave the same figures, and a batch delete kept a price the owner had changed.
- 4 new tests (91 TypeScript tests): latest rate on or before the month, each month at its own price, each month's hour rate, missing rate before the first month.

**Output value, part margins and a "why" for the monthly AI report (PR #22)**
- **Output value** (finished parts × selling price) on Cost of Losses, with a monthly column and the change from the previous month. Labelled as the value of what was made, not invoiced sales, which the system does not record.
- **Part Margins** table on Job & Operations: selling price, cost per finished part, margin in ₹ and %, lowest first; a negative margin is marked "loss".
- **Monthly AI report** now gets **standard hours earned** for both months, the change, and the change in working days. It is told that its main job is to explain *why* output changed from the evidence (downtime by cause, working days, machines), ranked by size, because the dashboard already shows the numbers. No rupees go into AI reports, because supervisors can read them.
- **Found:** with the sample prices, margins came out at only 3–8% and two parts at a loss. The sample prices assumed machines run at full speed, but the plant runs at about 74%. The sample prices will be corrected with the generator flow fix (next PR).
- 5 new tests (output value counted once per part, output value + lost sales = target value, margin, loss, missing price): 87 TypeScript tests in all.

**Fixes found with the year of data (PR #21)**
- **Cost double-counting fixed.** A part passes OP-10 → OP-20 (→ OP-30), so each piece appears in one entry per operation. Lost sales were valued at the full selling price at *every* operation, and material was counted at every operation. Now lost sales are counted only at the part's last operation and material only at its first (routing order from the part's cycle-time standards). On the synthetic year, lost sales value is now about ₹3.8 crore for the year (downtime cost about ₹34 lakh; the two are never added).
- **Cost per finished part** (overview and monthly table) is now a rolled-up unit cost: each operation's cost per good piece, added up per part, averaged over finished parts. Total cost ÷ finished parts was tried first and swung from ₹83 to ₹285 between months, because of pieces waiting between operations and a fast OP-20 making more pieces than OP-10 fed it. Machine Costs and Part Costs keep *cost per good piece at that operation*, and a part's operations add up to its full cost.
- **Forecast: hours first.** The forecast now has two tabs: standard hours earned (main, about ±9% typical error) and good pieces (about ±16%), each with its own model and MAPE. Gemini's explanation covers both.
- 7 new cost tests with hand-worked numbers, including the two-operation cases that would have caught the bug (82 TypeScript tests in all).

**Synthetic data generator (PR #20)**
- New `scripts/generate_synthetic_data.py`: one year of shift entries (about 6,200 entries, 6,000+ stoppages and about 300 split-shift allocations) from a model of the shop floor. See section 5.
- Each run is a **batch** listed in two new tables (`synthetic_batches`, `synthetic_batch_rows`; migration `sql/011_add_synthetic_batches.sql`), so `--delete-batch` removes exactly that data, the AI reports for those dates, and the sample cost rates it set (unless the owner has changed them since). The app never reads these tables, and nothing in the app says the data is synthetic.
- **Bug fixed: setup script.** `sql/003_seed_plant_setup.py` still imported the old Python app (`app/auth.py`, `app/db.py`), which was deleted when the project moved back to React, so a fresh install failed at Step 4. The shared code now lives in `scripts/plant_db.py`, and the setup was tested on a brand-new database.
- **Chart fix:** with a year of data, the daily target-vs-output chart had overlapping labels; above 60 days it now shows one bar per week.
- Checked against the app itself: all generated entries pass the app's data checks, their flags match the TypeScript rules exactly, every target equals floor(hours × 3600 ÷ cycle time), and every entry's downtime equals the sum of its stoppages.
- **Found with the realistic data** (fixed in the next PR): the piece forecast is weak when the job mix changes, and cost metrics count lost sales and material at every operation of a part.
- 17 Python tests (`tests/python/test_generator.py`), now also run by GitHub on every pull request.

**Output forecast (PR #19)**
- New `server/forecast.ts` and the **Output Forecast** block on Production Overview (manager, plant head, owner): plant-wide good output for the next 6 working days.
- Two models: a baseline (same weekday last week) and Holt-Winters (level + damped trend + weekly pattern), written in TypeScript, no extra library.
- Backtest on up to 8 past weeks; the model with the lower MAPE is shown. Both MAPEs are on the page.
- **Problem found while testing:** a few days with almost no output (a shutdown or entries not filled in) pushed the backtest error to ±287%, because MAPE divides by the actual output. Days below half of the median day are now left out of learning and scoring, and the page lists them. With that fix, the same data gave ±1.5%.
- "Explain this forecast": Gemini writes 2–3 lines from the computed forecast (it does not forecast anything itself); its numbers go through the AI number check, and each use is written to the audit log as `FORECAST_EXPLAINED`.
- 13 new tests (`tests/forecast.test.ts`).

**Automated tests (PR #18)**
- Added **Vitest**, a test runner for TypeScript projects. It is a *dev dependency*: it is installed for development and testing only and is not part of the running app. Run the tests with `npm test`.
- 62 tests in `tests/`, each with its expected answer worked out by hand (see "How the calculations are tested").
- Added **GitHub Actions** (`.github/workflows/tests.yml`): on every pull request, GitHub installs the project on its own computer, runs the TypeScript check (`tsc --noEmit`) and the tests, and shows a green ✓ or red ✗ on the pull request.
- The workflow uses `actions/checkout@v5` and `actions/setup-node@v5`. The first run used v4, which GitHub warned about because v4 runs on Node.js 20, which GitHub Actions is retiring.
- Result: no formula errors found. Two formulas were broken on purpose to confirm the tests catch mistakes.
- The plan was reordered so the tests come before the forecast: the forecast, costs and AI check all depend on these formulas.

**AI number check (PR #17)**
- New `server/numberCheck.ts`: every number in the factual parts of a Gemini report is compared with the system's own calculations; numbers not found are listed in an amber warning and highlighted in the report.
- Gemini's prompts now say not to calculate new numbers.
- **Bug found and fixed:** monthly AI reports could never be saved. The data fingerprint stored with each report (~85 characters for a monthly comparison) did not fit the 64-character database column, so MySQL refused it ("Data too long"). It is now stored as a SHA-256 hash, which is always 64 characters.

**Cost metrics (PR #16)**
- Scrap cost, downtime cost, lost sales value and cost per good piece, by month, machine and part. Visible only to owner, plant head and manager.
- Owner sets machine hour rates and part material cost and selling price in Master Data & Settings → Cost Rates. Migration `sql/010_add_cost_rates.sql`.

**Plant metrics (PR #15)**
- OEE (Availability × Performance × Quality) by machine, part, month, shift and operator; MTTR and MTBF; downtime Pareto; Operators & Shifts page; Day vs Night comparison.
- New stoppage reason **Machine Breakdown** (used for MTTR and MTBF). Migration `sql/009_add_breakdown_reason.sql`.
- Every dashboard block explains its measure in one or two lines, with full forms (e.g. MTTR = mean time to repair).

**Plant routing (PR #14)**
- README table of the 9 parts, their operations (OP-10, OP-20 on CNC; OP-30 on VMC for 4 parts) and standard cycle times.

**Data checks and owner recovery (PRs #11, #12, #13)**
- Impossible entries are refused (output above 130% of target, downtime longer than the shift); unusual ones are saved and flagged on the supervisor's **Entries to Check** page. Migration `sql/008_add_flag_review.sql`.
- `npm run reset-owner-password`: owner password recovery, run on the server computer only.
- Lesson: PRs #11 and #12 were merged into other feature branches instead of main, so PR #13 was needed to bring them into main. Every pull request now targets main.

**Passwords (PRs #9, #10)**
- Every account must change its password at first sign-in. Migration `sql/006_add_password_change.sql`.
- Forgot-password requests: operators are reset by a supervisor, other staff by the owner, and the owner sees every decision. Migration `sql/007_add_password_reset_requests.sql`.

**Back to the AI Studio screens on MySQL (PRs #7, #8)**
- The Python + Streamlit version was replaced by the original React screens, now running on MySQL with a connection pool and transactions.
- Fixed an `npm install` error (ERESOLVE, a version clash between packages): install with `npm install --legacy-peer-deps`.

**Early fixes (PRs #1 to #6)**
- Real company data and documents removed; project renamed to CycleTrack; "demo" wording removed; light theme made readable.

## Roadmap

- [x] React UI running on MySQL with a least-privilege app user
- [x] Data-quality rules on every shift entry (impossible counts rejected, unusual ones flagged for review)
- [x] First-sign-in password change for every account
- [x] Forgot-password requests: supervisors reset operators, the owner resets other staff, the owner sees every decision
- [x] Owner password recovery script (run on the server computer only)
- [x] OEE by machine, part, month, shift and operator; downtime Pareto; MTTR and MTBF; Day vs Night
- [x] Cost metrics (scrap cost, downtime cost, lost sales value, cost per good piece) for owner, plant head and manager
- [x] AI report number check (flags any figure the AI wrote that is not in the computed data)
- [x] Output forecast with a baseline, a better model and a backtest (MAPE)
- [x] Automated tests for the calculations, costs and the forecast (91 TypeScript + 19 Python tests, run on every pull request)
- [x] Realistic synthetic data generator (one year, 8 CNC + 2 VMC, 14 operators)

---

## 1. Windows Setup & Run Instructions (Beginner-Friendly)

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
npm install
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

It refuses to run if real shift entries already exist (they would mix), unless `--allow-existing` is given. See section 5 for how the data is made.

### If the Plant Owner forgets their password
Nobody can reset the owner from the web page, on purpose. On the computer that runs CycleTrack, open PowerShell in the project folder and run:

```powershell
npm run reset-owner-password
```

Type a new starting password twice (it is not shown on screen). The owner signs in with it and is asked to choose their own password. The reset is written to the audit log as `OWNER_PASSWORD_RECOVERED`. Only someone with access to that computer and its `.env` file can do this, which is the security boundary.

---

## 2. Database Tables Overview

| Table | Purpose |
| :--- | :--- |
| `roles` | Defines the 5 system roles (`operator`, `supervisor`, `manager`, `plant_head`, `owner`). |
| `users` | Individual user accounts with employee codes, role, `bcrypt` password hash, active switch and first-sign-in password flag. |
| `system_settings` | Configurable plant rules: `productive_hours_per_shift` (default `8.00`), `shift_duration_hours` (default `12.00`), `retention_months` (default `18`). |
| `machines` | Configurable CNC and VMC machine master list (`CNC-1`..`CNC-8`, `VMC-1`, `VMC-2`). |
| `jobs` | Configurable 2-Wheeler / 3-Wheeler component master list (`job_code`, `part_name`, `vehicle_segment`). |
| `machine_hour_rates` | Machine hour rate for CNC and VMC, each from the month it starts (`effective_month`). |
| `part_rates` | Material cost and selling price per piece for each part, each from the month it starts (`effective_month`). |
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

### Plant metrics: OEE, reliability and losses

All of these use the same filtered records as the rest of the dashboard and are worked out from summed minutes and pieces, never by averaging percentages.

- **Planned time** = allocated productive hours × 60 (8 hours = 480 minutes per machine shift; a split shift uses the supervisor's allocated hours).
- **Availability (%)** = (planned time − downtime) ÷ planned time. Downtime counts only up to the planned time, so a 12-hour stoppage cannot push it below 0.
- **Performance (%)** = (pieces made × standard cycle time) ÷ run time, capped at 100%. Over 100% usually means the standard cycle time is wrong, which the data checks already flag.
- **Quality (%)** = good pieces ÷ all pieces made.
- **OEE (%)** = Availability × Performance × Quality. Shown by machine, part and operation, month, shift and operator.
- **Machine breakdown** is the stoppage reason *Machine Breakdown* (planned maintenance is a separate reason and does not count).
- **MTTR** (mean time to repair) = breakdown minutes ÷ number of breakdowns. Shorter is better.
- **MTBF** (mean time between failures) = run time ÷ number of breakdowns. Longer is better.
- **Downtime Pareto** = stoppage reasons sorted from the largest loss, with each reason's share and the running total. Reasons up to about 80% are marked *Top cause*.
- **Operator results** = target attainment (good ÷ target), reject rate, OEE, Day/Night shift count and flagged entries per operator.
- **Day vs Night** = every measure above for each shift, side by side.

### Cost metrics (₹)

Visible only to the **owner, plant head and manager** (the API leaves them out for everyone else). The owner sets the rates under **Master Data & Settings → Cost Rates**: a machine hour rate for CNC and for VMC (power, tooling, maintenance and the operator's wage share for one machine hour), and a material cost and selling price per piece for each part.

**Rates by month ("effective from").** Every rate is saved with the month it starts from, in two tables (`machine_hour_rates`, `part_rates`). Each shift entry is costed with the rates of **its own month**: the latest rate whose start month is on or before it.
- A rate **carries forward** until it is changed, so the owner types a rate only when it actually changes. Saving the same numbers again stores nothing.
- A later change **never re-values earlier months.** Example: shaft ₹150 from Nov 2025, ₹170 from Jan 2026. November stays at ₹150 for good, and January onwards uses ₹170.
- Changing a **past** month is a correction of history. The form asks for a "Correct a past month" tick, and the change re-values that month and the ones after it, up to the next rate change.
- Every change is audited as `COST_RATES_UPDATED` (month, old and new values, owner).
- A month before a rate's first start month has no rate. Its entries are counted in the amber "missing rate" note.
- The Cost Rates form shows the rates in force for the chosen month and each rate's history ("₹22 / ₹60 from Dec 2025 → ₹22 / ₹70 from Jun 2026").
- Upgrading: `sql/012_add_rate_history.sql` copies the rates already entered as starting from the first month with entries, then removes the old single-value columns. The figures stay exactly the same (checked on the synthetic year).

- **Scrap cost** = rejected pieces × (material cost + cycle time in hours × machine hour rate). A scrapped part wastes its material *and* the machine time spent on it.
- **Downtime cost** = downtime hours (counted up to the planned hours) × machine hour rate.
- **One part, several operations:** a part passes OP-10 → OP-20 (→ OP-30 on a VMC), and the same piece appears in one shift entry per operation. So material is counted **once, at the part's first operation**, and lost sales **once, at its last operation** (the routing comes from the part's active cycle-time standards, in operation order).
- **Output value** = good pieces at the part's last operation × selling price: the money value of what was finished. It is **not invoiced sales**: the system does not record dispatches or payments, so a finished part may still be in stock. The monthly table shows its change from the previous month. Output value + lost sales value = target × selling price.
- **Lost sales value** = shortfall pieces at the part's last operation × selling price.
- **Production cost** = planned hours × machine hour rate + pieces made × material cost (material at the first operation only).
- **Cost per finished part** (overview and monthly table) is a **rolled-up unit cost**: for each part, add the cost per good piece of each of its operations (material sits in the first), then average the parts weighted by finished parts (good pieces out of the last operation). Simply dividing total cost by finished parts was tried first and swung from ₹83 to ₹285 between months, because pieces wait between operations and a fast OP-20 can make more pieces than OP-10 fed it that month. A part with an operation that made no good pieces in the period is left out (its unit cost would be incomplete).
- **Cost per good piece** (Machine Costs, Part Costs) = production cost of those entries ÷ their good pieces, i.e. the cost of one good piece at that stage. A part's operations add up to its cost per finished part.
- **Margin per part** = selling price − cost per finished part (also as % of the selling price). Example: sells for ₹150, costs ₹78 → margin ₹72 = 48%. It shows which parts are worth the machine time; a negative margin (shown in red as "loss") means every piece costs more to make than it sells for. Shown in **Part Margins** on Job & Operations, lowest margin first.
- Downtime cost and lost sales value describe the **same lost time from two sides** (what the idle machine cost, and what the missing parts would have sold for), so they are **never added together**.
- Records whose part or machine type has no rate yet are counted and shown in an amber note, so a missing rate never silently makes costs look smaller.
- Shown as: Cost of Losses (overview, with a monthly table), Machine Costs, Part Margins and Part Costs. Part Margins shows the average selling price of the finished parts when the price changed within the filtered period.

### What the system calculates vs what the AI explains

- **The system** calculates every number and the evidence behind it: output, costs, and month-to-month changes by cause (downtime minutes per reason, working days, each machine). These are exact and tested.
- **The AI (Gemini)** explains *why*: it reads that evidence, names the 2–3 causes that explain most of a change (for example "fewer standard hours, mainly no load after Diwali, then power cuts"), ranks them, and suggests what to fix. It never calculates, and it says so when the evidence does not explain a change.
- **The number check** (below) confirms that every number the AI writes is one the system calculated.
- **Money stays out of the AI reports.** Supervisors can read daily and monthly AI reports, and money is only for the owner, plant head and manager, so the monthly report measures output in **standard hours earned** (good pieces × standard cycle time), not rupees. It also shows standard hours earned in its month-over-month table.

### AI number check

Gemini is told to use only the numbers in the snapshot, but a language model can still round wrongly, mix up two machines or work out a figure of its own. So after every daily or monthly report, `server/numberCheck.ts` reads each number in the report's **factual** parts (daily: headline and summary lines; monthly: summary, what went well, what went wrong, downtime impact) and looks for it in the snapshot that was sent to Gemini.

- A number **matches** when it equals a snapshot value after rounding to the decimals the AI wrote (87.5% and 87% both match 87.46).
- Downtime minutes also match when written as hours (210 min → 3.5 h); a negative change also matches without its sign ("down 120").
- **Not checked:** dates, months and years; machine, part and operation codes (CNC-02, OP-10); ordinals (1st, 2nd); small counting words 0–3; the plant facts in the prompt (8 productive hours, 12-hour shifts); and suggestions or next-shift actions, because those are ideas and targets, not facts.
- The page shows a green note when every number matches, or an amber warning listing each number that was not found, with the number highlighted in the report. The report is still shown, because a mismatch may only be a different rounding.
- The prompt also tells Gemini not to calculate new numbers (percentage changes, averages), so a mismatch usually means a real mistake.
- **Limitation:** the check confirms that a number exists in the data, not that it is attached to the right machine or shift. "CNC-3 ran at 91.2%" passes if 91.2 is any value in the snapshot (for example the Day shift's efficiency). Matching each number to its label is a possible next step.
- The result is worked out each time a report is opened, from the snapshot saved with that report, so reports saved before this feature are checked too. The counts are also written to the audit log when a report is generated.

### Output forecast

The **Output Forecast** block on Production Overview (manager, plant head and owner) predicts the plant's output for each of the next **6 working days** (Monday to Saturday). It uses all past entries, not the dashboard filters.

- **Two measures, two tabs:** **standard hours earned** first (good pieces × standard cycle time ÷ 3600, in whole hours) and **good pieces** second. Each gets its own model choice and its own MAPE, shown on its tab. Hours come first because they measure work content: when a 390-second VMC part replaces a 45-second washer, the piece count drops sharply but the hours do not. On the year of synthetic data, the typical error was about ±9% for hours and ±16% for pieces.
- **Series:** the total per day. Sundays and holidays have no entries, so they are simply not in the series (never counted as 0). Today is left out because its entries are not complete yet.
- **Abnormal days:** a day below half of the median day (a half-holiday, a shutdown, or a day whose entries were not filled in) is left out of learning and scoring, and listed on the page. Without this, one 150-piece day against a usual 4,800 makes MAPE explode and teaches the model a false drop.
- **Baseline model:** same weekday last week (next Tuesday = the most recent Tuesday).
- **Holt-Winters model** (triple exponential smoothing): keeps a *level*, a *trend* (damped, so a short rise is not projected forever) and a *weekly pattern* by weekday. Its settings (alpha, beta, gamma) are chosen by trying 80 combinations and keeping the one that best predicted each next day of the history.
- **Backtest:** for each of the last 8 weeks (or fewer if there is less data), both models learn only from the days *before* that week, predict it, and are compared with what really happened. No model ever sees the week it is tested on.
- **MAPE** (mean absolute percentage error) = average of |actual − forecast| ÷ actual, in %. The model with the lower MAPE is shown, and its MAPE is shown as the *typical error*.
- **Minimum data:** 24 normal working days (3 weeks to learn from and 1 week to test on). Until then the block says how many days there are so far.
- **Explain this forecast:** Gemini writes 3–4 lines from both computed forecasts (hours first). It does not forecast anything itself, and its numbers go through the AI number check.
- **Limits:** festival holidays and planned shutdowns are not known in advance, so the forecast for those days must be checked against the plan. It forecasts the whole plant, not each machine.

### Plant routing and standard cycle times

All 9 parts go through **OP-10** (CNC setup 1: facing & turning) and **OP-20** (CNC setup 2: flip, back-face & chamfer) on any of **CNC-1 to CNC-8**. Four parts also need **OP-30** (drilling, pockets or spline) on **VMC-1 or VMC-2**. The app blocks a VMC operation on a CNC machine and the other way round.

Each cell is the standard cycle time, then the target for a normal 8-hour shift (`floor(8 × 3600 ÷ cycle time)`).

| Part | OP-10 (CNC) | OP-20 (CNC) | OP-30 (VMC) |
|---|---|---|---|
| THF-01 Threaded Hub Flange | 180 s → 160 | 75 s → 384 | – |
| MMF-02 Multi-Hole Mounting Flange | 150 s → 192 | 75 s → 384 | 195 s → 147 |
| PBW-03 Plain Bushing / Thrust Washer | 75 s → 384 | 45 s → 640 | – |
| FRD-04 Forged Recessed Disc / Hub | 95 s → 303 | 50 s → 576 | – |
| PCP-05 Pocketed Cam / Clutch Plate | 105 s → 274 | 75 s → 384 | 345 s → 83 |
| GFS-06 Grooved Flanged Stub Shaft | 155 s → 185 | 100 s → 288 | – |
| HSR-07 Heavy Stepped Rotor Shaft | 150 s → 192 | 150 s → 192 | – |
| SSS-08 Slender Stepped Shaft (Grooved) | 135 s → 213 | 135 s → 213 | 60 s → 480 |
| ESD-09 External Splined Drive Shaft | 145 s → 198 | 140 s → 205 | 390 s → 73 |

When a supervisor splits a machine's shift between jobs, the target uses the allocated hours instead of 8 (for example GFS-06 OP-20 for 4 hours: `floor(4 × 3600 ÷ 100)` = 144). The owner can change these standards under **Master Data & Settings**; the values above are the starting setup from `sql/003_seed_plant_setup.py`.

---

### How the calculations are tested

Every screen in the system depends on these formulas, so each one has automated tests in `tests/`. Run them with:

```
npm test
```

- **Expected answers are worked out by hand first** and written in the test as a comment (for example `A = 860 ÷ 960 = 0.89583 → 89.58%`), so anyone can check the test itself with a calculator.
- **Covered:** target, efficiency, reject rate, shortfall, OEE and its three factors, MTTR, MTBF, the downtime Pareto, all cost measures, every data-check rule (with the exact limits, such as 500 allowed and 501 refused for a target of 384), and the AI number check.
- **Easy-to-miss rules have their own tests:** rates combine from summed counts (not an average of percentages); one machine above target never hides another machine's shortfall; downtime is counted only up to the planned time; performance is capped at 100%; OEE is 0 when a machine was down all day or ran without making anything; split shifts use their own hours.
- **Totals must reconcile:** on 300 generated entries, Day + Night and the sum of all machines must equal the plant total.
- **The operator's live preview** uses a separate copy of the basic formulas in the browser, so a test checks that both copies always give the same answer.
- **The tests were checked by breaking formulas on purpose** (removing the 100% performance cap, and the downtime limit in the cost formula). The tests failed both times, so they really catch mistakes.
- GitHub runs the tests and the TypeScript check on every pull request (`.github/workflows/tests.yml`).

## 4. Local Backup & Restore Procedure (18-Month Retention)

- **Monthly Backup**: Run `.\scripts\backup_db.ps1` once a month (or register it in **Windows Task Scheduler**). It uses `mysqldump --single-transaction` to write timestamped `.sql` backups into `backups/` and prunes backups older than 18 months (~550 days).
- **Annual Restore Drill**: Test recovery once a year into a separate test schema (`production_mgmt_restore_test`) using:
  ```powershell
  .\scripts\restore_db.ps1 -BackupFile ".\backups\production_mgmt_YYYY-MM-DD_HHMM.sql"
  ```

## 5. Synthetic Data

The year of data used for the screenshots and the test round is **synthetic**. It is produced by `scripts/generate_synthetic_data.py`, a small model of the plant, so every pattern in it has a known cause.

**What it models**
- **Calendar:** 1 Dec 2025 to 30 Nov 2026 (or the 365 days ending yesterday). Two 12-hour shifts, Monday to Saturday. Off on Sundays and Maharashtra holidays (Christmas, Republic Day, Holi, Gudi Padwa, Maharashtra Day, Independence Day, Ganesh Chaturthi, Dussehra) and a Diwali shutdown on 8–11 Nov 2026.
- **Routing:** CNC pairs (1-2, 3-4, 5-6, 7-8) run OP-10 and OP-20 of the same part; VMC-1 and VMC-2 run OP-30 of MMF-02, PCP-05, SSS-08 and ESD-09. Each machine changes job every 1–3 weeks, with a setup stop and a first-piece QC wait. About 4% of CNC shifts are split between two jobs by a supervisor for an urgent order.
- **Parts flow through the routing:** OP-20 can only machine pieces OP-10 has already made, and OP-30 only pieces from OP-20. Pieces waiting between operations are work in progress. When a later operation runs out of them, the rest of its shift is logged as **No Load** with the note "Waiting for parts from OP-10".
- **Line balancing:** OP-20 is usually faster than OP-10, so its machine would often wait. The supervisor splits that shift instead: OP-20 until the waiting pieces are done, then the same part's OP-10 for the remaining hours, with a short changeover. These are the "Balancing OP-10 / OP-20" split-shift allocations, about 7 a day. The CNC machines wait for parts only about 1% of their time.
- **Planning for the VMCs:** a VMC takes the OP-30 part with the most pieces waiting. When a VMC part runs low, the next CNC job change prefers it, and a CNC pair does not start a VMC part that already has more than 3,000 pieces waiting. The VMCs still wait for parts 5–8% of their time, which is realistic for the slowest machines.
- **People:** two teams of 7 operators swap Day and Night every week; each operator has a fixed station and a personal speed (96–102%). op13 joins on 2 Mar 2026 and op14 on 6 Jul 2026; new joiners start at about 78% speed and approach full speed within two months.
- **Output:** run time × 60 ÷ standard cycle time × a speed factor (operator, learning curve, night shift 5% slower, tool wear, ±3% shift-to-shift variation).
- **Stoppages:** tool changes (more likely as the tool wears), job setups, monthly maintenance, rare long breakdowns, plant-wide power cuts (load shedding), "no load" when demand is low, and "other" with a note.
- **Quality:** reject rate 1.4–2.4% per machine, a little higher at night and with a worn tool. Overall about 2.1%.
- **Demand:** busy weeks before Diwali (12 Oct–7 Nov: no idle machines, 2% faster, three Sunday overtime day shifts), slow weeks after it (more "no load").

**Planted problems** (things the dashboards should reveal)
- **CNC-5 spindle trouble, July to mid-September:** breakdowns about 15 times more often, fixed by a full-shift bearing replacement on 16 Sep. CNC-5 shows the lowest MTBF.
- **Bad insert batch on CNC-3 and CNC-4, 15–27 June:** rejects of 7–10%, and one shift at 24% that is flagged.
- **Counting mistakes and empty entries:** a few entries above 120% of target or with no numbers. Older ones are already checked by a supervisor (with a note); the two most recent wait on **Entries to Check**.

**Result (seed 2026):** about 7,300 entries and 2,500 split-shift allocations; OEE about 72% (Availability 88% × Performance 84% × Quality 98%); production efficiency about 71.5%; reject rate about 2.2%. The biggest downtime causes are no load (low demand and waiting for parts), job setups and changeovers, tool changes and power cuts. Margins are 16–28% per part, and monthly output value is ₹79 lakh to ₹1.17 crore (highest in the pre-Diwali October rush).

**Sample cost rates (assumptions, not real prices).** The generator sets these from the batch's first month, only for a machine type or part that has no rate at all; deleting the batch removes them unless the owner has changed them:

| Rate | Value |
|---|---|
| CNC machine hour | ₹650, then ₹690 from Apr 2026 |
| VMC machine hour | ₹900, then ₹950 from Apr 2026 |
| Material / selling price per piece | THF-01 ₹120 / ₹230 (₹240 from Apr 2026) · MMF-02 ₹95 / ₹295 · PBW-03 ₹22 / ₹72 (₹75 from Apr 2026) · FRD-04 ₹140 / ₹215 (₹225 from Apr 2026) · PCP-05 ₹110 / ₹350 · GFS-06 ₹160 / ₹280 · HSR-07 ₹260 / ₹405 · SSS-08 ₹75 / ₹225 (₹235 from Apr 2026) · ESD-09 ₹210 / ₹535 |

The prices were set from each part's actual cost to make in the generated year (all its operations at the machine hour rates, plus material), for margins of about 14–26%. The April 2026 revision (power tariff up, four customer price increases) shows the "effective from" rate history in the Cost Rates form.

**Limits:** synthetic entries have no audit-log rows and no correction requests; the same seed always gives the same data.
