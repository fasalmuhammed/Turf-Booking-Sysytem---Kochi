import { all, get } from '../database/index.js';
import { tid } from '../tenant.js';
import type { Payment } from '../types.js';
import { addDays, nowLocal, today, toEpoch } from '../utils/time.js';
import { daySlots } from './booking/availability.js';
import { bookingEndMs, type BookingView } from './booking/bookings.js';
import { listGrounds } from './grounds.js';

const VIEW = `
  SELECT b.*, t.name AS turf_name, t.short_name AS turf_short, t.sports, c.phone AS customer_phone
    FROM bookings b JOIN turfs t ON t.id = b.turf_id JOIN customers c ON c.id = b.customer_id`;

/** Money actually received on a local day: verified payments minus refunds paid out. */
export function collectionsOn(date: string): number {
  const r = get<{ inflow: number; outflow: number }>(
    `SELECT COALESCE(SUM(CASE WHEN kind <> 'refund' THEN amount END), 0) AS inflow,
            COALESCE(SUM(CASE WHEN kind = 'refund' THEN amount END), 0) AS outflow
       FROM payments WHERE tenant_id = ? AND status = 'verified' AND verified_at >= ? AND verified_at < ?`,
    tid(),
    toEpoch(date, 0),
    toEpoch(addDays(date, 1), 0),
  )!;
  return r.inflow - r.outflow;
}

export const pendingVerificationCount = () =>
  get<{ n: number }>("SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ? AND status = 'pending'", tid())!.n;

export function homeStats(nowMs = Date.now()) {
  const t = today(nowMs);
  const todays = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM bookings WHERE tenant_id = ? AND date = ? AND status IN ('pending_payment','pending_verification','confirmed','completed')",
    tid(),
    t,
  )!.n;
  const slots = listGrounds().flatMap((g) => daySlots(t, nowMs, g.id));
  return {
    date: t,
    todayBookings: todays,
    todayCollections: collectionsOn(t),
    availableSlots: slots.filter((s) => s.state === 'available').length,
    pendingPayments: pendingVerificationCount(),
    upcoming: upcomingBookings(nowMs, 12),
  };
}

/** Next bookings from now on (including ones in progress), soonest first. */
export function upcomingBookings(nowMs = Date.now(), limit = 12): BookingView[] {
  const t = today(nowMs);
  return all<BookingView>(
    `${VIEW} WHERE b.tenant_id = ? AND b.date BETWEEN ? AND ? AND b.status IN ('pending_payment','pending_verification','confirmed')
      ORDER BY b.date, b.start_minute LIMIT ?`,
    tid(),
    addDays(t, -1),
    addDays(t, 60),
    limit + 10,
  )
    .filter((b) => bookingEndMs(b) > nowMs)
    .slice(0, limit);
}

export interface PendingSubmission extends Payment {
  code: string;
  contact_name: string;
  contact_phone: string;
  date: string;
  start_minute: number;
  end_minute: number;
  booking_status: string;
  ground: string;
  sport: string;
}

export const pendingSubmissions = () =>
  all<PendingSubmission>(
    `SELECT p.*, b.code, b.contact_name, b.contact_phone, b.date, b.start_minute, b.end_minute, b.status AS booking_status,
            COALESCE(NULLIF(t.short_name, ''), t.name) AS ground, b.sport
       FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN turfs t ON t.id = b.turf_id
      WHERE p.tenant_id = ? AND p.status = 'pending' ORDER BY p.created_at`,
    tid(),
  );

export function paymentsOverview(nowMs = Date.now()) {
  const pending = get<{ n: number; amt: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(MAX(advance_amount - amount_paid, 0)), 0) AS amt
       FROM bookings WHERE tenant_id = ? AND status IN ('pending_payment','pending_verification')`,
    tid(),
  )!;
  const outstanding = get<{ n: number; amt: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount - amount_paid), 0) AS amt
       FROM bookings WHERE tenant_id = ? AND status IN ('confirmed','completed') AND total_amount > amount_paid`,
    tid(),
  )!;
  const refunds = get<{ n: number; amt: number }>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(refund_due), 0) AS amt FROM bookings WHERE tenant_id = ? AND refund_due > 0",
    tid(),
  )!;
  return {
    todayCollections: collectionsOn(today(nowMs)),
    pendingAdvances: { count: pending.n, amount: pending.amt },
    outstandingBalances: { count: outstanding.n, amount: outstanding.amt },
    refundsDue: { count: refunds.n, amount: refunds.amt },
  };
}

/** Confirmed / completed bookings with money still to collect, soonest first. */
export const outstandingBookings = (limit = 50) =>
  all<BookingView>(
    `${VIEW} WHERE b.tenant_id = ? AND b.status IN ('confirmed','completed') AND b.total_amount > b.amount_paid
      ORDER BY b.date, b.start_minute LIMIT ?`,
    tid(),
    limit,
  );

export const refundsDue = () => all<BookingView>(`${VIEW} WHERE b.tenant_id = ? AND b.refund_due > 0 ORDER BY b.cancelled_at DESC`, tid());

export const paymentHistory = (limit = 50) =>
  all<Payment & { code: string; contact_name: string }>(
    `SELECT p.*, b.code, b.contact_name FROM payments p JOIN bookings b ON b.id = p.booking_id
      WHERE p.tenant_id = ? AND p.status <> 'pending' ORDER BY COALESCE(p.verified_at, p.created_at) DESC LIMIT ?`,
    tid(),
    limit,
  );

export const localNow = (nowMs = Date.now()) => nowLocal(nowMs);
