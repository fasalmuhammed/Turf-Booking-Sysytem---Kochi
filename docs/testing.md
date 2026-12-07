# Testing

## Automated (no credentials needed)

```bash
npm test               # backend/tests: 62 tests
npm run typecheck      # backend and owner app
npm run demo           # terminal 1: demo backend (simulator mode)
npm run e2e            # terminal 2: scripted 11-step booking scenario incl. Socket.IO events
```

| Area | Covered by |
|---|---|
| Authentication | JWT login, bcrypt hashing, legacy scrypt upgrade, forged / expired / revoked tokens, lockout after 5 failures, password change signs out other devices (`tests/http.test.ts`) |
| WhatsApp simulator | full bot conversation through the real pipeline, media, reset, demo payments flagged `simulated` |
| Booking flow | greeting → date → slot → summary → payment → verification → confirmation (`tests/bot.test.ts`) |
| Availability and pricing | open hours, after-midnight slots, peak / early-bird prices, blocked slots (`tests/core.test.ts`) |
| Concurrent bookings | two processes racing for one slot: exactly one wins |
| Hold expiry | lapsed holds release the slot and tell the customer |
| Payment verification | verify, reject, duplicate verify is safe, idempotent retries |
| Real-time sync | Socket.IO handshake rejects bad tokens, named events reach only the owning business, reconnection after a drop |
| Manual booking | owner-created bookings, double-booking refused (409) |
| Cancel / reschedule / refund | owner actions with WhatsApp notices |
| Webhook | Meta verification handshake, HMAC signature check, routing by phone number id, duplicate message ids ignored |
| Invalid input | settings validation (UPI ID, URLs, hours, slot length), bad phone numbers, weak passwords, missing fields |
| API connectivity | `/health`, CORS, 401 on unknown paths behind login |

## Verified manually during development

- `expo export` builds the Android bundle (Hermes) and the web bundle without errors. `expo-doctor` passes 20/20.
- The web build of the owner app was driven in headless Edge against the demo backend. All screens rendered with real data.
- A booking made in the simulator while the app was open updated Home, the payments badge and the notification badge **without reloading**.

## Needs your hardware or credentials (not tested by us)

- **Expo Go on your physical Android phone.** Scan the QR from `npm run app`. The app is built for it, but we did not have your phone.
- **Remote push notifications.** Need a development build or APK with an EAS project id (`eas init`). In-app live alerts work in Expo Go.
- **Real WhatsApp Cloud API.** Webhook verification and signatures are covered by tests with Meta-format payloads. Live delivery to and from Meta's test number needs your Meta app credentials and an ngrok URL ([whatsapp-cloud-api.md](whatsapp-cloud-api.md)).
- **Real UPI money.** Payments are verified manually by the owner. Simulator payments are labelled *Demo payment · not real money*.

## Manual checklist on a phone

1. Sign in, then kill and reopen the app. You should still be signed in (SecureStore).
2. Turn Wi-Fi off: the header shows *Offline* and screens show retry. Turn it on: *Live* returns and data refreshes.
3. Book in the simulator. A banner appears in the app; tap it to open the booking.
4. Payments → Verify. The simulator shows *Booking Confirmed*.
5. Slots → select two free slots → Block. They disappear from the WhatsApp slot list.
6. Bookings → + → create a walk-in for the same slot as an existing booking. You get a "not available" error.
7. Pull down on any screen to refresh.
