import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { apiErrorHandler, apiRouter } from './api/router.js';
import { handleInbound } from './bot/engine.js';
import { publicRouter } from './routes/public.js';
import { whatsappWebhookRouter } from './whatsapp/webhook.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const findDir = (...candidates: string[]) => candidates.find((p) => fs.existsSync(p)) ?? candidates[0]!;
// works from both src/ (tsx) and dist/src/ (compiled)
const appDir = findDir(path.resolve(here, '../public/app'), path.resolve(here, '../../public/app'), path.resolve('public/app'));
const fontFile = findDir(
  path.resolve(here, '../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
  path.resolve(here, '../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
  path.resolve('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
);

const APP_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self'",
  "script-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind a reverse proxy / load balancer

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  const verify = (req: Request, _res: Response, buf: Buffer) => {
    req.rawBody = Buffer.from(buf);
  };
  // image uploads (UPI QR, simulator screenshots) get a larger limit than everything else
  app.use(['/api/settings/qr', '/api/sim/media'], express.json({ limit: '8mb', verify }));
  app.use(express.json({ limit: '1mb', verify }));

  app.use('/webhooks/whatsapp', whatsappWebhookRouter(handleInbound));
  app.use(publicRouter());
  app.use('/api', apiRouter(), apiErrorHandler);

  // Owner app (installable PWA)
  app.get('/app/fonts/inter.woff2', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(fontFile);
  });
  app.use(
    '/app',
    (_req, res, next) => {
      res.setHeader('Content-Security-Policy', APP_CSP);
      next();
    },
    express.static(appDir, {
      index: 'index.html',
      setHeaders: (res, file) => {
        // code and styles revalidate on every load (cheap ETag check) so an update never
        // mixes old and new modules; only images are cached for a day
        if (/\.(png|svg|webp)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=86400');
        else res.setHeader('Cache-Control', 'no-cache');
        if (file.endsWith('sw.js')) res.setHeader('Service-Worker-Allowed', '/app/');
      },
    }),
  );
  app.get(['/', '/admin', '/admin/{*rest}'], (_req, res) => res.redirect('/app/'));
  app.get('/simulator', (_req, res) => res.redirect('/app/simulator.html'));

  app.use((_req, res) => {
    res.status(404).send('Not found');
  });
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[http] unhandled error', err);
    if (!res.headersSent) res.status(500).send('Something went wrong. Please try again.');
  });
  return app;
}
