import type { NextFunction, Request, Response } from 'express';
import { ownerFromToken, type OwnerUser } from '../services/auth.service.js';
import { runWithTenant } from '../tenant.js';

declare module 'express-serve-static-core' {
  interface Request {
    owner?: OwnerUser;
    rawBody?: Buffer;
  }
}

export function bearerToken(req: Request): string | undefined {
  const auth = req.header('authorization');
  return auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
}

/**
 * Authenticates the owner from the `Authorization: Bearer <JWT>` header and runs
 * the rest of the request inside their tenant, so every query is automatically
 * scoped to their business.
 */
export function requireOwner(req: Request, res: Response, next: NextFunction) {
  const owner = ownerFromToken(bearerToken(req));
  if (!owner) {
    res.status(401).json({ error: 'Please sign in.', code: 'unauthorized' });
    return;
  }
  req.owner = owner;
  runWithTenant(owner.tenantId, () => next());
}
