import crypto from 'node:crypto';
import { config } from './config.js';

export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
export const hmac = (text) => crypto.createHmac('sha256', config.appSecret).update(text).digest('hex');

const aesKey = () => crypto.createHash('sha256').update(`aes|${config.appSecret}`).digest();

/** Encrypts a TMS key before it is stored with an eval conversation. */
export function seal(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function unseal(sealed) {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export function safeEqual(a, b) {
  const left = Buffer.from(sha256(String(a)));
  const right = Buffer.from(sha256(String(b)));
  return crypto.timingSafeEqual(left, right);
}

/** Signed session token for the ops console: payload.signature */
export function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(`session|${body}`)}`;
}

export function readToken(token) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature || !safeEqual(signature, hmac(`session|${body}`))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}
