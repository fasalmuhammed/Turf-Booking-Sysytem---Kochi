import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrations } from './migrations.js';

let db: DatabaseSync | null = null;
let dbFile = '';
const stmtCache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
let txDepth = 0;

export function openDatabase(file: string): DatabaseSync {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  db = new DatabaseSync(file);
  dbFile = file;
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db, file);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function closeDatabase() {
  stmtCache.clear();
  db?.close();
  db = null;
}

export function getDb(): DatabaseSync {
  if (!db) throw new Error('Database not opened. Call openDatabase() first.');
  return db;
}

function stmt(sql: string) {
  let s = stmtCache.get(sql);
  if (!s) {
    s = getDb().prepare(sql);
    stmtCache.set(sql, s);
  }
  return s;
}

function bind(params: unknown[]): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SQLInputValue;
  });
}

export function all<T>(sql: string, ...params: unknown[]): T[] {
  return stmt(sql).all(...bind(params)) as unknown as T[];
}

export function get<T>(sql: string, ...params: unknown[]): T | undefined {
  return stmt(sql).get(...bind(params)) as unknown as T | undefined;
}

export function run(sql: string, ...params: unknown[]) {
  const r = stmt(sql).run(...bind(params));
  return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}

/**
 * Runs fn inside a write transaction (BEGIN IMMEDIATE takes the write lock
 * up-front so availability checks + inserts are atomic, even across
 * processes). Nested calls join the outer transaction.
 */
export function tx<T>(fn: () => T): T {
  const d = getDb();
  if (txDepth > 0) return fn();
  d.exec('BEGIN IMMEDIATE');
  txDepth++;
  try {
    const result = fn();
    d.exec('COMMIT');
    return result;
  } catch (err) {
    d.exec('ROLLBACK');
    throw err;
  } finally {
    txDepth--;
  }
}

/** Writes a consistent snapshot of the database to `target` (safe while the app is running). */
export function backupTo(target: string) {
  if (dbFile === ':memory:') return;
  fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  if (fs.existsSync(target)) fs.rmSync(target);
  getDb().exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
}

export const databaseFile = () => dbFile;

export function migrate(d: DatabaseSync, file: string) {
  const row = d.prepare('PRAGMA user_version').get() as { user_version: number };
  let version = row.user_version;
  if (version >= migrations.length) return;

  // Snapshot an existing database before changing its schema.
  if (version > 0 && file !== ':memory:') {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const target = path.join(path.dirname(path.resolve(file)), 'backups', `pre-migration-v${version}-${stamp}.db`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    d.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    console.log(`💾 Backed up database to ${target} before migrating (v${version} → v${migrations.length})`);
  }

  // Table rebuilds need foreign keys off; the pragma is ignored inside a transaction.
  d.exec('PRAGMA foreign_keys = OFF;');
  for (let i = version; i < migrations.length; i++) {
    d.exec('BEGIN');
    try {
      const m = migrations[i]!;
      if (typeof m === 'string') d.exec(m);
      else m(d);
      const broken = d.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`foreign key check failed: ${JSON.stringify(broken.slice(0, 3))}`);
      d.exec(`PRAGMA user_version = ${i + 1}`);
      d.exec('COMMIT');
      version = i + 1;
    } catch (err) {
      d.exec('ROLLBACK');
      throw new Error(`Migration ${i + 1} failed: ${(err as Error).message}`);
    }
  }
}
