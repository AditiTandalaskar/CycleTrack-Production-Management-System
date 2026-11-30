-- Migration for databases created before forgot-password requests were added.
-- New installs already get this table from 001_init_schema.sql.
-- Run once as an admin user (for example in MySQL Workbench, connected as root).
USE production_mgmt;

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
