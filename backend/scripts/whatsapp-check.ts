/**
 * Checks the WhatsApp Cloud API setup end to end, without sending any customer message:
 * the .env values, the access token and phone number at Meta, the webhook subscription,
 * which business the number routes to, and (if the backend is running) the public URL.
 *
 *   npm run whatsapp:check                       default database (data/turf.sqlite)
 *   npm run whatsapp:check -- playmakers         a client's database (clients/playmakers.json)
 *   npm run whatsapp:check -- playmakers --link  also link the phone number ID to that business
 *   npm run whatsapp:check -- --subscribe        also subscribe this app to the WhatsApp account's webhooks
 */
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
// A client name loads that client's profile and database before the config is read.
if (args.some((a) => !a.startsWith('--'))) await import('./client-env.js');
process.env.WHATSAPP_MODE = 'cloud';

const { config } = await import('../src/config/index.js');
const { closeDatabase, openDatabase } = await import('../src/database/index.js');
const { listTenants, tenantForPhoneNumberId, updateTenantWhatsApp } = await import('../src/services/tenants.js');

const wa = config.whatsapp;
let failures = 0;
const ok = (msg: string) => console.log(`  ✅ ${msg}`);
const bad = (msg: string, fix?: string) => {
  failures++;
  console.log(`  ❌ ${msg}${fix ? `\n     → ${fix}` : ''}`);
};
const note = (msg: string) => console.log(`  ℹ️  ${msg}`);
const mask = (s: string) => (s.length > 8 ? `${s.slice(0, 4)}…${s.slice(-2)}` : s ? '(set)' : '(empty)');

async function graph(path: string, init: RequestInit = {}) {
  const res = await fetch(`https://graph.facebook.com/${wa.apiVersion}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${wa.token}` },
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string; code?: number } };
  return { res, json };
}

console.log(`\nWhatsApp Cloud API check (Graph ${wa.apiVersion}, database ${config.databasePath})\n`);

/* 1. configuration */
console.log('1. backend/.env');
if (wa.token) ok(`access token ${mask(wa.token)}`);
else bad('WHATSAPP_ACCESS_TOKEN is empty', 'paste the token from Meta → WhatsApp → API Setup');
if (wa.phoneNumberId) ok(`phone number ID ${wa.phoneNumberId}`);
else bad('WHATSAPP_PHONE_NUMBER_ID is empty');
if (wa.businessAccountId) ok(`WhatsApp Business Account ID ${wa.businessAccountId}`);
else note('WHATSAPP_BUSINESS_ACCOUNT_ID is empty (only needed for the subscription check)');
if (wa.appSecret) ok(`app secret ${mask(wa.appSecret)}`);
else bad('META_APP_SECRET is empty: the backend will reject every webhook call in cloud mode', 'Meta → App settings → Basic → App secret');
if (wa.verifyToken && wa.verifyToken !== 'choose-a-verify-token') ok('verify token is set');
else bad('WHATSAPP_VERIFY_TOKEN is the placeholder', 'set any random string and type the same one into Meta');
if (config.publicBaseUrl.startsWith('https://')) ok(`public URL ${config.publicBaseUrl}`);
else bad(`PUBLIC_BASE_URL is ${config.publicBaseUrl}`, 'set it to your https ngrok URL (Meta only calls https)');

/* 2. Meta */
console.log('\n2. Meta Graph API');
if (wa.token && wa.phoneNumberId) {
  try {
    const { res, json } = await graph(`${encodeURIComponent(wa.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`);
    if (res.ok) ok(`token works; number ${json.display_phone_number} (“${json.verified_name}”)`);
    else if (res.status === 401 || json.error?.code === 190) bad('Meta rejected the access token (expired?)', 'temporary tokens last 24 h: generate a new one, or a permanent system-user token');
    else bad(`Meta: ${json.error?.message ?? res.status}`, 'check that WHATSAPP_PHONE_NUMBER_ID belongs to this app');

    if (wa.businessAccountId) {
      // The app the token belongs to: it must be among the WhatsApp account's subscribed apps.
      const me = await graph('app?fields=id,name');
      const appId = String(me.json.id ?? '');
      const subs = await graph(`${encodeURIComponent(wa.businessAccountId)}/subscribed_apps`);
      const apps = ((subs.json.data as { whatsapp_business_api_data?: { name?: string; id?: string } }[] | undefined) ?? []).map((a) => a.whatsapp_business_api_data ?? {});
      const listed = apps.map((a) => a.name ?? a.id).join(', ') || 'none';
      if (!subs.res.ok) bad(`subscribed_apps: ${subs.json.error?.message ?? subs.res.status}`);
      else if (appId && apps.some((a) => a.id === appId)) ok(`${me.json.name} is subscribed to this WhatsApp account’s webhooks`);
      else if (flags.has('--subscribe')) {
        const r = await graph(`${encodeURIComponent(wa.businessAccountId)}/subscribed_apps`, { method: 'POST' });
        if (r.res.ok) ok(`subscribed ${me.json.name ?? 'this app'} to the WhatsApp account’s webhooks`);
        else bad(`subscribe failed: ${r.json.error?.message ?? r.res.status}`);
      } else bad(`${me.json.name ?? 'this app'} is not subscribed to this WhatsApp account (subscribed: ${listed})`, 'run again with --subscribe');
    }
  } catch (err) {
    bad(`could not reach graph.facebook.com: ${(err as Error).message}`);
  }
} else note('skipped (token or phone number ID missing)');

/* 3. routing */
console.log('\n3. Which business answers this number');
openDatabase(config.databasePath);
try {
  const tenants = listTenants();
  const t = tenantForPhoneNumberId(wa.phoneNumberId);
  if (!t) bad(`no business would answer messages to ${wa.phoneNumberId}`, `run again with --link and a client name (businesses: ${tenants.map((x) => x.slug).join(', ')})`);
  else if (t.wa_phone_number_id === wa.phoneNumberId) ok(`${t.name} (linked)`);
  else if (flags.has('--link') && tenants.length === 1) {
    updateTenantWhatsApp(t.id, wa.phoneNumberId);
    ok(`${t.name} (now linked to ${wa.phoneNumberId})`);
  } else ok(`${t.name} (only business in this database; run with --link to make it explicit)`);
} finally {
  closeDatabase();
}

/* 4. public URL → running backend */
console.log('\n4. Webhook through the public URL (needs the backend and ngrok running)');
if (config.publicBaseUrl.startsWith('https://')) {
  const base = `${config.publicBaseUrl}/webhook/whatsapp`;
  const headers = { 'ngrok-skip-browser-warning': '1' };
  try {
    const challenge = `claudex-${Date.now()}`;
    const q = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': wa.verifyToken, 'hub.challenge': challenge });
    const v = await fetch(`${base}?${q}`, { headers, signal: AbortSignal.timeout(10_000) });
    const text = await v.text();
    if (v.ok && text === challenge) ok('verification handshake works (Meta’s “Verify and save” will pass)');
    else if (v.status === 403) bad('the backend refused the verify token', 'the running backend has a different WHATSAPP_VERIFY_TOKEN: restart it after editing .env');
    else bad(`unexpected answer ${v.status} from ${base}`, 'is the backend running, and does ngrok forward to its port?');

    if (wa.appSecret) {
      const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
      const sig = 'sha256=' + crypto.createHmac('sha256', wa.appSecret).update(body).digest('hex');
      const p = await fetch(base, { method: 'POST', body, headers: { ...headers, 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, signal: AbortSignal.timeout(10_000) });
      if (p.ok) ok('signed POST accepted (app secret matches the running backend)');
      else bad(`signed POST answered ${p.status}`, 'restart the backend after editing META_APP_SECRET');
    }
  } catch (err) {
    bad(`could not reach ${base}: ${(err as Error).message}`, 'start the backend, then ngrok');
  }
} else note('skipped (PUBLIC_BASE_URL is not https)');

console.log(failures ? `\n${failures} problem(s) to fix.\n` : '\nAll good. Send "hi" to the test number from your WhatsApp.\n');
process.exitCode = failures ? 1 : 0;
