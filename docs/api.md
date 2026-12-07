# Backend API reference

Base URL: `EXPO_PUBLIC_API_URL`. All `/api` routes except login, logout and the simulator need `Authorization: Bearer <JWT>`. Errors are `{ "error": "message", "code": "…" }`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Health check (database, WhatsApp mode, time zone) |
| POST | `/api/auth/login` | `{username, password}` → `{token, expiresAt, owner, tenant, ops, unread, whatsappMode}` |
| POST | `/api/auth/logout` | Revokes the token's session |
| GET | `/api/me` | Profile of the signed-in owner |
| POST | `/api/auth/password` | `{current, next}`. Signs out other devices. |
| GET | `/api/dashboard` | Today's bookings, collections, free slots, payments to verify, upcoming bookings |
| GET | `/api/bookings?status=all\|pending\|confirmed\|completed\|cancelled&q=&date=` | Booking list |
| POST | `/api/bookings` | Manual booking `{date, start, slots, name, phone, paid?, method?, notes?, sendWhatsApp?}`. `Idempotency-Key` header supported. |
| GET | `/api/bookings/:id` | Detail with payments, history and allowed actions |
| POST | `/api/bookings/:id/cancel` | `{reason?, notifyCustomer?}` |
| POST | `/api/bookings/:id/reschedule` | `{date, start, notifyCustomer?}` |
| POST | `/api/bookings/:id/complete` | Mark as played |
| POST | `/api/bookings/:id/payments` | Record cash/UPI received `{amount, method, reference?}` |
| POST | `/api/bookings/:id/refund` | `{amount, reference?}` |
| GET | `/api/quote?start=&slots=` | Price for a start time and length |
| GET | `/api/customers/lookup?phone=` | Name of a returning customer |
| GET | `/api/slots?date=` | Slots of a day with state, booking and block info |
| POST | `/api/slots/block` | `{date, starts[], reason?}` |
| DELETE | `/api/slots/block/:id` | Unblock |
| GET | `/api/payments` | Overview, payments to verify, balances, refunds, history |
| POST | `/api/payments/:id/verify` | Confirm a submitted UPI payment (safe to repeat) |
| POST | `/api/payments/:id/reject` | `{reason}` |
| GET | `/api/payments/:id/proof` | Payment screenshot |
| GET / PUT | `/api/settings` | Business, payment, hours, alert settings |
| GET / POST / DELETE | `/api/settings/qr` | UPI QR image |
| GET | `/api/notifications` | Owner notifications + unread count |
| POST | `/api/notifications/read` | Mark all read |
| POST / DELETE | `/api/push-tokens` | `{token, platform}` Expo push token of this device |
| GET / POST | `/webhook/whatsapp` | Meta Cloud API webhook (verification + messages) |
| GET / POST | `/api/simulator/…` | WhatsApp simulator: `messages`, `send`, `media`, `pay`, `reset`. Only in `WHATSAPP_MODE=simulator`. |

## Socket.IO

Connect to the same host with `io(url, { auth: { token } })`. Invalid tokens get `connect_error: unauthorized`. Each owner joins only their own business's room.

| Event | When |
|---|---|
| `ready` | after connecting |
| `booking:created` | a slot was held on WhatsApp, or a manual booking was made |
| `booking:updated` | any booking change (sent with every booking event) |
| `booking:confirmed` | booking confirmed |
| `booking:cancelled` | cancelled, hold expired or released |
| `slot:updated` | availability changed (bookings, blocks, settings) |
| `payment:submitted` | customer sent a UPI reference or screenshot |
| `payment:verified` | owner verified a payment |
| `dashboard:updated` | totals may have changed |
| `notification:new` | new owner notification (`notificationId`) |
| `settings:updated` | settings changed |

Payload: `{ bookingId, action, notificationId, at }`. The app re-fetches over REST, which stays the source of truth. When the socket is down, the app polls every 20 s.
