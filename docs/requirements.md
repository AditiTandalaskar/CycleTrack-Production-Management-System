# CycleTrack — product requirements (v1)

## Purpose and boundary

A production management system for a CNC/VMC machining plant (8 CNC + 2 VMC, two 12-hour shifts), running locally on one PC with MySQL.

## Users and access

- **Operators** submit production records and see only their own records. They can request one correction per record.
- **Supervisors** approve or reject correction requests. An approval permits one operator edit and resubmission; the record is then locked. Supervisors also split a machine's productive hours when several jobs share it in a shift.
- **Managers, plant head and owner** browse all records, analytics and reports. Owner manages plant setup and user accounts. All administrative edits are audited.
- Every person has a personal account and must replace the starting password at first sign-in.

## Production entry

One record = one production date × shift × machine × operator × job × operation. The operator enters good quantity, rejected quantity (0 if none), stoppages (reason, duration, note) and general notes. The standard cycle time comes from the job + operation master data.

Shift window is 12 hours with 8 productive hours used as the target basis. Night shift runs 20:00–08:00 and is grouped under its start date.

## Metrics

- Expected (target) quantity = floor(allocated productive hours × 3600 ÷ standard cycle seconds)
- Production attainment = good ÷ target
- Shortfall = max(target − good, 0); over-target output is shown separately
- Total produced = good + rejected; reject rate = rejected ÷ total produced
- Aggregates use summed counts, never averages of row percentages
- Downtime is shown as reported; the system does not claim an exact number of parts lost to a cause

## Fleet and parts

8 CNC turning centres (CNC-1…CNC-8) and 2 vertical machining centres (VMC-1, VMC-2). 9 two/three-wheeler components. Operations OP-10 and OP-20 run on CNC; OP-30 runs on VMC.

## Built since these requirements

OEE (availability × performance × quality), MTTR and MTBF, downtime Pareto, Day vs Night comparison, cost metrics (scrap cost, downtime cost, output value, lost sales value, part margins), a backtested 6-day output forecast, and AI daily and monthly reports with an automatic number check. Details: [CALCULATIONS.md](CALCULATIONS.md).
