# CycleTrack synthetic data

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

**Result (seed 2026):** 7,344 entries and about 2,500 split-shift allocations; OEE 72.45% (Availability 87.86% × Performance 84.31% × Quality 97.82%); production efficiency 71.5%; reject rate 2.18%. The biggest downtime causes are no load (low demand and waiting for parts), job setups and changeovers, tool changes and power cuts. Margins are 16–28% per part, and monthly output value is ₹79 lakh to ₹1.17 crore (highest in the pre-Diwali October rush).

**Sample cost rates (assumptions, not real prices).** The generator sets these from the batch's first month, only for a machine type or part that has no rate at all; deleting the batch removes them unless the owner has changed them:

| Rate | Value |
|---|---|
| CNC machine hour | ₹650, then ₹690 from Apr 2026 |
| VMC machine hour | ₹900, then ₹950 from Apr 2026 |
| Material / selling price per piece | THF-01 ₹120 / ₹230 (₹240 from Apr 2026) · MMF-02 ₹95 / ₹295 · PBW-03 ₹22 / ₹72 (₹75 from Apr 2026) · FRD-04 ₹140 / ₹215 (₹225 from Apr 2026) · PCP-05 ₹110 / ₹350 · GFS-06 ₹160 / ₹280 · HSR-07 ₹260 / ₹405 · SSS-08 ₹75 / ₹225 (₹235 from Apr 2026) · ESD-09 ₹210 / ₹535 |

The prices were set from each part's actual cost to make in the generated year (all its operations at the machine hour rates, plus material). On the current year of 7,344 entries, margins come out at 16–28% per part. The April 2026 revision (power tariff up, four customer price increases) shows the "effective from" rate history in the Cost Rates form.

**Limits:** synthetic entries have no audit-log rows and no correction requests; the same seed always gives the same data.
