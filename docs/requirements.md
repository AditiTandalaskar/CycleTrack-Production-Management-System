# Product requirements (v1)

## Purpose and boundary

A local portfolio demo of a production management system for a small CNC/VMC machining plant. The plant is fictional and all records are synthetic. No real company, employee, machine or production data is used.

## Users and access

- **Operators** submit production records and see only their own records. They can request one correction per record.
- **Supervisors** approve or reject correction requests. An approval permits one operator edit and resubmission; the record is then locked. Supervisors also split a machine's productive hours when several jobs share it in a shift.
- **Managers, plant head and owner** browse all records, analytics and reports. Owner manages plant setup. All administrative edits are audited.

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

## Demo fleet and parts

8 CNC turning centres (CNC-1…CNC-8) and 2 vertical machining centres (VMC-1, VMC-2). 9 illustrative two/three-wheeler components. Operations OP-10 and OP-20 run on CNC; OP-30 runs on VMC.

## Planned (see README roadmap)

Data-quality rules, AI summaries, synthetic one-year dataset, OEE, forecasting, Docker.
