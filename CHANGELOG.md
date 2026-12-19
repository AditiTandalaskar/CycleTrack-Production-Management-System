# CycleTrack change log

A running record of what changed and why, newest first.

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
- New `scripts/generate_synthetic_data.py`: one year of shift entries (about 6,200 entries, 6,000+ stoppages and about 300 split-shift allocations) from a model of the shop floor. See [docs/SYNTHETIC_DATA.md](docs/SYNTHETIC_DATA.md).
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
