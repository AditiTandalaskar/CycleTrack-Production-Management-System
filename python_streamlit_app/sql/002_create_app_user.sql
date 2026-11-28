-- Aavishkar Engineering Private Limited — Least-Privilege MySQL Application User
-- Run this script once in MySQL Workbench as an admin user AFTER running 001_init_schema.sql.
-- Replace 'REPLACE_WITH_STRONG_PASSWORD' before executing, then place the same password in .env.

CREATE USER IF NOT EXISTS 'aavishkar_app'@'localhost'
  IDENTIFIED BY 'REPLACE_WITH_STRONG_PASSWORD';

-- Grant only the DML permissions required by the Streamlit application.
-- No DROP, ALTER, GRANT OPTION, or global privileges are granted.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON aavishkar_production.*
  TO 'aavishkar_app'@'localhost';

FLUSH PRIVILEGES;
