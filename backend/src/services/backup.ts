import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';
import { backupTo, databaseFile, get, run } from '../database/index.js';
import { today } from '../utils/time.js';

export const backupDir = () => path.join(path.dirname(path.resolve(databaseFile())), 'backups');

/** Takes one consistent snapshot per day and keeps the last BACKUP_KEEP_DAYS. Returns the file written, if any. */
export function dailyBackup(nowMs = Date.now()): string | null {
  if (databaseFile() === ':memory:' || config.backupKeepDays <= 0) return null;
  const day = today(nowMs);
  if (get<{ value: string }>("SELECT value FROM app_kv WHERE key = 'last_backup'")?.value === day) return null;
  const target = path.join(backupDir(), `daily-${day}.db`);
  backupTo(target);
  run("INSERT INTO app_kv (key, value) VALUES ('last_backup', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", day);
  for (const f of fs.readdirSync(backupDir())) {
    const m = /^daily-(\d{4}-\d{2}-\d{2})\.db$/.exec(f);
    if (m && m[1]! < new Date(nowMs - config.backupKeepDays * 86_400_000).toISOString().slice(0, 10)) fs.rmSync(path.join(backupDir(), f));
  }
  return target;
}
