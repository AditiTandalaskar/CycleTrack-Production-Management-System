/**
 * MySQL access layer.
 *
 * The schema is created by sql/001_init_schema.sql and the plant setup by
 * sql/003_seed_plant_setup.py, so this file only connects and runs queries.
 *
 * Usage mirrors a prepared-statement style:
 *   const row = await db.prepare('SELECT ... WHERE id = ?').get(id);
 *   const rows = await db.prepare('SELECT ...').all();
 *   const res = await db.prepare('INSERT ...').run(a, b); res.lastInsertRowid
 *
 * Transactions: `await db.exec('BEGIN')` pins one pooled connection to the
 * current API request until `COMMIT` or `ROLLBACK`, so every query in
 * between runs on that same connection.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import mysql, { type Pool, type PoolConnection, type ResultSetHeader } from 'mysql2/promise';
import type { Request, Response, NextFunction } from 'express';

interface RequestStore {
  conn: PoolConnection | null;
}

const requestStore = new AsyncLocalStorage<RequestStore>();

let pool: Pool | null = null;

function placeholderValue(value: string | undefined): boolean {
  return !value || value.trim() === '' || value.startsWith('CHANGE_ME');
}

export function getPool(): Pool {
  if (pool) {
    return pool;
  }
  const password = process.env.DB_PASSWORD;
  if (placeholderValue(password)) {
    throw new Error(
      'DB_PASSWORD is not set in .env. Copy .env.example to .env and fill in the prod_app password.'
    );
  }
  const host = process.env.DB_HOST || '127.0.0.1';
  // MySQL 8 signs users in with caching_sha2_password. After MySQL restarts (for
  // example when the computer is switched on), its first sign-in needs the server's
  // public key. mysql2 refuses to fetch it unless told it is safe. That is safe only
  // when the database is on this same computer, so it is allowed for local hosts only.
  const databaseIsOnThisComputer = ['localhost', '127.0.0.1', '::1'].includes(host);
  pool = mysql.createPool({
    host,
    allowPublicKeyRetrieval: databaseIsOnThisComputer,
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || 'production_mgmt',
    user: process.env.DB_USER || 'prod_app',
    password,
    connectionLimit: 10,
    // Return DATE/DATETIME as plain strings ('2026-11-30', '2026-11-30 10:15:00'),
    // DECIMAL as numbers and JSON columns as text, so the API code can treat
    // values exactly like the rest of the app expects.
    dateStrings: true,
    decimalNumbers: true,
    jsonStrings: true,
    timezone: 'Z',
  });
  // Store and compare timestamps in UTC (NOW(), CURRENT_TIMESTAMP), the same
  // way the original SQLite version did; the screens convert to local time.
  pool.pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
}

/** Express middleware: gives each API request its own transaction slot. */
export function dbRequestContext(req: Request, res: Response, next: NextFunction): void {
  const store: RequestStore = { conn: null };
  // Safety net: never leak a pinned connection if a handler forgot to finish.
  res.on('close', () => {
    if (store.conn) {
      const conn = store.conn;
      store.conn = null;
      conn.query('ROLLBACK').catch(() => undefined).finally(() => conn.release());
    }
  });
  requestStore.run(store, () => next());
}

type Param = string | number | boolean | null | undefined;

async function runQuery(sql: string, params: Param[]): Promise<unknown> {
  const store = requestStore.getStore();
  const target = store?.conn ?? getPool();
  const cleanParams = params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));
  const [result] = await target.query(sql, cleanParams);
  return result;
}

export interface RunResult {
  lastInsertRowid: number;
  changes: number;
}

export interface Statement {
  get<T = any>(...params: Param[]): Promise<T | undefined>;
  all<T = any>(...params: Param[]): Promise<T[]>;
  run(...params: Param[]): Promise<RunResult>;
}

export interface Db {
  prepare(sql: string): Statement;
  exec(sql: 'BEGIN' | 'COMMIT' | 'ROLLBACK' | string): Promise<void>;
}

const db: Db = {
  prepare(sql: string): Statement {
    return {
      async get<T>(...params: Param[]) {
        const rows = (await runQuery(sql, params)) as T[];
        return rows[0];
      },
      async all<T>(...params: Param[]) {
        return (await runQuery(sql, params)) as T[];
      },
      async run(...params: Param[]) {
        const header = (await runQuery(sql, params)) as ResultSetHeader;
        return { lastInsertRowid: header.insertId, changes: header.affectedRows };
      },
    };
  },

  async exec(sql: string) {
    const command = sql.trim().toUpperCase();
    const store = requestStore.getStore();
    if (command === 'BEGIN') {
      if (!store) {
        throw new Error('Transactions are only available inside an API request.');
      }
      if (store.conn) {
        throw new Error('A transaction is already open for this request.');
      }
      const conn = await getPool().getConnection();
      await conn.beginTransaction();
      store.conn = conn;
      return;
    }
    if (command === 'COMMIT' || command === 'ROLLBACK') {
      const conn = store?.conn;
      if (!conn || !store) {
        return;
      }
      store.conn = null;
      try {
        if (command === 'COMMIT') {
          await conn.commit();
        } else {
          await conn.rollback();
        }
      } finally {
        conn.release();
      }
      return;
    }
    await runQuery(sql, []);
  },
};

export function getDb(): Db {
  return db;
}

/** Fails fast with a clear message if MySQL is unreachable or not set up. */
export async function checkDatabase(): Promise<void> {
  const [rows] = await getPool().query('SELECT COUNT(*) AS cnt FROM roles');
  const count = (rows as Array<{ cnt: number }>)[0]?.cnt ?? 0;
  if (count === 0) {
    throw new Error(
      'The database has no roles yet. Run sql/001_init_schema.sql and then python sql/003_seed_plant_setup.py first.'
    );
  }
}
