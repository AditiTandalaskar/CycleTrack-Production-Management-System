-- CycleTrack Production Management System
-- Migration 001: Normalized MySQL 8.0 Schema
-- Run in MySQL Workbench or mysql CLI as an administrative user during initial setup.

CREATE DATABASE IF NOT EXISTS production_mgmt
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE production_mgmt;

CREATE TABLE IF NOT EXISTS roles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role_key VARCHAR(32) NOT NULL UNIQUE,
  display_name VARCHAR(64) NOT NULL,
  description VARCHAR(255) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  employee_code VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  role_id INT NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  password_changed_at DATETIME NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS system_settings (
  id TINYINT PRIMARY KEY,
  company_name VARCHAR(160) NOT NULL DEFAULT 'CycleTrack Production Management System',
  productive_hours_per_shift DECIMAL(5,2) NOT NULL DEFAULT 8.00,
  shift_duration_hours DECIMAL(5,2) NOT NULL DEFAULT 12.00,
  retention_months INT NOT NULL DEFAULT 18,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_settings_single_row CHECK (id = 1)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS machines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  machine_code VARCHAR(32) NOT NULL UNIQUE,
  machine_name VARCHAR(120) NOT NULL,
  machine_type ENUM('CNC', 'VMC') NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jobs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  job_code VARCHAR(40) NOT NULL UNIQUE,
  part_name VARCHAR(140) NOT NULL,
  vehicle_segment ENUM('Two-Wheeler', 'Three-Wheeler', 'Shared') NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Cost rates with the month they start from. A month uses the latest rate whose
-- effective_month is on or before it, so a price is typed only when it changes and
-- a later change never re-values earlier months.
CREATE TABLE IF NOT EXISTS machine_hour_rates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  machine_type ENUM('CNC', 'VMC') NOT NULL,
  effective_month CHAR(7) NOT NULL,
  hour_rate DECIMAL(10,2) NOT NULL,
  set_by INT NULL,
  set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_hour_rate_month (machine_type, effective_month),
  CONSTRAINT chk_hour_rate_nonneg CHECK (hour_rate >= 0),
  CONSTRAINT fk_hour_rate_user FOREIGN KEY (set_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS part_rates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  job_id INT NOT NULL,
  effective_month CHAR(7) NOT NULL,
  material_cost_per_piece DECIMAL(10,2) NULL,
  selling_price_per_piece DECIMAL(10,2) NULL,
  set_by INT NULL,
  set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_part_rate_month (job_id, effective_month),
  CONSTRAINT fk_part_rate_job FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_part_rate_user FOREIGN KEY (set_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS operations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  operation_code VARCHAR(32) NOT NULL UNIQUE,
  operation_name VARCHAR(140) NOT NULL,
  machine_type ENUM('CNC', 'VMC', 'ANY') NOT NULL DEFAULT 'CNC',
  default_cycle_seconds INT NOT NULL DEFAULT 60,
  sort_order INT NOT NULL DEFAULT 10,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS job_operation_standards (
  id INT AUTO_INCREMENT PRIMARY KEY,
  job_id INT NOT NULL,
  operation_id INT NOT NULL,
  cycle_time_seconds INT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_job_op_std (job_id, operation_id),
  CONSTRAINT chk_std_cycle_positive CHECK (cycle_time_seconds > 0),
  CONSTRAINT fk_std_job FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_std_op FOREIGN KEY (operation_id) REFERENCES operations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS downtime_reasons (
  id INT AUTO_INCREMENT PRIMARY KEY,
  reason_code VARCHAR(40) NOT NULL UNIQUE,
  reason_name VARCHAR(140) NOT NULL,
  requires_note TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS shift_allocations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  production_date DATE NOT NULL,
  shift_code ENUM('DAY', 'NIGHT') NOT NULL,
  machine_id INT NOT NULL,
  job_id INT NOT NULL,
  operation_id INT NOT NULL,
  allocated_hours DECIMAL(5,2) NOT NULL,
  allocated_by INT NOT NULL,
  note VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_shift_allocation (production_date, shift_code, machine_id, job_id, operation_id),
  CONSTRAINT fk_alloc_machine FOREIGN KEY (machine_id) REFERENCES machines(id),
  CONSTRAINT fk_alloc_job FOREIGN KEY (job_id) REFERENCES jobs(id),
  CONSTRAINT fk_alloc_op FOREIGN KEY (operation_id) REFERENCES operations(id),
  CONSTRAINT fk_alloc_user FOREIGN KEY (allocated_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS production_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  production_date DATE NOT NULL,
  shift_code ENUM('DAY', 'NIGHT') NOT NULL,
  machine_id INT NOT NULL,
  job_id INT NOT NULL,
  operation_id INT NOT NULL,
  operator_id INT NOT NULL,
  allocated_hours DECIMAL(5,2) NOT NULL DEFAULT 8.00,
  cycle_time_seconds INT NOT NULL,
  target_quantity INT NOT NULL,
  good_actual_qty INT NOT NULL,
  rejected_qty INT NOT NULL,
  total_downtime_minutes DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  review_flags VARCHAR(255) NULL,
  flags_reviewed_by INT NULL,
  flags_reviewed_at DATETIME NULL,
  flags_review_note VARCHAR(255) NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  correction_request_used TINYINT(1) NOT NULL DEFAULT 0,
  edit_window_open TINYINT(1) NOT NULL DEFAULT 0,
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_production_slot (production_date, shift_code, machine_id, job_id, operation_id, operator_id),
  INDEX idx_prod_date_shift (production_date, shift_code),
  INDEX idx_prod_operator (operator_id),
  INDEX idx_prod_machine (machine_id),
  CONSTRAINT chk_cycle_positive CHECK (cycle_time_seconds > 0),
  CONSTRAINT chk_good_nonneg CHECK (good_actual_qty >= 0),
  CONSTRAINT chk_rej_nonneg CHECK (rejected_qty >= 0),
  CONSTRAINT fk_rec_machine FOREIGN KEY (machine_id) REFERENCES machines(id),
  CONSTRAINT fk_rec_job FOREIGN KEY (job_id) REFERENCES jobs(id),
  CONSTRAINT fk_rec_op FOREIGN KEY (operation_id) REFERENCES operations(id),
  CONSTRAINT fk_rec_operator FOREIGN KEY (operator_id) REFERENCES users(id),
  CONSTRAINT fk_rec_flags_reviewer FOREIGN KEY (flags_reviewed_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS downtime_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  record_id INT NOT NULL,
  reason_id INT NOT NULL,
  duration_minutes DECIMAL(8,2) NOT NULL,
  entered_value DECIMAL(8,2) NOT NULL,
  entered_unit ENUM('minutes', 'hours') NOT NULL,
  note VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_downtime_record (record_id),
  CONSTRAINT fk_dt_record FOREIGN KEY (record_id) REFERENCES production_records(id) ON DELETE CASCADE,
  CONSTRAINT fk_dt_reason FOREIGN KEY (reason_id) REFERENCES downtime_reasons(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS correction_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  record_id INT NOT NULL UNIQUE,
  requested_by INT NOT NULL,
  request_reason TEXT NOT NULL,
  proposed_changes_summary TEXT NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED') NOT NULL DEFAULT 'PENDING',
  reviewed_by INT NULL,
  review_note TEXT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  completed_at DATETIME NULL,
  CONSTRAINT fk_corr_record FOREIGN KEY (record_id) REFERENCES production_records(id) ON DELETE CASCADE,
  CONSTRAINT fk_corr_req_user FOREIGN KEY (requested_by) REFERENCES users(id),
  CONSTRAINT fk_corr_rev_user FOREIGN KEY (reviewed_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  entity_type VARCHAR(64) NOT NULL,
  entity_id INT NOT NULL,
  action VARCHAR(64) NOT NULL,
  actor_user_id INT NOT NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  reason TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_entity (entity_type, entity_id),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- AI-written reports, cached by a signature of the computed snapshot
CREATE TABLE IF NOT EXISTS ai_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_type ENUM('DAILY', 'MONTHLY') NOT NULL,
  period_key VARCHAR(10) NOT NULL,
  compare_period_key VARCHAR(10) NOT NULL DEFAULT '',
  source_signature VARCHAR(64) NOT NULL,
  snapshot_json JSON NOT NULL,
  report_json JSON NOT NULL,
  model_name VARCHAR(80) NOT NULL,
  generated_by INT NOT NULL,
  generated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ai_report_period (report_type, period_key, compare_period_key),
  CONSTRAINT fk_ai_report_user FOREIGN KEY (generated_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Forgot-password requests. Operators are approved by a supervisor; supervisors,
-- managers and the plant head are approved by the owner. One open request per user
-- (open_user_id is the user id while PENDING and NULL once handled).
CREATE TABLE IF NOT EXISTS password_reset_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  open_user_id INT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  handled_by INT NULL,
  handled_at DATETIME NULL,
  handler_note VARCHAR(255) NULL,
  UNIQUE KEY uq_reset_one_open (open_user_id),
  INDEX idx_reset_status (status, requested_at),
  CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_reset_handler FOREIGN KEY (handled_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Synthetic data batches (scripts/generate_synthetic_data.py). The app never reads these.
CREATE TABLE IF NOT EXISTS synthetic_batches (
  id INT AUTO_INCREMENT PRIMARY KEY,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  random_seed INT NOT NULL,
  summary_json JSON NOT NULL,
  rates_set_json JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS synthetic_batch_rows (
  batch_id INT NOT NULL,
  table_name ENUM('production_records', 'shift_allocations') NOT NULL,
  row_id INT NOT NULL,
  PRIMARY KEY (table_name, row_id),
  INDEX idx_synthetic_batch (batch_id),
  CONSTRAINT fk_synthetic_batch FOREIGN KEY (batch_id) REFERENCES synthetic_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB;
