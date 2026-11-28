-- Migration for databases created before AI reports were added.
-- New installs already get this table from 001_init_schema.sql.
-- Run once as an admin user:  mysql -u root -p < sql/005_add_ai_reports.sql
USE production_mgmt;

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
