import type { NextFunction, Request, Response } from 'express';

/**
 * Fixed-window in-memory rate limiter (single process). Behind several
 * instances use a shared store (e.g. Redis) instead.
 */
export function rateLimit(opts: { windowMs: number; max: number; key?: (req: Request) => string; message?: string }) {
  const hits = new Map<string, { n: number; reset: number }>();
  let lastSweep = Date.now();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (now - lastSweep > opts.windowMs) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      lastSweep = now;
    }
    const k = opts.key ? opts.key(req) : (req.ip ?? 'unknown');
    let h = hits.get(k);
    if (!h || h.reset <= now) {
      h = { n: 0, reset: now + opts.windowMs };
      hits.set(k, h);
    }
    h.n++;
    if (h.n > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      res.status(429).json({ error: opts.message ?? 'Too many requests. Please slow down.' });
      return;
    }
    next();
  };
}
