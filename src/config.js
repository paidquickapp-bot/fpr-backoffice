// All settings come from environment variables (see .env.example).
const path = require('path');
const fs = require('fs');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const env = (k, d = '') => (process.env[k] ?? d).trim();
module.exports = {
  port: Number(env('PORT', '3000')),
  appUrl: env('APP_URL', 'http://localhost:3000').replace(/\/$/, ''),
  production: env('NODE_ENV') === 'production',
  dataDir: env('DATA_DIR', path.join(__dirname, '..', 'data')),
  sessionSecret: env('SESSION_SECRET', 'change-me-in-production'),
  admin: { email: env('ADMIN_EMAIL', 'william@wiwallace.com').toLowerCase(), password: env('ADMIN_PASSWORD') },
  resend: { apiKey: env('RESEND_API_KEY'), base: 'https://api.resend.com', webhookSecret: env('RESEND_WEBHOOK_SECRET') },
  google: { mapsKey: env('GOOGLE_MAPS_API_KEY') },
  rentcast: { apiKey: env('RENTCAST_API_KEY'), base: 'https://api.rentcast.io/v1' },
  email: {
    from: env('EMAIL_FROM', 'William Wallace <offers@freepropertyreview.com>'),
    replyTo: env('EMAIL_REPLY_TO', 'william@wiwallace.com')
  },
  siteUrl: env('SITE_URL', 'https://freepropertyreview.com').replace(/\/$/, ''),
  siteHosts: env('SITE_HOSTS', 'freepropertyreview.com,www.freepropertyreview.com').toLowerCase().split(',').map(s => s.trim()).filter(Boolean),
  leadEmail: { from: env('LEAD_EMAIL_FROM', 'William Wallace <william@freepropertyreview.com>'), replyTo: env('LEAD_EMAIL_REPLY_TO', env('EMAIL_REPLY_TO', 'william@wiwallace.com')) },
  ai: { apiKey: env('ANTHROPIC_API_KEY'), model: env('AI_MODEL', 'claude-haiku-5-5'), base: env('AI_BASE', 'https://api.anthropic.com/v1/messages') },
  twilio: { sid: env('TWILIO_ACCOUNT_SID'), token: env('TWILIO_AUTH_TOKEN'), from: env('TWILIO_PHONE_NUMBER'), voice: env('TWILIO_VOICE', 'Polly.Matthew-Neural') },
  signer: {
    name: 'William Wallace',
    phone: env('SIGNER_PHONE', '803-361-9634'),
    brokerage: env('BROKERAGE', 'Dalton Wade Realty'),
    buyer: env('BUYER_ENTITY', 'Noni Holdings, LLC')
  }
};
