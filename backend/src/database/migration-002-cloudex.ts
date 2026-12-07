import type { DatabaseSync } from 'node:sqlite';
import { slotUnits } from './units.js';

/**
 * Migration 2 — Cloudex.
 *
 *  - Adds tenants (one turf business each) and scopes every business table by
 *    tenant_id. Existing data becomes tenant #1.
 *  - Operating hours, prices, advance, UPI and policies move into per-tenant
 *    settings (single source of truth). Each tenant has one active ground in v1;
 *    extra legacy turfs are deactivated but their bookings are kept.
 *  - Simplifies booking statuses (held → pending_payment → pending_verification
 *    → confirmed → completed; cancelled / expired) and payment statuses
 *    (unpaid, pending_verification, partially_paid, paid, rejected, refunded).
 *    Legacy values are mapped, never dropped.
 *  - Adds slot_locks: one row per 30-minute unit a live booking occupies, with
 *    a primary key that makes overlapping bookings impossible at the database
 *    level (portable to PostgreSQL).
 *  - Replaces admins with tenant-owned owner accounts; adds notifications,
 *    push subscriptions and a booking activity log.
 *  - Location / pricing / offer / FAQ tables are kept as legacy_* (read-only
 *    history) when they contain data, otherwise dropped.
 */
export function migration2(db: DatabaseSync) {
  const now = Date.now();
  const q = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).all(...p) as T[];
  const one = <T>(sql: string, ...p: (string | number | null)[]) => db.prepare(sql).get(...p) as T | undefined;
  const exec = (sql: string) => db.exec(sql);

  const legacySettings = new Map(q<{ key: string; value: string }>('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
  const hasLegacyData = ['turfs', 'bookings', 'admins', 'customers', 'messages', 'settings'].some((t) => Boolean(one(`SELECT 1 FROM ${t} LIMIT 1`)));

  /* ----------------------------- Tenants ----------------------------- */
  exec(`
    CREATE TABLE tenants (
      id                 INTEGER PRIMARY KEY,
      slug               TEXT NOT NULL UNIQUE,
      name               TEXT NOT NULL,
      booking_prefix     TEXT NOT NULL DEFAULT 'BK',
      booking_seq        INTEGER NOT NULL DEFAULT 1000,
      wa_phone_number_id TEXT UNIQUE,
      wa_token           TEXT NOT NULL DEFAULT '',
      active             INTEGER NOT NULL DEFAULT 1,
      created_at         INTEGER NOT NULL
    );
    CREATE TABLE app_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);

  // The legacy app only stored settings that differed from its built-in defaults;
  // 'PlayZone Turfs' was its default business name, so it is the effective value.
  const businessName = legacySettings.get('business_name') || (hasLegacyData ? 'PlayZone Turfs' : 'My Turf');
  if (hasLegacyData) {
    db.prepare('INSERT INTO tenants (id, slug, name, booking_prefix, created_at) VALUES (1, ?, ?, ?, ?)').run(
      slugify(businessName) || 'turf',
      businessName,
      prefixFor(businessName),
      now,
    );
  }

  /* ------------------------------ Turfs ------------------------------ */
  const primary = one<{ id: number; name: string; open_minute: number; close_minute: number; slot_minutes: number; base_price: number; advance_percent: number }>(
    'SELECT * FROM turfs WHERE active = 1 ORDER BY sort_order, id LIMIT 1',
  );
  exec(`
    CREATE TABLE turfs_new (
      id         INTEGER PRIMARY KEY,
      tenant_id  INTEGER NOT NULL REFERENCES tenants(id),
      name       TEXT NOT NULL,
      sports     TEXT NOT NULL DEFAULT 'Football',
      active     INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    INSERT INTO turfs_new (id, tenant_id, name, sports, active, created_at)
      SELECT id, 1, name, sports, 0, created_at FROM turfs ORDER BY id;
  `);
  if (primary) db.prepare('UPDATE turfs_new SET active = 1 WHERE id = ?').run(primary.id);

  /* ----------------------------- Settings ---------------------------- */
  const loc = one<{ address: string; maps_url: string; contact_phone: string }>('SELECT address, maps_url, contact_phone FROM locations ORDER BY id LIMIT 1');
  const peak = primary
    ? one<{ start_minute: number; end_minute: number; price: number }>(
        "SELECT start_minute, end_minute, price FROM price_rules WHERE turf_id = ? AND days = '' ORDER BY id LIMIT 1",
        primary.id,
      )
    : undefined;
  const early = one<{ start_minute: number; end_minute: number; discount_type: string; discount_value: number }>(
    'SELECT start_minute, end_minute, discount_type, discount_value FROM offers WHERE active = 1 AND start_minute IS NOT NULL AND end_minute IS NOT NULL ORDER BY id LIMIT 1',
  );
  const admin = one<{ username: string }>('SELECT username FROM admins ORDER BY id LIMIT 1');

  const newSettings: Record<string, string> = {};
  if (hasLegacyData) {
    const put = (k: string, v: string | number | undefined | null) => {
      if (v !== undefined && v !== null && String(v) !== '') newSettings[k] = String(v);
    };
    put('turf_name', businessName);
    const phone = (legacySettings.get('support_phone') || loc?.contact_phone || '').replace(/\D/g, '');
    put('business_phone', /^[6-9]\d{9}$/.test(phone) ? `91${phone}` : phone.replace(/^0(?=[6-9]\d{9}$)/, '91'));
    put('owner_name', admin?.username);
    put('turf_location', loc?.address);
    put('maps_link', loc?.maps_url);
    put('upi_id', legacySettings.get('upi_vpa'));
    put('upi_name', legacySettings.get('upi_payee_name'));
    put('booking_window_days', legacySettings.get('booking_window_days'));
    put('reminder_hours_before', legacySettings.get('reminder_hours_before'));
    put('reschedule_cutoff_hours', legacySettings.get('reschedule_cutoff_hours'));
    put('max_reschedules', legacySettings.get('max_reschedules'));
    put('cancel_cutoff_hours', legacySettings.get('cancel_cutoff_hours'));
    const hold = Number(legacySettings.get('hold_minutes'));
    if (hold > 0) put('hold_minutes', hold);
    if (primary) {
      put('open_time', primary.open_minute);
      put('close_time', primary.close_minute);
      put('slot_minutes', primary.slot_minutes);
      put('base_price', primary.base_price);
      put('advance_amount', Math.round((primary.base_price * primary.advance_percent) / 100 / 50) * 50 || 0);
    }
    if (peak) {
      put('peak_enabled', 'true');
      put('peak_start', peak.start_minute);
      put('peak_end', peak.end_minute);
      put('peak_price', peak.price);
    }
    if (early && primary) {
      const price =
        early.discount_type === 'percent'
          ? Math.round(primary.base_price * (1 - early.discount_value / 100))
          : Math.max(0, primary.base_price - early.discount_value);
      put('early_bird_enabled', 'true');
      put('early_bird_start', early.start_minute);
      put('early_bird_end', early.end_minute);
      put('early_bird_price', price);
    }
  }
  exec(`
    CREATE TABLE settings_new (
      tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      key       TEXT NOT NULL,
      value     TEXT NOT NULL,
      PRIMARY KEY (tenant_id, key)
    );
  `);
  const ins = db.prepare('INSERT INTO settings_new (tenant_id, key, value) VALUES (1, ?, ?)');
  for (const [k, v] of Object.entries(newSettings)) ins.run(k, v);

  /* ----------------------------- Customers --------------------------- */
  exec(`
    CREATE TABLE customers_new (
      id            INTEGER PRIMARY KEY,
      tenant_id     INTEGER NOT NULL REFERENCES tenants(id),
      phone         TEXT NOT NULL,
      name          TEXT NOT NULL DEFAULT '',
      whatsapp_name TEXT NOT NULL DEFAULT '',
      notes         TEXT NOT NULL DEFAULT '',
      created_at    INTEGER NOT NULL,
      last_seen_at  INTEGER NOT NULL,
      UNIQUE (tenant_id, phone)
    );
    INSERT INTO customers_new (id, tenant_id, phone, name, whatsapp_name, notes, created_at, last_seen_at)
      SELECT id, 1, phone, name, whatsapp_name, notes, created_at, last_seen_at FROM customers;
  `);

  /* ----------------------------- Bookings ---------------------------- */
  exec(`
    CREATE TABLE bookings_new (
      id               INTEGER PRIMARY KEY,
      tenant_id        INTEGER NOT NULL REFERENCES tenants(id),
      code             TEXT NOT NULL,
      turf_id          INTEGER NOT NULL REFERENCES turfs(id),
      customer_id      INTEGER NOT NULL REFERENCES customers(id),
      date             TEXT NOT NULL,
      start_minute     INTEGER NOT NULL,
      end_minute       INTEGER NOT NULL,
      contact_name     TEXT NOT NULL,
      contact_phone    TEXT NOT NULL,
      total_amount     INTEGER NOT NULL,
      discount_amount  INTEGER NOT NULL DEFAULT 0,
      price_note       TEXT NOT NULL DEFAULT '',
      advance_amount   INTEGER NOT NULL DEFAULT 0,
      amount_paid      INTEGER NOT NULL DEFAULT 0,
      status           TEXT NOT NULL CHECK (status IN ('held','pending_payment','pending_verification','confirmed','completed','cancelled','expired')),
      payment_status   TEXT NOT NULL CHECK (payment_status IN ('unpaid','pending_verification','partially_paid','paid','rejected','refunded')),
      hold_expires_at  INTEGER,
      reschedule_count INTEGER NOT NULL DEFAULT 0,
      reminder_sent_at INTEGER,
      cancel_reason    TEXT NOT NULL DEFAULT '',
      refund_due       INTEGER NOT NULL DEFAULT 0,
      source           TEXT NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp','owner')),
      notes            TEXT NOT NULL DEFAULT '',
      created_at       INTEGER NOT NULL,
      updated_at       INTEGER NOT NULL,
      confirmed_at     INTEGER,
      cancelled_at     INTEGER,
      completed_at     INTEGER,
      UNIQUE (tenant_id, code)
    );
    INSERT INTO bookings_new (id, tenant_id, code, turf_id, customer_id, date, start_minute, end_minute, contact_name, contact_phone,
                              total_amount, discount_amount, price_note, advance_amount, amount_paid, status, payment_status,
                              hold_expires_at, reschedule_count, reminder_sent_at, cancel_reason, refund_due,
                              source, notes, created_at, updated_at, confirmed_at, cancelled_at, completed_at)
      SELECT id, 1, code, turf_id, customer_id, date, start_minute, end_minute, contact_name, contact_phone,
             total_amount, discount_amount, offer_title, amount_required, amount_paid,
             CASE
               WHEN status = 'pending_payment' AND payment_status = 'verification_pending' THEN 'pending_verification'
               WHEN status = 'no_show' THEN 'completed'
               ELSE status
             END,
             CASE
               WHEN payment_status = 'verification_pending' THEN 'pending_verification'
               WHEN payment_status = 'refunded' THEN 'refunded'
               WHEN amount_paid >= total_amount AND amount_paid > 0 THEN 'paid'
               WHEN amount_paid > 0 THEN 'partially_paid'
               ELSE 'unpaid'
             END,
             hold_expires_at, reschedule_count, reminder_sent_at, cancel_reason,
             CASE WHEN payment_status = 'refund_pending' THEN refund_amount ELSE 0 END,
             CASE WHEN source = 'admin' THEN 'owner' ELSE 'whatsapp' END,
             CASE WHEN status = 'no_show' THEN TRIM(notes || ' [No-show]') ELSE notes END,
             created_at, updated_at, confirmed_at, cancelled_at,
             CASE WHEN status IN ('completed','no_show') THEN updated_at END
        FROM bookings;
  `);

  /* ----------------------------- Payments ---------------------------- */
  exec(`
    CREATE TABLE payments_new (
      id              INTEGER PRIMARY KEY,
      tenant_id       INTEGER NOT NULL REFERENCES tenants(id),
      booking_id      INTEGER NOT NULL REFERENCES bookings(id),
      amount          INTEGER NOT NULL,
      method          TEXT NOT NULL,
      kind            TEXT NOT NULL DEFAULT 'advance' CHECK (kind IN ('advance','balance','refund')),
      reference       TEXT NOT NULL DEFAULT '',
      media_id        TEXT NOT NULL DEFAULT '',
      media_file      TEXT NOT NULL DEFAULT '',
      status          TEXT NOT NULL CHECK (status IN ('pending','verified','rejected')),
      provider_id     TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      note            TEXT NOT NULL DEFAULT '',
      reject_reason   TEXT NOT NULL DEFAULT '',
      created_at      INTEGER NOT NULL,
      verified_at     INTEGER,
      verified_by     INTEGER
    );
    INSERT INTO payments_new (id, tenant_id, booking_id, amount, method, kind, reference, media_id, status, provider_id, note, reject_reason, created_at, verified_at, verified_by)
      SELECT p.id, 1, p.booking_id, p.amount, p.method,
             CASE WHEN p.method = 'refund' THEN 'refund'
                  WHEN EXISTS (SELECT 1 FROM payments e WHERE e.booking_id = p.booking_id AND e.status = 'success' AND e.id < p.id) THEN 'balance'
                  ELSE 'advance' END,
             CASE WHEN p.reference LIKE 'screenshot%' THEN '' ELSE p.reference END,
             CASE WHEN p.reference LIKE 'screenshot:%' THEN SUBSTR(p.reference, 12) ELSE '' END,
             CASE p.status WHEN 'success' THEN 'verified' WHEN 'refunded' THEN 'verified' WHEN 'failed' THEN 'rejected' ELSE p.status END,
             p.provider_id, p.note, CASE WHEN p.status = 'failed' THEN p.note ELSE '' END,
             p.created_at, p.verified_at, p.verified_by
        FROM payments p;
  `);

  /* ------------------------------ Blocks ----------------------------- */
  exec(`
    CREATE TABLE slot_blocks_new (
      id           INTEGER PRIMARY KEY,
      tenant_id    INTEGER NOT NULL REFERENCES tenants(id),
      turf_id      INTEGER NOT NULL REFERENCES turfs(id),
      date         TEXT NOT NULL,
      start_minute INTEGER NOT NULL,
      end_minute   INTEGER NOT NULL,
      reason       TEXT NOT NULL DEFAULT '',
      created_by   INTEGER,
      created_at   INTEGER NOT NULL
    );
    INSERT INTO slot_blocks_new SELECT id, 1, turf_id, date, start_minute, end_minute, reason, created_by, created_at FROM slot_blocks;

    CREATE TABLE slot_locks (
      turf_id    INTEGER NOT NULL,
      unit       INTEGER NOT NULL,
      tenant_id  INTEGER NOT NULL,
      booking_id INTEGER NOT NULL,
      PRIMARY KEY (turf_id, unit)
    );
  `);

  /* --------------------------- Chat + messages ----------------------- */
  exec(`
    CREATE TABLE chat_sessions_new (
      tenant_id       INTEGER NOT NULL REFERENCES tenants(id),
      phone           TEXT NOT NULL,
      state           TEXT NOT NULL DEFAULT 'idle',
      data            TEXT NOT NULL DEFAULT '{}',
      last_inbound_at INTEGER,
      updated_at      INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, phone)
    );
    INSERT INTO chat_sessions_new (tenant_id, phone, state, data, last_inbound_at, updated_at)
      SELECT 1, phone, 'idle', '{}', last_inbound_at, updated_at FROM chat_sessions;

    CREATE TABLE messages_new (
      id            INTEGER PRIMARY KEY,
      tenant_id     INTEGER NOT NULL REFERENCES tenants(id),
      phone         TEXT NOT NULL,
      direction     TEXT NOT NULL CHECK (direction IN ('in','out')),
      wa_message_id TEXT,
      type          TEXT NOT NULL,
      body          TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','failed','received')),
      payload       TEXT,
      attempts      INTEGER NOT NULL DEFAULT 1,
      created_at    INTEGER NOT NULL
    );
    INSERT INTO messages_new (id, tenant_id, phone, direction, wa_message_id, type, body, status, created_at)
      SELECT id, 1, phone, direction, wa_message_id, REPLACE(type, ':failed', ''), body,
             CASE WHEN direction = 'in' THEN 'received' WHEN type LIKE '%:failed' THEN 'failed' ELSE 'sent' END, created_at FROM messages;
  `);

  /* ------------------------- Owners + sessions ----------------------- */
  exec(`
    CREATE TABLE owners (
      id            INTEGER PRIMARY KEY,
      tenant_id     INTEGER NOT NULL REFERENCES tenants(id),
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name          TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      created_at    INTEGER NOT NULL,
      last_login_at INTEGER
    );
    INSERT INTO owners (id, tenant_id, username, name, password_hash, created_at, last_login_at)
      SELECT id, 1, username, username, password_hash, created_at, last_login_at FROM admins;

    CREATE TABLE owner_sessions (
      token_hash TEXT PRIMARY KEY,
      owner_id   INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE activity_log (
      id         INTEGER PRIMARY KEY,
      tenant_id  INTEGER NOT NULL,
      booking_id INTEGER,
      actor      TEXT NOT NULL DEFAULT 'system',
      actor_id   INTEGER,
      action     TEXT NOT NULL,
      details    TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    INSERT INTO activity_log (tenant_id, actor, actor_id, action, details, created_at)
      SELECT 1, 'owner', admin_id, action, details, created_at FROM audit_log;

    CREATE TABLE notifications (
      id         INTEGER PRIMARY KEY,
      tenant_id  INTEGER NOT NULL REFERENCES tenants(id),
      type       TEXT NOT NULL,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL DEFAULT '',
      booking_id INTEGER,
      read_at    INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE push_subscriptions (
      id         INTEGER PRIMARY KEY,
      tenant_id  INTEGER NOT NULL REFERENCES tenants(id),
      owner_id   INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
      endpoint   TEXT NOT NULL UNIQUE,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  /* --------------------------- Swap tables --------------------------- */
  const keepLegacy = (t: string) => (hasLegacyData ? `ALTER TABLE ${t} RENAME TO legacy_${t};` : `DROP TABLE ${t};`);
  exec(`
    DROP TABLE admin_sessions;
    DROP TABLE payments;
    DROP TABLE bookings;
    DROP TABLE slot_blocks;
    ${keepLegacy('price_rules')}
    ${keepLegacy('offers')}
    DROP TABLE turfs;
    DROP TABLE customers;
    DROP TABLE chat_sessions;
    DROP TABLE messages;
    DROP TABLE settings;
    ${keepLegacy('admins')}
    ${keepLegacy('audit_log')}
    ${keepLegacy('locations')}
    ${keepLegacy('faqs')}

    ALTER TABLE turfs_new RENAME TO turfs;
    ALTER TABLE customers_new RENAME TO customers;
    ALTER TABLE bookings_new RENAME TO bookings;
    ALTER TABLE payments_new RENAME TO payments;
    ALTER TABLE slot_blocks_new RENAME TO slot_blocks;
    ALTER TABLE chat_sessions_new RENAME TO chat_sessions;
    ALTER TABLE messages_new RENAME TO messages;
    ALTER TABLE settings_new RENAME TO settings;

    -- a booking can have at most one pending claim: keep the newest legacy one
    UPDATE payments SET status = 'rejected', reject_reason = 'Superseded'
     WHERE status = 'pending' AND id NOT IN (SELECT MAX(id) FROM payments WHERE status = 'pending' GROUP BY booking_id);

    CREATE INDEX idx_turfs_tenant ON turfs(tenant_id, active);
    CREATE INDEX idx_bookings_slot ON bookings(tenant_id, turf_id, date, status);
    CREATE INDEX idx_bookings_customer ON bookings(tenant_id, customer_id);
    CREATE INDEX idx_bookings_status ON bookings(tenant_id, status);
    CREATE INDEX idx_payments_booking ON payments(booking_id);
    CREATE INDEX idx_payments_tenant ON payments(tenant_id, status, verified_at);
    CREATE UNIQUE INDEX idx_payments_provider ON payments(tenant_id, provider_id) WHERE provider_id <> '';
    CREATE UNIQUE INDEX idx_payments_idem ON payments(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE UNIQUE INDEX idx_payments_one_pending ON payments(booking_id) WHERE status = 'pending';
    CREATE INDEX idx_blocks_slot ON slot_blocks(tenant_id, turf_id, date);
    CREATE INDEX idx_locks_booking ON slot_locks(booking_id);
    CREATE UNIQUE INDEX idx_messages_wa_id ON messages(wa_message_id) WHERE wa_message_id IS NOT NULL AND direction = 'in';
    CREATE INDEX idx_messages_phone ON messages(tenant_id, phone, created_at);
    CREATE INDEX idx_messages_failed ON messages(status, created_at) WHERE status = 'failed';
    CREATE INDEX idx_activity_booking ON activity_log(tenant_id, booking_id);
    CREATE INDEX idx_notifications_tenant ON notifications(tenant_id, created_at);
  `);

  /* ------------------------ Slot locks for live bookings ------------- */
  const live = q<{ id: number; turf_id: number; date: string; start_minute: number; end_minute: number }>(
    "SELECT id, turf_id, date, start_minute, end_minute FROM bookings WHERE status IN ('held','pending_payment','pending_verification','confirmed')",
  );
  const lock = db.prepare('INSERT OR IGNORE INTO slot_locks (turf_id, unit, tenant_id, booking_id) VALUES (?, ?, 1, ?)');
  for (const b of live) for (const u of slotUnits(b.date, b.start_minute, b.end_minute)) lock.run(b.turf_id, u, b.id);
}

export function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/** "PlayZone Turfs" → "PZ"; "Green Field Arena" → "GF". */
export function prefixFor(name: string) {
  const caps = name.replace(/[^A-Za-z ]/g, '').match(/[A-Z]/g) ?? [];
  let p = caps.slice(0, 2).join('');
  if (p.length < 2) p = name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase();
  return p.padEnd(2, 'X');
}
