-- Cost rates by month: each rate is stored with the month it starts from.
-- New installs already get these tables from 001_init_schema.sql.
-- Run once as an admin user (for example in MySQL Workbench, connected as root),
-- after 010_add_cost_rates.sql.
--
-- The rates already entered are copied in as starting from the first month that has
-- shift entries (or this month, if there are none yet), so no month loses its rates.
-- Then the old single-value columns are removed.
USE production_mgmt;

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

SET @first_month = COALESCE(
  (SELECT DATE_FORMAT(MIN(production_date), '%Y-%m') FROM production_records),
  DATE_FORMAT(CURRENT_DATE, '%Y-%m')
);

INSERT INTO machine_hour_rates (machine_type, effective_month, hour_rate)
SELECT 'CNC', @first_month, cnc_hour_rate FROM system_settings WHERE id = 1 AND cnc_hour_rate IS NOT NULL
UNION ALL
SELECT 'VMC', @first_month, vmc_hour_rate FROM system_settings WHERE id = 1 AND vmc_hour_rate IS NOT NULL;

INSERT INTO part_rates (job_id, effective_month, material_cost_per_piece, selling_price_per_piece)
SELECT id, @first_month, material_cost_per_piece, selling_price_per_piece
FROM jobs
WHERE material_cost_per_piece IS NOT NULL OR selling_price_per_piece IS NOT NULL;

ALTER TABLE system_settings DROP COLUMN cnc_hour_rate, DROP COLUMN vmc_hour_rate;
ALTER TABLE jobs DROP COLUMN material_cost_per_piece, DROP COLUMN selling_price_per_piece;
