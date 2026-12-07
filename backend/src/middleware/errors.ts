import type { NextFunction, Request, Response } from 'express';
import { BookingError } from '../services/booking/bookings.js';
import { InputError } from '../utils/validate.js';

/** Centralised error handler: maps service and validation errors to JSON responses. */
export function apiErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err instanceof InputError) {
    res.status(400).json({ error: err.message, code: 'invalid_input' });
    return;
  }
  if (err instanceof BookingError) {
    const status = { not_found: 404, unavailable: 409, not_allowed: 409, invalid: 400 }[err.code];
    res.status(status).json({ error: err.message, code: err.code });
    return;
  }
  const type = (err as { type?: string }).type;
  if (type === 'entity.too.large') {
    res.status(413).json({ error: 'That upload is too large.', code: 'too_large' });
    return;
  }
  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid request.', code: 'invalid_json' });
    return;
  }
  console.error(`[api] ${req.method} ${req.originalUrl} failed`, err);
  res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
}

export function apiNotFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'Not found', code: 'not_found' });
}
