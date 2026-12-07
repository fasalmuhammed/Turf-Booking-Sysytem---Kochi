/**
 * Creates an owner account, or resets the password of an existing one.
 *   npm run create-owner -- <username> <password> [business-slug]
 */
import { createOwner, setPassword } from '../src/services/auth.service.js';
import { config } from '../src/config/index.js';
import { closeDatabase, get, openDatabase } from '../src/database/index.js';
import { listTenants } from '../src/services/tenants.js';

const [username, password, slug] = process.argv.slice(2);
if (!username || !password) {
  console.error('Usage: npm run create-owner -- <username> <password> [business-slug]');
  process.exit(1);
}
openDatabase(config.databasePath);
try {
  const existing = get<{ id: number }>('SELECT id FROM owners WHERE username = ?', username.trim().toLowerCase());
  if (existing) {
    setPassword(existing.id, password);
    console.log(`✅ Password reset for "${username}" (signed out of all devices).`);
  } else {
    const tenants = listTenants();
    const tenant = slug ? tenants.find((t) => t.slug === slug) : tenants.length === 1 ? tenants[0] : undefined;
    if (!tenant) throw new Error(slug ? `No business with slug "${slug}".` : `Several businesses exist; pass one of: ${tenants.map((t) => t.slug).join(', ')}`);
    createOwner(tenant.id, username, password);
    console.log(`✅ Created owner "${username}" for ${tenant.name}.`);
  }
} catch (err) {
  console.error(`❌ ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
