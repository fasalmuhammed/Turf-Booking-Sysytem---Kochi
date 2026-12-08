# ClaudeX Turf Booking: handoff for the next developer / AI agent

Read this first. It explains the goal, the rules you must keep, what is already built and verified, and what is left to do.

Repository: https://github.com/fasalmuhammed/Turf-Booking-Sysytem---Kochi (branch `main`, same commit as `claudex-expo`).
State at handoff: commit `c188aed` (7 Dec 2026).

---

## 1. Main aim

**Customers book turf slots through WhatsApp. Turf owners monitor and manage bookings through their mobile app.**

- **WhatsApp bot.** It is rule-based, with buttons and lists, and no AI. The flow is: Greeting → Book → Date → Slot → Summary & UPI → owner verifies the payment → Confirmation.
- **Owner app.** It runs on Android, built with React Native + Expo, and has 5 tabs: Home, Bookings, Slots, Payments, Settings. New bookings and payments appear live.
- **Payments.** These are UPI with **manual verification**. The customer pays the turf's UPI ID and sends the reference or a screenshot. The owner checks their UPI app and taps *Verify*. There is no payment gateway.
- **First market.** Turf owners in Kochi / India. Non-technical users, on phones, in Asia/Kolkata time.

## 2. Rules you must keep

These come from the client's spec. Do not break them.

1. **Zero cost** for now: no paid VPS, domain, Play Store account, automation provider, database, AI or payment gateway.
2. **No paid WhatsApp providers** (WATI, AiSensy, Interakt…). Use only the **official Meta WhatsApp Cloud API**.
3. **Rule-based bot only.** No LLM / AI APIs.
4. **No secrets in the mobile app.** WhatsApp tokens, `JWT_SECRET` and `META_APP_SECRET` live only in `backend/.env`. The app holds only the owner's JWT, kept in SecureStore.
5. **Never commit** `.env` files, databases (`*.sqlite`, `*.db`), backups or payment screenshots. `.gitignore` already covers them; keep it that way.
6. **Never invent credentials, and never claim the live WhatsApp integration works until it has been tested** with a real Meta app.
7. **Each client owns their own** Meta app, number and hosting. Nothing may depend permanently on ClaudeX-owned credentials.
8. **Preserve existing data.** Schema changes go in a **new** migration (append to `backend/src/database/migrations.ts`, never edit old ones). A backup is written automatically before migrating.
9. **Remove a dependency only after verifying** it is unused.
10. **Use stable, compatible versions.** In the app, always install with `npx expo install <pkg>`, never plain `npm install`, so versions match the Expo SDK.

## 3. Stack and layout

| Part | Technology |
|---|---|
| Backend | Node.js 22.13+ (tested on 24), TypeScript, Express 5, SQLite through built-in `node:sqlite`, Socket.IO 4.8, JWT (jsonwebtoken) + bcryptjs, tsx, node:test |
| Owner app | Expo SDK 58, React Native 0.88, React 19.3, TypeScript, Expo Router, NativeWind 4.2.7 + Tailwind 3.4, expo-secure-store, expo-notifications, socket.io-client |
| WhatsApp | Meta Cloud API (`WHATSAPP_MODE=cloud`) or the built-in simulator (`WHATSAPP_MODE=simulator`). Both share the same booking engine. |
| Dev tunnel | ngrok (free) |
| Production (later) | Linux VPS, PM2, Nginx, Let's Encrypt |

```
backend/src/
  config/            env settings; new names + aliases for old .env names
  routes/            index.ts (REST /api), webhook.routes.ts (/webhook/whatsapp), public.routes.ts (/health, /pay page)
  controllers/       auth, dashboard, bookings, slots, payments, settings, notifications, simulator
  middleware/        auth (JWT), cors, request-logger, errors, rate-limit
  services/booking/      bookings (state machine), availability, blocks, pricing, customers
  services/payment/      payments (UPI links, signed pay page, media)
  services/notifications/  notifications (Expo push), events (change bus → socket events)
  services/whatsapp/     client (Cloud API + simulator transport), webhook parsing, bot/ (engine, flow, messages, session)
  services/          auth.service, settings, tenants, stats, scheduler, effects, backup, activity
  database/          SQLite connection, migrations (now v3), demo seed
  sockets/           Socket.IO server
  server.ts          entry
backend/tests/       66 tests
backend/scripts/     demo, demo-reset, create-owner, onboard, seed, backup
owner-app/app/       (auth)/login, (tabs)/index|bookings|slots|payments|settings, booking/[id], booking/new, notifications
owner-app/           components/ services/ (api, socket, storage, notifications, config) context/ hooks/ types/ utils/
whatsapp-simulator/  test chat page, served at /simulator/ in simulator mode
scripts/             app-env.mjs (writes LAN IP into owner-app/.env), e2e-demo.mjs (11-step scenario)
docs/                whatsapp-cloud-api.md, deployment.md, testing.md, api.md, this file
```

## 4. What is already done and verified

| Area | Status |
|---|---|
| Monorepo restructure (backend / owner-app / whatsapp-simulator / scripts / docs) | Done |
| Multi-tenant backend: every query scoped per business | Done, tested |
| Booking engine | Done, tested. Holds with timer, no double booking (transactions + slot locks, tested across processes), statuses, cancel / reschedule / refund, reminders, idempotent payment actions. |
| JWT + bcrypt auth | Done, tested. Sessions can be revoked on logout or password change; old scrypt hashes upgrade on login; lockout after 5 failed logins. |
| Socket.IO real-time | Done, tested. JWT handshake, one room per business, named events, reconnection. The app polls REST every 20 s while offline. |
| WhatsApp Cloud API webhook (`GET`/`POST /webhook/whatsapp`) | Done, tested with Meta-format payloads: verify token, HMAC signature check, duplicate message ids ignored. **Not yet tested against real Meta.** |
| Simulator mode | Done, tested. Needs no credentials, has a "Simulate payment" button, and demo payments are flagged `simulated` and labelled in the app. |
| Expo push | Code done: token registration and sending via Expo's push service. **Not tested on a device.** |
| Owner app (all screens listed above) | Done. Typecheck clean, `expo-doctor` 20/20, Android and web bundles export. The web build was driven in a headless browser against a live backend, and live updates worked without a reload. Ran on a physical Android phone in Expo Go against a live backend, 8 Dec 2026. The standalone APK was installed on the owner's phone and works, 8 Dec 2026. |
| 11-step demo scenario | Passes in simulator mode (`npm run e2e`) |
| Demo data | Separate `backend/data/demo.sqlite`, created by `npm run demo:reset` (login `demo` / `Demo12345`, demo only) |
| Docs, `.env.example` files, PM2 config, `eas.json` | Done |
| Several grounds per business | Done, tested. Each ground has its own slots and prices (hourly, peak, weekend); the bot asks "ground and sport" when there is more than one choice; the app has a ground switcher on Slots and New booking, ground labels on bookings, and a Grounds and prices section in Settings. Advance can be a fixed amount or a percentage. |
| Client setup | `backend/clients/<client>.json` (git-ignored) + `npm run client:setup -- <client>` creates the client's own database; `npm run client -- <client>` runs it. First client: PLAYMAKERS, Kaloor (two grounds, 7s and 5s), set up from the owner's questionnaire; prices, UPI and policies they did not give are listed under `todo` in their profile. |
| Standalone Android app (APK) | Built locally on Windows, installed and working on a real phone: "ClaudeX Turf", `com.claudex.owner`, arm64, test-signed. Server address can be changed on the sign-in screen. How to build: [HOW-IT-WORKS.md](HOW-IT-WORKS.md) section 7 |

Removed on purpose: the old web owner app (PWA) and Web Push. They are still in git history at commit `627a1a0`.

## 5. Set up on a new machine

```bash
git clone https://github.com/fasalmuhammed/Turf-Booking-Sysytem---Kochi.git
cd Turf-Booking-Sysytem---Kochi
npm run install:all
cp backend/.env.example backend/.env      # set JWT_SECRET, OWNER_USERNAME, OWNER_PASSWORD
npm test                                  # expect 66/66
npm run demo:reset && npm run demo        # backend in simulator mode on PORT (default 3000)
# browser: http://localhost:3000/health and http://localhost:3000/simulator/
npm run e2e                               # in a 2nd terminal: 11-step scenario
npm run app:env && npm run app            # Expo; scan the QR with Expo Go (same Wi-Fi)
```

Notes:
- **Existing records.** The owner's real database (`backend/data/turf.sqlite`, 4 bookings and 5 payments at handoff) is **not in git**. If those records are needed on the new machine, the owner must copy the file over by hand, together with `backend/data/media/`. It is at schema v2 and migrates to v3 on first start, with an automatic backup; this migration was verified on a copy.
- **First owner account.** Without the copied database, the first start creates the business and owner from `OWNER_USERNAME` / `OWNER_PASSWORD` in `backend/.env`.
- **Phone can't connect.** Allow Node through the firewall on private networks, check the IP in `owner-app/.env` (rewrite it with `npm run app:env`), or use `npx expo start --tunnel`.

## 6. Remaining work (in priority order)

### A. Must do next (needs real hardware or credentials)

1. **Finish testing on the phone.** The app already runs on a real phone, in Expo Go and as the installed APK, with live data.
   - Go through every tab, then do the manual checklist in `docs/testing.md`.
   - Fix anything that looks or behaves wrong on a real device: keyboard covering inputs, safe areas, bottom sheets, Android back button.
2. **Connect the real WhatsApp Cloud API** with Meta's free test number, following `docs/whatsapp-cloud-api.md`.
   - Set up ngrok, fill `backend/.env`, set `WHATSAPP_MODE=cloud`, register the callback `https://<ngrok>/webhook/whatsapp` with the verify token, and subscribe to `messages`.
   - Run the 11-step scenario from a real WhatsApp number added as a test recipient.
   - Confirm that buttons, lists and the CTA payment link render correctly, that screenshots download (`/api/payments/:id/proof`), and that confirmation and reminder messages arrive.
   - Record the results honestly in `docs/testing.md`.
3. **Remote push notifications.** From `owner-app/`:
   - Run `npx eas-cli@latest init` to add the project id, add a Firebase (FCM V1) key to the Expo project, then build with `npx eas-cli@latest build -p android --profile preview` (free Expo account), or build locally as described in `docs/HOW-IT-WORKS.md`.
   - Install the build and confirm a push arrives with the app closed, and that tapping it opens the booking.
   - Expo Go on Android cannot receive remote push; this is expected and already explained in the app's Settings screen.

### B. Feature gaps in the owner app

The backend already supports all of these; only app screens are missing.

4. **Settings → Payments: UPI QR image.** Upload, preview and remove it, using `GET/POST/DELETE /api/settings/qr`. Add `expo-image-picker` (via `npx expo install`) and send a data URL.
5. **Settings: early-bird pricing.** Peak and weekend prices are per ground (Settings → Grounds and prices, peak hours under Hours). Early-bird is still settings-only: `early_bird_enabled`, `early_bird_start`, `early_bird_end`, `early_bird_price`.
6. **Settings → Policies.** The keys are `allow_customer_cancel`, `cancel_cutoff_hours`, `refund_on_cancel`, `allow_reschedule`, `reschedule_cutoff_hours`, `max_reschedules`, `booking_window_days`, `max_slots_per_booking`, `min_lead_minutes`, `reminder_hours_before`. Validation rules are in `backend/src/services/settings-schema.ts`.
7. **Lint.** Add ESLint for the app (`npx expo lint`) and fix any warnings.
8. **Optional.** Show payment screenshots in the web preview (currently native only, because the image needs the auth header).

### C. Later (production, client-paid or free tier)

9. **Permanent Meta token.** Create a system user token and use a fixed URL (a free static ngrok domain, or the VPS).
10. **Approved WhatsApp utility templates** for messages sent more than 24 h after the customer's last message. Set `WHATSAPP_REMINDER_TEMPLATE` and `WHATSAPP_CONFIRMATION_TEMPLATE`.
11. **Deploy to a Linux VPS.** Follow `docs/deployment.md`: PM2 (`backend/ecosystem.config.cjs`, single instance), Nginx with WebSocket upgrade for `/socket.io/`, HTTPS, off-server backups.
12. **Release APK** (`eas build --profile preview`) with `EXPO_PUBLIC_API_URL` set to the server URL.
13. **Onboarding more businesses.** Currently done from the CLI (`npm --prefix backend run onboard`). An admin screen is out of scope unless asked for.

## 7. Conventions to follow

- **Times of day** are minutes after midnight of the *operating day*. Values of 1440 or more mean after midnight (1500 = 1:00 AM the next morning). Money is whole rupees (integers). Timestamps are epoch milliseconds. Dates are `YYYY-MM-DD` in Asia/Kolkata.
- **Tenant scope.** All tenant data access runs inside `runWithTenant(id, …)`, and services read the current business with `tid()`. Never query across tenants.
- **Booking statuses:** `held → pending_payment → pending_verification → confirmed → completed`, plus `cancelled` and `expired`. Payment statuses: `unpaid, pending_verification, partially_paid, paid, rejected, refunded`.
- **Real-time changes.** When a service changes data, it calls `emitChange(tenantId, {kind, action, bookingId})`. `services/notifications/events.ts` maps this to socket events: `booking:created/updated/confirmed/cancelled`, `slot:updated`, `payment:submitted/verified`, `dashboard:updated`, `notification:new`, `settings:updated`. Payloads carry only ids, and the app re-fetches over REST.
- **App data loading.** Use `hooks/useApi(path, events)`. It handles loading, error, pull-to-refresh and refetch on focus and on live events. Call the API through `services/api.ts` only, which handles the token, timeout and 401 → sign out.
- **Design.** Navy / white / emerald / greys, minimal and premium. Tokens are in `owner-app/tailwind.config.js` and `components/theme.ts`.
  - **Blue** is only for selection, links and the "now" marker, never for a status.
  - **Amber** means the owner must act (verify payment).
  - **Grey** means waiting on the customer.
  - **Emerald** buttons are for money-confirming actions (Verify, Book, Save).
  - Show status with pills, never coloured side stripes.
- **Env names.** Use the new names in `backend/.env.example`. Old names (`WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `TZ_NAME`, `WHATSAPP_MODE=mock`, `APP_SECRET`…) still work through aliases in `backend/src/config/index.ts`; don't remove them.

## 8. Definition of done

Run this on a real phone and a real WhatsApp number:

1. A customer messages the turf's WhatsApp number, books a slot through buttons and lists, and gets a UPI payment link with a hold timer.
2. The booking appears instantly in the owner app.
3. The customer pays and sends the UPI reference or a screenshot. The owner gets an alert (push when the app is closed, an in-app banner when it is open).
4. The owner verifies in the app, and the customer gets "Booking Confirmed" on WhatsApp with the booking ID.
5. The slot can never be double-booked. A second verify is harmless, and lapsed holds free the slot automatically.
6. The owner can create walk-in bookings, block or unblock slots, cancel or reschedule, record balance payments and refunds, and edit settings, all from the phone.
7. `npm test` passes, and no secrets or databases are in git.

## 9. Before you finish any change

- `npm test` (backend) and `npm run typecheck` (both projects) are green.
- After app changes, `cd owner-app && npx expo-doctor` and `npx expo export --platform android` succeed.
- Update `docs/testing.md` with what you actually tested and what you did not.
- Do not commit secrets; check `git status` before committing.
