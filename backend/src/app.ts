import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from './config/index.js';
import { corsMiddleware } from './middleware/cors.js';
import { requestLogger } from './middleware/request-logger.js';
import { apiRouter } from './routes/index.js';
import { publicRouter } from './routes/public.routes.js';
import { whatsappWebhookRouter } from './routes/webhook.routes.js';
import { handleInbound } from './services/whatsapp/bot/engine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// works from both src/ (tsx) and dist/src/ (compiled)
const simulatorDir = [path.resolve(here, '../../whatsapp-simulator'), path.resolve(here, '../../../whatsapp-simulator')].find((p) => fs.existsSync(p));

const SIMULATOR_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind ngrok / Nginx

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  app.use(requestLogger);
  app.use(corsMiddleware());

  // The raw body is kept so the WhatsApp webhook signature can be checked byte for byte.
  const verify = (req: Request, _res: Response, buf: Buffer) => {
    req.rawBody = Buffer.from(buf);
  };
  // image uploads (UPI QR, simulator screenshots) get a larger limit than everything else
  app.use(['/api/settings/qr', '/api/simulator/media'], express.json({ limit: '8mb', verify }));
  app.use(express.json({ limit: '1mb', verify }));

  const webhook = whatsappWebhookRouter(handleInbound);
  app.use('/webhook/whatsapp', webhook);
  app.use('/webhooks/whatsapp', webhook); // path used by earlier versions
  app.use(publicRouter());
  app.use('/api', apiRouter());

  // WhatsApp simulator page (development / demos, WHATSAPP_MODE=simulator)
  if (config.whatsapp.mode === 'simulator' && simulatorDir) {
    app.use(
      '/simulator',
      (_req, res, next) => {
        res.setHeader('Content-Security-Policy', SIMULATOR_CSP);
        res.setHeader('Cache-Control', 'no-cache');
        next();
      },
      express.static(simulatorDir, { index: 'index.html' }),
    );
  }

  app.get('/', (_req, res) => {
    res.json({
      name: 'ClaudeX Turf Booking API',
      health: '/health',
      webhook: '/webhook/whatsapp',
      whatsappMode: config.whatsapp.mode,
      ...(config.whatsapp.mode === 'simulator' ? { simulator: '/simulator/' } : {}),
    });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'not_found' });
  });
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[http] unhandled error', err);
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' });
  });
  return app;
}
