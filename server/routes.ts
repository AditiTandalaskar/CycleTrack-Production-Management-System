import { Router, type NextFunction, type Request, type Response } from 'express';
import { getDb } from './db.ts';
import { checkRecord, describeFlags } from './dataChecks.ts';
import { BREAKDOWN_REASON_CODE, buildPareto, calculateReliability } from './calculations.ts';
import { calculateCosts, partMargin, rateForMonth, type CostPerPieceBasis, type CostRates } from './costs.ts';
import {
  createAuthMiddleware,
  createSessionToken,
  hashPassword,
  requireRoles,
  validateNewPassword,
  verifyPassword,
  type AuthenticatedRequest,
  type AuthUser,
  type RoleName,
} from './auth.ts';
import {
  aggregateMetrics,
  calculateAboveTarget,
  calculateHourlyTargetRate,
  calculateProductionEfficiency,
  calculateRejectRate,
  calculateShortfall,
  calculateTargetQuantity,
  calculateTotalProduced,
  convertDurationToMinutes,
  type DurationUnit,
} from './calculations.ts';
import {
  ReportError,
  explainForecast,
  loadForecast,
  generateDailyAiReport,
  generateMonthlyAiReport,
  getPlantTodayDate,
  getReportsOverview,
} from './reports.ts';

function isDuplicateKeyError(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'ER_DUP_ENTRY';
}

interface RawUserRow extends AuthUser {
  password_hash: string;
}

interface RawRecordRow {
  id: number;
  production_date: string;
  shift_code: 'DAY' | 'NIGHT';
  machine_id: number;
  machine_code: string;
  machine_name: string;
  machine_type: 'CNC' | 'VMC';
  job_id: number;
  job_code: string;
  part_name: string;
  vehicle_segment: string;
  operation_id: number;
  operation_code: string;
  operation_name: string;
  operator_id: number;
  operator_username: string;
  operator_code: string;
  operator_name: string;
  allocated_hours: number;
  cycle_time_seconds: number;
  target_quantity: number;
  good_actual_qty: number;
  rejected_qty: number;
  total_downtime_minutes: number;
  notes: string;
  review_flags: string | null;
  flags_reviewed_by: number | null;
  flags_reviewed_at: string | null;
  flags_review_note: string | null;
  correction_request_used: number;
  edit_window_open: number;
  is_locked: number;
  submitted_at: string;
  updated_at: string;
}

interface StoppageInput {
  reason_id: number;
  entered_value: number;
  entered_unit: DurationUnit;
  note?: string;
}

async function getAuthUserById(id: number): Promise<AuthUser | undefined> {
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT u.id, u.username, u.employee_code, u.full_name, r.role_key AS role, u.is_active,
              u.must_change_password
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(id) as AuthUser | undefined;
  return row;
}

async function getSystemSettings() {
  const db = getDb();
  return await db.prepare('SELECT * FROM system_settings WHERE id = 1').get() as {
    id: number;
    company_name: string;
    productive_hours_per_shift: number;
    shift_duration_hours: number;
    retention_months: number;
    updated_at: string;
  };
}

/** Roles that may see money figures. */
const COST_VIEWER_ROLES: RoleName[] = ['manager', 'plant_head', 'owner'];

type HourRateRow = { machine_type: 'CNC' | 'VMC'; effective_month: string; hour_rate: number };
type PartRateRow = {
  job_id: number;
  effective_month: string;
  material_cost_per_piece: number | null;
  selling_price_per_piece: number | null;
};

async function loadRateHistory(): Promise<{ hour_rates: HourRateRow[]; part_rates: PartRateRow[] }> {
  const db = getDb();
  const hour_rates = (await db
    .prepare('SELECT machine_type, effective_month, hour_rate FROM machine_hour_rates ORDER BY machine_type, effective_month')
    .all()) as HourRateRow[];
  const part_rates = (await db
    .prepare(
      `SELECT job_id, effective_month, material_cost_per_piece, selling_price_per_piece
       FROM part_rates ORDER BY job_id, effective_month`
    )
    .all()) as PartRateRow[];
  return { hour_rates, part_rates };
}

async function loadCostRates(): Promise<CostRates> {
  const db = getDb();
  const { hour_rates, part_rates } = await loadRateHistory();
  const jobs = (await db.prepare('SELECT id FROM jobs').all()) as Array<{ id: number }>;
  // Each part's routing: its operations in order (sort order, then code), from the active standards.
  const routing = (await db
    .prepare(
      `SELECT jos.job_id, jos.operation_id
       FROM job_operation_standards jos
       JOIN operations op ON op.id = jos.operation_id
       WHERE jos.is_active = 1
       ORDER BY jos.job_id, op.sort_order, op.operation_code`
    )
    .all()) as Array<{ job_id: number; operation_id: number }>;
  const opsByJob = new Map<number, number[]>();
  for (const r of routing) opsByJob.set(r.job_id, [...(opsByJob.get(r.job_id) ?? []), r.operation_id]);
  const hourRates: CostRates['hourRates'] = {};
  for (const h of hour_rates) (hourRates[h.machine_type] ??= []).push({ ...h, hour_rate: Number(h.hour_rate) });
  return {
    hourRates,
    partRates: new Map(
      jobs.map((j) => [
        j.id,
        {
          operation_ids: opsByJob.get(j.id) ?? [],
          history: part_rates.filter((p) => p.job_id === j.id),
        },
      ])
    ),
  };
}

type StoppageRow = {
  id: number;
  record_id: number;
  reason_id: number;
  reason_code: string;
  reason_name: string;
  requires_note: number;
  duration_minutes: number;
  entered_value: number;
  entered_unit: DurationUnit;
  note: string;
};

/**
 * Adds calculated metrics, stoppages and correction requests to records.
 * Uses two queries for the whole list (not two per record), so it stays
 * fast with a year of shift data.
 */
async function enrichRecords(rows: RawRecordRow[]) {
  const stoppagesByRecord = new Map<number, Array<Omit<StoppageRow, 'record_id'>>>();
  const correctionByRecord = new Map<number, Record<string, unknown>>();
  const db = getDb();
  const CHUNK = 1000;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const ids = rows.slice(i, i + CHUNK).map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const stoppages = await db
      .prepare(
        `SELECT de.id, de.record_id, de.reason_id, dr.reason_code, dr.reason_name, dr.requires_note,
                de.duration_minutes, de.entered_value, de.entered_unit, de.note
         FROM downtime_events de
         JOIN downtime_reasons dr ON dr.id = de.reason_id
         WHERE de.record_id IN (${placeholders})
         ORDER BY de.id ASC`
      )
      .all<StoppageRow>(...ids);
    for (const { record_id, ...stoppage } of stoppages) {
      const list = stoppagesByRecord.get(record_id) ?? [];
      list.push(stoppage);
      stoppagesByRecord.set(record_id, list);
    }
    const corrections = await db
      .prepare(
        `SELECT cr.*, req_u.full_name AS requested_by_name, rev_u.full_name AS reviewed_by_name
         FROM correction_requests cr
         JOIN users req_u ON req_u.id = cr.requested_by
         LEFT JOIN users rev_u ON rev_u.id = cr.reviewed_by
         WHERE cr.record_id IN (${placeholders})`
      )
      .all<Record<string, unknown>>(...ids);
    for (const correction of corrections) {
      correctionByRecord.set(Number(correction.record_id), correction);
    }
  }

  return rows.map((row) => ({
    ...row,
    total_produced: calculateTotalProduced(row.good_actual_qty, row.rejected_qty),
    production_efficiency: calculateProductionEfficiency(row.good_actual_qty, row.target_quantity),
    shortfall: calculateShortfall(row.good_actual_qty, row.target_quantity),
    above_target: calculateAboveTarget(row.good_actual_qty, row.target_quantity),
    reject_rate: calculateRejectRate(row.good_actual_qty, row.rejected_qty),
    hourly_target_rate: calculateHourlyTargetRate(row.target_quantity, row.allocated_hours),
    review_flag_list: describeFlags(row.review_flags),
    stoppages: stoppagesByRecord.get(row.id) ?? [],
    correction_request: correctionByRecord.get(row.id) ?? null,
  }));
}

async function enrichRecord(row: RawRecordRow) {
  const [enriched] = await enrichRecords([row]);
  return enriched;
}

function buildRecordFilters(req: AuthenticatedRequest) {
  const conditions: string[] = ['1=1'];
  const params: Array<string | number> = [];

  // Strict server-side isolation: Operators see ONLY their own records
  if (req.user?.role === 'operator') {
    conditions.push('pr.operator_id = ?');
    params.push(req.user.id);
  } else if (req.query.operator_id) {
    const opId = Number(req.query.operator_id);
    if (Number.isInteger(opId) && opId > 0) {
      conditions.push('pr.operator_id = ?');
      params.push(opId);
    }
  }

  if (typeof req.query.date_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_from)) {
    conditions.push('pr.production_date >= ?');
    params.push(req.query.date_from);
  }
  if (typeof req.query.date_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_to)) {
    conditions.push('pr.production_date <= ?');
    params.push(req.query.date_to);
  }
  if (req.query.shift_code === 'DAY' || req.query.shift_code === 'NIGHT') {
    conditions.push('pr.shift_code = ?');
    params.push(req.query.shift_code);
  }
  if (req.query.machine_id) {
    const mId = Number(req.query.machine_id);
    if (Number.isInteger(mId) && mId > 0) {
      conditions.push('pr.machine_id = ?');
      params.push(mId);
    }
  }
  if (req.query.job_id) {
    const jId = Number(req.query.job_id);
    if (Number.isInteger(jId) && jId > 0) {
      conditions.push('pr.job_id = ?');
      params.push(jId);
    }
  }
  if (req.query.operation_id) {
    const oId = Number(req.query.operation_id);
    if (Number.isInteger(oId) && oId > 0) {
      conditions.push('pr.operation_id = ?');
      params.push(oId);
    }
  }
  if (typeof req.query.search === 'string' && req.query.search.trim().length > 0) {
    const term = `%${req.query.search.trim()}%`;
    conditions.push(
      '(m.machine_code LIKE ? OR j.job_code LIKE ? OR j.part_name LIKE ? OR op.operation_code LIKE ? OR u.full_name LIKE ? OR pr.notes LIKE ?)'
    );
    params.push(term, term, term, term, term, term);
  }

  return {
    whereSql: conditions.join(' AND '),
    params,
  };
}

async function queryFilteredRecords(req: AuthenticatedRequest): Promise<RawRecordRow[]> {
  const db = getDb();
  const { whereSql, params } = buildRecordFilters(req);
  const sql = `
    SELECT pr.*,
           m.machine_code, m.machine_name, m.machine_type,
           j.job_code, j.part_name, j.vehicle_segment,
           op.operation_code, op.operation_name,
           u.username AS operator_username, u.employee_code AS operator_code, u.full_name AS operator_name
    FROM production_records pr
    JOIN machines m ON m.id = pr.machine_id
    JOIN jobs j ON j.id = pr.job_id
    JOIN operations op ON op.id = pr.operation_id
    JOIN users u ON u.id = pr.operator_id
    WHERE ${whereSql}
    ORDER BY pr.production_date DESC, pr.shift_code ASC, pr.id DESC
  `;
  return await db.prepare(sql).all(...params) as unknown as RawRecordRow[];
}

async function validateAndNormalizeStoppages(rawStoppages: unknown): Promise<{
  valid: boolean;
  error?: string;
  items: Array<{
    reason_id: number;
    duration_minutes: number;
    entered_value: number;
    entered_unit: DurationUnit;
    note: string;
  }>;
  totalMinutes: number;
}> {
  if (!Array.isArray(rawStoppages)) {
    return { valid: false, error: 'Downtime stoppages must be a list.', items: [], totalMinutes: 0 };
  }

  const db = getDb();
  const items: Array<{
    reason_id: number;
    duration_minutes: number;
    entered_value: number;
    entered_unit: DurationUnit;
    note: string;
  }> = [];
  let totalMinutes = 0;

  for (let i = 0; i < rawStoppages.length; i++) {
    const s = rawStoppages[i] as StoppageInput;
    const reasonId = Number(s?.reason_id);
    const enteredValue = Number(s?.entered_value);
    const unit: DurationUnit = s?.entered_unit === 'hours' ? 'hours' : 'minutes';
    const note = typeof s?.note === 'string' ? s.note.trim() : '';

    if (!Number.isInteger(reasonId) || reasonId <= 0) {
      return { valid: false, error: `Stoppage #${i + 1}: Please select a valid downtime reason.`, items: [], totalMinutes: 0 };
    }
    const reasonRow = await db
      .prepare('SELECT id, reason_name, requires_note, is_active FROM downtime_reasons WHERE id = ?')
      .get(reasonId) as { id: number; reason_name: string; requires_note: number; is_active: number } | undefined;

    if (!reasonRow || !reasonRow.is_active) {
      return { valid: false, error: `Stoppage #${i + 1}: Selected downtime reason is inactive or invalid.`, items: [], totalMinutes: 0 };
    }
    if (!Number.isFinite(enteredValue) || enteredValue <= 0) {
      return { valid: false, error: `Stoppage #${i + 1}: Duration must be greater than zero.`, items: [], totalMinutes: 0 };
    }
    if (reasonRow.requires_note === 1 && note.length < 3) {
      return {
        valid: false,
        error: `Stoppage #${i + 1} (${reasonRow.reason_name}): Please enter a clear note describing the stoppage.`,
        items: [],
        totalMinutes: 0,
      };
    }

    const durationMinutes = convertDurationToMinutes(enteredValue, unit);
    totalMinutes += durationMinutes;
    items.push({
      reason_id: reasonId,
      duration_minutes: durationMinutes,
      entered_value: enteredValue,
      entered_unit: unit,
      note,
    });
  }

  return {
    valid: true,
    items,
    totalMinutes: Number(totalMinutes.toFixed(2)),
  };
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function createApiRouter(): Router {
  const router = Router();
  // Express 4 does not catch errors thrown by async handlers. Wrap every
  // handler so a failed database call returns a 500 instead of hanging.
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const original = router[method].bind(router) as (...args: unknown[]) => unknown;
    (router as unknown as Record<string, unknown>)[method] = (path: string, ...handlers: unknown[]) =>
      original(
        path,
        ...handlers.map((h) =>
          typeof h === 'function'
            ? (req: Request, res: Response, next: NextFunction) => {
                try {
                  const out = (h as (a: Request, b: Response, c: NextFunction) => unknown)(req, res, next);
                  if (out && typeof (out as Promise<unknown>).catch === 'function') {
                    (out as Promise<unknown>).catch(next);
                  }
                } catch (err) {
                  next(err);
                }
              }
            : h
        )
      );
  }
  const checkSession = createAuthMiddleware(getAuthUserById);
  // Until a user replaces their starting password, the only things they can do
  // are see who they are and change the password.
  const PASSWORD_CHANGE_ALLOWED = new Set(['/auth/me', '/auth/change-password']);
  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) =>
    checkSession(req, res, (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      if (req.user?.must_change_password && !PASSWORD_CHANGE_ALLOWED.has(req.path)) {
        res.status(403).json({
          error: 'Please change your starting password before continuing.',
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
        return;
      }
      next();
    });

  router.post('/auth/login', async (req, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const db = getDb();
    const row = await db
      .prepare(
        `SELECT u.id, u.username, u.employee_code, u.full_name, r.role_key AS role,
                u.password_hash, u.is_active, u.must_change_password
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.username) = ?`
      )
      .get(username) as RawUserRow | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    if (!row.is_active) {
      res.status(403).json({ error: 'This user account is deactivated. Contact the plant owner or your supervisor.' });
      return;
    }

    const user: AuthUser = {
      id: row.id,
      username: row.username,
      employee_code: row.employee_code,
      full_name: row.full_name,
      role: row.role,
      is_active: row.is_active,
      must_change_password: row.must_change_password,
    };
    const token = createSessionToken(user);
    res.json({ token, user });
  });

  router.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  router.post('/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
    const confirm = typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';

    if (!current || !next || !confirm) {
      res.status(400).json({ error: 'Please fill in all three password fields.' });
      return;
    }
    if (next !== confirm) {
      res.status(400).json({ error: 'The new password and the confirmation do not match.' });
      return;
    }
    if (next === current) {
      res.status(400).json({ error: 'The new password must be different from the current one.' });
      return;
    }
    const policyError = validateNewPassword(next);
    if (policyError) {
      res.status(400).json({ error: policyError });
      return;
    }

    const db = getDb();
    const row = (await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id)) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(current, row.password_hash)) {
      res.status(400).json({ error: 'The current password is not correct.' });
      return;
    }

    await db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = NOW() WHERE id = ?')
      .run(hashPassword(next), req.user!.id);
    await db.prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
       VALUES ('user', ?, 'PASSWORD_CHANGED', ?, NULL, NULL, 'User changed their own password.')`
    ).run(req.user!.id, req.user!.id);

    const user = await getAuthUserById(req.user!.id);
    res.json({ message: 'Password changed.', user, token: createSessionToken(user!) });
  });

  // Master metadata & settings needed for forms and filters
  router.get('/meta', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const machines = await db.prepare('SELECT * FROM machines WHERE is_active = 1 ORDER BY machine_type ASC, machine_code ASC').all();
    const jobs = await db.prepare('SELECT * FROM jobs WHERE is_active = 1 ORDER BY job_code ASC').all();
    const operations = await db.prepare('SELECT * FROM operations WHERE is_active = 1 ORDER BY sort_order ASC, operation_code ASC').all();
    const job_operation_standards = await db
      .prepare(
        `SELECT jos.id, jos.job_id, jos.operation_id, jos.cycle_time_seconds, jos.is_active,
                j.job_code, j.part_name, op.operation_code, op.operation_name,
                op.machine_type AS operation_machine_type
         FROM job_operation_standards jos
         JOIN jobs j ON j.id = jos.job_id
         JOIN operations op ON op.id = jos.operation_id
         WHERE jos.is_active = 1 AND j.is_active = 1 AND op.is_active = 1
         ORDER BY j.job_code ASC, op.sort_order ASC, op.operation_code ASC`
      )
      .all();
    const downtime_reasons = await db.prepare('SELECT * FROM downtime_reasons WHERE is_active = 1 ORDER BY id ASC').all();
    const settings = await getSystemSettings();
    const operators = await db
      .prepare(
        `SELECT u.id, u.username, u.employee_code, u.full_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE r.role_key = 'operator' AND u.is_active = 1
         ORDER BY u.employee_code ASC`
      )
      .all();

    res.json({ machines, jobs, operations, job_operation_standards, downtime_reasons, settings, operators });
  });

  // Shift allocations (Supervisor/Admin create; authenticated users can inspect a slot)
  router.get('/allocations', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const conditions: string[] = ['1=1'];
    const params: Array<string | number> = [];

    if (typeof req.query.production_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.production_date)) {
      conditions.push('sa.production_date = ?');
      params.push(req.query.production_date);
    }
    if (req.query.shift_code === 'DAY' || req.query.shift_code === 'NIGHT') {
      conditions.push('sa.shift_code = ?');
      params.push(req.query.shift_code);
    }
    if (req.query.machine_id) {
      const mId = Number(req.query.machine_id);
      if (Number.isInteger(mId) && mId > 0) {
        conditions.push('sa.machine_id = ?');
        params.push(mId);
      }
    }

    const allocations = await db
      .prepare(
        `SELECT sa.*, m.machine_code, m.machine_type, j.job_code, j.part_name,
                op.operation_code, op.operation_name, u.full_name AS allocated_by_name
         FROM shift_allocations sa
         JOIN machines m ON m.id = sa.machine_id
         JOIN jobs j ON j.id = sa.job_id
         JOIN operations op ON op.id = sa.operation_id
         JOIN users u ON u.id = sa.allocated_by
         WHERE ${conditions.join(' AND ')}
         ORDER BY sa.production_date DESC, sa.shift_code ASC, m.machine_code ASC, sa.id ASC`
      )
      .all(...params);

    res.json({ allocations });
  });

  router.post(
    '/allocations',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const production_date = typeof req.body?.production_date === 'string' ? req.body.production_date : '';
      const shift_code = req.body?.shift_code;
      const machine_id = Number(req.body?.machine_id);
      const job_id = Number(req.body?.job_id);
      const operation_id = Number(req.body?.operation_id);
      const allocated_hours = Number(req.body?.allocated_hours);
      const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';

      if (!/^\d{4}-\d{2}-\d{2}$/.test(production_date)) {
        res.status(400).json({ error: 'Valid production date (YYYY-MM-DD) is required.' });
        return;
      }
      if (shift_code !== 'DAY' && shift_code !== 'NIGHT') {
        res.status(400).json({ error: 'Shift must be DAY or NIGHT.' });
        return;
      }
      if (!Number.isInteger(machine_id) || !Number.isInteger(job_id) || !Number.isInteger(operation_id)) {
        res.status(400).json({ error: 'Machine, job, and operation are required.' });
        return;
      }
      const settings = await getSystemSettings();
      if (!Number.isFinite(allocated_hours) || allocated_hours <= 0 || allocated_hours > settings.productive_hours_per_shift) {
        res.status(400).json({
          error: `Allocated hours must be greater than 0 and at most ${settings.productive_hours_per_shift} productive hours.`,
        });
        return;
      }

      const db = getDb();
      const machineRow = await db
        .prepare('SELECT id, machine_type, is_active FROM machines WHERE id = ?')
        .get(machine_id) as { id: number; machine_type: 'CNC' | 'VMC'; is_active: number } | undefined;
      const opRow = await db
        .prepare('SELECT id, operation_code, machine_type, is_active FROM operations WHERE id = ?')
        .get(operation_id) as
        | { id: number; operation_code: string; machine_type: 'CNC' | 'VMC' | 'ANY'; is_active: number }
        | undefined;
      if (!machineRow?.is_active || !opRow?.is_active) {
        res.status(400).json({ error: 'Selected machine or operation is inactive or invalid.' });
        return;
      }
      if (opRow.machine_type !== 'ANY' && machineRow.machine_type !== opRow.machine_type) {
        res.status(400).json({
          error: `${opRow.operation_code} is configured for ${opRow.machine_type} machines and cannot be allocated to a ${machineRow.machine_type} machine.`,
        });
        return;
      }

      const existingSumRow = await db
        .prepare(
          `SELECT COALESCE(SUM(allocated_hours), 0) AS used_hours
           FROM shift_allocations
           WHERE production_date = ? AND shift_code = ? AND machine_id = ?`
        )
        .get(production_date, shift_code, machine_id) as { used_hours: number };

      if (existingSumRow.used_hours + allocated_hours > settings.productive_hours_per_shift + 0.001) {
        res.status(400).json({
          error: `Total allocated hours for this machine & shift (${existingSumRow.used_hours + allocated_hours} hr) would exceed the configured ${settings.productive_hours_per_shift} productive hours.`,
        });
        return;
      }

      try {
        await db.exec('BEGIN');
        const result = await db
          .prepare(
            `INSERT INTO shift_allocations (production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, allocated_by, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(production_date, shift_code, machine_id, job_id, operation_id, allocated_hours, req.user!.id, note);

        const allocationId = Number(result.lastInsertRowid);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('shift_allocation', ?, 'ALLOCATION_CREATED', ?, NULL, ?, ?)`
        ).run(
          allocationId,
          req.user!.id,
          JSON.stringify({ production_date, shift_code, machine_id, job_id, operation_id, allocated_hours }),
          note || 'Supervisor split-shift target hour allocation.'
        );
        await db.exec('COMMIT');
        res.status(201).json({ id: allocationId, message: 'Split-shift hours allocated successfully.' });
      } catch (err) {
        await db.exec('ROLLBACK');
        if (isDuplicateKeyError(err)) {
          res.status(409).json({ error: 'An allocation already exists for this machine, shift, job, and operation.' });
          return;
        }
        res.status(500).json({ error: 'Unable to save shift allocation.' });
      }
    }
  );

  router.delete(
    '/allocations/:id',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid allocation ID.' });
        return;
      }
      const db = getDb();
      const alloc = await db.prepare('SELECT * FROM shift_allocations WHERE id = ?').get(id) as
        | {
            id: number;
            production_date: string;
            shift_code: string;
            machine_id: number;
            job_id: number;
            operation_id: number;
            allocated_hours: number;
          }
        | undefined;
      if (!alloc) {
        res.status(404).json({ error: 'Shift allocation not found.' });
        return;
      }

      const usedRecord = await db
        .prepare(
          `SELECT id FROM production_records
           WHERE production_date = ? AND shift_code = ? AND machine_id = ? AND job_id = ? AND operation_id = ?
           LIMIT 1`
        )
        .get(alloc.production_date, alloc.shift_code, alloc.machine_id, alloc.job_id, alloc.operation_id);
      if (usedRecord) {
        res.status(409).json({ error: 'Cannot delete allocation because a production record has already been submitted against it.' });
        return;
      }

      await db.exec('BEGIN');
      try {
        await db.prepare('DELETE FROM shift_allocations WHERE id = ?').run(id);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('shift_allocation', ?, 'ALLOCATION_DELETED', ?, ?, NULL, 'Removed unused split-shift allocation.')`
        ).run(id, req.user!.id, JSON.stringify(alloc));
        await db.exec('COMMIT');
        res.json({ message: 'Allocation removed.' });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to delete allocation.' });
      }
    }
  );

  // Production Records: Operators see ONLY own records; others see filtered plant records
  router.get('/records', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const rawRows = await queryFilteredRecords(req);
    const enriched = await enrichRecords(rawRows);
    const summary = aggregateMetrics(rawRows);
    res.json({ records: enriched, summary });
  });

  // Create Production Record (Operator ONLY; identity attached automatically)
  router.post(
    '/records',
    requireAuth,
    requireRoles('operator'),
    async (req: AuthenticatedRequest, res: Response) => {
      const production_date = typeof req.body?.production_date === 'string' ? req.body.production_date : '';
      const shift_code = req.body?.shift_code;
      const machine_id = Number(req.body?.machine_id);
      const job_id = Number(req.body?.job_id);
      const operation_id = Number(req.body?.operation_id);
      const submittedCycleTime = Number(req.body?.cycle_time_seconds);
      const good_actual_qty = Number(req.body?.good_actual_qty);
      const rejected_qty = Number(req.body?.rejected_qty);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

      if (!/^\d{4}-\d{2}-\d{2}$/.test(production_date)) {
        res.status(400).json({ error: 'Please select a valid production date.' });
        return;
      }
      const parsedDate = new Date(`${production_date}T00:00:00Z`);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== production_date) {
        res.status(400).json({ error: 'Please select a valid calendar date.' });
        return;
      }

      const serverUtcDate = new Date().toISOString().slice(0, 10);
      const serverPlantDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const serverCeilingDate = serverPlantDate > serverUtcDate ? serverPlantDate : serverUtcDate;
      const clientLocalDate =
        typeof req.body?.client_local_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.client_local_date)
          ? req.body.client_local_date
          : serverCeilingDate;
      const maxAllowedDate = clientLocalDate < serverCeilingDate ? clientLocalDate : serverCeilingDate;

      if (production_date > maxAllowedDate) {
        res.status(400).json({
          error: `Production date cannot be in the future (${production_date}). Latest allowed date is ${maxAllowedDate}.`,
        });
        return;
      }

      if (shift_code !== 'DAY' && shift_code !== 'NIGHT') {
        res.status(400).json({ error: 'Please select Day or Night shift.' });
        return;
      }
      if (!Number.isInteger(machine_id) || !Number.isInteger(job_id) || !Number.isInteger(operation_id)) {
        res.status(400).json({ error: 'Machine, job/part, and operation number are required.' });
        return;
      }
      if (!Number.isInteger(good_actual_qty) || good_actual_qty < 0) {
        res.status(400).json({ error: 'Good actual quantity must be 0 or a positive whole number.' });
        return;
      }
      if (req.body?.rejected_qty === '' || req.body?.rejected_qty === undefined || req.body?.rejected_qty === null || !Number.isInteger(rejected_qty) || rejected_qty < 0) {
        res.status(400).json({ error: 'Rejected quantity is required (enter 0 if there were no rejects).' });
        return;
      }

      const stoppageCheck = await validateAndNormalizeStoppages(req.body?.stoppages ?? []);
      if (!stoppageCheck.valid) {
        res.status(400).json({ error: stoppageCheck.error });
        return;
      }

      const db = getDb();
      const machine = await db
        .prepare('SELECT id, machine_type, is_active FROM machines WHERE id = ?')
        .get(machine_id) as { id: number; machine_type: 'CNC' | 'VMC'; is_active: number } | undefined;
      const job = await db.prepare('SELECT id, is_active FROM jobs WHERE id = ?').get(job_id) as { id: number; is_active: number } | undefined;
      const operation = await db
        .prepare('SELECT id, operation_code, machine_type, is_active FROM operations WHERE id = ?')
        .get(operation_id) as
        | { id: number; operation_code: string; machine_type: 'CNC' | 'VMC' | 'ANY'; is_active: number }
        | undefined;

      if (!machine?.is_active || !job?.is_active || !operation?.is_active) {
        res.status(400).json({ error: 'Selected machine, job, or operation is inactive or not configured.' });
        return;
      }
      if (operation.machine_type !== 'ANY' && machine.machine_type !== operation.machine_type) {
        res.status(400).json({
          error: `${operation.operation_code} is a ${operation.machine_type} operation and cannot be logged on a ${machine.machine_type} machine.`,
        });
        return;
      }

      const standard = await db
        .prepare(
          `SELECT cycle_time_seconds FROM job_operation_standards
           WHERE job_id = ? AND operation_id = ? AND is_active = 1`
        )
        .get(job_id, operation_id) as { cycle_time_seconds: number } | undefined;

      const cycle_time_seconds = standard ? standard.cycle_time_seconds : submittedCycleTime;
      if (!Number.isInteger(cycle_time_seconds) || cycle_time_seconds <= 0) {
        res.status(400).json({ error: 'Cycle time must be a whole number greater than zero seconds per part.' });
        return;
      }

      // Check supervisor split-shift allocations on this machine/date/shift
      const settings = await getSystemSettings();
      const slotAllocations = await db
        .prepare(
          `SELECT * FROM shift_allocations
           WHERE production_date = ? AND shift_code = ? AND machine_id = ?`
        )
        .all(production_date, shift_code, machine_id) as Array<{
        job_id: number;
        operation_id: number;
        allocated_hours: number;
      }>;

      let allocatedHours = settings.productive_hours_per_shift;
      if (slotAllocations.length > 0) {
        const matched = slotAllocations.find(
          (a) => a.job_id === job_id && a.operation_id === operation_id
        );
        if (!matched) {
          res.status(400).json({
            error:
              'This machine has supervisor split-shift target allocations for this date and shift. Please select an allocated job and operation, or ask your supervisor to allocate target hours first.',
          });
          return;
        }
        allocatedHours = matched.allocated_hours;
      }

      const targetQty = calculateTargetQuantity(cycle_time_seconds, allocatedHours);
      if (targetQty === null) {
        res.status(400).json({ error: 'Unable to calculate target quantity from cycle time and allocated hours.' });
        return;
      }

      const dataCheck = checkRecord({
        target_quantity: targetQty,
        good_actual_qty,
        rejected_qty,
        total_downtime_minutes: stoppageCheck.totalMinutes,
        allocated_hours: allocatedHours,
        shift_duration_hours: settings.shift_duration_hours,
      });
      if (dataCheck.errors.length > 0) {
        res.status(400).json({ error: dataCheck.errors.join(' ') });
        return;
      }
      const reviewFlags = dataCheck.flags.length ? dataCheck.flags.join(',') : null;

      try {
        await db.exec('BEGIN');
        const insertRes = await db
          .prepare(
            `INSERT INTO production_records (
              production_date, shift_code, machine_id, job_id, operation_id, operator_id,
              allocated_hours, cycle_time_seconds, target_quantity, good_actual_qty, rejected_qty,
              total_downtime_minutes, notes, review_flags, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
          )
          .run(
            production_date,
            shift_code,
            machine_id,
            job_id,
            operation_id,
            req.user!.id,
            allocatedHours,
            cycle_time_seconds,
            targetQty,
            good_actual_qty,
            rejected_qty,
            stoppageCheck.totalMinutes,
            notes,
            reviewFlags
          );

        const recordId = Number(insertRes.lastInsertRowid);
        const insertStoppage = await db.prepare(
          `INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const s of stoppageCheck.items) {
          await insertStoppage.run(recordId, s.reason_id, s.duration_minutes, s.entered_value, s.entered_unit, s.note);
        }

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('production_record', ?, 'RECORD_SUBMITTED', ?, NULL, ?, 'Operator submitted shift production record.')`
        ).run(
          recordId,
          req.user!.id,
          JSON.stringify({
            production_date,
            shift_code,
            machine_id,
            job_id,
            operation_id,
            allocated_hours: allocatedHours,
            cycle_time_seconds,
            target_quantity: targetQty,
            good_actual_qty,
            rejected_qty,
            total_downtime_minutes: stoppageCheck.totalMinutes,
            review_flags: reviewFlags,
          })
        );

        await db.exec('COMMIT');
        const flagText = describeFlags(reviewFlags).map((f) => f.label.toLowerCase()).join('; ');
        res.status(201).json({
          id: recordId,
          target_quantity: targetQty,
          allocated_hours: allocatedHours,
          review_flags: dataCheck.flags,
          message: flagText
            ? `Production record saved. Your supervisor will double-check it because: ${flagText}.`
            : 'Production record saved successfully.',
        });
      } catch (err) {
        await db.exec('ROLLBACK');
        if (isDuplicateKeyError(err)) {
          res.status(409).json({
            error:
              'A record already exists for your account with this same date, shift, machine, job, and operation. Duplicate submission prevented.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to save production record.' });
      }
    }
  );

  // Edit record: Operator (only once when supervisor approved edit_window_open=1) OR Owner (audited)
  router.put(
    '/records/:id',
    requireAuth,
    requireRoles('operator', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }

      const db = getDb();
      const existing = await db.prepare('SELECT * FROM production_records WHERE id = ?').get(recordId) as
        | RawRecordRow
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Production record not found.' });
        return;
      }

      if (req.user!.role === 'operator') {
        if (existing.operator_id !== req.user!.id) {
          res.status(403).json({ error: 'You can only edit your own production records.' });
          return;
        }
        if (existing.is_locked === 1 || existing.edit_window_open !== 1) {
          res.status(403).json({
            error: 'This record is locked. Operator edits require an approved correction request and are limited to one resubmission.',
          });
          return;
        }
      }

      const ownerReasonRaw =
        typeof req.body?.owner_edit_reason === 'string'
          ? req.body.owner_edit_reason
          : typeof req.body?.admin_edit_reason === 'string'
            ? req.body.admin_edit_reason
            : '';
      const ownerReason = ownerReasonRaw.trim();
      if (req.user!.role === 'owner' && ownerReason.length < 5) {
        res.status(400).json({ error: 'Owner edits require a clear audit reason (minimum 5 characters).' });
        return;
      }

      const standard = await db
        .prepare(
          `SELECT cycle_time_seconds FROM job_operation_standards
           WHERE job_id = ? AND operation_id = ? AND is_active = 1`
        )
        .get(existing.job_id, existing.operation_id) as { cycle_time_seconds: number } | undefined;

      const cycle_time_seconds =
        req.user!.role === 'operator' && standard
          ? standard.cycle_time_seconds
          : Number(req.body?.cycle_time_seconds ?? existing.cycle_time_seconds);
      const good_actual_qty = Number(req.body?.good_actual_qty ?? existing.good_actual_qty);
      const rejected_qty = Number(req.body?.rejected_qty ?? existing.rejected_qty);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : existing.notes;

      if (!Number.isInteger(cycle_time_seconds) || cycle_time_seconds <= 0) {
        res.status(400).json({ error: 'Cycle time must be greater than zero seconds per part.' });
        return;
      }
      if (!Number.isInteger(good_actual_qty) || good_actual_qty < 0) {
        res.status(400).json({ error: 'Good actual quantity must be 0 or greater.' });
        return;
      }
      if (!Number.isInteger(rejected_qty) || rejected_qty < 0) {
        res.status(400).json({ error: 'Rejected quantity is required (0 or greater).' });
        return;
      }

      const stoppageCheck = await validateAndNormalizeStoppages(req.body?.stoppages ?? []);
      if (!stoppageCheck.valid) {
        res.status(400).json({ error: stoppageCheck.error });
        return;
      }

      const targetQty = calculateTargetQuantity(cycle_time_seconds, existing.allocated_hours);
      if (targetQty === null) {
        res.status(400).json({ error: 'Invalid cycle time for target calculation.' });
        return;
      }

      const editSettings = await getSystemSettings();
      const dataCheck = checkRecord({
        target_quantity: targetQty,
        good_actual_qty,
        rejected_qty,
        total_downtime_minutes: stoppageCheck.totalMinutes,
        allocated_hours: existing.allocated_hours,
        shift_duration_hours: editSettings.shift_duration_hours,
      });
      if (dataCheck.errors.length > 0) {
        res.status(400).json({ error: dataCheck.errors.join(' ') });
        return;
      }
      const reviewFlags = dataCheck.flags.length ? dataCheck.flags.join(',') : null;

      const existingStoppages = await db
        .prepare('SELECT reason_id, duration_minutes, entered_value, entered_unit, note FROM downtime_events WHERE record_id = ?')
        .all(recordId);

      const beforeSnapshot = {
        cycle_time_seconds: existing.cycle_time_seconds,
        target_quantity: existing.target_quantity,
        good_actual_qty: existing.good_actual_qty,
        rejected_qty: existing.rejected_qty,
        total_downtime_minutes: existing.total_downtime_minutes,
        notes: existing.notes,
        review_flags: existing.review_flags,
        stoppages: existingStoppages,
      };

      const afterSnapshot = {
        cycle_time_seconds,
        target_quantity: targetQty,
        good_actual_qty,
        rejected_qty,
        total_downtime_minutes: stoppageCheck.totalMinutes,
        notes,
        review_flags: reviewFlags,
        stoppages: stoppageCheck.items,
      };

      try {
        await db.exec('BEGIN');

        if (req.user!.role === 'operator') {
          await db.prepare(
            `UPDATE production_records
             SET cycle_time_seconds = ?, target_quantity = ?, good_actual_qty = ?, rejected_qty = ?,
                 total_downtime_minutes = ?, notes = ?, review_flags = ?,
                 flags_reviewed_by = NULL, flags_reviewed_at = NULL, flags_review_note = NULL,
                 edit_window_open = 0, is_locked = 1, updated_at = NOW()
             WHERE id = ?`
          ).run(
            cycle_time_seconds,
            targetQty,
            good_actual_qty,
            rejected_qty,
            stoppageCheck.totalMinutes,
            notes,
            reviewFlags,
            recordId
          );

          await db.prepare(
            `UPDATE correction_requests
             SET status = 'COMPLETED', completed_at = NOW()
             WHERE record_id = ? AND status = 'APPROVED'`
          ).run(recordId);
        } else {
          await db.prepare(
            `UPDATE production_records
             SET cycle_time_seconds = ?, target_quantity = ?, good_actual_qty = ?, rejected_qty = ?,
                 total_downtime_minutes = ?, notes = ?, review_flags = ?,
                 flags_reviewed_by = NULL, flags_reviewed_at = NULL, flags_review_note = NULL,
                 updated_at = NOW()
             WHERE id = ?`
          ).run(
            cycle_time_seconds,
            targetQty,
            good_actual_qty,
            rejected_qty,
            stoppageCheck.totalMinutes,
            notes,
            reviewFlags,
            recordId
          );
        }

        await db.prepare('DELETE FROM downtime_events WHERE record_id = ?').run(recordId);
        const insertStoppage = await db.prepare(
          `INSERT INTO downtime_events (record_id, reason_id, duration_minutes, entered_value, entered_unit, note)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const s of stoppageCheck.items) {
          await insertStoppage.run(recordId, s.reason_id, s.duration_minutes, s.entered_value, s.entered_unit, s.note);
        }

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('production_record', ?, ?, ?, ?, ?, ?)`
        ).run(
          recordId,
          req.user!.role === 'operator' ? 'OPERATOR_CORRECTION_RESUBMIT' : 'OWNER_RECORD_EDIT',
          req.user!.id,
          JSON.stringify(beforeSnapshot),
          JSON.stringify(afterSnapshot),
          req.user!.role === 'operator'
            ? 'Operator completed approved one-time correction; record permanently locked.'
            : ownerReason
        );

        await db.exec('COMMIT');
        res.json({
          message:
            req.user!.role === 'operator'
              ? 'Correction resubmitted. This record is now permanently locked.'
              : 'Audited record edit saved.',
        });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to update production record.' });
      }
    }
  );

  // Correction Requests (Operators see own; Supervisors, Manager & Owner see all)
  router.get(
    '/corrections',
    requireAuth,
    requireRoles('operator', 'supervisor', 'manager', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
    const conditions: string[] = ['1=1'];
    const params: Array<string | number> = [];

    if (req.user!.role === 'operator') {
      conditions.push('cr.requested_by = ?');
      params.push(req.user!.id);
    }
    if (
      req.query.status === 'PENDING' ||
      req.query.status === 'APPROVED' ||
      req.query.status === 'REJECTED' ||
      req.query.status === 'COMPLETED'
    ) {
      conditions.push('cr.status = ?');
      params.push(req.query.status);
    }

    const requests = await db
      .prepare(
        `SELECT cr.*,
                pr.production_date, pr.shift_code, pr.cycle_time_seconds, pr.target_quantity,
                pr.good_actual_qty, pr.rejected_qty, pr.total_downtime_minutes, pr.is_locked, pr.edit_window_open,
                m.machine_code, j.job_code, j.part_name, op.operation_code,
                req_u.full_name AS requested_by_name, req_u.employee_code AS requested_by_code,
                rev_u.full_name AS reviewed_by_name
         FROM correction_requests cr
         JOIN production_records pr ON pr.id = cr.record_id
         JOIN machines m ON m.id = pr.machine_id
         JOIN jobs j ON j.id = pr.job_id
         JOIN operations op ON op.id = pr.operation_id
         JOIN users req_u ON req_u.id = cr.requested_by
         LEFT JOIN users rev_u ON rev_u.id = cr.reviewed_by
         WHERE ${conditions.join(' AND ')}
         ORDER BY CASE cr.status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, cr.requested_at DESC`
      )
      .all(...params);

    res.json({ requests });
  });

  router.post(
    '/corrections',
    requireAuth,
    requireRoles('operator'),
    async (req: AuthenticatedRequest, res: Response) => {
      const record_id = Number(req.body?.record_id);
      const request_reason = typeof req.body?.request_reason === 'string' ? req.body.request_reason.trim() : '';
      const proposed_changes_summary =
        typeof req.body?.proposed_changes_summary === 'string' ? req.body.proposed_changes_summary.trim() : '';

      if (!Number.isInteger(record_id) || record_id <= 0) {
        res.status(400).json({ error: 'Valid record ID is required.' });
        return;
      }
      if (request_reason.length < 5 || proposed_changes_summary.length < 5) {
        res.status(400).json({ error: 'Please explain both the reason and the proposed correction.' });
        return;
      }

      const db = getDb();
      const record = await db
        .prepare('SELECT id, operator_id, correction_request_used, is_locked FROM production_records WHERE id = ?')
        .get(record_id) as
        | { id: number; operator_id: number; correction_request_used: number; is_locked: number }
        | undefined;

      if (!record) {
        res.status(404).json({ error: 'Production record not found.' });
        return;
      }
      if (record.operator_id !== req.user!.id) {
        res.status(403).json({ error: 'You can only request corrections for your own records.' });
        return;
      }
      if (record.correction_request_used === 1 || record.is_locked === 1) {
        res.status(409).json({
          error: 'Only one correction request is permitted per production record.',
        });
        return;
      }

      try {
        await db.exec('BEGIN');
        const insertRes = await db
          .prepare(
            `INSERT INTO correction_requests (record_id, requested_by, request_reason, proposed_changes_summary, status)
             VALUES (?, ?, ?, ?, 'PENDING')`
          )
          .run(record_id, req.user!.id, request_reason, proposed_changes_summary);

        await db.prepare('UPDATE production_records SET correction_request_used = 1 WHERE id = ?').run(record_id);

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('correction_request', ?, 'CORRECTION_REQUESTED', ?, NULL, ?, ?)`
        ).run(
          Number(insertRes.lastInsertRowid),
          req.user!.id,
          JSON.stringify({ record_id, proposed_changes_summary }),
          request_reason
        );

        await db.exec('COMMIT');
        res.status(201).json({
          id: Number(insertRes.lastInsertRowid),
          message: 'Correction request submitted to supervisor.',
        });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to submit correction request.' });
      }
    }
  );

  router.post(
    '/corrections/:id/review',
    requireAuth,
    requireRoles('supervisor'),
    async (req: AuthenticatedRequest, res: Response) => {
      const requestId = Number(req.params.id);
      const decision = req.body?.decision;
      const review_note = typeof req.body?.review_note === 'string' ? req.body.review_note.trim() : '';

      if (!Number.isInteger(requestId) || requestId <= 0) {
        res.status(400).json({ error: 'Invalid correction request ID.' });
        return;
      }
      if (decision !== 'APPROVED' && decision !== 'REJECTED') {
        res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
        return;
      }
      if (review_note.length < 3) {
        res.status(400).json({ error: 'Supervisor review note is required.' });
        return;
      }

      const db = getDb();
      const existing = await db.prepare('SELECT * FROM correction_requests WHERE id = ?').get(requestId) as
        | { id: number; record_id: number; status: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Correction request not found.' });
        return;
      }
      if (existing.status !== 'PENDING') {
        res.status(409).json({ error: 'This correction request has already been reviewed.' });
        return;
      }

      try {
        await db.exec('BEGIN');
        await db.prepare(
          `UPDATE correction_requests
           SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = NOW()
           WHERE id = ?`
        ).run(decision, req.user!.id, review_note, requestId);

        if (decision === 'APPROVED') {
          await db.prepare('UPDATE production_records SET edit_window_open = 1 WHERE id = ?').run(existing.record_id);
        } else {
          await db.prepare('UPDATE production_records SET edit_window_open = 0, is_locked = 1 WHERE id = ?').run(
            existing.record_id
          );
        }

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('correction_request', ?, ?, ?, ?, ?, ?)`
        ).run(
          requestId,
          decision === 'APPROVED' ? 'CORRECTION_APPROVED' : 'CORRECTION_REJECTED',
          req.user!.id,
          JSON.stringify({ status: 'PENDING' }),
          JSON.stringify({ status: decision, record_id: existing.record_id }),
          review_note
        );

        await db.exec('COMMIT');
        res.json({
          message:
            decision === 'APPROVED'
              ? 'Correction request approved. Operator now has one edit and resubmission window.'
              : 'Correction request rejected and record remains permanently locked.',
        });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to save review decision.' });
      }
    }
  );

  // Management Dashboard & Analytics (Strictly blocked for operators!)
  router.get(
    '/dashboard',
    requireAuth,
    requireRoles('supervisor', 'manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const rows = await queryFilteredRecords(req);
      const summary = aggregateMetrics(rows);

      // Shift breakdown (Date + Day/Night)
      const shiftMap = new Map<string, RawRecordRow[]>();
      for (const r of rows) {
        const key = `${r.production_date}__${r.shift_code}`;
        const list = shiftMap.get(key) ?? [];
        list.push(r);
        shiftMap.set(key, list);
      }
      const shift_breakdown = Array.from(shiftMap.entries()).map(([key, group]) => {
        const [production_date, shift_code] = key.split('__');
        return {
          production_date,
          shift_code,
          machines_active: new Set(group.map((g) => g.machine_code)).size,
          operators_active: new Set(group.map((g) => g.operator_code)).size,
          ...aggregateMetrics(group),
        };
      });

      // Daily trend ascending
      const dateMap = new Map<string, RawRecordRow[]>();
      for (const r of rows) {
        const list = dateMap.get(r.production_date) ?? [];
        list.push(r);
        dateMap.set(r.production_date, list);
      }
      const daily_trend = Array.from(dateMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([production_date, group]) => ({
          production_date,
          ...aggregateMetrics(group),
        }));

      // Machine performance across all active machines
      const allMachines = await db
        .prepare('SELECT id, machine_code, machine_name, machine_type FROM machines WHERE is_active = 1 ORDER BY machine_type ASC, machine_code ASC')
        .all() as Array<{ id: number; machine_code: string; machine_name: string; machine_type: string }>;

      const machine_performance = allMachines.map((m) => {
        const group = rows.filter((r) => r.machine_id === m.id);
        return {
          machine_id: m.id,
          machine_code: m.machine_code,
          machine_name: m.machine_name,
          machine_type: m.machine_type,
          ...aggregateMetrics(group),
        };
      });

      // Job & operation analysis
      const jobOpMap = new Map<string, { meta: { job_code: string; part_name: string; operation_code: string; operation_name: string }; group: RawRecordRow[] }>();
      for (const r of rows) {
        const key = `${r.job_code}__${r.operation_code}`;
        const existing = jobOpMap.get(key);
        if (existing) {
          existing.group.push(r);
        } else {
          jobOpMap.set(key, {
            meta: {
              job_code: r.job_code,
              part_name: r.part_name,
              operation_code: r.operation_code,
              operation_name: r.operation_name,
            },
            group: [r],
          });
        }
      }
      const job_operation_analysis = Array.from(jobOpMap.values()).map(({ meta, group }) => ({
        ...meta,
        ...aggregateMetrics(group),
      }));

      // Every stoppage of the filtered records, read in chunks.
      const stoppageRows: Array<{ record_id: number; reason_code: string; reason_name: string; duration_minutes: number }> = [];
      const recordIds = rows.map((r) => r.id);
      for (let i = 0; i < recordIds.length; i += 1000) {
        const chunk = recordIds.slice(i, i + 1000);
        const part = (await db
          .prepare(
            `SELECT de.record_id, dr.reason_code, dr.reason_name, de.duration_minutes
             FROM downtime_events de JOIN downtime_reasons dr ON dr.id = de.reason_id
             WHERE de.record_id IN (${chunk.map(() => '?').join(',')})`
          )
          .all(...chunk)) as typeof stoppageRows;
        stoppageRows.push(...part);
      }

      // Downtime by reason, largest first, with Pareto shares.
      const reasonMap = new Map<string, { reason_code: string; reason_name: string; stoppage_count: number; total_minutes: number }>();
      for (const st of stoppageRows) {
        const entry = reasonMap.get(st.reason_code) ?? {
          reason_code: st.reason_code,
          reason_name: st.reason_name,
          stoppage_count: 0,
          total_minutes: 0,
        };
        entry.stoppage_count += 1;
        entry.total_minutes += st.duration_minutes;
        reasonMap.set(st.reason_code, entry);
      }
      const downtime_pareto = buildPareto(
        Array.from(reasonMap.values()).map((r) => ({ ...r, total_minutes: Number(r.total_minutes.toFixed(2)) }))
      );
      const downtime_by_reason = downtime_pareto.map(({ reason_code, reason_name, stoppage_count, total_minutes }) => ({
        reason_code,
        reason_name,
        stoppage_count,
        total_minutes,
      }));

      // MTTR and MTBF per machine and for the whole selection.
      const machineOfRecord = new Map(rows.map((r) => [r.id, r.machine_id]));
      const breakdowns = stoppageRows.filter((st) => st.reason_code === BREAKDOWN_REASON_CODE);
      const reliability = calculateReliability(summary.run_minutes, breakdowns);
      const machine_performance_full = machine_performance.map((m) => ({
        ...m,
        ...calculateReliability(
          m.run_minutes,
          breakdowns.filter((b) => machineOfRecord.get(b.record_id) === m.machine_id)
        ),
      }));

      // OEE by month.
      const monthMap = new Map<string, RawRecordRow[]>();
      for (const r of rows) {
        const key = r.production_date.slice(0, 7);
        const list = monthMap.get(key) ?? [];
        list.push(r);
        monthMap.set(key, list);
      }
      const monthly_trend = Array.from(monthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, group]) => ({ month, ...aggregateMetrics(group) }));

      // Day vs Night.
      const shift_comparison = (['DAY', 'NIGHT'] as const).map((code) => {
        const group = rows.filter((r) => r.shift_code === code);
        return {
          shift_code: code,
          operators_active: new Set(group.map((g) => g.operator_code)).size,
          ...aggregateMetrics(group),
        };
      });

      // Each operator's results.
      const operatorMap = new Map<string, RawRecordRow[]>();
      for (const r of rows) {
        const list = operatorMap.get(r.operator_code) ?? [];
        list.push(r);
        operatorMap.set(r.operator_code, list);
      }
      const operator_performance = Array.from(operatorMap.values())
        .map((group) => ({
          operator_code: group[0].operator_code,
          operator_name: group[0].operator_name,
          day_shifts: group.filter((g) => g.shift_code === 'DAY').length,
          night_shifts: group.filter((g) => g.shift_code === 'NIGHT').length,
          flagged_entries: group.filter((g) => g.review_flags).length,
          ...aggregateMetrics(group),
        }))
        .sort((a, b) => a.operator_code.localeCompare(b.operator_code));

      const pendingCorrections = (
        await db.prepare("SELECT COUNT(*) AS cnt FROM correction_requests WHERE status = 'PENDING'").get() as { cnt: number }
      ).cnt;

      // Money figures: only for the manager, plant head and owner.
      let costs = null;
      if (COST_VIEWER_ROLES.includes(req.user!.role)) {
        const rates = await loadCostRates();
        const byKey = <T,>(
          keyOf: (r: RawRecordRow) => string,
          meta: (r: RawRecordRow) => T,
          basis: CostPerPieceBasis
        ) => {
          const map = new Map<string, RawRecordRow[]>();
          for (const r of rows) {
            const k = keyOf(r);
            const list = map.get(k) ?? [];
            list.push(r);
            map.set(k, list);
          }
          return Array.from(map.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, group]) => ({ ...meta(group[0]), ...calculateCosts(group, rates, basis) }));
        };
        costs = {
          summary: calculateCosts(rows, rates),
          by_month: byKey(
            (r) => r.production_date.slice(0, 7),
            (r) => ({ month: r.production_date.slice(0, 7) }),
            'finished_parts'
          ),
          by_machine: byKey(
            (r) => r.machine_code,
            (r) => ({ machine_id: r.machine_id, machine_code: r.machine_code, machine_type: r.machine_type }),
            'operation_pieces'
          ),
          // One row per part: output value and margin per finished part.
          by_part: byKey(
            (r) => r.job_code,
            (r) => ({
              job_code: r.job_code,
              part_name: r.part_name,
            }),
            'finished_parts'
          ).map((p) => {
            // Average selling price of the finished parts in the period (the price can change from month to month).
            const selling_price_per_piece = p.finished_parts > 0 ? Math.round((p.output_value / p.finished_parts) * 100) / 100 : null;
            return { ...p, selling_price_per_piece, ...partMargin(selling_price_per_piece, p.cost_per_good_piece) };
          }),
          by_job_operation: byKey(
            (r) => `${r.job_code}__${r.operation_code}`,
            (r) => ({ job_code: r.job_code, part_name: r.part_name, operation_code: r.operation_code }),
            'operation_pieces'
          ),
        };
      }

      res.json({
        costs,
        summary,
        shift_breakdown,
        daily_trend,
        machine_performance: machine_performance_full,
        job_operation_analysis,
        downtime_by_reason,
        downtime_pareto,
        reliability,
        monthly_trend,
        shift_comparison,
        operator_performance,
        pending_corrections: pendingCorrections,
      });
    }
  );

  // Output forecast for the next working days (Manager, Plant Head & Owner)
  router.get(
    '/forecast',
    requireAuth,
    requireRoles('manager', 'plant_head', 'owner'),
    async (_req: AuthenticatedRequest, res: Response) => {
      res.json(await loadForecast());
    }
  );

  router.post(
    '/forecast/explain',
    requireAuth,
    requireRoles('manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        res.json(await explainForecast(req.user!.id));
      } catch (err) {
        if (err instanceof ReportError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'Unable to explain the forecast.' });
      }
    }
  );

  // On-demand CSV Report (Reporting is for Manager, Plant Head & Owner)
  router.get(
    '/reports/csv',
    requireAuth,
    requireRoles('manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const rows = await enrichRecords(await queryFilteredRecords(req));
      const headers = [
        'Record ID',
        'Production Date',
        'Shift',
        'Machine Code',
        'Machine Type',
        'Operator Code',
        'Operator Name',
        'Job Code',
        'Part Name',
        'Operation',
        'Allocated Hours',
        'Cycle Time (s/part)',
        'Target Quantity (pcs)',
        'Good Actual Quantity (pcs)',
        'Rejected Quantity (pcs)',
        'Total Produced (pcs)',
        'Production Efficiency (%)',
        'Shortfall (pcs)',
        'Above-Target Output (pcs)',
        'Reject Rate (%)',
        'Total Downtime (min)',
        'Downtime Stoppages',
        'Lock Status',
        'Review Flags',
        'Flags Checked By Supervisor',
        'Notes',
      ];

      const lines = [headers.map(escapeCsvCell).join(',')];
      for (const r of rows) {
        const stoppageSummary = r.stoppages
          .map((s) => `${s.reason_name}: ${s.duration_minutes} min${s.note ? ` (${s.note})` : ''}`)
          .join(' | ');
        const line = [
          r.id,
          r.production_date,
          r.shift_code === 'DAY' ? 'Day (08:00-20:00)' : 'Night (20:00-08:00)',
          r.machine_code,
          r.machine_type,
          r.operator_code,
          r.operator_name,
          r.job_code,
          r.part_name,
          `${r.operation_code} - ${r.operation_name}`,
          r.allocated_hours,
          r.cycle_time_seconds,
          r.target_quantity,
          r.good_actual_qty,
          r.rejected_qty,
          r.total_produced,
          r.production_efficiency === null ? 'Unavailable' : r.production_efficiency,
          r.shortfall,
          r.above_target,
          r.reject_rate === null ? 'Unavailable' : r.reject_rate,
          r.total_downtime_minutes,
          stoppageSummary || 'None',
          r.is_locked ? 'Locked' : r.edit_window_open ? 'Edit Approved' : 'Submitted',
          r.review_flag_list.map((f) => f.label).join(' | ') || 'None',
          r.review_flags ? (r.flags_reviewed_at ? 'Yes' : 'Not yet') : '',
          r.notes,
        ];
        lines.push(line.map(escapeCsvCell).join(','));
      }

      const filename = `cycletrack_production_report_${new Date().toISOString().slice(0, 10)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(lines.join('\r\n'));
    }
  );

  // Daily & Monthly Reports + AI Insights (Allowed: Supervisor, Manager, Plant Head, Owner; Blocked: Operator)
  router.get(
    '/reports/overview',
    requireAuth,
    requireRoles('supervisor', 'manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      const month = typeof req.query.month === 'string' ? req.query.month : undefined;
      const compareMonth = typeof req.query.compare_month === 'string' ? req.query.compare_month : undefined;
      try {
        const payload = await getReportsOverview(date, month, compareMonth);
        res.json(payload);
      } catch (err) {
        if (err instanceof ReportError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'Unable to load reports overview.' });
      }
    }
  );

  router.post(
    '/reports/daily/generate',
    requireAuth,
    requireRoles('supervisor', 'manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const date = typeof req.body?.date === 'string' ? req.body.date : '';
      try {
        const result = await generateDailyAiReport(date, req.user!.id);
        res.json(result);
      } catch (err) {
        if (err instanceof ReportError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'Failed to generate daily AI report.' });
      }
    }
  );

  router.post(
    '/reports/monthly/generate',
    requireAuth,
    requireRoles('supervisor', 'manager', 'plant_head', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const month = typeof req.body?.month === 'string' ? req.body.month : '';
      const compareMonth =
        typeof req.body?.compare_month === 'string' ? req.body.compare_month : undefined;
      try {
        const result = await generateMonthlyAiReport(month, compareMonth, req.user!.id);
        res.json(result);
      } catch (err) {
        if (err instanceof ReportError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: 'Failed to generate monthly AI report.' });
      }
    }
  );

  async function queryOwnerOversight() {
    const db = getDb();
    const supervisor_summary = await db
      .prepare(
        `SELECT u.id AS supervisor_id,
                u.username,
                u.employee_code,
                u.full_name,
                u.is_active,
                COALESCE(SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END), 0) AS permissions_granted,
                COALESCE(SUM(CASE WHEN cr.status = 'APPROVED' THEN 1 ELSE 0 END), 0) AS open_edit_windows,
                COALESCE(SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_edits,
                COALESCE(SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END), 0) AS rejected_count,
                COALESCE(COUNT(cr.id), 0) AS total_reviewed,
                (SELECT COUNT(*) FROM shift_allocations sa WHERE sa.allocated_by = u.id) AS allocations_count
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN correction_requests cr ON cr.reviewed_by = u.id
         WHERE r.role_key = 'supervisor'
         GROUP BY u.id, u.username, u.employee_code, u.full_name, u.is_active
         ORDER BY permissions_granted DESC, u.employee_code ASC`
      )
      .all();

    const supervisor_operator_matrix = await db
      .prepare(
        `SELECT rev_u.id AS supervisor_id,
                rev_u.employee_code AS supervisor_code,
                rev_u.full_name AS supervisor_name,
                req_u.id AS operator_id,
                req_u.employee_code AS operator_code,
                req_u.full_name AS operator_name,
                SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END) AS permissions_granted,
                SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_edits,
                SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
                COUNT(cr.id) AS total_reviewed
         FROM correction_requests cr
         JOIN users rev_u ON rev_u.id = cr.reviewed_by
         JOIN users req_u ON req_u.id = cr.requested_by
         WHERE cr.reviewed_by IS NOT NULL
         GROUP BY rev_u.id, rev_u.employee_code, rev_u.full_name, req_u.id, req_u.employee_code, req_u.full_name
         ORDER BY rev_u.employee_code ASC, permissions_granted DESC, req_u.employee_code ASC`
      )
      .all();

    const operator_permission_summary = await db
      .prepare(
        `SELECT u.id AS operator_id,
                u.employee_code,
                u.full_name,
                COUNT(cr.id) AS total_requests,
                SUM(CASE WHEN cr.status = 'PENDING' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN cr.status IN ('APPROVED', 'COMPLETED') THEN 1 ELSE 0 END) AS permissions_granted,
                SUM(CASE WHEN cr.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_edits,
                SUM(CASE WHEN cr.status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count
         FROM users u
         JOIN roles r ON r.id = u.role_id
         JOIN correction_requests cr ON cr.requested_by = u.id
         WHERE r.role_key = 'operator'
         GROUP BY u.id, u.employee_code, u.full_name
         ORDER BY total_requests DESC, u.employee_code ASC`
      )
      .all();

    const correction_requests = await db
      .prepare(
        `SELECT cr.*,
                pr.production_date, pr.shift_code, pr.cycle_time_seconds, pr.target_quantity,
                pr.good_actual_qty, pr.rejected_qty, pr.total_downtime_minutes, pr.is_locked, pr.edit_window_open,
                m.machine_code, j.job_code, j.part_name, op.operation_code,
                req_u.full_name AS requested_by_name, req_u.employee_code AS requested_by_code,
                rev_u.full_name AS reviewed_by_name, rev_u.employee_code AS reviewed_by_code
         FROM correction_requests cr
         JOIN production_records pr ON pr.id = cr.record_id
         JOIN machines m ON m.id = pr.machine_id
         JOIN jobs j ON j.id = pr.job_id
         JOIN operations op ON op.id = pr.operation_id
         JOIN users req_u ON req_u.id = cr.requested_by
         LEFT JOIN users rev_u ON rev_u.id = cr.reviewed_by
         ORDER BY CASE cr.status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, cr.requested_at DESC`
      )
      .all();

    const split_allocations = await db
      .prepare(
        `SELECT sa.*, m.machine_code, m.machine_type, j.job_code, j.part_name,
                op.operation_code, op.operation_name,
                u.full_name AS allocated_by_name, u.employee_code AS allocated_by_code
         FROM shift_allocations sa
         JOIN machines m ON m.id = sa.machine_id
         JOIN jobs j ON j.id = sa.job_id
         JOIN operations op ON op.id = sa.operation_id
         JOIN users u ON u.id = sa.allocated_by
         ORDER BY sa.production_date DESC, sa.shift_code ASC, m.machine_code ASC`
      )
      .all();

    return {
      supervisor_summary,
      supervisor_operator_matrix,
      operator_permission_summary,
      correction_requests,
      split_allocations,
    };
  }

  // Owner Oversight: Supervisor Permissions & Activity
  router.get(
    '/owner/oversight',
    requireAuth,
    requireRoles('owner'),
    async (_req: AuthenticatedRequest, res: Response) => {
      res.json(await queryOwnerOversight());
    }
  );

  // Owner Full Plant Overview: Master Data, Settings, Users, Supervisor Oversight & Audit Trail
  router.get(
    '/owner/overview',
    requireAuth,
    requireRoles('owner'),
    async (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const machines = await db.prepare('SELECT * FROM machines ORDER BY machine_type ASC, machine_code ASC').all();
      const jobs = await db.prepare('SELECT * FROM jobs ORDER BY job_code ASC').all();
      const operations = await db.prepare('SELECT * FROM operations ORDER BY sort_order ASC, operation_code ASC').all();
      const job_operation_standards = await db
        .prepare(
          `SELECT jos.id, jos.job_id, jos.operation_id, jos.cycle_time_seconds, jos.is_active,
                  j.job_code, j.part_name, op.operation_code, op.operation_name,
                  op.machine_type AS operation_machine_type
           FROM job_operation_standards jos
           JOIN jobs j ON j.id = jos.job_id
           JOIN operations op ON op.id = jos.operation_id
           ORDER BY j.job_code ASC, op.sort_order ASC, op.operation_code ASC`
        )
        .all();
      const downtime_reasons = await db.prepare('SELECT * FROM downtime_reasons ORDER BY id ASC').all();
      const settings = await getSystemSettings();
      const roles = await db.prepare('SELECT * FROM roles ORDER BY id ASC').all();
      const users = await db
        .prepare(
          `SELECT u.id, u.username, u.employee_code, u.full_name, u.role_id, r.role_key AS role,
                  r.display_name AS role_display, u.is_active, u.created_at, u.must_change_password
           FROM users u
           JOIN roles r ON r.id = u.role_id
           ORDER BY r.id ASC, u.employee_code ASC`
        )
        .all();
      const audit_logs = await db
        .prepare(
          `SELECT al.*, u.username AS actor_username, u.full_name AS actor_name, r.display_name AS actor_role
           FROM audit_logs al
           JOIN users u ON u.id = al.actor_user_id
           JOIN roles r ON r.id = u.role_id
           ORDER BY al.id DESC
           LIMIT 150`
        )
        .all();

      res.json({
        machines,
        jobs,
        operations,
        job_operation_standards,
        downtime_reasons,
        settings,
        cost_rates: await loadRateHistory(),
        roles,
        users,
        audit_logs,
        ...(await queryOwnerOversight()),
      });
    }
  );

  /**
   * Save cost rates from a month on. Only values that differ from the rate already in force in that
   * month are stored, so re-saving the same numbers changes nothing. A month before the current one
   * is a correction of history and needs `correct_past_month: true`.
   */
  router.put(
    '/owner/cost-rates',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const money = (v: unknown): number | null | 'bad' => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : 'bad';
      };
      const month = typeof req.body?.effective_month === 'string' ? req.body.effective_month : '';
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        res.status(400).json({ error: 'Choose the month the rates start from (YYYY-MM).' });
        return;
      }
      const currentMonth = getPlantTodayDate().slice(0, 7);
      if (month < currentMonth && req.body?.correct_past_month !== true) {
        res.status(400).json({
          error: `${month} is a past month. Tick "Correct a past month" to change rates that were already used for costing.`,
        });
        return;
      }
      const cnc = money(req.body?.cnc_hour_rate);
      const vmc = money(req.body?.vmc_hour_rate);
      if (cnc === 'bad' || vmc === 'bad') {
        res.status(400).json({ error: 'Machine hour rates must be numbers of 0 or more (or left empty).' });
        return;
      }
      const jobs = Array.isArray(req.body?.jobs) ? req.body.jobs : [];
      const parts: Array<{ id: number; material: number | null; price: number | null }> = [];
      for (const j of jobs) {
        const id = Number(j?.id);
        const material = money(j?.material_cost_per_piece);
        const price = money(j?.selling_price_per_piece);
        if (!Number.isInteger(id) || material === 'bad' || price === 'bad') {
          res.status(400).json({ error: 'Each part needs a valid material cost and selling price (0 or more, or empty).' });
          return;
        }
        parts.push({ id, material, price });
      }

      const db = getDb();
      const history = await loadRateHistory();
      const changes: Array<Record<string, unknown>> = [];
      try {
        await db.exec('BEGIN');
        for (const [type, value] of [['CNC', cnc], ['VMC', vmc]] as const) {
          if (value === null) continue; // empty = keep what is in force
          const inForce = rateForMonth(history.hour_rates.filter((h) => h.machine_type === type), month);
          if (inForce && Number(inForce.hour_rate) === value) continue;
          await db
            .prepare(
              `INSERT INTO machine_hour_rates (machine_type, effective_month, hour_rate, set_by) VALUES (?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE hour_rate = VALUES(hour_rate), set_by = VALUES(set_by)`
            )
            .run(type, month, value, req.user!.id);
          changes.push({ machine_type: type, from: inForce ? Number(inForce.hour_rate) : null, to: value });
        }
        for (const p of parts) {
          const inForce = rateForMonth(history.part_rates.filter((r) => r.job_id === p.id), month);
          const oldMaterial = inForce?.material_cost_per_piece ?? null;
          const oldPrice = inForce?.selling_price_per_piece ?? null;
          // An empty field keeps the value in force; every stored row is a complete pair.
          const material = p.material ?? (oldMaterial === null ? null : Number(oldMaterial));
          const price = p.price ?? (oldPrice === null ? null : Number(oldPrice));
          if (material === (oldMaterial === null ? null : Number(oldMaterial)) && price === (oldPrice === null ? null : Number(oldPrice))) continue;
          await db
            .prepare(
              `INSERT INTO part_rates (job_id, effective_month, material_cost_per_piece, selling_price_per_piece, set_by)
               VALUES (?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE material_cost_per_piece = VALUES(material_cost_per_piece),
                 selling_price_per_piece = VALUES(selling_price_per_piece), set_by = VALUES(set_by)`
            )
            .run(p.id, month, material, price, req.user!.id);
          changes.push({ job_id: p.id, material: { from: oldMaterial, to: material }, price: { from: oldPrice, to: price } });
        }
        if (changes.length > 0) {
          await db
            .prepare(
              `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
               VALUES ('cost_rates', 0, 'COST_RATES_UPDATED', ?, NULL, ?, ?)`
            )
            .run(
              req.user!.id,
              JSON.stringify({ effective_month: month, changes }),
              month < currentMonth
                ? `Owner corrected cost rates for a past month (from ${month}).`
                : `Owner set cost rates from ${month}.`
            );
        }
        await db.exec('COMMIT');
        res.json({
          message:
            changes.length === 0
              ? `No changes: these rates are already in force for ${month}.`
              : `Saved ${changes.length} rate change${changes.length === 1 ? '' : 's'} from ${month}. Earlier months keep their own rates.`,
        });
      } catch (err) {
        await db.exec('ROLLBACK');
        throw err;
      }
    }
  );

  router.put(
    '/owner/settings',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const productive_hours_per_shift = Number(req.body?.productive_hours_per_shift);
      const shift_duration_hours = Number(req.body?.shift_duration_hours);
      const retention_months = Number(req.body?.retention_months);

      if (!Number.isFinite(productive_hours_per_shift) || productive_hours_per_shift <= 0 || productive_hours_per_shift > 24) {
        res.status(400).json({ error: 'Productive hours per shift must be between 0.5 and 24.' });
        return;
      }
      if (!Number.isFinite(shift_duration_hours) || shift_duration_hours < productive_hours_per_shift || shift_duration_hours > 24) {
        res.status(400).json({ error: 'Shift duration must be at least productive hours and at most 24.' });
        return;
      }
      if (!Number.isInteger(retention_months) || retention_months < 1 || retention_months > 120) {
        res.status(400).json({ error: 'Retention period must be between 1 and 120 months.' });
        return;
      }

      const db = getDb();
      const before = await getSystemSettings();
      await db.exec('BEGIN');
      try {
        await db.prepare(
          `UPDATE system_settings
           SET productive_hours_per_shift = ?, shift_duration_hours = ?, retention_months = ?, updated_at = NOW()
           WHERE id = 1`
        ).run(productive_hours_per_shift, shift_duration_hours, retention_months);

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('system_settings', 1, 'SETTINGS_UPDATED', ?, ?, ?, 'Owner updated shift & retention settings.')`
        ).run(
          req.user!.id,
          JSON.stringify(before),
          JSON.stringify({ productive_hours_per_shift, shift_duration_hours, retention_months })
        );
        await db.exec('COMMIT');
        res.json({ message: 'System settings saved.' });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to update system settings.' });
      }
    }
  );

  router.post(
    '/owner/machines',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const machine_code = typeof req.body?.machine_code === 'string' ? req.body.machine_code.trim().toUpperCase() : '';
      const machine_name = typeof req.body?.machine_name === 'string' ? req.body.machine_name.trim() : '';
      const machine_type = req.body?.machine_type === 'VMC' ? 'VMC' : req.body?.machine_type === 'CNC' ? 'CNC' : null;
      if (!machine_code || !machine_name || !machine_type) {
        res.status(400).json({ error: 'Machine code, name, and type (CNC/VMC) are required.' });
        return;
      }
      const db = getDb();
      try {
        const result = await db
          .prepare('INSERT INTO machines (machine_code, machine_name, machine_type, is_active, is_demo) VALUES (?, ?, ?, 1, 0)')
          .run(machine_code, machine_name, machine_type);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('machine', ?, 'MACHINE_CREATED', ?, NULL, ?, 'Added machine to configurable list.')`
        ).run(Number(result.lastInsertRowid), req.user!.id, JSON.stringify({ machine_code, machine_name, machine_type }));
        res.status(201).json({ message: 'Machine added.' });
      } catch {
        res.status(409).json({ error: 'Machine code already exists.' });
      }
    }
  );

  router.patch(
    '/owner/machines/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const is_active = req.body?.is_active ? 1 : 0;
      const db = getDb();
      await db.prepare('UPDATE machines SET is_active = ? WHERE id = ?').run(is_active, id);
      res.json({ message: 'Machine status updated.' });
    }
  );

  router.post(
    '/owner/jobs',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const job_code = typeof req.body?.job_code === 'string' ? req.body.job_code.trim().toUpperCase() : '';
      const part_name = typeof req.body?.part_name === 'string' ? req.body.part_name.trim() : '';
      const vehicle_segment = req.body?.vehicle_segment;
      if (!job_code || !part_name || !['Two-Wheeler', 'Three-Wheeler', 'Shared'].includes(vehicle_segment)) {
        res.status(400).json({ error: 'Job code, part name, and vehicle segment are required.' });
        return;
      }
      const db = getDb();
      try {
        const result = await db
          .prepare('INSERT INTO jobs (job_code, part_name, vehicle_segment, is_active, is_demo) VALUES (?, ?, ?, 1, 0)')
          .run(job_code, part_name, vehicle_segment);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('job', ?, 'JOB_CREATED', ?, NULL, ?, 'Added job/part to configurable list.')`
        ).run(Number(result.lastInsertRowid), req.user!.id, JSON.stringify({ job_code, part_name, vehicle_segment }));
        res.status(201).json({ message: 'Job added.' });
      } catch {
        res.status(409).json({ error: 'Job code already exists.' });
      }
    }
  );

  router.patch(
    '/owner/jobs/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const is_active = req.body?.is_active ? 1 : 0;
      const db = getDb();
      await db.prepare('UPDATE jobs SET is_active = ? WHERE id = ?').run(is_active, id);
      res.json({ message: 'Job status updated.' });
    }
  );

  router.post(
    '/owner/operations',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const operation_code = typeof req.body?.operation_code === 'string' ? req.body.operation_code.trim().toUpperCase() : '';
      const operation_name = typeof req.body?.operation_name === 'string' ? req.body.operation_name.trim() : '';
      const machine_type =
        req.body?.machine_type === 'VMC' ? 'VMC' : req.body?.machine_type === 'ANY' ? 'ANY' : 'CNC';
      const default_cycle_seconds = Number(req.body?.default_cycle_seconds ?? 60);
      if (!operation_code || !operation_name || !Number.isInteger(default_cycle_seconds) || default_cycle_seconds <= 0) {
        res.status(400).json({ error: 'Operation code, name, and positive default cycle seconds are required.' });
        return;
      }
      const db = getDb();
      try {
        const result = await db
          .prepare('INSERT INTO operations (operation_code, operation_name, machine_type, default_cycle_seconds, sort_order, is_active) VALUES (?, ?, ?, ?, 50, 1)')
          .run(operation_code, operation_name, machine_type, default_cycle_seconds);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('operation', ?, 'OPERATION_CREATED', ?, NULL, ?, 'Added operation to configurable list.')`
        ).run(Number(result.lastInsertRowid), req.user!.id, JSON.stringify({ operation_code, operation_name, machine_type, default_cycle_seconds }));
        res.status(201).json({ message: 'Operation added.' });
      } catch {
        res.status(409).json({ error: 'Operation code already exists.' });
      }
    }
  );

  router.patch(
    '/owner/operations/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const is_active = req.body?.is_active ? 1 : 0;
      const db = getDb();
      await db.prepare('UPDATE operations SET is_active = ? WHERE id = ?').run(is_active, id);
      res.json({ message: 'Operation status updated.' });
    }
  );

  router.post(
    '/owner/job-operations',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const job_id = Number(req.body?.job_id);
      const operation_id = Number(req.body?.operation_id);
      const cycle_time_seconds = Number(req.body?.cycle_time_seconds);
      if (
        !Number.isInteger(job_id) ||
        !Number.isInteger(operation_id) ||
        !Number.isInteger(cycle_time_seconds) ||
        cycle_time_seconds <= 0
      ) {
        res.status(400).json({ error: 'Job, operation, and a positive whole-number cycle time (seconds) are required.' });
        return;
      }

      const db = getDb();
      const existing = await db
        .prepare('SELECT id, cycle_time_seconds, is_active FROM job_operation_standards WHERE job_id = ? AND operation_id = ?')
        .get(job_id, operation_id) as { id: number; cycle_time_seconds: number; is_active: number } | undefined;

      try {
        await db.exec('BEGIN');
        await db.prepare(
          `INSERT INTO job_operation_standards (job_id, operation_id, cycle_time_seconds, is_active, updated_at)
           VALUES (?, ?, ?, 1, NOW())
           ON DUPLICATE KEY UPDATE
             cycle_time_seconds = VALUES(cycle_time_seconds),
             is_active = 1,
             updated_at = NOW()`
        ).run(job_id, operation_id, cycle_time_seconds);

        const saved = await db
          .prepare('SELECT id FROM job_operation_standards WHERE job_id = ? AND operation_id = ?')
          .get(job_id, operation_id) as { id: number };

        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('job_operation_standard', ?, 'JOB_OPERATION_STANDARD_SAVED', ?, ?, ?, 'Configured standard cycle time for Job + Operation.')`
        ).run(
          saved.id,
          req.user!.id,
          existing ? JSON.stringify(existing) : null,
          JSON.stringify({ job_id, operation_id, cycle_time_seconds })
        );
        await db.exec('COMMIT');
        res.status(201).json({ message: 'Standard cycle time saved for Job + Operation.' });
      } catch {
        await db.exec('ROLLBACK');
        res.status(400).json({ error: 'Invalid job or operation selected.' });
      }
    }
  );

  router.patch(
    '/owner/job-operations/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid standard ID.' });
        return;
      }
      const db = getDb();
      const existing = await db.prepare('SELECT * FROM job_operation_standards WHERE id = ?').get(id) as
        | { id: number; cycle_time_seconds: number; is_active: number }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Job + Operation cycle time standard not found.' });
        return;
      }

      const is_active = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
      const cycle_time_seconds =
        req.body?.cycle_time_seconds !== undefined ? Number(req.body.cycle_time_seconds) : existing.cycle_time_seconds;

      if (!Number.isInteger(cycle_time_seconds) || cycle_time_seconds <= 0) {
        res.status(400).json({ error: 'Cycle time must be a positive whole number in seconds.' });
        return;
      }

      await db.prepare(
        `UPDATE job_operation_standards
         SET cycle_time_seconds = ?, is_active = ?, updated_at = NOW()
         WHERE id = ?`
      ).run(cycle_time_seconds, is_active, id);

      await db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
         VALUES ('job_operation_standard', ?, 'JOB_OPERATION_STANDARD_UPDATED', ?, ?, ?, 'Updated Job + Operation cycle time standard.')`
      ).run(id, req.user!.id, JSON.stringify(existing), JSON.stringify({ cycle_time_seconds, is_active }));

      res.json({ message: 'Standard cycle time updated.' });
    }
  );

  router.post(
    '/owner/reasons',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const reason_code = typeof req.body?.reason_code === 'string' ? req.body.reason_code.trim().toUpperCase() : '';
      const reason_name = typeof req.body?.reason_name === 'string' ? req.body.reason_name.trim() : '';
      const requires_note = req.body?.requires_note ? 1 : 0;
      if (!reason_code || !reason_name) {
        res.status(400).json({ error: 'Reason code and name are required.' });
        return;
      }
      const db = getDb();
      try {
        const result = await db
          .prepare('INSERT INTO downtime_reasons (reason_code, reason_name, requires_note, is_active) VALUES (?, ?, ?, 1)')
          .run(reason_code, reason_name, requires_note);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('downtime_reason', ?, 'REASON_CREATED', ?, NULL, ?, 'Added downtime reason.')`
        ).run(Number(result.lastInsertRowid), req.user!.id, JSON.stringify({ reason_code, reason_name, requires_note }));
        res.status(201).json({ message: 'Downtime reason added.' });
      } catch {
        res.status(409).json({ error: 'Reason code already exists.' });
      }
    }
  );

  router.patch(
    '/owner/reasons/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const is_active = req.body?.is_active ? 1 : 0;
      const db = getDb();
      await db.prepare('UPDATE downtime_reasons SET is_active = ? WHERE id = ?').run(is_active, id);
      res.json({ message: 'Downtime reason updated.' });
    }
  );

  router.post(
    '/owner/users',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
      const employee_code = typeof req.body?.employee_code === 'string' ? req.body.employee_code.trim().toUpperCase() : '';
      const full_name = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
      const role_key = req.body?.role_key as RoleName;
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!username || !employee_code || !full_name || !password) {
        res.status(400).json({ error: 'Username, employee code, full name and a starting password are required.' });
        return;
      }
      const policyError = validateNewPassword(password);
      if (policyError) {
        res.status(400).json({ error: policyError });
        return;
      }

      const db = getDb();
      const role = await db.prepare('SELECT id FROM roles WHERE role_key = ?').get(role_key) as { id: number } | undefined;
      if (!role) {
        res.status(400).json({ error: 'Invalid role.' });
        return;
      }

      try {
        const result = await db
          .prepare(
            `INSERT INTO users (username, employee_code, full_name, role_id, password_hash, is_active, is_demo,
                                must_change_password)
             VALUES (?, ?, ?, ?, ?, 1, 0, 1)`
          )
          .run(username, employee_code, full_name, role.id, hashPassword(password));
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('user', ?, 'USER_CREATED', ?, NULL, ?, 'Owner created user account.')`
        ).run(Number(result.lastInsertRowid), req.user!.id, JSON.stringify({ username, employee_code, full_name, role_key }));
        res.status(201).json({ message: 'User account created. They must change the starting password at first sign-in.' });
      } catch {
        res.status(409).json({ error: 'Username or employee code already exists.' });
      }
    }
  );

  router.patch(
    '/owner/users/:id',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (id === req.user!.id && req.body?.is_active === false) {
        res.status(400).json({ error: 'You cannot deactivate your own active owner account.' });
        return;
      }
      const db = getDb();
      const is_active = req.body?.is_active ? 1 : 0;
      await db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(is_active, id);
      await db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
         VALUES ('user', ?, 'USER_STATUS_UPDATED', ?, NULL, ?, 'Owner toggled user active status.')`
      ).run(id, req.user!.id, JSON.stringify({ is_active }));
      res.json({ message: 'User account updated.' });
    }
  );

  router.post(
    '/owner/users/:id/reset-password',
    requireAuth,
    requireRoles('owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const policyError = validateNewPassword(password);
      if (policyError) {
        res.status(400).json({ error: policyError });
        return;
      }
      if (id === req.user!.id) {
        res.status(400).json({ error: 'Use "Change Password" at the top of the screen for your own account.' });
        return;
      }
      const db = getDb();
      const result = await db
        .prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?')
        .run(hashPassword(password), id);
      if (!result.changes) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      await db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
         VALUES ('user', ?, 'PASSWORD_RESET', ?, NULL, NULL, 'Owner set a new starting password.')`
      ).run(id, req.user!.id);
      await db
        .prepare(
          `UPDATE password_reset_requests
           SET status = 'APPROVED', open_user_id = NULL, handled_by = ?, handled_at = NOW(),
               handler_note = 'Reset directly by the owner from User Accounts.'
           WHERE open_user_id = ?`
        )
        .run(req.user!.id, id);
      res.json({ message: 'Starting password set. The user must change it at their next sign-in.' });
    }
  );

  // ---------------------------------------------------------------------------
  // Forgot-password requests
  //   operator                          -> approved by a supervisor
  //   supervisor / manager / plant head -> approved by the owner
  // The owner sees every approval and rejection in the audit trail.
  // ---------------------------------------------------------------------------

  /** Who may approve a reset for a user with this role. */
  function resetApproverRole(targetRole: RoleName): RoleName | null {
    if (targetRole === 'operator') return 'supervisor';
    if (targetRole === 'owner') return null;
    return 'owner';
  }

  router.post('/auth/forgot-password', async (req, res: Response) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    // Same answer whether or not the username exists, so the form cannot be
    // used to find out which usernames are real.
    const generic = {
      message:
        'If that username exists, your request has been sent. Operators: ask your supervisor. Supervisors and other staff: the Plant Owner will set a new starting password.',
    };
    if (!username) {
      res.status(400).json({ error: 'Please enter your username.' });
      return;
    }
    const db = getDb();
    const target = (await db
      .prepare(
        `SELECT u.id, r.role_key AS role, u.is_active
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.username) = ?`
      )
      .get(username)) as { id: number; role: RoleName; is_active: number } | undefined;
    if (!target || !target.is_active || !resetApproverRole(target.role)) {
      res.json(generic);
      return;
    }
    try {
      const result = await db
        .prepare(`INSERT INTO password_reset_requests (user_id, status, open_user_id) VALUES (?, 'PENDING', ?)`)
        .run(target.id, target.id);
      await db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
         VALUES ('password_reset', ?, 'PASSWORD_RESET_REQUESTED', ?, NULL, NULL, 'User asked for a password reset from the sign-in page.')`
      ).run(Number(result.lastInsertRowid), target.id);
    } catch (err) {
      // A request is already waiting for this user; nothing more to do.
      if (!isDuplicateKeyError(err)) throw err;
    }
    res.json(generic);
  });

  router.get(
    '/password-resets',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const isOwner = req.user!.role === 'owner';
      const rows = await db
        .prepare(
          `SELECT pr.id, pr.status, pr.requested_at, pr.handled_at, pr.handler_note,
                  u.id AS user_id, u.full_name, u.username, u.employee_code, r.role_key AS role,
                  r.display_name AS role_display,
                  h.full_name AS handled_by_name, h.username AS handled_by_username,
                  hr.display_name AS handled_by_role
           FROM password_reset_requests pr
           JOIN users u ON u.id = pr.user_id
           JOIN roles r ON r.id = u.role_id
           LEFT JOIN users h ON h.id = pr.handled_by
           LEFT JOIN roles hr ON hr.id = h.role_id
           ${isOwner ? '' : "WHERE r.role_key = 'operator'"}
           ORDER BY (pr.status = 'PENDING') DESC, pr.requested_at DESC
           LIMIT 300`
        )
        .all<Record<string, unknown> & { role: RoleName; status: string }>();
      const approver = req.user!.role;
      res.json({
        // Requests this user is responsible for.
        pending: rows.filter((r) => r.status === 'PENDING' && resetApproverRole(r.role) === approver),
        // Operator requests are the supervisors' job; the owner watches them here.
        pending_for_supervisors: isOwner
          ? rows.filter((r) => r.status === 'PENDING' && resetApproverRole(r.role) === 'supervisor')
          : [],
        history: rows.filter((r) => r.status !== 'PENDING'),
      });
    }
  );

  async function loadOpenRequest(id: number) {
    return (await getDb()
      .prepare(
        `SELECT pr.id, pr.user_id, pr.status, u.full_name, r.role_key AS role
         FROM password_reset_requests pr
         JOIN users u ON u.id = pr.user_id
         JOIN roles r ON r.id = u.role_id
         WHERE pr.id = ?`
      )
      .get(id)) as { id: number; user_id: number; status: string; full_name: string; role: RoleName } | undefined;
  }

  router.post(
    '/password-resets/:id/approve',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const request = await loadOpenRequest(id);
      if (!request || request.status !== 'PENDING') {
        res.status(404).json({ error: 'This request was not found or has already been handled.' });
        return;
      }
      if (resetApproverRole(request.role) !== req.user!.role) {
        res.status(403).json({ error: 'Only a supervisor can reset an operator; only the owner can reset other staff.' });
        return;
      }
      const policyError = validateNewPassword(password);
      if (policyError) {
        res.status(400).json({ error: policyError });
        return;
      }
      const db = getDb();
      await db.exec('BEGIN');
      try {
        await db
          .prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?')
          .run(hashPassword(password), request.user_id);
        await db
          .prepare(
            `UPDATE password_reset_requests
             SET status = 'APPROVED', open_user_id = NULL, handled_by = ?, handled_at = NOW()
             WHERE id = ?`
          )
          .run(req.user!.id, id);
        await db.prepare(
          `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
           VALUES ('password_reset', ?, 'PASSWORD_RESET_APPROVED', ?, NULL, ?, 'New starting password set; user must change it at next sign-in.')`
        ).run(id, req.user!.id, JSON.stringify({ user_id: request.user_id, full_name: request.full_name }));
        await db.exec('COMMIT');
      } catch (err) {
        await db.exec('ROLLBACK');
        throw err;
      }
      res.json({
        message: `New starting password set for ${request.full_name}. Give it to them in person; they must change it at their next sign-in.`,
      });
    }
  );

  router.post(
    '/password-resets/:id/reject',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 255) : '';
      if (!note) {
        res.status(400).json({ error: 'Please write a short reason for rejecting the request.' });
        return;
      }
      const request = await loadOpenRequest(id);
      if (!request || request.status !== 'PENDING') {
        res.status(404).json({ error: 'This request was not found or has already been handled.' });
        return;
      }
      if (resetApproverRole(request.role) !== req.user!.role) {
        res.status(403).json({ error: 'Only a supervisor can handle an operator request; only the owner can handle other staff.' });
        return;
      }
      const db = getDb();
      await db
        .prepare(
          `UPDATE password_reset_requests
           SET status = 'REJECTED', open_user_id = NULL, handled_by = ?, handled_at = NOW(), handler_note = ?
           WHERE id = ?`
        )
        .run(req.user!.id, note, id);
      await db.prepare(
        `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
         VALUES ('password_reset', ?, 'PASSWORD_RESET_REJECTED', ?, NULL, ?, ?)`
      ).run(id, req.user!.id, JSON.stringify({ user_id: request.user_id, full_name: request.full_name }), note);
      res.json({ message: `Request from ${request.full_name} rejected.` });
    }
  );

  // ---------------------------------------------------------------------
  // Entries to Check: saved records with unusual numbers (review flags).
  // Supervisors and the owner check them; nobody's numbers are changed here.
  // ---------------------------------------------------------------------
  router.get(
    '/review-queue',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (_req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const baseSql = `
        SELECT pr.*,
               m.machine_code, m.machine_name, m.machine_type,
               j.job_code, j.part_name, j.vehicle_segment,
               op.operation_code, op.operation_name,
               u.username AS operator_username, u.employee_code AS operator_code, u.full_name AS operator_name,
               rv.full_name AS flags_reviewed_by_name
        FROM production_records pr
        JOIN machines m ON m.id = pr.machine_id
        JOIN jobs j ON j.id = pr.job_id
        JOIN operations op ON op.id = pr.operation_id
        JOIN users u ON u.id = pr.operator_id
        LEFT JOIN users rv ON rv.id = pr.flags_reviewed_by
        WHERE pr.review_flags IS NOT NULL AND pr.review_flags <> ''`;
      const pending = (await db
        .prepare(`${baseSql} AND pr.flags_reviewed_at IS NULL ORDER BY pr.production_date DESC, pr.id DESC`)
        .all()) as unknown as RawRecordRow[];
      const checked = (await db
        .prepare(`${baseSql} AND pr.flags_reviewed_at IS NOT NULL ORDER BY pr.flags_reviewed_at DESC LIMIT 50`)
        .all()) as unknown as RawRecordRow[];
      res.json({ pending: await enrichRecords(pending), checked: await enrichRecords(checked) });
    }
  );

  router.post(
    '/records/:id/check-flags',
    requireAuth,
    requireRoles('supervisor', 'owner'),
    async (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }
      if (note.length < 3) {
        res.status(400).json({ error: 'Write what you found (for example "Spoke to operator, count is correct").' });
        return;
      }
      const db = getDb();
      const record = (await db
        .prepare('SELECT id, review_flags, flags_reviewed_at FROM production_records WHERE id = ?')
        .get(recordId)) as { id: number; review_flags: string | null; flags_reviewed_at: string | null } | undefined;
      if (!record) {
        res.status(404).json({ error: 'Production record not found.' });
        return;
      }
      if (!record.review_flags) {
        res.status(400).json({ error: 'This record has nothing to check.' });
        return;
      }
      if (record.flags_reviewed_at) {
        res.status(409).json({ error: 'This record was already checked.' });
        return;
      }
      try {
        await db.exec('BEGIN');
        await db
          .prepare(
            `UPDATE production_records
             SET flags_reviewed_by = ?, flags_reviewed_at = NOW(), flags_review_note = ?
             WHERE id = ?`
          )
          .run(req.user!.id, note.slice(0, 255), recordId);
        await db
          .prepare(
            `INSERT INTO audit_logs (entity_type, entity_id, action, actor_user_id, before_json, after_json, reason)
             VALUES ('production_record', ?, 'FLAGS_CHECKED', ?, ?, NULL, ?)`
          )
          .run(recordId, req.user!.id, JSON.stringify({ review_flags: record.review_flags }), note.slice(0, 255));
        await db.exec('COMMIT');
        res.json({ message: 'Marked as checked. If a number was wrong, approve a correction for the operator.' });
      } catch {
        await db.exec('ROLLBACK');
        res.status(500).json({ error: 'Unable to save the check.' });
      }
    }
  );

  return router;
}
