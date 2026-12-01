-- Cost rates used for scrap cost, downtime cost, lost sales value and cost per good piece.
-- New installs already get these columns from 001_init_schema.sql.
-- The owner fills the values in the app (Master Data & Settings -> Cost Rates).
-- Run once as an admin user (for example in MySQL Workbench, connected as root).
USE production_mgmt;

-- Machine hour rate (rupees per hour) for each machine type.
ALTER TABLE system_settings
  ADD COLUMN cnc_hour_rate DECIMAL(10,2) NULL AFTER retention_months,
  ADD COLUMN vmc_hour_rate DECIMAL(10,2) NULL AFTER cnc_hour_rate;

-- Raw material cost and selling price per piece for each part.
ALTER TABLE jobs
  ADD COLUMN material_cost_per_piece DECIMAL(10,2) NULL AFTER vehicle_segment,
  ADD COLUMN selling_price_per_piece DECIMAL(10,2) NULL AFTER material_cost_per_piece;
