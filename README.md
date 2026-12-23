# CycleTrack Production Management System

**Every shift on a CNC/VMC shop floor: what was made, what was lost, and why.**

CycleTrack is a production logging and analytics system for a machine shop with **8 CNC turning centres and 2 vertical machining centres (VMC)** running two 12-hour shifts. Operators log each shift's output, rejects and stoppages. Supervisors review unusual entries and plan split shifts. Managers and the owner see OEE, downtime causes, costs, a tested output forecast and AI-written reports whose every number is checked against the data.

It started during my R&D internship at Aavishkar Engineering (Feb–May 2026), where I first digitised shift reporting with QR codes and Google Forms. I then built it into this full system as freelance work for the same plant (Sep–Nov 2026), to make the data secure, checked and useful for decisions.

![Production Overview](screenshots/01-production-overview.png)

| Role | What they do in CycleTrack |
|---|---|
| Operator | Logs a shift entry (machine, part, operation, good and rejected pieces, stoppages); sees only their own records; can request **one** correction per record |
| Supervisor | Approves or rejects corrections, reviews flagged entries, splits a machine's 8 productive hours across several jobs |
| Manager / Plant head | All records and analytics, AI reports, CSV export |
| Owner | Everything above, plus plant setup (machines, parts, cycle times, cost rates), user accounts and the audit trail |

> **Status:** ✅ v1.0 complete (December 2026)

**Stack:** React · TypeScript · Tailwind CSS · Node.js (Express) · MySQL 8 · Gemini API · Vitest · GitHub Actions

---

## Key results (one synthetic year, Dec 2025 – Nov 2026)

The numbers below come from a year of **synthetic** shift data (7,344 entries) made by a model of the plant, with known problems planted in it, to show what the dashboards can find. See [Data](#data).

**Plant performance**
- **OEE 72.45%** = Availability 87.86% × Performance 84.31% × Quality 97.82%. Production efficiency (good ÷ target) is **71.5%**, with a **2.18%** reject rate.
- **1,129,877 good pieces** against a target of 1,580,170, and **5,899 hours** of downtime.

**Where the time goes (downtime Pareto)**
- **No Load** (no job or waiting for parts) is the single biggest loss at **37.7%** of downtime. Together with **New Job Setup**, **Tool Change** and **Power Off**, four causes make up **84.4%** of all lost time.

**Machines and shifts**
- The planted **CNC-5 spindle problem** stands out: **47 breakdowns** and a mean time between failures (MTBF) of only **91 hours**, against 300–850 hours for the other CNCs.
- **VMC-1** has the lowest OEE (**67.18%**), mainly from lower availability.
- The **Day shift's OEE is 1.72 points higher** than Night (73.31% vs 71.59%): Night has less downtime but runs slower.

**Forecast and AI reports**
- The 6-day output forecast tests two models on 8 past weeks it has not seen. The simple **same-weekday-last-week** baseline (MAPE **10.5%**) beat Holt-Winters (12.6%), so the system shows the baseline.
- The **November vs October** AI report explains *why* output fell: standard hours earned dropped by 689.8 h, mainly from a 7,785-minute rise in No Load and 5 fewer working days. **All 22 numbers** in it match the system's own data.

---

## Screenshots

**Sign in:** one personal account per employee. Every account must change its starting password at first sign-in.
![Sign in](screenshots/02-sign-in.png)

**AI daily report:** a 3–4 line digest for the next shift. Gemini writes the text from numbers the code has already calculated, and the green box shows that all 12 numbers were checked against the data.
![AI daily report](screenshots/03-ai-daily-report.png)

**AI monthly report:** explains why output changed from one month to the next, ranks the causes and suggests countermeasures. All 22 numbers match the system's data.
![AI monthly summary](screenshots/04-ai-monthly-summary.png)

**Machine OEE & reliability:** availability, performance, quality, OEE, breakdowns, MTTR (mean time to repair) and MTBF (mean time between failures) for each machine.
![Machine OEE and reliability](screenshots/05-machine-oee-reliability.png)

**Output forecast:** next 6 working days, with the model chosen by backtest error and an "Explain this forecast" button.
![Output forecast](screenshots/06-output-forecast.png)

<details>
<summary><b>More screenshots</b> (downtime Pareto, Day vs Night, monthly comparison, AI suggestions, split-shift planning)</summary>

**Downtime Pareto:** stoppage causes from the largest loss to the smallest. The causes marked *Top cause* make up about 80% of downtime.
![Downtime Pareto](screenshots/07-downtime-pareto.png)

**Day vs Night shift:** the same measures for both shifts, side by side.
![Day vs Night](screenshots/08-day-vs-night.png)

**Monthly comparison:** November vs October 2026, including standard hours earned, which stays steady when the job mix changes.
![Monthly comparison](screenshots/09-monthly-comparison.png)

**AI suggestions and downtime breakdown:** improvement ideas with an owner for each, and every stoppage reason month against month.
![AI suggestions](screenshots/10-ai-suggestions.png)

**Split-shift hours:** a supervisor splits a machine's 8 productive hours between jobs before operators log their entries.
![Split-shift hours](screenshots/11-split-shift-hours.png)

</details>

---

## Rules built into the system

- **The target is calculated, not typed:** `floor(productive hours × 3600 ÷ standard cycle time)`.
- **CNC → VMC routing is enforced:** a VMC operation cannot be logged on a CNC machine, and the other way round.
- **Duplicate entries are blocked** by a unique key on date, shift, machine, part, operation and operator.
- **Impossible numbers are refused, unusual ones are flagged.** Output above 130% of target, or downtime longer than the 12-hour shift, cannot be saved. Efficiency above 120%, rejects above 20% and similar cases are saved but sent to the supervisor's **Entries to Check** page.
- **Combined rates use summed counts** (`Σgood ÷ Σtarget`), never an average of row percentages.
- **Every change is audited** with before and after snapshots.
- **The AI only explains numbers the code has calculated**, and every number it writes is checked against those numbers. Money never goes into AI reports, because supervisors can read them.
- **Forgotten passwords are handled inside the plant**, with no email: supervisors reset operators, the owner resets other staff, and a script on the server computer recovers the owner's account.

All formulas (OEE, MTTR, MTBF, costs, forecast, AI number check) are written out in [docs/CALCULATIONS.md](docs/CALCULATIONS.md).

---

## Plant routing and standard cycle times

All 9 parts go through **OP-10** (CNC setup 1: facing & turning) and **OP-20** (CNC setup 2: flip, back-face & chamfer) on any of **CNC-1 to CNC-8**. Four parts also need **OP-30** (drilling, pockets or spline) on **VMC-1 or VMC-2**.

Each cell is the standard cycle time, then the target for a normal 8-hour shift (`floor(8 × 3600 ÷ cycle time)`). These 22 standards set every target in the app and drive the synthetic data.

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

The values are the starting setup from [`sql/003_seed_plant_setup.py`](sql/003_seed_plant_setup.py); the owner can change them under **Master Data & Settings**. Split shifts use the supervisor's allocated hours instead of 8 (see [docs/CALCULATIONS.md](docs/CALCULATIONS.md#plant-routing-and-standard-cycle-times)).

---

## How it is built

```
browser (React + Tailwind)  ──HTTP/JSON──>  Node.js API (Express)  ──>  MySQL 8 (production_mgmt)
                                                   │
                                                   └──>  Gemini API (optional, AI reports)
```

- The browser never talks to MySQL. The API connects as a **least-privilege MySQL user**, never `root`, and passwords are stored only as bcrypt hashes.
- The database layer uses a connection pool, transactions and batched queries, so screens stay fast with a full year of data.
- AI reports are built from a JSON snapshot of verified metrics and saved, so unchanged data never costs a second API call.

---

## Data

| Data | What it is | Label |
|---|---|---|
| Plant setup | 8 CNC + 2 VMC, 9 parts, 22 standard cycle times, 19 staff accounts, as at my internship plant | Configured |
| Shift entries | One year of entries, stoppages and split shifts from [`scripts/generate_synthetic_data.py`](scripts/generate_synthetic_data.py) | Synthetic |
| Cost rates | Machine hour rates, material costs and selling prices | Assumed |

> Real shift records from the plant are not public, so the screenshots and results use **synthetic** data. The generator models routing between operations, line balancing, operator learning curves, tool wear, holidays, power cuts and planted problems (a failing CNC-5 spindle, a bad insert batch, counting mistakes), so every pattern has a known cause. Details: [docs/SYNTHETIC_DATA.md](docs/SYNTHETIC_DATA.md).

---

## Testing

- **91 TypeScript tests** cover every formula (target, efficiency, OEE, MTTR, MTBF, Pareto, costs), every data-check rule at its exact limit, the forecast and the AI number check. Each expected answer was worked out by hand first.
- **19 Python tests** check the data generator, for example that no operation ever machines more pieces than the previous operation made, and that line balancing keeps CNC waiting for parts under 3%.
- The tests were checked by breaking formulas on purpose: they failed both times.
- **GitHub Actions** runs the TypeScript check and all tests on every pull request.

```
npm test
```

---

## Repository structure

```
src/            screens: sign-in, operator, supervisor, dashboards, reports, owner console
server/         API, sign-in, calculations, costs, data checks, forecast, AI reports, number check
sql/            database schema, app user, upgrade scripts and the one-time plant setup
scripts/        synthetic data generator, backup/restore, owner password recovery
tests/          TypeScript tests (Vitest) and Python tests for the generator
docs/           setup guide, calculations, synthetic data, requirements
screenshots/    images used in this README
```

---

## How to run

1. Install **Node.js 22**, **Python 3.11+** and **MySQL 8**.
2. Run `sql/001_init_schema.sql` and `sql/002_create_app_user.sql` (set a strong password first).
3. Copy `.env.example` to `.env` and fill in the database password, a starting staff password, a session secret and, optionally, a Gemini API key. `.env` is never committed.
4. Set up the plant and staff accounts once:
   ```
   pip install -r requirements.txt
   python sql/003_seed_plant_setup.py
   ```
5. Optionally, fill one synthetic year: `python scripts/generate_synthetic_data.py`
6. Start the app and open http://localhost:3000:
   ```
   npm install --legacy-peer-deps
   npm run dev
   ```

Step-by-step Windows guide, upgrades, backups and owner password recovery: [docs/SETUP.md](docs/SETUP.md).

---

## Limitations

- **The results come from synthetic data.** They show what the system can find, not the real plant's performance.
- **The AI number check confirms that a number exists in the data**, not that it is attached to the right machine or shift. Matching each number to its label is a possible next step.
- **The forecast covers the whole plant**, not each machine, and does not know about future holidays or planned shutdowns.
- **Output value is what was made, not what was invoiced.** The system does not record dispatches or payments.
- It runs on **one local PC** with MySQL. Running it for several plants or over the internet would need hosting, HTTPS and backups off the machine.

---

## Project history

- **v0:** a prototype generated with Google AI Studio (React + Express + SQLite), kept on the [`archive/v0-typescript`](../../tree/archive/v0-typescript) branch.
- **Streamlit experiment:** a Python + Streamlit rebuild was tried and dropped, because it could not keep the clear, worker-friendly screens of v0.
- **v1.0:** the v0 screens moved to MySQL, then engineered further: data checks, roles and passwords, OEE and cost metrics, the AI number check, a tested forecast, a synthetic data generator and automated tests.

Every change and the reason for it: [CHANGELOG.md](CHANGELOG.md).

---

## Tools

React · TypeScript · Tailwind CSS · Node.js (Express) · MySQL 8 · Python · Gemini API · Vitest · Python unittest · GitHub Actions · Git and GitHub
