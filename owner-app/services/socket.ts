import { io, type Socket } from 'socket.io-client';
import { getSocketUrl } from './config';

export const LIVE_EVENTS = [
  'booking:created',
  'booking:updated',
  'booking:confirmed',
  'booking:cancelled',
  'slot:updated',
  'payment:submitted',
  'payment:verified',
  'dashboard:updated',
  'notification:new',
  'settings:updated',
] as const;

export type LiveEvent = (typeof LIVE_EVENTS)[number];
export interface LivePayload {
  bookingId: number | null;
  action: string | null;
  notificationId: number | null;
  at: number;
}

/**
 * Socket.IO connection authenticated with the owner's JWT. Reconnects on its
 * own with backoff; while it is down the app keeps working over REST polling.
 */
export function connectLive(token: string): Socket {
  return io(getSocketUrl(), {
    path: '/socket.io',
    auth: { token },
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 10_000,
    timeout: 10_000,
  });
}
