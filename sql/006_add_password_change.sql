-- Migration for databases created before first-login password change was added.
-- New installs already get these columns from 001_init_schema.sql.
-- Run once as an admin user:  mysql -u root -p < sql/006_add_password_change.sql
USE production_mgmt;

ALTER TABLE users
  ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 1 AFTER is_active,
  ADD COLUMN password_changed_at DATETIME NULL AFTER must_change_password;
