// JSON logs. Values pass through a mask, so a careless log line cannot leak a phone or an address.
import { asciiDigits, maskLight } from './agent/pii.js';

const PRIVATE = /^(text|address|line1|landmark|phone|name|customer|tms_api_key|apiKey|password|authorization)$/i;

export function clean(value, key = '') {
  if (PRIVATE.test(key)) return '[private]';
  if (typeof value === 'string') return maskLight(asciiDigits(value)).replace(/tms_\w+/g, '[key]');
  if (Array.isArray(value)) return value.map((item) => clean(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v, k)]));
  return value;
}

export function log(event, data = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...clean(data) }));
}
