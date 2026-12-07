import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { Socket } from 'socket.io-client';
import { get } from '@/services/api';
import { connectLive, LIVE_EVENTS, type LiveEvent, type LivePayload } from '@/services/socket';
import type { AppNotification, Dashboard } from '@/types/api';
import { useAuth } from './AuthContext';

type Listener = (event: LiveEvent, payload: LivePayload) => void;
export type LiveStatus = 'connecting' | 'live' | 'offline';

interface LiveState {
  status: LiveStatus;
  /** subscribe to named events; returns an unsubscribe function */
  subscribe: (fn: Listener) => () => void;
  unread: number;
  pendingPayments: number;
  refreshBadges: () => void;
  /** most recent notification that arrived while the app was open (for the in-app banner) */
  banner: AppNotification | null;
  dismissBanner: () => void;
}

const Ctx = createContext<LiveState | null>(null);
const FALLBACK_POLL_MS = 20_000;

/**
 * Real-time layer. Holds one Socket.IO connection for the signed-in owner and
 * fans named events out to screens. When the socket is down (bad network,
 * server restart) screens still refresh: a REST poll fires the same listeners
 * every 20 s until the socket is back.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [unread, setUnread] = useState(0);
  const [pendingPayments, setPending] = useState(0);
  const [banner, setBanner] = useState<AppNotification | null>(null);
  const listeners = useRef(new Set<Listener>());
  const socketRef = useRef<Socket | null>(null);

  const emit = useCallback((event: LiveEvent, payload: LivePayload) => {
    for (const fn of listeners.current) fn(event, payload);
  }, []);

  const refreshBadges = useCallback(() => {
    get<{ unread: number }>('/notifications')
      .then((r) => setUnread(r.unread))
      .catch(() => undefined);
    get<Dashboard>('/dashboard')
      .then((d) => setPending(d.pendingPayments))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!token) return;
    setStatus('connecting');
    const socket = connectLive(token);
    socketRef.current = socket;
    socket.on('connect', () => setStatus('live'));
    socket.on('ready', () => {
      // catch up on anything missed while disconnected
      emit('dashboard:updated', { bookingId: null, action: 'reconnected', notificationId: null, at: Date.now() });
      refreshBadges();
    });
    socket.on('disconnect', () => setStatus('offline'));
    socket.on('connect_error', () => setStatus('offline'));
    for (const name of LIVE_EVENTS) socket.on(name, (p: LivePayload) => emit(name, p));
    socket.on('dashboard:updated', refreshBadges);
    socket.on('notification:new', async (p: LivePayload) => {
      const list = await get<{ notifications: AppNotification[]; unread: number }>('/notifications').catch(() => null);
      if (!list) return;
      setUnread(list.unread);
      const n = list.notifications.find((x) => x.id === p.notificationId);
      if (n) setBanner(n);
    });
    refreshBadges();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, emit, refreshBadges]);

  // REST fallback while the socket is down
  useEffect(() => {
    if (!token || status === 'live') return;
    const t = setInterval(() => {
      emit('dashboard:updated', { bookingId: null, action: 'poll', notificationId: null, at: Date.now() });
      refreshBadges();
    }, FALLBACK_POLL_MS);
    return () => clearInterval(t);
  }, [token, status, emit, refreshBadges]);

  // coming back to the app: reconnect at once and refresh what is on screen
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !token) return;
      if (socketRef.current && !socketRef.current.connected) socketRef.current.connect();
      emit('dashboard:updated', { bookingId: null, action: 'resume', notificationId: null, at: Date.now() });
      refreshBadges();
    });
    return () => sub.remove();
  }, [token, emit, refreshBadges]);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  const value = useMemo(
    () => ({ status, subscribe, unread, pendingPayments, refreshBadges, banner, dismissBanner: () => setBanner(null) }),
    [status, subscribe, unread, pendingPayments, refreshBadges, banner],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLive outside LiveProvider');
  return v;
}
