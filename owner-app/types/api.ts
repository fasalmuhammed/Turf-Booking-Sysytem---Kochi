/** Shapes returned by the ClaudeX backend REST API. */

export type BookingStatus = 'held' | 'pending_payment' | 'pending_verification' | 'confirmed' | 'completed' | 'cancelled' | 'expired';
export type PaymentStatus = 'unpaid' | 'pending_verification' | 'partially_paid' | 'paid' | 'rejected' | 'refunded';

export interface Booking {
  id: number;
  code: string;
  date: string;
  start: number;
  end: number;
  name: string;
  phone: string;
  turfId: number;
  /** short ground label ("7s"), or the full name when it has none */
  ground: string;
  groundName: string;
  /** sport the customer picked ('' when not asked) */
  sport: string;
  total: number;
  discount: number;
  priceNote: string;
  advance: number;
  paid: number;
  balance: number;
  due: number;
  status: BookingStatus;
  statusText: string;
  paymentStatus: PaymentStatus;
  refundDue: number;
  holdExpiresAt: number | null;
  source: string;
  notes: string;
  cancelReason: string;
  rescheduleCount: number;
  createdAt: number;
}

export interface Payment {
  id: number;
  booking_id: number;
  amount: number;
  method: string;
  kind: 'advance' | 'balance' | 'refund';
  reference: string;
  status: 'pending' | 'verified' | 'rejected';
  note: string;
  reject_reason: string;
  created_at: number;
  verified_at: number | null;
  hasProof: boolean;
  /** made by the WhatsApp simulator's demo button: not real money */
  simulated: boolean;
}

export interface PendingPayment extends Payment {
  code: string;
  contact_name: string;
  contact_phone: string;
  date: string;
  start_minute: number;
  end_minute: number;
  booking_status: BookingStatus;
  ground: string;
  sport: string;
}

export interface HistoryPayment extends Payment {
  code: string;
  contact_name: string;
}

export interface Ops {
  open: number;
  close: number;
  slot: number;
  basePrice: number;
  advance: number;
  holdMinutes: number;
  windowDays: number;
  maxSlots: number;
  leadMinutes: number;
}

/** A bookable ground; prices are the ones that apply (own price or the business-wide one). */
export interface Ground {
  id: number;
  name: string;
  shortName: string;
  sports: string[];
  basePrice: number;
  peakPrice: number | null;
  weekendPrice: number | null;
  own: { basePrice: number | null; peakPrice: number | null; weekendPrice: number | null };
}

export interface Profile {
  owner: { id: number; username: string; name: string };
  tenant: { id: number; name: string; slug: string };
  whatsappMode: 'simulator' | 'cloud';
  unread: number;
  ops: Ops;
  grounds: Ground[];
}

export interface LoginResponse extends Profile {
  token: string;
  expiresAt: number;
}

export interface Dashboard {
  date: string;
  todayBookings: number;
  todayCollections: number;
  availableSlots: number;
  pendingPayments: number;
  upcoming: Booking[];
}

export type SlotState = 'available' | 'held' | 'pending_verification' | 'confirmed' | 'completed' | 'blocked' | 'past';

export interface Slot {
  date: string;
  start: number;
  end: number;
  price: number;
  state: SlotState;
  bookingId?: number;
  bookingCode?: string;
  customerName?: string;
  blockId?: number;
  blockReason?: string;
}

export interface SlotsResponse {
  date: string;
  turfId: number;
  slots: Slot[];
  counts: { available: number; booked: number; blocked: number };
}

export interface PaymentsResponse {
  overview: {
    todayCollections: number;
    pendingAdvances: { count: number; amount: number };
    outstandingBalances: { count: number; amount: number };
    refundsDue: { count: number; amount: number };
  };
  pending: PendingPayment[];
  outstanding: Booking[];
  refunds: Booking[];
  history: HistoryPayment[];
}

export interface Activity {
  id: number;
  actor: 'customer' | 'owner' | 'system';
  action: string;
  details: string;
  created_at: number;
}

export interface BookingDetail {
  booking: Booking;
  payments: Payment[];
  activity: Activity[];
  can: { cancel: boolean; reschedule: boolean; complete: boolean; recordPayment: boolean; refund: boolean };
}

export interface Quote {
  total: number;
  discount: number;
  note: string;
  advance: number;
  slotPrices: number[];
}

export type Settings = Record<string, string>;

export interface SettingsResponse {
  settings: Settings;
  whatsapp: { mode: 'simulator' | 'cloud'; phoneNumberId: string; connected: boolean };
}

export interface AppNotification {
  id: number;
  type: 'new_booking' | 'payment_submitted' | 'confirmed' | 'cancelled' | 'rescheduled' | 'contact_request' | 'refund_due';
  title: string;
  body: string;
  booking_id: number | null;
  read_at: number | null;
  created_at: number;
}

export interface Health {
  ok: boolean;
  database: string;
  whatsappMode: string;
  timeZone: string;
  time: string;
}
