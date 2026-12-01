-- Migration for databases created before the synthetic data generator was added.
-- New installs already get these tables from 001_init_schema.sql.
-- Run once as an admin user:  mysql -u root -p < sql/011_add_synthetic_batches.sql
--
-- Each run of scripts/generate_synthetic_data.py is one batch. Every row it
-- creates is listed here, so `--delete-batch` removes exactly that data and
-- nothing else. The app itself never reads these tables.
USE production_mgmt;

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
