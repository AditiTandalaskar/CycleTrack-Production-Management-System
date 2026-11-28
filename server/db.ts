import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.ts';
import { calculateTargetQuantity } from './calculations.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'aavishkar_production.db');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  initializeSchema(db);
  seedPlantDataIfEmpty(db);
  dbInstance = db;
  return db;
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role_id INTEGER NOT NULL,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (role_id) REFERENCES roles(id)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL DEFAULT 'Aavishkar Engineering Private Limited',
      productive_hours_per_shift REAL NOT NULL DEFAULT 8.0,
      shift_duration_hours REAL NOT NULL DEFAULT 12.0,
      retention_months INTEGER NOT NULL DEFAULT 18,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS machines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_code TEXT NOT NULL UNIQUE,
      machine_name TEXT NOT NULL,
      machine_type TEXT NOT NULL CHECK (machine_type IN ('CNC', 'VMC')),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_code TEXT NOT NULL UNIQUE,
      part_name TEXT NOT NULL,
      vehicle_segment TEXT NOT NULL CHECK (vehicle_segment IN ('Two-Wheeler', 'Three-Wheeler', 'Shared')),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_code TEXT NOT NULL UNIQUE,
      operation_name TEXT NOT NULL,
      machine_type TEXT NOT NULL DEFAULT 'CNC' CHECK (machine_type IN ('CNC', 'VMC', 'ANY')),
      default_cycle_seconds INTEGER NOT NULL DEFAULT 60,
      sort_order INTEGER NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS job_operation_standards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      operation_id INTEGER NOT NULL,
      cycle_time_seconds INTEGER NOT NULL CHECK (cycle_time_seconds > 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (job_id, operation_id),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (operation_id) REFERENCES operations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS downtime_reasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reason_code TEXT NOT NULL UNIQUE,
      reason_name TEXT NOT NULL,
      requires_note INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shift_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_date TEXT NOT NULL,
      shift_code TEXT NOT NULL CHECK (shift_code IN ('DAY', 'NIGHT')),
      machine_id INTEGER NOT NULL,
      job_id INTEGER NOT NULL,
      operation_id INTEGER NOT NULL,
      allocated_hours REAL NOT NULL CHECK (allocated_hours > 0),
      allocated_by INTEGER NOT NULL,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (production_date, shift_code, machine_id, job_id, operation_id),
      FOREIGN KEY (machine_id) REFERENCES machines(id),
      FOREIGN KEY (job_id) REFERENCES jobs(id),
      FOREIGN KEY (operation_id) REFERENCES operations(id),
      FOREIGN KEY (allocated_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS production_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      production_date TEXT NOT NULL,
      shift_code TEXT NOT NULL CHECK (shift_code IN ('DAY', 'NIGHT')),
      machine_id INTEGER NOT NULL,
      job_id INTEGER NOT NULL,
      operation_id INTEGER NOT NULL,
      operator_id INTEGER NOT NULL,
      allocated_hours REAL NOT NULL DEFAULT 8.0,
      cycle_time_seconds INTEGER NOT NULL CHECK (cycle_time_seconds > 0),
      target_quantity INTEGER NOT NULL CHECK (target_quantity >= 0),
      good_actual_qty INTEGER NOT NULL CHECK (good_actual_qty >= 0),
      rejected_qty INTEGER NOT NULL CHECK (rejected_qty >= 0),
      total_downtime_minutes REAL NOT NULL DEFAULT 0 CHECK (total_downtime_minutes >= 0),
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      correction_request_used INTEGER NOT NULL DEFAULT 0,
      edit_window_open INTEGER NOT NULL DEFAULT 0,
      is_locked INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (production_date, shift_code, machine_id, job_id, operation_id, operator_id),
      FOREIGN KEY (machine_id) REFERENCES machines(id),
      FOREIGN KEY (job_id) REFERENCES jobs(id),
      FOREIGN KEY (operation_id) REFERENCES operations(id),
      FOREIGN KEY (operator_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS downtime_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id INTEGER NOT NULL,
      reason_id INTEGER NOT NULL,
      duration_minutes REAL NOT NULL CHECK (duration_minutes >= 0),
      entered_value REAL NOT NULL CHECK (entered_value >= 0),
      entered_unit TEXT NOT NULL CHECK (entered_unit IN ('minutes', 'hours')),
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (record_id) REFERENCES production_records(id) ON DELETE CASCADE,
      FOREIGN KEY (reason_id) REFERENCES downtime_reasons(id)
    );

    CREATE TABLE IF NOT EXISTS correction_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id INTEGER NOT NULL UNIQUE,
      requested_by INTEGER NOT NULL,
      request_reason TEXT NOT NULL,
      proposed_changes_summary TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED')) DEFAULT 'PENDING',
      reviewed_by INTEGER,
      review_note TEXT DEFAULT '',
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT,
      completed_at TEXT,
      FOREIGN KEY (record_id) REFERENCES production_records(id) ON DELETE CASCADE,
      FOREIGN KEY (requested_by) REFERENCES users(id),
      FOREIGN KEY (reviewed_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      actor_user_id INTEGER NOT NULL,
      before_json TEXT,
      after_json TEXT,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (actor_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS ai_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_type TEXT NOT NULL CHECK (report_type IN ('DAILY', 'MONTHLY')),
      period_key TEXT NOT NULL,
      compare_period_key TEXT NOT NULL DEFAULT '',
      source_signature TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL,
      report_json TEXT NOT NULL,
      model_name TEXT NOT NULL,
      generated_by INTEGER NOT NULL,
      generated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (report_type, period_key, compare_period_key),
      FOREIGN KEY (generated_by) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_prod_date_shift ON production_records(production_date, shift_code);
    CREATE INDEX IF NOT EXISTS idx_prod_operator ON production_records(operator_id);
    CREATE INDEX IF NOT EXISTS idx_prod_machine ON production_records(machine_id);
    CREATE INDEX IF NOT EXISTS idx_downtime_record ON downtime_events(record_id);
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_ai_reports_lookup ON ai_reports(report_type, period_key, compare_period_key);
  `);

  const opCols = db.prepare('PRAGMA table_info(operations)').all() as Array<{ name: string }>;
  if (!opCols.some((c) => c.name === 'machine_type')) {
    db.exec(`ALTER TABLE operations ADD COLUMN machine_type TEXT NOT NULL DEFAULT 'CNC'`);
  }
}

function formatDateDaysAgo(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

function seedPlantDataIfEmpty(db: DatabaseSync): void {
  const roleCount = db.prepare('SELECT COUNT(*) AS cnt FROM roles').get() as { cnt: number };
  if (roleCount.cnt > 0) {
    return;
  }

  db.exec('BEGIN');
  try {
    const insertRole = db.prepare(
      'INSERT INTO roles (role_key, display_name, description) VALUES (?, ?, ?)'
    );
    const roles: Array<[string, string, string]> = [
      ['operator', 'Operator', 'Submits shift entries and views only own production records'],
      ['supervisor', 'Supervisor', 'Reviews operator correction requests, allocates split-shift hours, and monitors shop-floor status'],
      ['plant_head', 'Plant Head', 'Oversees assigned plant production performance, charts, records, and generates CSV reports'],
      ['owner', 'Owner', 'Full company visibility across production, supervisor permissions, activity logs, and plant setup'],
    ];
    for (const r of roles) {
      insertRole.run(...r);
    }

    db.prepare(
      `INSERT INTO system_settings (id, company_name, productive_hours_per_shift, shift_duration_hours, retention_months)
       VALUES (1, 'Aavishkar Engineering Private Limited', 8.0, 12.0, 18)`
    ).run();

    const getRoleId = (key: string) =>
      (db.prepare('SELECT id FROM roles WHERE role_key = ?').get(key) as { id: number }).id;

    const staffAccounts: Array<[string, string, string, string]> = [
      ['op01', 'EMP-101', 'Rajesh Patil', 'operator'],
      ['op02', 'EMP-102', 'Suresh Kulkarni', 'operator'],
      ['op03', 'EMP-103', 'Ganesh Shinde', 'operator'],
      ['op04', 'EMP-104', 'Ramesh Jadhav', 'operator'],
      ['op05', 'EMP-105', 'Deepak More', 'operator'],
      ['op06', 'EMP-106', 'Nitin Pawar', 'operator'],
      ['op07', 'EMP-107', 'Santosh Chavan', 'operator'],
      ['op08', 'EMP-108', 'Amol Kadam', 'operator'],
      ['op09', 'EMP-109', 'Sachin Mane', 'operator'],
      ['op10', 'EMP-110', 'Vikas Bhosale', 'operator'],
      ['op11', 'EMP-111', 'Kiran Gaikwad', 'operator'],
      ['op12', 'EMP-112', 'Manoj Salunkhe', 'operator'],
      ['op13', 'EMP-113', 'Pravin Deshpande', 'operator'],
      ['op14', 'EMP-114', 'Tushar Nikam', 'operator'],
      ['sup01', 'SUP-201', 'Vikram Deshmukh', 'supervisor'],
      ['sup02', 'SUP-202', 'Anjali Joshi', 'supervisor'],
      ['head01', 'PHD-401', 'Mahesh Kulkarni', 'plant_head'],
      ['owner01', 'OWN-501', 'Arvind Sawant', 'owner'],
    ];

    const insertUser = db.prepare(
      `INSERT INTO users (username, employee_code, full_name, role_id, password_hash, is_active, is_demo)
       VALUES (?, ?, ?, ?, ?, 1, 0)`
    );
    for (const [username, empCode, fullName, roleKey] of staffAccounts) {
      insertUser.run(username, empCode, fullName, getRoleId(roleKey), hashPassword('demo123'));
    }

    // Plant 1 Verified Fleet (8 CNC + 2 VMC from Company Profile & Google Form)
    const insertMachine = db.prepare(
      `INSERT INTO machines (machine_code, machine_name, machine_type, is_active, is_demo)
       VALUES (?, ?, ?, 1, 0)`
    );
    const plant1Machines: Array<[string, string, 'CNC' | 'VMC']> = [
      ['CNC-1', 'ACE Micromatic J300LM (Jobber Elite) — CNC-1', 'CNC'],
      ['CNC-2', 'ACE Micromatic J300LM (Jobber Elite) — CNC-2', 'CNC'],
      ['CNC-3', 'ACE Micromatic J300LM (Jobber Elite) — CNC-3', 'CNC'],
      ['CNC-4', 'ACE Micromatic J300LM (Jobber Elite) — CNC-4', 'CNC'],
      ['CNC-5', 'Jaewoo ART-350 — CNC-5', 'CNC'],
      ['CNC-6', 'Jaewoo ART-350 — CNC-6', 'CNC'],
      ['CNC-7', 'ACE Micromatic J400LM (Jobber Elite) — CNC-7', 'CNC'],
      ['CNC-8', 'ACE Micromatic J400LM (Jobber Elite) — CNC-8', 'CNC'],
      ['VMC-1', 'Jaewoo ARV-800 — VMC-1', 'VMC'],
      ['VMC-2', 'ACE Micromatic Challenger+ — VMC-2', 'VMC'],
    ];
    for (const m of plant1Machines) {
      insertMachine.run(...m);
    }

    // Plant 1 Machined Components Catalog (9 components, CNC & VMC routing)
    const insertJob = db.prepare(
      `INSERT INTO jobs (job_code, part_name, vehicle_segment, is_active, is_demo)
       VALUES (?, ?, ?, 1, 0)`
    );
    const catalogJobs: Array<[string, string, 'Two-Wheeler' | 'Three-Wheeler' | 'Shared']> = [
      ['THF-01', 'Threaded Hub Flange', 'Shared'],
      ['MMF-02', 'Multi-Hole Mounting Flange', 'Two-Wheeler'],
      ['PBW-03', 'Plain Bushing / Thrust Washer', 'Two-Wheeler'],
      ['FRD-04', 'Forged Recessed Disc / Hub', 'Two-Wheeler'],
      ['PCP-05', 'Pocketed Cam / Clutch Plate', 'Two-Wheeler'],
      ['GFS-06', 'Grooved Flanged Stub Shaft', 'Three-Wheeler'],
      ['HSR-07', 'Heavy Stepped Rotor Shaft', 'Three-Wheeler'],
      ['SSS-08', 'Slender Stepped Shaft (Grooved)', 'Two-Wheeler'],
      ['ESD-09', 'External Splined Drive Shaft', 'Three-Wheeler'],
    ];
    for (const j of catalogJobs) {
      insertJob.run(...j);
    }

    // CNC & VMC Operations
    const insertOp = db.prepare(
      `INSERT INTO operations (operation_code, operation_name, machine_type, default_cycle_seconds, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`
    );
    insertOp.run('OP-10', 'CNC Setup 1 (Facing & Turning)', 'CNC', 135, 10);
    insertOp.run('OP-20', 'CNC Setup 2 (Flip / Back-Face & Chamfer)', 'CNC', 95, 20);
    insertOp.run('OP-30', 'VMC Secondary Op (PCD Drilling / Pockets / Spline)', 'VMC', 240, 30);

    // Downtime Reasons from Plant 1 form (excluding Lunch Time & Normal)
    const insertReason = db.prepare(
      `INSERT INTO downtime_reasons (reason_code, reason_name, requires_note, is_active)
       VALUES (?, ?, ?, 1)`
    );
    insertReason.run('NO_LOAD', 'No Load', 0);
    insertReason.run('POWER_OFF', 'Power Off', 0);
    insertReason.run('NEW_JOB_SETUP', 'New Job Setup', 0);
    insertReason.run('TOOL_CHANGE', 'Tool Change', 0);
    insertReason.run('MACHINE_MAINTENANCE', 'Machine Maintenance', 0);
    insertReason.run('OTHER', 'Other', 1);

    const userIdByUsername = (u: string) =>
      (db.prepare('SELECT id FROM users WHERE username = ?').get(u) as { id: number }).id;
    const machineIdByCode = (c: string) =>
      (db.prepare('SELECT id FROM machines WHERE machine_code = ?').get(c) as { id: number }).id;
    const jobIdByCode = (c: string) =>
      (db.prepare('SELECT id FROM jobs WHERE job_code = ?').get(c) as { id: number }).id;
    const opIdByCode = (c: string) =>
      (db.prepare('SELECT id FROM operations WHERE operation_code = ?').get(c) as { id: number }).id;
    const reasonIdByCode = (c: string) =>
      (db.prepare('SELECT id FROM downtime_reasons WHERE reason_code = ?').get(c) as { id: number }).id;

    // Standard Cycle Times (seconds per part) by Job + Operation
    // CNC Ops = OP-10 & OP-20; VMC Op = OP-30 (where component routing requires VMC)
    const insertStandard = db.prepare(
      `INSERT INTO job_operation_standards (job_id, operation_id, cycle_time_seconds, is_active)
       VALUES (?, ?, ?, 1)`
    );
    const standardCycleMap: Array<[string, string, number]> = [
      // 1. Threaded Hub Flange — CNC 2 Ops (180s + 75s = 255s / 4.25 min), VMC 0 Ops
      ['THF-01', 'OP-10', 180],
      ['THF-01', 'OP-20', 75],
      // 2. Multi-Hole Mounting Flange — CNC 2 Ops (150s + 75s = 225s / 3.75 min), VMC 1 Op (195s / 3.25 min)
      ['MMF-02', 'OP-10', 150],
      ['MMF-02', 'OP-20', 75],
      ['MMF-02', 'OP-30', 195],
      // 3. Plain Bushing / Thrust Washer — CNC 2 Ops (75s + 45s = 120s / 2.0 min), VMC 0 Ops
      ['PBW-03', 'OP-10', 75],
      ['PBW-03', 'OP-20', 45],
      // 4. Forged Recessed Disc / Hub — CNC 2 Ops (95s + 50s = 145s / 2.42 min), VMC 0 Ops
      ['FRD-04', 'OP-10', 95],
      ['FRD-04', 'OP-20', 50],
      // 5. Pocketed Cam / Clutch Plate — CNC 2 Ops (105s + 75s = 180s / 3.0 min), VMC 1 Op (345s / 5.75 min)
      ['PCP-05', 'OP-10', 105],
      ['PCP-05', 'OP-20', 75],
      ['PCP-05', 'OP-30', 345],
      // 6. Grooved Flanged Stub Shaft — CNC 2 Ops (155s + 100s = 255s / 4.25 min), VMC 0 Ops
      ['GFS-06', 'OP-10', 155],
      ['GFS-06', 'OP-20', 100],
      // 7. Heavy Stepped Rotor Shaft — CNC 2 Ops (150s + 150s = 300s / 5.0 min), VMC 0 Ops
      ['HSR-07', 'OP-10', 150],
      ['HSR-07', 'OP-20', 150],
      // 8. Slender Stepped Shaft (Grooved) — CNC 2 Ops (135s + 135s = 270s / 4.5 min), VMC optional oil hole (60s / 1.0 min)
      ['SSS-08', 'OP-10', 135],
      ['SSS-08', 'OP-20', 135],
      ['SSS-08', 'OP-30', 60],
      // 9. External Splined Drive Shaft — CNC 2 Ops (145s + 140s = 285s / 4.75 min), VMC 4th-axis spline (390s / 6.5 min)
      ['ESD-09', 'OP-10', 145],
      ['ESD-09', 'OP-20', 140],
      ['ESD-09', 'OP-30', 390],
    ];
    for (const [jCode, oCode, sec] of standardCycleMap) {
      insertStandard.run(jobIdByCode(jCode), opIdByCode(oCode), sec);
    }

    const sup01Id = userIdByUsername('sup01');
    const owner01Id = userIdByUsername('owner01');

    // Split-shift allocation on CNC-3 for yesterday (4h + 4h = 8h)
    const splitDate = formatDateDaysAgo(1);
    const cnc3Id = machineIdByCode('CNC-3');
    db.prepare(
      `INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note)
       VALUES (?, 'DAY', ?, ?, ?, 4.0, ?, 'Split shift batch 1')`
    ).run(splitDate, cnc3Id, jobIdByCode('THF-01'), opIdByCode('OP-10'), sup01Id);
    db.prepare(
      `INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note)
       VALUES (?, 'DAY', ?, ?, ?, 4.0, ?, 'Split shift batch 2')`
    ).run(splitDate, cnc3Id, jobIdByCode('MMF-02'), opIdByCode('OP-20'), sup01Id);

    interface SeedEntry {
      daysAgo: number;
      shift: 'DAY' | 'NIGHT';
      machine: string;
      job: string;
      op: string;
      operator: string;
      hours: number;
      cycleSec: number;
      good: number;
      rejected: number;
      notes: string;
      stoppages: Array<{ reason: string; value: number; unit: 'minutes' | 'hours'; note: string }>;
    }

    const seedEntries: SeedEntry[] = [
      {
        daysAgo: 0,
        shift: 'DAY',
        machine: 'CNC-1',
        job: 'THF-01',
        op: 'OP-10',
        operator: 'op01',
        hours: 8,
        cycleSec: 180,
        good: 152,
        rejected: 2,
        notes: 'External threading insert indexed at mid-shift.',
        stoppages: [{ reason: 'TOOL_CHANGE', value: 18, unit: 'minutes', note: 'Threading insert replaced' }],
      },
      {
        daysAgo: 0,
        shift: 'DAY',
        machine: 'CNC-2',
        job: 'PBW-03',
        op: 'OP-10',
        operator: 'op02',
        hours: 8,
        cycleSec: 75,
        good: 374,
        rejected: 4,
        notes: 'Concentric boss step within +/- 0.02 mm.',
        stoppages: [{ reason: 'NEW_JOB_SETUP', value: 15, unit: 'minutes', note: 'Jaw alignment check' }],
      },
      {
        daysAgo: 0,
        shift: 'DAY',
        machine: 'VMC-1',
        job: 'MMF-02',
        op: 'OP-30',
        operator: 'op03',
        hours: 8,
        cycleSec: 195,
        good: 138,
        rejected: 2,
        notes: '6 PCD mounting holes peck-drilled & counterbored cleanly.',
        stoppages: [{ reason: 'MACHINE_MAINTENANCE', value: 25, unit: 'minutes', note: 'Coolant pump strainer cleaned' }],
      },
      {
        daysAgo: 1,
        shift: 'DAY',
        machine: 'CNC-3',
        job: 'THF-01',
        op: 'OP-10',
        operator: 'op01',
        hours: 4,
        cycleSec: 180,
        good: 76,
        rejected: 1,
        notes: 'First half of split shift.',
        stoppages: [{ reason: 'NEW_JOB_SETUP', value: 15, unit: 'minutes', note: 'Chuck jaw changeover' }],
      },
      {
        daysAgo: 1,
        shift: 'DAY',
        machine: 'CNC-3',
        job: 'MMF-02',
        op: 'OP-20',
        operator: 'op05',
        hours: 4,
        cycleSec: 75,
        good: 186,
        rejected: 2,
        notes: 'Second half of split shift — back-face & chamfer.',
        stoppages: [],
      },
      {
        daysAgo: 1,
        shift: 'NIGHT',
        machine: 'CNC-5',
        job: 'FRD-04',
        op: 'OP-10',
        operator: 'op06',
        hours: 8,
        cycleSec: 95,
        good: 276,
        rejected: 5,
        notes: 'Night shift MIDC feeder voltage drop.',
        stoppages: [
          { reason: 'POWER_OFF', value: 40, unit: 'minutes', note: 'Feeder trip at 01:15' },
          { reason: 'TOOL_CHANGE', value: 15, unit: 'minutes', note: 'Boring bar tip changed' },
        ],
      },
      {
        daysAgo: 1,
        shift: 'NIGHT',
        machine: 'VMC-2',
        job: 'PCP-05',
        op: 'OP-30',
        operator: 'op07',
        hours: 8,
        cycleSec: 345,
        good: 79,
        rejected: 1,
        notes: '6 radial kidney slots finish-milled cleanly.',
        stoppages: [{ reason: 'NO_LOAD', value: 20, unit: 'minutes', note: 'Waiting for turned blanks from CNC-4' }],
      },
      {
        daysAgo: 2,
        shift: 'DAY',
        machine: 'CNC-4',
        job: 'GFS-06',
        op: 'OP-10',
        operator: 'op08',
        hours: 8,
        cycleSec: 155,
        good: 179,
        rejected: 3,
        notes: 'Circlip groove width verified with go/no-go gauge.',
        stoppages: [{ reason: 'TOOL_CHANGE', value: 14, unit: 'minutes', note: 'Grooving insert indexed' }],
      },
      {
        daysAgo: 2,
        shift: 'DAY',
        machine: 'CNC-6',
        job: 'HSR-07',
        op: 'OP-10',
        operator: 'op09',
        hours: 8,
        cycleSec: 150,
        good: 174,
        rejected: 4,
        notes: 'Heavy roughing passes with tailstock support.',
        stoppages: [{ reason: 'MACHINE_MAINTENANCE', value: 1, unit: 'hours', note: 'Tailstock center alignment checked' }],
      },
      {
        daysAgo: 3,
        shift: 'DAY',
        machine: 'CNC-7',
        job: 'SSS-08',
        op: 'OP-10',
        operator: 'op10',
        hours: 8,
        cycleSec: 135,
        good: 204,
        rejected: 2,
        notes: 'Live-center support stable across slender stepped journals.',
        stoppages: [{ reason: 'TOOL_CHANGE', value: 16, unit: 'minutes', note: 'Finish insert swapped' }],
      },
      {
        daysAgo: 3,
        shift: 'NIGHT',
        machine: 'CNC-8',
        job: 'ESD-09',
        op: 'OP-20',
        operator: 'op11',
        hours: 8,
        cycleSec: 140,
        good: 207,
        rejected: 2,
        notes: 'Spline blank OD held within tolerance; target exceeded.',
        stoppages: [],
      },
      {
        daysAgo: 3,
        shift: 'DAY',
        machine: 'VMC-1',
        job: 'ESD-09',
        op: 'OP-30',
        operator: 'op04',
        hours: 8,
        cycleSec: 390,
        good: 69,
        rejected: 1,
        notes: '4th-axis rotary spline indexing run.',
        stoppages: [{ reason: 'TOOL_CHANGE', value: 20, unit: 'minutes', note: 'Form end mill inspected' }],
      },
      {
        daysAgo: 4,
        shift: 'DAY',
        machine: 'CNC-1',
        job: 'THF-01',
        op: 'OP-20',
        operator: 'op01',
        hours: 8,
        cycleSec: 75,
        good: 368,
        rejected: 4,
        notes: 'Waiting on QA tray recount.',
        stoppages: [{ reason: 'NO_LOAD', value: 24, unit: 'minutes', note: 'OP-10 semi-finished tray transfer' }],
      },
      {
        daysAgo: 5,
        shift: 'DAY',
        machine: 'CNC-2',
        job: 'PBW-03',
        op: 'OP-20',
        operator: 'op01',
        hours: 8,
        cycleSec: 45,
        good: 625,
        rejected: 6,
        notes: 'Final tally confirmed after bin recount.',
        stoppages: [{ reason: 'TOOL_CHANGE', value: 14, unit: 'minutes', note: 'Finish insert replaced' }],
      },
    ];

    const insertRecord = db.prepare(`
      INSERT INTO production_records (
        production_date, shift_code, machine_id, job_id, operation_id, operator_id,
        allocated_hours, cycle_time_seconds, target_quantity, good_actual_qty, rejected_qty,
        total_downtime_minutes, notes, is_demo, correction_request_used, edit_window_open, is_locked
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `);

    const insertDowntime = db.prepare(`
      INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const e of seedEntries) {
      const targetQty = calculateTargetQuantity(e.cycleSec, e.hours) ?? 0;
      const totalDowntime = e.stoppages.reduce(
        (sum, s) => sum + (s.unit === 'hours' ? s.value * 60 : s.value),
        0
      );

      const isOp01Approved = e.operator === 'op01' && e.daysAgo === 4;
      const isOp01Completed = e.operator === 'op01' && e.daysAgo === 5;
      const isOp06Pending = e.operator === 'op06' && e.daysAgo === 1;

      const corrUsed = isOp01Approved || isOp01Completed || isOp06Pending ? 1 : 0;
      const editOpen = isOp01Approved ? 1 : 0;
      const locked = isOp01Completed ? 1 : 0;

      const res = insertRecord.run(
        formatDateDaysAgo(e.daysAgo),
        e.shift,
        machineIdByCode(e.machine),
        jobIdByCode(e.job),
        opIdByCode(e.op),
        userIdByUsername(e.operator),
        e.hours,
        e.cycleSec,
        targetQty,
        e.good,
        e.rejected,
        Number(totalDowntime.toFixed(2)),
        e.notes,
        corrUsed,
        editOpen,
        locked
      );
      const recordId = Number(res.lastInsertRowid);

      for (const s of e.stoppages) {
        const mins = s.unit === 'hours' ? s.value * 60 : s.value;
        insertDowntime.run(recordId, reasonIdByCode(s.reason), mins, s.value, s.unit, s.note);
      }

      if (isOp06Pending) {
        db.prepare(`
          INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status)
          VALUES (?, ?, 'Count mismatch on shift tally sheet', 'Good actual qty should be 284 instead of 276', 'PENDING')
        `).run(recordId, userIdByUsername('op06'));
      }

      if (isOp01Approved) {
        db.prepare(`
          INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status, reviewed_by, review_note, reviewed_at)
          VALUES (?, ?, 'Final inspection tray added 8 good parts', 'Update good actual qty from 368 to 376', 'APPROVED', ?, 'Verified against QA bin slip; one-time edit approved.', datetime('now'))
        `).run(recordId, userIdByUsername('op01'), sup01Id);
      }

      if (isOp01Completed) {
        db.prepare(`
          INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status, reviewed_by, review_note, reviewed_at, completed_at)
          VALUES (?, ?, 'Rejected count corrected after re-check', 'Updated rejected qty from 9 to 6', 'COMPLETED', ?, 'Approved after QA confirmation.', datetime('now', '-2 days'), datetime('now', '-1 days'))
        `).run(recordId, userIdByUsername('op01'), sup01Id);

        db.prepare(`
          INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
          VALUES ('production_record', ?, 'OPERATOR_CORRECTION_RESUBMIT', ?, ?, ?, 'Operator completed approved one-time correction and record locked.')
        `).run(
          recordId,
          userIdByUsername('op01'),
          JSON.stringify({ good_actual_qty: 622, rejected_qty: 9 }),
          JSON.stringify({ good_actual_qty: 625, rejected_qty: 6 })
        );
      }
    }

    db.prepare(`
      INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
      VALUES ('system_settings', 1, 'PLANT_SETUP_INITIALIZED', ?, NULL, ?, 'Initialized Plant 1 fleet (8 CNC + 2 VMC), 9 components, and standard Job+Operation cycle times.')
    `).run(owner01Id, JSON.stringify({ machines: 10, jobs: 9, standards: 22, operators: 14 }));

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
