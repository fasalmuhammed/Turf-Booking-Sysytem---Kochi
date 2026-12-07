import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Tenant context. Every tenant-scoped query reads the current tenant from
 * here, so data from one turf business can never leak into another. Code that
 * touches tenant data outside a tenant context fails loudly instead of
 * silently querying across tenants.
 */
const storage = new AsyncLocalStorage<{ tenantId: number }>();

export function runWithTenant<T>(tenantId: number, fn: () => T): T {
  if (!Number.isInteger(tenantId) || tenantId <= 0) throw new Error(`Invalid tenant id: ${tenantId}`);
  return storage.run({ tenantId }, fn);
}

/** Current tenant id. Throws when called outside runWithTenant(). */
export function tid(): number {
  const ctx = storage.getStore();
  if (!ctx) throw new Error('No tenant context: wrap the call in runWithTenant()');
  return ctx.tenantId;
}

export const hasTenant = () => storage.getStore() !== undefined;
