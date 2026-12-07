# Connecting the real WhatsApp Cloud API (free test number + ngrok)

This connects the bot to Meta's official WhatsApp Cloud API using the **free test phone number** Meta gives every developer app. No paid provider (WATI, AiSensy, Interakt) and no business verification is needed for testing.

Each turf business uses **its own** Meta app, phone number and server. ClaudeX never needs your credentials.

## 1. Create the Meta app

1. Go to <https://developers.facebook.com/apps>, then **Create app** → use case **Other** → type **Business**.
2. In the app dashboard, **Add product** → **WhatsApp** → **Set up**. Meta creates a test WhatsApp Business Account with a **test phone number**.
3. Open **WhatsApp → API Setup**. Copy:
   - **Temporary access token** → `WHATSAPP_ACCESS_TOKEN` (expires after 24 h; see step 6 for a permanent one)
   - **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`
   - **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`
4. Under **To**, click **Manage phone number list** and add your own WhatsApp number as a **test recipient**. Enter the code WhatsApp sends you. The test number can only message numbers on this list (up to 5).
5. **App settings → Basic → App secret → Show** → `META_APP_SECRET`.

## 2. Start a free ngrok tunnel

Meta must reach your computer over HTTPS.

```bash
# once: sign up at https://ngrok.com, then
ngrok config add-authtoken <your-ngrok-authtoken>
# every session (the backend listens on PORT, 3000 by default)
ngrok http 3000
```

Copy the `https://….ngrok-free.app` address. A free ngrok URL changes every time you restart ngrok. When it changes, update `PUBLIC_BASE_URL` and the Meta callback URL.

## 3. Configure the backend

`backend/.env`:

```
WHATSAPP_MODE=cloud
PUBLIC_BASE_URL=https://YOUR-NGROK-URL
WHATSAPP_ACCESS_TOKEN=EAAG…
WHATSAPP_PHONE_NUMBER_ID=1234567890
WHATSAPP_BUSINESS_ACCOUNT_ID=9876543210
WHATSAPP_VERIFY_TOKEN=pick-any-secret-string
META_APP_SECRET=abc123…
META_GRAPH_API_VERSION=v21.0
```

Restart the backend (`npm run backend`). On startup it warns if any of these are missing.

## 4. Register the webhook

Meta dashboard → **WhatsApp → Configuration → Webhook → Edit**:

| Field | Value |
|---|---|
| Callback URL | `https://YOUR-NGROK-URL/webhook/whatsapp` |
| Verify token | the same string as `WHATSAPP_VERIFY_TOKEN` |

Click **Verify and save**. The backend log prints `[webhook] verified by Meta`. Then, under **Webhook fields**, click **Manage** and **subscribe to `messages`**.

## 5. Test

From the WhatsApp number you added as a test recipient, send **hi** to the test number. The backend log shows `[webhook] text from …1234 → PlayZone Turf`, and the bot replies with the welcome message and buttons.

Walk through the demo scenario:

| # | Who | Step |
|---|---|---|
| 1 | Customer | Says hi; the bot greets with *Book a Slot / My Bookings / Contact Owner*. |
| 2 | Customer | Taps **Book a Slot**. |
| 3 | Customer | Picks a date from the list. |
| 4 | Customer | Picks a slot. |
| 5 | Bot | Shows the summary, then the **Pay ₹300 advance** button with a UPI link and the hold timer. |
| 6 | Owner app | Shows the held booking live. |
| 7 | Customer | Pays in any UPI app, then sends the 12-digit UPI reference or a screenshot. |
| 8 | Owner app | Shows *Payment to verify* (badge, banner, and push in a development build). |
| 9 | Owner | Checks their UPI app, then taps **Verify & confirm**. |
| 10 | Customer | Receives *Booking Confirmed* with the booking ID. |
| 11 | System | The slot shows as booked everywhere. A second verify does nothing, and nobody else can book that slot. |

Reminders are sent before the game (*Reminder timing* in settings).

## 6. Make it permanent (optional, still free)

- **Permanent token.** In Meta Business Settings → **System users**, add a system user with the *Admin* role. Assign it your app and WhatsApp account, then **Generate token** with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions. Put the result in `WHATSAPP_ACCESS_TOKEN`.
- **Fixed URL.** Use a free static ngrok domain (`ngrok http --url=your-name.ngrok-free.app 3000`), or deploy to a server (see [deployment.md](deployment.md)).
- **Your own number.** Add a real phone number in WhatsApp Manager and complete business verification. This is when Meta's per-conversation pricing starts. The test number stays free.
- **Messages outside 24 hours.** WhatsApp only allows free-form replies within 24 h of the customer's last message. For reminders sent later, create *utility* templates in WhatsApp Manager and set `WHATSAPP_REMINDER_TEMPLATE` / `WHATSAPP_CONFIRMATION_TEMPLATE`. Their parameters are listed in `backend/.env.example`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Meta says "The callback URL or verify token couldn't be validated" | Backend not running, wrong ngrok URL, or verify token mismatch. Check `curl https://YOUR-NGROK-URL/health`. |
| Log: `rejected request with invalid signature` | `META_APP_SECRET` is wrong. Use the app secret of the same app. |
| Log: `no business is linked to phone_number_id` | `WHATSAPP_PHONE_NUMBER_ID` differs from the number that received the message. |
| Bot replies fail with `WhatsApp API 401` | The temporary token expired. Generate a new one (or a permanent one). |
| Bot replies fail with error `131030` | The customer's number is not on the test recipient list. |
| No webhook calls at all | `messages` is not subscribed, or ngrok restarted with a new URL. |
