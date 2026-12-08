export interface Tenant {
  id: number;
  slug: string;
  name: string;
  booking_prefix: string;
  booking_seq: number;
  wa_phone_number_id: string | null;
  wa_token: string;
  active: number;
  created_at: number;
}

export interface Turf {
  id: number;
  tenant_id: number;
  name: string;
  /** comma-separated, e.g. "Football,Box Cricket" */
  sports: string;
  /** short label for buttons, e.g. "7s" */
  short_name: string;
  sort_order: number;
  /** per-ground prices; null = the business-wide setting */
  base_price: number | null;
  peak_price: number | null;
  weekend_price: number | null;
  active: number;
  created_at: number;
}

export interface Customer {
  id: number;
  tenant_id: number;
  phone: string;
  name: string;
  whatsapp_name: string;
  notes: string;
  created_at: number;
  last_seen_at: number;
}

export type BookingStatus = 'held' | 'pending_payment' | 'pending_verification' | 'confirmed' | 'completed' | 'cancelled' | 'expired';
export type PaymentStatus = 'unpaid' | 'pending_verification' | 'partially_paid' | 'paid' | 'rejected' | 'refunded';

export interface Booking {
  id: number;
  tenant_id: number;
  code: string;
  turf_id: number;
  customer_id: number;
  date: string;
  start_minute: number;
  end_minute: number;
  contact_name: string;
  contact_phone: string;
  /** sport the customer picked ('' = not asked) */
  sport: string;
  total_amount: number;
  discount_amount: number;
  price_note: string;
  advance_amount: number;
  amount_paid: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  hold_expires_at: number | null;
  reschedule_count: number;
  reminder_sent_at: number | null;
  cancel_reason: string;
  refund_due: number;
  source: 'whatsapp' | 'owner';
  notes: string;
  created_at: number;
  updated_at: number;
  confirmed_at: number | null;
  cancelled_at: number | null;
  completed_at: number | null;
}

export type PaymentKind = 'advance' | 'balance' | 'refund';

export interface Payment {
  id: number;
  tenant_id: number;
  booking_id: number;
  amount: number;
  method: string;
  kind: PaymentKind;
  reference: string;
  media_id: string;
  media_file: string;
  status: 'pending' | 'verified' | 'rejected';
  provider_id: string;
  idempotency_key: string | null;
  note: string;
  reject_reason: string;
  created_at: number;
  verified_at: number | null;
  verified_by: number | null;
}

/** Statuses whose booking occupies its slot (and holds slot_locks). */
export const LIVE_STATUSES: BookingStatus[] = ['held', 'pending_payment', 'pending_verification', 'confirmed'];
/** Statuses that still occupy the slot on the calendar (live + completed). */
export const OCCUPYING_STATUSES: BookingStatus[] = [...LIVE_STATUSES, 'completed'];
