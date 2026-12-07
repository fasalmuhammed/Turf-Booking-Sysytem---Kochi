import cors from 'cors';
import { config } from '../config/index.js';

/**
 * The Expo app on a phone sends no Origin header and authenticates with a
 * Bearer token (no cookies), so CORS only matters for browsers: the Expo web
 * preview and the WhatsApp simulator. In development every origin is allowed;
 * in production only CORS_ORIGINS.
 */
export function corsOrigin(origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) {
  if (!origin || !config.isProduction) return cb(null, true);
  cb(null, config.corsOrigins.includes(origin));
}

export const corsMiddleware = () =>
  cors({ origin: corsOrigin, credentials: false, allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'], maxAge: 600 });
