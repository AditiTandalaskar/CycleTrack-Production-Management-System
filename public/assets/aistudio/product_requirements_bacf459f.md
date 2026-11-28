# Avishkar Production Log — Product Requirements (MVP)

## Purpose and boundary

Build a local-only portfolio demo for a small CNC/VMC manufacturer. Use synthetic records and fictional accounts only. The earlier Google Form and spreadsheet are background references; neither their fields nor records are used as the new database design or migrated into it.

## Users and access

- Operators submit production records and see only their own records. They can request one correction per record.
- Supervisors review correction requests and approve or reject them. An approval permits one operator edit and resubmission; the record is then locked.
- Managers, plant head, owner, and administrator can browse all records, dashboard, reports, and form. Administrative editing should retain an audit trail.
- Demo app, MySQL database, and browser run on one PC.

## Production entry

Each row represents one production date, shift, machine, operator, job, and operation for the completed shift. Capture cycle seconds per part for one operation, actual good quantity, required rejected quantity (zero if none), interruption reason/duration/note, and general notes. The paper sheets show a 12-hour shift window; use 8 productive hours to calculate the shift target. The target assumes one job/operation uses all 8 productive hours on that machine; if multiple jobs share the machine in one shift, their target time must be allocated before separate records are entered. Operators do not enter planned minutes. Night shift runs 20:00–08:00 and is grouped under its start date.

Actual quantity means accepted good parts only and excludes rejected parts. Rejected quantity is counted separately; total produced = actual good + rejected. Reject rate = rejected ÷ total produced. Loss quantity is the target gap and includes both rejected parts and parts not produced. Interruption duration/reason is recorded separately and must not be presented as an exact part-loss calculation. Supplier-returned raw-material scrap is distinct.

## Metrics

- Expected quantity = floor(8 productive hours × 3,600 ÷ cycle seconds per part); calculate this before the shift. Show its average per productive hour for planning. The first digital version records shift totals, not hourly actual-output rows.
- Production attainment = actual good quantity ÷ expected quantity.
- Loss quantity = max(expected quantity − actual good quantity, 0); it includes rejects and any unproduced quantity. Show over-target output separately.
- Total produced = actual good quantity + rejected quantity.
- Reject rate = rejected quantity ÷ total produced. Aggregate rates use summed counts, not an average of row rates.
- Downtime reasons and duration are shown as reported; the system must not claim an exact number of parts lost to a cause.

## Reports and retention

Managers see concise morning/night summaries by production date: operators, jobs, actual good and expected output, total produced, rejects, loss quantity, reasons, and notes. Generate detailed CSV reports only on demand. Keep synthetic demo records locally for 18 months; back up monthly and practice restore annually.

## Not in first version

Cloud/company deployment, machine telemetry, ERP, costing, inventory, automatic fault attribution, AI summaries, and OEE until its input definitions are established. The assumed demo fleet is 11 CNC and 4 machines called PMC pending confirmation of their type.
