import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { corsOrigin } from '../middleware/cors.js';
import { ownerFromToken } from '../services/auth.service.js';
import { onAnyChange, socketEventsFor } from '../services/notifications/events.js';

const room = (tenantId: number) => `tenant:${tenantId}`;

/**
 * Real-time channel for the owner app. A client connects with its JWT
 * (`auth: { token }`), joins only its own business's room, and receives named
 * events (booking:created, payment:submitted, …). Payloads carry ids only; the
 * app refetches over REST, which stays the source of truth and the fallback
 * whenever the socket is down.
 */
export function attachSockets(server: HttpServer) {
  const io = new Server(server, {
    path: '/socket.io',
    cors: { origin: corsOrigin },
    serveClient: false,
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  io.use((socket, next) => {
    const raw = socket.handshake.auth?.token ?? socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
    const owner = ownerFromToken(typeof raw === 'string' ? raw : undefined);
    if (!owner) return next(new Error('unauthorized'));
    socket.data.owner = owner;
    socket.data.token = raw;
    next();
  });

  io.on('connection', (socket) => {
    const owner = socket.data.owner as { tenantId: number };
    void socket.join(room(owner.tenantId));
    socket.emit('ready', { at: Date.now() });
  });

  const off = onAnyChange((tenantId, e) => {
    const payload = { bookingId: e.bookingId ?? null, action: e.action ?? null, notificationId: e.notificationId ?? null, at: Date.now() };
    for (const name of socketEventsFor(e)) io.to(room(tenantId)).emit(name, payload);
  });

  // Signed-out or password-changed sessions lose their live connection too.
  const sweep = setInterval(() => {
    for (const s of io.sockets.sockets.values()) {
      if (!ownerFromToken(s.data.token as string)) s.disconnect(true);
    }
  }, 60_000);
  sweep.unref();

  return {
    io,
    close: () => {
      off();
      clearInterval(sweep);
      return io.close();
    },
  };
}
