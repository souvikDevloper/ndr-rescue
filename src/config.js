// Every setting the app reads from the environment, in one place.
const env = process.env;
const num = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value));

export const config = {
  port: num(env.PORT, 3000),
  publicUrl: env.PUBLIC_URL === '-' ? '' : env.PUBLIC_URL || '', // '-' because SAM rejects empty parameters
  appSecret: env.APP_SECRET || 'local-dev-only-secret',

  tmsBaseUrl: (env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsApiKey: env.TMS_API_KEY || '',
  // The TMS allows 30 calls a minute per key. We stop at 28, and background
  // work stops at 14 so that a waiting customer always finds room.
  rateInteractive: num(env.TMS_RATE_INTERACTIVE, 28),
  rateBulk: num(env.TMS_RATE_BULK, 14),

  store: env.STORE || 'memory',
  table: env.TABLE || 'ndr-rescue',

  llm: env.LLM || 'off', // 'bedrock' or 'off' (rules only)
  llmModel: env.LLM_MODEL || 'global.amazon.nova-2-lite-v1:0',
  llmCallsPerDay: num(env.LLM_CALLS_PER_DAY, 5000), // the demo is public, so spend is capped (about ₹500 a day)
  llmTimeoutMs: num(env.LLM_TIMEOUT_MS, 7000),
  // USD per 1K tokens for Nova 2 Lite in ap-south-1, from the AWS price list API on 25 Dec 2026.
  llmUsdPer1kIn: num(env.LLM_USD_PER_1K_IN, 0.00035),
  llmUsdPer1kOut: num(env.LLM_USD_PER_1K_OUT, 0.00295),
  inrPerUsd: num(env.INR_PER_USD, 92.4), // RBI reference rate, 18 Dec 2026
  // What one business message would cost on real WhatsApp. The web chat is free,
  // so this is an assumption used only for the finance number.
  waInrPerMessage: num(env.WA_INR_PER_MESSAGE, 0.145),

  evalHooks: env.EVAL_HOOKS_ENABLED === 'true',
  demoEnabled: env.DEMO_ENABLED !== 'false',
  opsUsers: parseUsers(env.OPS_USERS || ''),
  webhookSecret: env.WEBHOOK_SECRET || '',

  remindAfterMin: num(env.REMIND_AFTER_MIN, 45),
  handoffAfterMin: num(env.HANDOFF_AFTER_MIN, 45),
  outreachCap: num(env.OUTREACH_CAP, 0), // conversations the worker may start on its own; 0 = off
  quietFrom: num(env.QUIET_FROM_HOUR, 21),
  quietTo: num(env.QUIET_TO_HOUR, 8),
};

// OPS_USERS="email|password|Name;email|password|Name"
function parseUsers(raw) {
  return raw
    .split(';')
    .map((row) => row.split('|'))
    .filter((parts) => parts.length === 3)
    .map(([email, password, name]) => ({ email: email.trim().toLowerCase(), password, name }));
}
