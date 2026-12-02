-- CycleTrack Production Management System — Least-Privilege MySQL Application User
-- Run this script once in MySQL Workbench as an admin user AFTER running 001_init_schema.sql.
-- Replace 'REPLACE_WITH_STRONG_PASSWORD' before executing, then place the same password in .env.

CREATE USER IF NOT EXISTS 'prod_app'@'localhost'
  IDENTIFIED BY 'REPLACE_WITH_STRONG_PASSWORD';

-- Grant only the DML permissions required by the CycleTrack application.
-- No DROP, ALTER, GRANT OPTION, or global privileges are granted.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON production_mgmt.*
  TO 'prod_app'@'localhost';

FLUSH PRIVILEGES;
