-- Migration for databases created before data-quality validation was added.
-- New installs already get this column from 001_init_schema.sql.
-- Run once as an admin user:  mysql -u root -p < sql/004_add_review_flags.sql
USE production_mgmt;

ALTER TABLE production_records
  ADD COLUMN review_flags VARCHAR(255) NULL AFTER notes;
