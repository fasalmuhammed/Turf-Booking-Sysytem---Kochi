# How ClaudeX Turf Booking works

**Customers book a turf slot on WhatsApp. The turf owner watches and manages every booking from the ClaudeX Turf Android app.**

This page describes the system as it is today: the parts, how a booking moves through them, how to run it, and how to build the Android app. For what is still left to do, see [HANDOFF.md](HANDOFF.md).

---

## 1. The parts

```
 Customer's WhatsApp ──► Meta WhatsApp Cloud API ──► ngrok (HTTPS) ─┐
                                                                    │
 WhatsApp simulator (browser, for testing) ─────────────────────────┤
                                                                    ▼
                                         ┌─────────────────────────────────────┐
                                         │ Backend: Node.js + Express          │
                                         │  - rule-based WhatsApp bot          │
                                         │  - booking engine (no double booking)│
                                         │  - REST API (/api) + Socket.IO      │
                                         │  - scheduler (holds, reminders)     │
                                         │ SQLite database (one file)          │
                                         └─────────────────────────────────────┘
                                                     ▲            │
                                     REST (JWT)      │            │ live events (Socket.IO)
                                                     │            ▼                + Expo push
                                         ┌─────────────────────────────────────┐
                                         │ ClaudeX Turf owner app (Android)    │
                                         │ React Native + Expo                 │
                                         └─────────────────────────────────────┘
```

| Part | Folder | What it does |
|---|---|---|
| Backend | `backend/` | Runs the bot, stores bookings and payments, serves the API the owner app uses, and pushes live updates. One backend serves both WhatsApp and the app. |
| Owner app | `owner-app/` | The Android app the turf owner uses: Home, Bookings, Slots, Payments and Settings tabs. |
| WhatsApp simulator | `whatsapp-simulator/` | A chat page that behaves like WhatsApp, so the full flow can be tested without a Meta account. Served by the backend at `/simulator/`. |
| Scripts | `scripts/`, `backend/scripts/` | Demo reset, end-to-end demo, owner creation, backups. |

`WHATSAPP_MODE` in `backend/.env` chooses where customer messages come from:

| Mode | Customer messages come from | Needs |
|---|---|---|
| `simulator` | The simulator page in a browser | Nothing |
| `cloud` | Real WhatsApp, through Meta's Cloud API | A Meta app, a phone number ID and token, and an HTTPS URL (ngrok) |

Both modes use the same bot, booking engine and database.

## 2. A booking, start to finish

1. **Customer says "hi".** The bot replies with buttons: *Book a Slot*, *My Bookings*, *Contact Owner*.
2. **Picks the ground and sport** (only asked when there is more than one choice), for example *7s Football* or *5s Box Cricket*, with each ground's price.
3. **Picks a date, then a slot.** The bot lists only that ground's free slots, in Asia/Kolkata time.
4. **Confirms the summary.** The slot is now **held** for the customer (10 minutes by default, `BOOKING_HOLD_MINUTES`). Nobody else can take it while the hold lasts. The booking appears in the owner app straight away.
5. **Pays the advance by UPI.** The bot sends a payment link with the turf's UPI ID and the advance: a fixed amount (₹300 by default) or a percentage of the total, such as 25%. Without a UPI ID set, the bot tells the customer the turf will share payment details. The customer pays in any UPI app, then sends the UPI reference number or a screenshot.
6. **Owner verifies.** The app shows the payment under *Payments* with an alert. The owner checks the money arrived in their own UPI app, then taps **Verify & confirm**, or **Reject**.
7. **Customer gets "Booking Confirmed"** on WhatsApp with the booking ID, for example `PZ1006`. A reminder is sent before the game.

If the hold runs out before payment, the booking **expires** and the slot frees itself. The scheduler checks every 30 seconds.

**Booking statuses:** `held` → `pending_payment` → `pending_verification` → `confirmed` → `completed`, or `cancelled` / `expired`.

**Grounds.** A business can have several grounds (for example a 7s and a 5s). Each ground has its own slots, so the 7s and the 5s can be booked at the same hour. Each ground can also have its own hourly, peak-hour and weekend price. The weekend price applies all day on Saturday and Sunday. Opening hours, slot length and policies are shared by all grounds.

**No double booking.** Every booking change runs in a database transaction with slot locks, so two customers, or a customer and the owner, can never get the same slot. A second tap on *Verify* does nothing.

**The owner can also:** add walk-in bookings, block or unblock slots (per ground), cancel or reschedule, record balance payments and refunds, and change each ground's prices, the hours, the advance and the UPI ID.

## 3. Payments

- **Manual UPI verification, no payment gateway, no fees.** The money goes straight to the turf's UPI ID. The app only records what the owner has verified.
- The **balance** (total minus advance) is tracked per booking and can be collected at the turf.
- **Demo payments.** In simulator mode, the *Simulate payment* button creates a fake UPI reference starting with `99`. These payments are marked `simulated` and labelled *Demo payment · not real money* in the app.

## 4. How the app stays up to date

- **REST API.** The app loads everything from `/api/...` with the owner's sign-in token (JWT). It never holds WhatsApp or server secrets.
- **Live updates (Socket.IO).** When anything changes, the backend sends a small event to that business's owners only: `booking:created`, `booking:updated`, `booking:confirmed`, `booking:cancelled`, `slot:updated`, `payment:submitted`, `payment:verified`, `dashboard:updated`, `notification:new`, `settings:updated`. The app then re-fetches the affected screen. The green **Live** dot on Home shows the connection is up.
- **Fallback.** If the live connection drops, the app re-fetches over REST every 20 seconds and reconnects on its own. Pull down on any screen to refresh by hand.
- **Alerts.** While the app is open, new bookings and payments show as an in-app banner and badges. Push notifications while the app is closed use Expo's push service. They need the APK plus a Firebase (FCM) key added to an Expo project, which is not set up yet.

## 5. Signing in and the server address

- The owner signs in with a username and password. Passwords are stored as bcrypt hashes. After 5 wrong attempts the login is locked for a while.
- The sign-in token is kept in the phone's secure storage. Signing out, or changing the password, ends the session on the server too.
- **Server address.** The app has a built-in address (the computer's Wi-Fi IP, port 3000). Under the sign-in form, the line *Connected to …* shows it, and **Change** lets the owner type a different one, such as a new Wi-Fi IP, an ngrok URL or a server. The app checks that a ClaudeX backend answers there before saving. The address can be changed only while signed out; Settings → Server shows the current one.

## 6. Running it

Requirements: Node.js 22.13+ (tested on 24), and an Android phone on the same Wi-Fi as the computer.

```bash
npm run install:all                     # first time only
cp backend/.env.example backend/.env    # first time only; set JWT_SECRET and OWNER_* values
```

**Demo (safe to play with).** This uses `backend/data/demo.sqlite`, never the real data. Login: `demo` / `Demo12345`.

```bash
npm run demo:reset      # fresh demo business with sample bookings
npm run demo            # backend on port 3000, simulator mode
```

**Real data:** `npm run backend`, which uses `backend/data/turf.sqlite`.

Then:

| What | How |
|---|---|
| Play the customer | Open http://localhost:3000/simulator/ and type **hi** |
| Owner app, installed | Install the APK (section 7) and sign in |
| Owner app, during development | `npm run app:env && npm run app`, then scan the QR with **Expo Go** |
| Check the server | http://localhost:3000/health |
| Scripted 11-step demo | `npm run e2e` (needs `npm run demo` running) |

The phone reaches the backend over Wi-Fi, so this computer must stay on. Guest or office Wi-Fi networks often block phones from reaching computers. If the app can't connect, open `http://<computer-ip>:3000/health` in the phone's browser to check.

### Setting up a client business

Each client gets a **profile** and **their own database**, so clients never mix with each other or with the demo.

1. Copy `backend/clients/example.json` to `backend/clients/<client>.json` and fill it in from the client's answers: business name, owner login, grounds (name, short name, sports, prices) and settings (hours, booking length, booking window, advance, policies). Times are minutes after midnight: 6 AM = 360, 11 PM = 1380. Put anything still missing under `todo`.
2. `npm run client:setup -- <client>` creates `backend/data/<slug>.sqlite`. Add `--sample` for a few fake bookings to show in a demo. Add `--reset` to start over; the old database is moved to `backend/data/backups/`.
3. `npm run client -- <client>` starts the backend on that database, in simulator mode unless the profile says `"whatsappMode": "cloud"`.

Client profiles hold the client's details and the owner's password, so git ignores them (only `example.json` is committed). Copy them to another PC by hand, like `.env`.

### Real WhatsApp (cloud mode)

Run `ngrok http 3000`, put the Meta values and the ngrok URL into `backend/.env`, set `WHATSAPP_MODE=cloud`, then register `https://<ngrok-url>/webhook/whatsapp` in Meta's dashboard. The full steps are in [whatsapp-cloud-api.md](whatsapp-cloud-api.md). This mode is built and tested with Meta-format messages, but **not yet tested with a real Meta account**.

## 7. The Android app (APK)

- **Name:** ClaudeX Turf
- **Package:** `com.claudex.owner`
- **CPU:** 64-bit ARM (practically every phone from the last several years)
- **Sign-in screen:** "Turf Booking System · by ClaudeX"
- The current test build is `owner-app/dist/ClaudeX-Turf.apk`. It is not committed to git, because built files and secrets are never committed.

**Installing on a phone:** copy the APK to the phone, or serve it over Wi-Fi and open the link in the phone's browser. Open the file, allow installs from that app if Android asks, and choose *Install anyway* if Play Protect warns. The warning appears because the app is not from the Play Store.

The test build is signed with a development key. That's fine for testing; the Play Store needs a proper release key (EAS can create one).

### Option A: build in Expo's cloud (simplest, needs a free Expo account)

```bash
cd owner-app
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest build -p android --profile preview      # installable APK
```

The `preview` profile in `eas.json` sets the built-in server address (`EXPO_PUBLIC_API_URL`). Change it there before building for a different server.

### Option B: build on a Windows computer (no account)

The tools are portable, so nothing installs system-wide. On the build computer they are in `C:\Users\<you>\android-build`.

1. **One-time setup.** Download **JDK 17** (Microsoft OpenJDK zip) and the **Android command-line tools** zip from Google into that folder. Then install the SDK parts:
   ```bash
   sdkmanager --sdk_root=<sdk> --licenses
   sdkmanager --sdk_root=<sdk> "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
   ```
2. **Copy the app to a short path.** Windows limits file paths to 260 characters, and React Native's C++ build goes past that from a deep folder such as the Desktop. Copy `owner-app` to `C:\cx\owner-app`, leaving out build caches:
   ```powershell
   $src = "<repo>\owner-app"
   robocopy $src C:\cx\owner-app /MIR /XD .cxx .gradle .expo "$src\dist" "$src\android\build" "$src\android\app\build"
   ```
3. **Generate the Android project and build:**
   ```bash
   cd C:\cx\owner-app
   npx expo prebuild --platform android --no-install
   echo sdk.dir=C:/Users/<you>/android-build/sdk > android/local.properties
   # set JAVA_HOME=<...>\android-build\jdk17 and ANDROID_HOME=<...>\android-build\sdk
   cd android
   gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
   ```
   The first build takes 15–45 minutes; later builds are faster. The output is `android/app/build/outputs/apk/release/app-release.apk`.

Two settings make this work. Both live in `owner-app/app.config.js`, never in the generated `android/` folder, which is rebuilt each time:
- **Plain `http://` allowed (test builds only).** Android blocks plain HTTP in installed apps by default. Test builds allow it so the phone can reach the computer over Wi-Fi. Production builds (`EAS_BUILD_PROFILE=production`) keep it blocked and need an `https://` server.
- **`CMAKE_OBJECT_PATH_MAX=250` (Windows only).** This makes CMake shorten long object-file names. Without it, the build fails with *Filename longer than 260 characters*.

### Moving the backend to another computer

The app only talks to a backend; it holds no bookings itself. To use a different computer:
1. Set up and start the backend there (section 6).
2. In the app, sign out, tap **Change** on the sign-in screen and enter `<that-computer's-IP>:3000`. No reinstall is needed.
3. To keep the existing bookings, copy `backend/data/turf.sqlite` and `backend/data/media/` to the new computer by hand, never through git. Without them, the backend starts a new empty business using the `OWNER_*` login in its `.env`.

A new APK is needed only when the app's own code changes. A local build with the steps above uses the Expo template's standard development key, so it should install over the current app. An EAS-built APK uses a different key, so uninstall the old app first; no data is lost because it all lives on the backend.

## 8. Data and safety

- **Database:** `backend/data/turf.sqlite` holds the real data; the demo uses `demo.sqlite`. Schema changes are added as new migrations, and the database is **backed up automatically before every migration** into `backend/data/backups/`. `npm --prefix backend run backup` makes a backup by hand.
- **Every query is limited to one business**, so a single backend can serve several turfs.
- **Secrets** (WhatsApp token, Meta app secret, `JWT_SECRET`) live only in `backend/.env`, which git ignores. The app holds only the owner's sign-in token. Databases, backups, payment screenshots and APKs are never committed either.
- **Webhook calls** from Meta are checked against their signature, and repeated messages are ignored.

## 9. What has been tested

| Tested | How |
|---|---|
| Backend: auth, bot flow, bookings, holds, concurrency, payments, sockets, webhook, settings, several grounds, weekend and percentage pricing | 66 automated tests (`npm test`) |
| Full 11-step booking flow, including live events to the app | `npm run e2e` against a running backend |
| Owner app on a real Android phone, connected to the live backend with real data on screen | Expo Go, 8 Dec 2026 |
| Standalone APK installs and works on a real Android phone | Local Windows build installed on the owner's phone, signed in and showing live data, 8 Dec 2026. Name, package, CPU, signature and built-in server address were also checked |

| Not tested yet | Why |
|---|---|
| Real WhatsApp messages (cloud mode) | Needs the client's Meta app, token and ngrok |
| Push notifications with the app closed | Needs an Expo project plus a Firebase key |
| Real UPI money | By design the system only records payments; verification is manual |

## 10. Where to change things

| To change… | Look in |
|---|---|
| Bot messages and flow | `backend/src/services/whatsapp/bot/` |
| Booking rules (holds, statuses, cancel, reschedule) | `backend/src/services/booking/` |
| Prices, hours, UPI ID, policies (defaults and validation) | `backend/src/services/settings.ts`, `settings-schema.ts` |
| Grounds and their prices | `backend/src/services/grounds.ts`, pricing rules in `backend/src/services/booking/pricing.ts` |
| A client's setup | `backend/clients/<client>.json`, then `npm run client:setup` |
| Live events | `backend/src/services/notifications/events.ts`, `backend/src/sockets/` |
| App screens | `owner-app/app/` (tabs in `app/(tabs)/`) |
| App colors and components | `owner-app/tailwind.config.js`, `owner-app/components/` |
| App name, icon, package | `owner-app/app.json`, `owner-app/assets/` |
| Built-in server address | `owner-app/.env` (development), `owner-app/eas.json` (cloud builds) |
| Environment settings | `backend/.env` (template: `backend/.env.example`) |
