-- Migration for databases created before the "Entries to Check" page was added.
-- New installs already get these columns from 001_init_schema.sql.
-- Run once as an admin user (for example in MySQL Workbench, connected as root).
USE production_mgmt;

-- Who checked a flagged entry, when, and what they found.
ALTER TABLE production_records
  ADD COLUMN flags_reviewed_by INT NULL AFTER review_flags,
  ADD COLUMN flags_reviewed_at DATETIME NULL AFTER flags_reviewed_by,
  ADD COLUMN flags_review_note VARCHAR(255) NULL AFTER flags_reviewed_at,
  ADD CONSTRAINT fk_rec_flags_reviewer FOREIGN KEY (flags_reviewed_by) REFERENCES users(id);
