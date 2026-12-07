/** Writes a consistent snapshot of the database now:  npm run backup [-- target.db] */
import path from 'node:path';
import { config } from '../src/config/index.js';
import { backupTo, closeDatabase, openDatabase } from '../src/database/index.js';
import { backupDir } from '../src/services/backup.js';

openDatabase(config.databasePath);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const target = process.argv[2] ?? path.join(backupDir(), `manual-${stamp}.db`);
backupTo(target);
console.log(`💾 Backup written to ${target}`);
closeDatabase();
