import crypto from 'node:crypto';

/** First non-empty value among the given env names (new name first, legacy aliases after). */
function env(names: string | string[], fallback = ''): string {
  for (const name of Array.isArray(names) ? names : [names]) {
    const v = process.env[name];
    if (v !== undefined && v !== '') return v;
  }
  return fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const nodeEnv = env('NODE_ENV', 'development');
const port = Number(env('PORT', '3000'));

// "simulator" is the documented name; "mock" is kept for older .env files.
const rawMode = env('WHATSAPP_MODE', 'simulator').toLowerCase();
const whatsappMode: 'simulator' | 'cloud' = rawMode === 'cloud' ? 'cloud' : 'simulator';

const jwtSecret = env(['JWT_SECRET', 'APP_SECRET'], 'dev-insecure-secret');
// APP_SECRET signs payment links and encrypts stored WhatsApp tokens. When only
// JWT_SECRET is set, a separate key is derived from it so the two never coincide.
const appSecret = env('APP_SECRET') || crypto.createHmac('sha256', jwtSecret).update('claudex:app-secret').digest('hex');

export const config = {
  port,
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  publicBaseUrl: env('PUBLIC_BASE_URL', `http://localhost:${port}`).replace(/\/+$/, ''),
  timeZone: env(['TZ', 'TZ_NAME'], 'Asia/Kolkata'),
  databasePath: env('DATABASE_PATH', './data/turf.sqlite'),
  appSecret,
  backupKeepDays: Number(env('BACKUP_KEEP_DAYS', '14')),
  /** Comma-separated origins allowed to call the API from a browser (the Expo app on device sends no Origin). */
  corsOrigins: env('CORS_ORIGINS', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  jwt: {
    secret: jwtSecret,
    expiresIn: env('JWT_EXPIRES_IN', '7d'),
  },

  whatsapp: {
    mode: whatsappMode,
    // Defaults for single-business installs; each tenant can override them in the database.
    token: env(['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_TOKEN']),
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
    businessAccountId: env('WHATSAPP_BUSINESS_ACCOUNT_ID'),
    apiVersion: env(['META_GRAPH_API_VERSION', 'WHATSAPP_API_VERSION'], 'v25.0'),
    verifyToken: env('WHATSAPP_VERIFY_TOKEN', 'choose-a-verify-token'),
    appSecret: env(['META_APP_SECRET', 'WHATSAPP_APP_SECRET']),
    // Approved templates for messages sent outside the 24-hour service window.
    reminderTemplate: env('WHATSAPP_REMINDER_TEMPLATE'),
    confirmationTemplate: env('WHATSAPP_CONFIRMATION_TEMPLATE'),
    templateLang: env('WHATSAPP_TEMPLATE_LANG', 'en'),
  },

  razorpay: {
    keyId: env('RAZORPAY_KEY_ID'),
    keySecret: env('RAZORPAY_KEY_SECRET'),
    webhookSecret: env('RAZORPAY_WEBHOOK_SECRET'),
  },

  /** First business + owner account, created on first start of an empty database. */
  bootstrap: {
    businessName: env(['TURF_NAME', 'BUSINESS_NAME'], 'PlayZone Turf'),
    advanceAmount: Number(env('DEFAULT_ADVANCE_AMOUNT', '300')),
    holdMinutes: Number(env('BOOKING_HOLD_MINUTES', '10')),
    username: env(['OWNER_USERNAME', 'ADMIN_USERNAME'], 'owner'),
    password: env(['OWNER_PASSWORD', 'ADMIN_PASSWORD']),
  },
  seedDemoData: bool('SEED_DEMO_DATA', false),
};

export const razorpayEnabled = () => Boolean(config.razorpay.keyId && config.razorpay.keySecret);
export const isSimulator = () => config.whatsapp.mode === 'simulator';

export function assertProductionConfig(): string[] {
  const problems: string[] = [];
  const s = config.jwt.secret;
  if (s === 'dev-insecure-secret' || s.startsWith('change-me') || s.length < 24) {
    problems.push('JWT_SECRET must be a random string of at least 24 characters');
  }
  if (config.whatsapp.mode === 'cloud') {
    if (!config.whatsapp.appSecret) problems.push('META_APP_SECRET is missing (webhook signatures cannot be verified)');
    if (!config.whatsapp.token) problems.push('WHATSAPP_ACCESS_TOKEN is missing (replies cannot be sent)');
    if (!config.publicBaseUrl.startsWith('https://')) problems.push('PUBLIC_BASE_URL must be an https:// URL in cloud mode (your ngrok or server URL)');
  }
  return problems;
}
