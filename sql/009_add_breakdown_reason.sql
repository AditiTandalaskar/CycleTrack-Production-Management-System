-- Adds the "Machine Breakdown" stoppage reason used for MTTR and MTBF.
-- New installs already get it from 003_seed_plant_setup.py.
-- Run once as an admin user (for example in MySQL Workbench, connected as root).
USE production_mgmt;

INSERT INTO downtime_reasons (reason_code, reason_name, requires_note, is_active)
SELECT 'BREAKDOWN', 'Machine Breakdown', 0, 1
WHERE NOT EXISTS (SELECT 1 FROM downtime_reasons WHERE reason_code = 'BREAKDOWN');
