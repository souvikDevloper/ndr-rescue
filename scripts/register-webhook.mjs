// Points the TMS webhook at the deployment: node --env-file=.env scripts/register-webhook.mjs
import { config } from '../src/config.js';
import { TmsClient } from '../src/tms/client.js';

const tms = new TmsClient({ baseUrl: config.tmsBaseUrl, apiKey: config.tmsApiKey });
const url = `${config.publicUrl}/api/webhooks/tms/${config.webhookSecret}`;
await tms.registerWebhook(url, `webhook-${Date.now()}`);
console.log('Webhook registered for', config.publicUrl);
