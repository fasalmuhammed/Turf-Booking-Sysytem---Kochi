import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/index.js';

/** One line per request: method, path (no query string, which may carry tokens), status, duration. */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  if (config.isTest) return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/health' || req.path === '/healthz') return;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = `${new Date().toISOString()} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms`;
    (res.statusCode >= 500 ? console.error : console.log)(line);
  });
  next();
}
