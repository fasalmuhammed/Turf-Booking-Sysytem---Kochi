import express from 'express';
import * as auth from '../controllers/auth.controller.js';
import * as bookings from '../controllers/bookings.controller.js';
import { dashboard } from '../controllers/dashboard.controller.js';
import * as grounds from '../controllers/grounds.controller.js';
import * as notifications from '../controllers/notifications.controller.js';
import * as payments from '../controllers/payments.controller.js';
import * as settings from '../controllers/settings.controller.js';
import * as sim from '../controllers/simulator.controller.js';
import * as slots from '../controllers/slots.controller.js';
import { requireOwner } from '../middleware/auth.js';
import { apiErrorHandler, apiNotFound } from '../middleware/errors.js';
import { rateLimit } from '../middleware/rate-limit.js';

/** REST API for the owner app, mounted at /api. */
export function apiRouter() {
  const r = express.Router();
  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  r.use(rateLimit({ windowMs: 60_000, max: 300 }));

  /* --------------------------- Public (no login) -------------------------- */
  r.post('/auth/login', rateLimit({ windowMs: 15 * 60_000, max: 30, message: 'Too many sign-in attempts. Please wait a few minutes.' }), auth.login);
  r.post('/auth/logout', auth.logout);

  // WhatsApp simulator (WHATSAPP_MODE=simulator only)
  r.get('/simulator', sim.simulatorTenant, sim.info);
  r.get('/simulator/messages', sim.simulatorTenant, sim.messages);
  r.post('/simulator/send', sim.simulatorTenant, sim.send);
  r.post('/simulator/media', sim.simulatorTenant, sim.media);
  r.post('/simulator/pay', sim.simulatorTenant, sim.simulatePayment);
  r.post('/simulator/reset', sim.simulatorTenant, sim.reset);

  /* ------------------------- Everything else: owner ----------------------- */
  r.use(requireOwner);

  r.get('/me', auth.me);
  r.post('/auth/password', auth.updatePassword);

  r.get('/dashboard', dashboard);

  r.get('/bookings', bookings.list);
  r.post('/bookings', bookings.create); // manual booking (walk-in / phone call)
  r.get('/bookings/:id', bookings.detail);
  r.post('/bookings/:id/cancel', bookings.cancel);
  r.post('/bookings/:id/reschedule', bookings.reschedule);
  r.post('/bookings/:id/complete', bookings.complete);
  r.post('/bookings/:id/payments', bookings.addPayment);
  r.post('/bookings/:id/refund', bookings.refund);
  r.get('/quote', bookings.priceQuote);
  r.get('/customers/lookup', bookings.customerLookup);

  r.get('/slots', slots.listSlots);
  r.post('/slots/block', slots.block);
  r.delete('/slots/block/:id', slots.unblock);

  r.get('/payments', payments.overview);
  r.post('/payments/:id/verify', payments.verify);
  r.post('/payments/:id/reject', payments.reject);
  r.get('/payments/:id/proof', payments.proof);

  r.get('/grounds', grounds.list);
  r.put('/grounds/:id', grounds.update);

  r.get('/settings', settings.get);
  r.put('/settings', settings.update);
  r.get('/settings/qr', settings.getQr);
  r.post('/settings/qr', settings.uploadQr);
  r.delete('/settings/qr', settings.removeQr);

  r.get('/notifications', notifications.list);
  r.post('/notifications/read', notifications.readAll);
  r.post('/push-tokens', notifications.registerPushToken);
  r.delete('/push-tokens', notifications.unregisterPushToken);

  r.use(apiNotFound);
  r.use(apiErrorHandler);
  return r;
}
