# ClaudeX Turf Booking

Customers book a turf slot through WhatsApp. The turf owner watches and manages every booking from an Android app.

- **WhatsApp bot** (rule-based, no AI): Greeting → Book → Date → Slot → Summary & UPI → owner verifies the payment → Confirmation. It uses the official Meta WhatsApp Cloud API, or a built-in simulator that needs no Meta account.
- **Owner app** (React Native + Expo) has five tabs: Home, Bookings, Slots, Payments, Settings. New bookings and payments appear live over Socket.IO.
- **Payments** are UPI with manual verification. The customer pays the turf's UPI ID; the owner checks their UPI app and taps *Verify*. No payment gateway, no fees.
- **Zero running cost** for development and testing: SQLite, a free ngrok tunnel, Meta's free test number, Expo Go.

```
backend/             Node.js + Express + SQLite + Socket.IO (TypeScript)
  src/config/        environment settings (with aliases for older .env names)
  src/routes/        REST routes, WhatsApp webhook, public pay page
  src/controllers/   request handlers
  src/middleware/    JWT auth, CORS, request log, errors, rate limits
  src/services/      booking/ payment/ notifications/ whatsapp/ (bot, Cloud API client), scheduler, settings
  src/database/      SQLite connection + migrations (records are migrated, never dropped)
  src/sockets/       Socket.IO server (JWT handshake, one room per business)
  src/server.ts      entry point
  tests/             66 automated tests (node:test)
  scripts/           demo reset, create owner, onboard business, backup
owner-app/           Expo SDK 58, TypeScript, Expo Router, NativeWind
  app/(auth)/        sign-in
  app/(tabs)/        index (Home), bookings, slots, payments, settings
  app/booking/       booking detail, new manual booking
  components/ services/ hooks/ context/ types/ utils/
whatsapp-simulator/  test chat page, served by the backend at /simulator/
scripts/             LAN IP helper, end-to-end demo script
docs/                WhatsApp Cloud API + ngrok, deployment, testing, API reference
```

How everything fits together, and how to build the Android app: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md). Handover notes and remaining work: [docs/HANDOFF.md](docs/HANDOFF.md).

## Requirements

- Node.js 22.13 or newer (tested on Node 24), npm
- An Android phone with **Expo Go** from the Play Store, on the same Wi-Fi as your computer
- For real WhatsApp: a free Meta developer account and a free ngrok account

## 1. Install

```bash
npm run install:all          # installs backend/ and owner-app/
cp backend/.env.example backend/.env
```

Edit `backend/.env`. At minimum set `JWT_SECRET` (any long random string) and `OWNER_USERNAME` / `OWNER_PASSWORD` for the first login. Leave `WHATSAPP_MODE=simulator` for now.

## 2. Run with the simulator (no Meta account needed)

Use either the demo data or your own database.

**Demo data.** This uses a separate `backend/data/demo.sqlite`, so your real bookings are never touched. The login is `demo` / `Demo12345`.

```bash
npm run demo:reset      # recreate the demo business, login and sample bookings
npm run demo            # backend on http://localhost:3000 in simulator mode
```

**Your own database** (`backend/data/turf.sqlite`):

```bash
npm run backend
```

Then:

| What | Where |
|---|---|
| Health check | http://localhost:3000/health |
| WhatsApp simulator (you play the customer) | http://localhost:3000/simulator/ |
| Scripted 11-step demo (backend must be running) | `npm run e2e` |

## 3. Run the owner app on your Android phone

```bash
npm run app:env         # writes your computer's LAN IP into owner-app/.env
npm run app             # starts Expo; a QR code appears
```

1. Open **Expo Go** on the phone and scan the QR code. The phone must be on the same Wi-Fi.
2. Sign in, with the demo login or your `OWNER_USERNAME`.
3. Open the simulator in your computer's browser and book a slot. Tap **Simulate payment**: it is a demo payment and no real money moves. The booking appears in the app at once with a *Demo payment · not real money* label. Tap **Verify & confirm**, and the simulated customer receives the WhatsApp confirmation.

If the phone cannot connect:
- Allow Node.js through the Windows firewall on private networks.
- Check that `owner-app/.env` has the right IP and the port from `backend/.env`.
- Or run `npx expo start --tunnel` from `owner-app/`.

Browser preview: run `npm --prefix owner-app run web`. This is for layout checks only; push notifications and screenshots of payment proof need the phone.

## 4. Real WhatsApp with Meta's test number + ngrok

Full walkthrough: [docs/whatsapp-cloud-api.md](docs/whatsapp-cloud-api.md). In short:

```bash
ngrok http 3000                                  # copy the https://….ngrok-free.app URL
```

In `backend/.env`:

```
WHATSAPP_MODE=cloud
PUBLIC_BASE_URL=https://YOUR-NGROK-URL
WHATSAPP_ACCESS_TOKEN=…        WHATSAPP_PHONE_NUMBER_ID=…
WHATSAPP_BUSINESS_ACCOUNT_ID=… META_APP_SECRET=…
WHATSAPP_VERIFY_TOKEN=any-string-you-choose
```

Then restart `npm run backend`.

In Meta → WhatsApp → Configuration:
1. Set the callback URL to `https://YOUR-NGROK-URL/webhook/whatsapp` and the verify token to the same string as `WHATSAPP_VERIFY_TOKEN`.
2. Subscribe to **messages**.
3. Add your own WhatsApp number as a test recipient, then send "hi" to the test number.

## 5. Push notifications

| Where the app runs | Alerts |
|---|---|
| Inside Expo Go | In-app live banners and badges over Socket.IO. Expo Go on Android cannot receive remote push (since SDK 53). |
| Development build or APK | Remote push, even when the app is closed. Needs a free Expo account. |

To build with remote push (from `owner-app/`):
1. `npx eas-cli@latest login`
2. `npx eas-cli@latest init`, which adds the project id.
3. `npx eas-cli@latest build -p android --profile development` (or `--profile preview` for an installable APK).

The backend sends through Expo's free push service.

## 6. Tests

```bash
npm test                # backend: 66 tests (auth, bot, booking, grounds, concurrency, sockets, webhook…)
npm run typecheck       # backend + owner app
```

What is covered, and what still needs real credentials: [docs/testing.md](docs/testing.md).

## Security notes

- The mobile app holds only the owner's JWT, in the phone's secure storage. WhatsApp tokens, `JWT_SECRET` and `META_APP_SECRET` exist only in `backend/.env`, which is git-ignored.
- Passwords use bcrypt. Older scrypt hashes are upgraded on the next login.
- Logins are rate-limited and locked after 5 failures.
- A session (JWT) is revoked on logout and on password change.
- Webhook calls are checked against Meta's `X-Hub-Signature-256`, and duplicate message ids are ignored.
- Every query is scoped to the signed-in owner's business.
- Each turf business uses its own Meta app, number and server. Nothing depends on ClaudeX-owned credentials.

## Production (later)

Linux VPS with PM2 and Nginx, persistent SQLite and daily backups: [docs/deployment.md](docs/deployment.md).
