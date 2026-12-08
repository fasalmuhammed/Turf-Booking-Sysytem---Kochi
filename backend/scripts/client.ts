/** Runs the backend for one client, on that client's own database:   npm run client -- playmakers */
import { databasePath, profile } from './client-env.js';
import fs from 'node:fs';

if (!fs.existsSync(databasePath)) {
  console.error(`${profile.business.name} is not set up yet. Run: npm run client:setup -- <client>`);
  process.exit(1);
}
await import('../src/server.js');
