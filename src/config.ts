function env(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
  port: Number(env('PORT', '3000')),
  isProduction: env('NODE_ENV', 'development') === 'production',
  isTest: env('NODE_ENV') === 'test',
  publicBaseUrl: env('PUBLIC_BASE_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  timeZone: env('TZ_NAME', 'Asia/Kolkata'),
  databasePath: env('DATABASE_PATH', './data/turf.db'),
  appSecret: env('APP_SECRET', 'dev-insecure-secret'),
  backupKeepDays: Number(env('BACKUP_KEEP_DAYS', '14')),

  whatsapp: {
    mode: env('WHATSAPP_MODE', 'mock') as 'mock' | 'cloud',
    // Defaults for single-business installs; each tenant can override both.
    token: env('WHATSAPP_TOKEN'),
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
    apiVersion: env('WHATSAPP_API_VERSION', 'v21.0'),
    verifyToken: env('WHATSAPP_VERIFY_TOKEN', 'choose-a-verify-token'),
    appSecret: env('WHATSAPP_APP_SECRET'),
    // Approved templates for messages sent outside the 24-hour service window.
    reminderTemplate: env('WHATSAPP_REMINDER_TEMPLATE'),
    confirmationTemplate: env('WHATSAPP_CONFIRMATION_TEMPLATE'),
    templateLang: env('WHATSAPP_TEMPLATE_LANG', 'en'),
  },

  push: {
    publicKey: env('VAPID_PUBLIC_KEY'),
    privateKey: env('VAPID_PRIVATE_KEY'),
    subject: env('VAPID_SUBJECT', 'mailto:owner@example.com'),
  },

  razorpay: {
    keyId: env('RAZORPAY_KEY_ID'),
    keySecret: env('RAZORPAY_KEY_SECRET'),
    webhookSecret: env('RAZORPAY_WEBHOOK_SECRET'),
  },

  /** First business + owner account, created on first start of an empty database. */
  bootstrap: {
    businessName: env('BUSINESS_NAME', 'PlayZone Turf'),
    username: env('OWNER_USERNAME', env('ADMIN_USERNAME', 'owner')),
    password: env('OWNER_PASSWORD', env('ADMIN_PASSWORD')),
  },
  seedDemoData: bool('SEED_DEMO_DATA', false),
};

export const razorpayEnabled = () => Boolean(config.razorpay.keyId && config.razorpay.keySecret);

export function assertProductionConfig(): string[] {
  const problems: string[] = [];
  if (config.appSecret === 'dev-insecure-secret' || config.appSecret.startsWith('change-me') || config.appSecret.length < 24) {
    problems.push('APP_SECRET must be a random string of at least 24 characters');
  }
  if (config.whatsapp.mode === 'cloud') {
    if (!config.whatsapp.appSecret) problems.push('WHATSAPP_APP_SECRET is missing (webhook signatures cannot be verified)');
    if (!config.publicBaseUrl.startsWith('https://')) problems.push('PUBLIC_BASE_URL must be an https:// URL in cloud mode');
  }
  return problems;
}
