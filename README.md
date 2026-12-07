# Cloudex — WhatsApp turf booking + owner app

> **Customers book through WhatsApp. Turf owners manage everything from their phone.**

Cloudex is a multi-tenant product for turf businesses (football, box cricket, multi-sport).

- **Customers** book a slot inside a WhatsApp chat in five short steps: Welcome → Date → Slot → Summary and payment → Confirmation. They can also see their bookings and contact the owner.
- **Owners** run the business from an installable phone app (PWA). It has five tabs: **Home, Bookings, Slots, Payments, Settings**.

**Stack:** Node.js 22.13+ (tested on 24) · TypeScript · Express 5 · SQLite (built-in `node:sqlite`, no native builds) · WhatsApp Cloud API · Web Push. The conversation is a deterministic state machine; no LLM is involved.

---

## Features

### WhatsApp booking (customers)

- **Welcome** with three buttons: Book a Slot, My Bookings and Contact Owner. Typed replies work too (`hi`, `menu`, `1`, a date like `15 dec`, a UTR number).
- **Date:** Today, Tomorrow, or a list of the next days showing how many slots are free on each.
- **Slots:** only free slots are shown. With 3 or fewer, they appear as buttons. With up to 10, as a list. With more, the customer first picks a time of day (Morning, Afternoon, Evening, Night) so evening slots are never buried. The price for each slot is shown, including peak and early-bird rates.
- **Summary:** shows the slot, the price and the advance. Buttons: *Pay ₹X*, *Add 1 hour* (when the next slot is free), *Change Slot* and *Cancel*. The slot is **held for 10 minutes** by default and released automatically if unpaid.
- **Payment:**
  - The customer gets a UPI deep link and a signed payment page with a QR code.
  - They send a screenshot or a UTR number. The **owner verifies it by hand**; a "paid" text never confirms a booking.
  - If Razorpay is configured, its payment links confirm bookings automatically.
- **Confirmation** includes a unique booking ID (`PZ1024`, using the business prefix), the date, time, advance, balance, address and map link.
- **My Bookings:** view, cancel and reschedule, within the cut-offs and limits the owner sets.
- **Reminders** are sent exactly once before each game. Outside WhatsApp's 24-hour window, approved templates are used for reminders and confirmations.
- Handles duplicate webhook deliveries, out-of-order taps, expired sessions, unknown text and media safely.

### Owner app (`/app/`)

- **Home:**
  - The day at a glance: a colour-coded strip of every slot today, with a "now" marker.
  - Four cards: today's bookings, collected today, free slots, payments to verify.
  - A "needs you" banner, upcoming games and a **New booking** button.
- **Bookings:** date selector, search (name, phone or booking ID), and filters All, Confirmed, Pending, Completed and Cancelled. Each booking has a detail screen where you can:
  - call or WhatsApp the customer
  - record a payment (cash, UPI or card)
  - mark the game completed
  - reschedule or cancel (optionally telling the customer)
  - record a refund
  - see the full activity history
- **New booking** (walk-in or phone):
  - pick a date and a free slot, set the duration, and see the live price
  - returning customers are recognised by phone number
  - optionally record a payment and send a WhatsApp confirmation
- **Slots:**
  - day navigation, counts, the day strip, and a colour-coded slot list
  - tap several free slots to **block** them (with a reason) or **book** them
  - tap a blocked slot to unblock it
- **Payments:**
  - overview: collected today, advances pending, balances to collect, refunds due
  - **To verify** cards showing the screenshot, UTR and amount, with **Verify** and **Reject** (with a reason the customer sees)
  - balances to collect, refunds due and history
- **Settings:**
  - business details
  - booking rules: hours (including past midnight), slot length, base, peak and early-bird prices, advance, hold time, booking window, maximum slots, minimum notice, cancel and reschedule policy
  - UPI ID and QR image
  - notification preferences and phone push
  - account: change password, sign out
- **Notifications:** in-app (a bell with an unread badge) and **web push** to the owner's phone. Screens update **live** over Server-Sent Events when a WhatsApp booking or payment arrives.
- Works offline for viewing: the app shell is cached and an offline banner is shown. Money and slot data are never cached.

### Platform

- **Multi-tenant:** every row carries `tenant_id`, and every query is scoped to the signed-in owner's business. WhatsApp messages are routed to the right business by `phone_number_id`. New businesses are onboarded by configuration only (`npm run onboard`).
- **No double bookings:** `BEGIN IMMEDIATE` transactions, plus a `slot_locks` table with a primary key on (turf, 30-minute unit). The database itself rejects overlaps, even across processes.
- **Idempotent money operations:** `Idempotency-Key` on payment and refund requests. Verifying a payment twice is a safe no-op. Razorpay webhooks are de-duplicated by payment ID.
- **Security:**
  - scrypt password hashing
  - httpOnly session cookies plus CSRF header, or Bearer tokens for native clients
  - lockout after 5 failed logins
  - per-IP rate limits
  - Meta `X-Hub-Signature-256` and Razorpay signature checks
  - signed payment-page links
  - strict CSP on the app
  - WhatsApp tokens encrypted at rest (AES-GCM)
  - audit log of owner and customer actions
- **Asia/Kolkata** time throughout. Operating days that run past midnight are handled.
- **Backups:** daily automatic `VACUUM INTO` snapshots in `data/backups/` (kept for `BACKUP_KEEP_DAYS`). A snapshot is also taken automatically before every schema migration. On-demand: `npm run backup`.
- **Failed WhatsApp sends** are stored and retried by the scheduler.

---

## Quick start (local, no WhatsApp account needed)

```bash
npm install
cp .env.example .env        # then set OWNER_PASSWORD and APP_SECRET
npm run dev
```

On first start with an empty database, Cloudex creates the first business (`BUSINESS_NAME`) and its owner account (`OWNER_USERNAME` / `OWNER_PASSWORD`).

- Owner app: <http://localhost:3000/app/>. Sign in with the owner account.
- WhatsApp simulator: <http://localhost:3000/simulator>. Sign in to the owner app first in the same browser. You play the customer. Messages go through the real webhook pipeline, so you can watch the owner app update live.

Add demo bookings with `npm run seed`, or set `SEED_DEMO_DATA=true` for a fresh database. This data is synthetic.

> **Upgrading from the earlier turf-booking app:** the database migrates automatically on first start. All bookings, payments, customers, messages and the admin account are kept, and a backup is written to `data/backups/pre-migration-v2-*.db` first. The old `/admin` URL redirects to `/app/`. Sign in with the same admin username and password.

### Tests

```bash
npm test          # 55 tests: core rules, the WhatsApp flow, HTTP/API security
npm run typecheck
```

The tests cover:

- the full booking flow
- concurrent booking, including a cross-process race
- WhatsApp vs manual booking conflicts
- hold expiry
- reject, then resubmit
- duplicate webhooks
- cancel and reschedule
- balance payments
- after-midnight slots
- network retries
- unauthorised and cross-tenant access
- migration of legacy data

---

## Onboarding a new business

No code changes are needed:

```bash
npm run onboard -- --name "Green Field Arena" --username greenfield --password "Secret123" \
  --owner-name "Ravi" --phone 9876543210 --prefix GF \
  --wa-phone-number-id 1234567890 --wa-token EAAG... \
  --config client.json
```

`client.json` may hold any setting, for example `{ "upi_id": "greenfield@okaxis", "open_time": 360, "close_time": 1440, "base_price": 1200, "advance_amount": 300 }`. Times are minutes after midnight. Everything can be changed later in the app under **Settings**.

Reset or create an owner login with `npm run create-owner -- <username> <password> [business-slug]`.

Each business can have its own WhatsApp number: `--wa-phone-number-id` and `--wa-token`, with the token stored encrypted. If a business has none, it falls back to `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_TOKEN` (single-business setups).

---

## Connecting real WhatsApp (Meta Cloud API)

1. Create a Meta app (type *Business*) at <https://developers.facebook.com> and add the **WhatsApp** product.
2. In **WhatsApp → API Setup**, note the **Phone number ID**. For production, create a **System User** with `whatsapp_business_messaging` permission and generate a **permanent token**.
3. Copy the **App secret** (App settings → Basic).
4. Set these in `.env`:
   ```ini
   WHATSAPP_MODE=cloud
   WHATSAPP_TOKEN=EAAG...
   WHATSAPP_PHONE_NUMBER_ID=1234567890
   WHATSAPP_APP_SECRET=...
   WHATSAPP_VERIFY_TOKEN=any-random-string
   PUBLIC_BASE_URL=https://your-domain
   ```
5. In **WhatsApp → Configuration → Webhook**, set the callback URL to `https://<your-domain>/webhooks/whatsapp` and the verify token to `WHATSAPP_VERIFY_TOKEN`. Then **subscribe to `messages`**.
6. Message your business number "hi".

**24-hour rule.** Free-form messages are only allowed within 24 hours of the customer's last message. Create two approved *utility* templates and set their names:

| Variable | Body parameters |
|---|---|
| `WHATSAPP_REMINDER_TEMPLATE` | `{{1}}` name, `{{2}}` turf, `{{3}}` date, `{{4}}` time |
| `WHATSAPP_CONFIRMATION_TEMPLATE` | `{{1}}` name, `{{2}}` turf, `{{3}}` booking ID, `{{4}}` date and time |

Without templates, Cloudex still sends the normal message. WhatsApp delivers it only inside the 24-hour window.

---

## Payments

- **UPI (default, no gateway fees).** Set the UPI ID, and optionally a QR image, in **Settings → Payment settings**. Customers get a tap-to-pay link and a payment page. They reply with a screenshot or UTR, and the payment appears under **Payments → To verify**. The owner checks their bank or UPI app, then taps **Verify** (the customer is confirmed on WhatsApp) or **Reject** (the customer is asked to pay again and the hold is extended).
- **Razorpay (optional, automatic).** Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. In the Razorpay dashboard, add a webhook to `https://<your-domain>/webhooks/razorpay` for `payment_link.paid`.
- The advance is a fixed amount per booking (**Settings → Booking rules**; 0 means confirm without an advance). The balance is collected at the turf and recorded from the booking or the Payments tab.

---

## Push notifications

The VAPID keys used for web push are generated on first start and stored in the database, so push works with no setup. To pin them, for example across several environments, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`.

On the owner's phone, open **Settings → Notifications → Turn on notifications**. Push needs HTTPS. On iPhone (iOS 16.4+), the app must first be added to the Home Screen.

---

## Production deployment

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

1. Serve over **HTTPS** with nginx, Caddy, or a platform with a persistent volume (Railway, Render, Fly.io). Point `DATABASE_PATH` at that volume.
2. Set a strong `APP_SECRET` (32+ random characters). In production the server **refuses to start** with a weak secret, missing WhatsApp credentials or app secret, or a non-HTTPS `PUBLIC_BASE_URL`.
3. Run **one instance**: SQLite plus the in-process scheduler for holds, reminders, completion, retries and backups.
4. Remove `OWNER_PASSWORD` from `.env` after the first start.
5. Copy `data/backups/` off the server regularly, or stream the database with Litestream.
6. Owners open `https://<your-domain>/app/` on their phone and choose **Add to Home Screen**.

### Moving to PostgreSQL later

The data layer is written to make this a mechanical change:

- every query goes through `all`/`get`/`run`/`tx` in `src/db/index.ts`
- every query uses plain SQL with `?` placeholders and is scoped by `tenant_id`
- the schema lives in numbered migrations (`src/db/migrations.ts`)

To switch:

1. Implement those four functions on `pg`, with `BEGIN` plus row locks, and keep the `slot_locks` primary key as the overlap guard.
2. Translate the migrations: `INTEGER PRIMARY KEY` becomes `BIGSERIAL`, and the `CHECK` constraints carry over.
3. Move the scheduler to a single worker or a job queue.

---

## Project structure

```
public/app/            Owner PWA: no build step (ES modules, one CSS file)
  index.html  app.css  sw.js  manifest.webmanifest  icons/
  js/  main.js (router, live sync)  api.js  ui.js  components.js  actions.js  push.js
       screens/ home, bookings, booking, new-booking, slots, payments, settings, notifications, login
  simulator.html  js/simulator.js   Dev WhatsApp simulator (WHATSAPP_MODE=mock only)
src/
  index.ts  app.ts  config.ts  tenant.ts  types.ts
  api/          Owner REST API (router), validation, settings schema, simulator API
  auth/         Owners, sessions, CSRF, lockout
  bot/          WhatsApp flow: engine (routing, dedupe), flow (steps), messages, session
  db/           SQLite access, migrations (002 = Cloudex multi-tenant), slot units, demo seed
  services/     bookings, availability, pricing, payments, blocks, stats, notifications,
                events (live sync), tenants, settings, scheduler, backup, activity, effects
  whatsapp/     Cloud API client + mock transport, webhook parser/verification
  routes/       Public routes: health, signed payment page, QR, Razorpay webhook
scripts/        onboard, create-owner, seed, backup
test/           node:test suites (core, bot, http) + cross-process race worker
```

---

## Known limitations

- **Single instance:** SQLite and in-memory rate limits, SSE and per-customer queues assume one process. Run one instance per database.
- **One turf per business:** the schema supports several turfs per tenant, but the app and WhatsApp flow manage the first active turf only.
- **Manual UPI verification:** this is intentional. Only Razorpay payments are confirmed automatically.
- **Push notifications** need HTTPS and a browser that supports Web Push. In-app notifications and live updates always work.
- **Refunds** are recorded, not sent: Cloudex tracks refunds due and paid, but the owner pays the money back themselves.
- **No super-admin web console:** businesses are onboarded from the command line.
