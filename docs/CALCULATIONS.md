# CycleTrack database and calculations

## Database Tables Overview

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

## Agreed Production Calculations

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

- **Two measures, two tabs:** **standard hours earned** first (good pieces × standard cycle time ÷ 3600, in whole hours) and **good pieces** second. Each gets its own model choice and its own MAPE, shown on its tab. Hours come first because they measure work content: when a 390-second VMC part replaces a 45-second washer, the piece count drops sharply but the hours do not. On the year of synthetic data (Dec 2025 – Nov 2026), the 8-week backtest picked the same-weekday-last-week baseline for hours, with a typical error of about ±10.5% (Holt-Winters: 12.6%), and the typical error for pieces was about ±17%.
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
