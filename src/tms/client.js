// Client for the Dellivery TMS. It is slow, returns random 500s, allows 30 calls a
// minute per key, and can apply a write and then lose the response.
import { sha256 } from '../crypto.js';

export class TmsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'TmsError';
    this.status = status; // 0 = we never got a usable answer
    this.code = code;
  }
  /** True when we cannot know whether the TMS applied the call. */
  get uncertain() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One key per intended change. The payload is part of the key because the TMS
 * answers a reused key with the first result, even when the body is different.
 */
export function idempotencyKey(awb, ndrId, action, payload) {
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  return `ndr-${sha256([awb, ndrId, action, canonical].join('|')).slice(0, 40)}`;
}

export class TmsClient {
  /**
   * @param {object} o
   * @param {string} o.baseUrl
   * @param {string} o.apiKey
   * @param {() => Promise<number>} [o.takeSlot] returns ms to wait before the call may go out, 0 = go
   * @param {(attempt: object) => void} [o.onAttempt] called after every HTTP attempt
   */
  constructor({ baseUrl, apiKey, takeSlot, onAttempt, fetch = globalThis.fetch, sleep = realSleep, timeoutMs = 8000, maxAttempts = 6 }) {
    Object.assign(this, { baseUrl, apiKey, takeSlot, onAttempt, fetch, sleep, timeoutMs, maxAttempts });
  }

  async request(method, path, { body, key } = {}) {
    if (method !== 'GET' && !key) throw new Error(`TMS write without an idempotency key: ${path}`);
    let last;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      await this.waitForSlot();
      const result = await this.once(method, path, body, key);
      this.onAttempt?.({ method, path, attempt, status: result.status, ms: result.ms, replay: result.replay });
      if (result.ok) return result.data;

      last = new TmsError(result.status, result.code, result.message);
      if (!last.uncertain) throw last; // a 4xx is a real answer; asking again will not change it
      if (attempt < this.maxAttempts) await this.sleep(backoff(attempt, result.retryAfter));
    }
    throw last;
  }

  async waitForSlot() {
    if (!this.takeSlot) return;
    for (let wait = await this.takeSlot(); wait > 0; wait = await this.takeSlot()) await this.sleep(wait);
  }

  async once(method, path, body, key) {
    const started = Date.now();
    try {
      const response = await this.fetch(this.baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(key ? { 'idempotency-key': key } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await response.text();
      const ms = Date.now() - started;
      const data = parse(text);
      // A 200 with a broken body is a lost response, not a success.
      if (response.ok && data === undefined) return { ok: false, status: 0, ms, code: 'BAD_BODY', message: 'Unreadable response' };
      return {
        ok: response.ok,
        status: response.status,
        ms,
        data,
        replay: response.headers.get('idempotent-replay') === 'true',
        retryAfter: Number(response.headers.get('retry-after')) || 0,
        code: data?.error?.code || `HTTP_${response.status}`,
        message: data?.error?.message || `TMS answered ${response.status}`,
      };
    } catch (error) {
      return { ok: false, status: 0, ms: Date.now() - started, code: 'NO_RESPONSE', message: error.name };
    }
  }

  // --- reads ---
  listNdrs({ status = 'open', page = 1, perPage = 50 } = {}) {
    return this.request('GET', `/v1/ndr?status=${status}&page=${page}&per_page=${perPage}`);
  }

  async findNdr(awb) {
    const result = await this.request('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return result.data?.[0] || null;
  }

  shipment(awb) {
    return this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  pincode(pincode) {
    return this.request('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  // --- writes: action is 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out' ---
  write(awb, action, body, key) {
    return this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, { body, key });
  }

  createSandboxNdr(body, key) {
    return this.request('POST', '/v1/sandbox/ndr', { body, key });
  }

  registerWebhook(url, key) {
    return this.request('POST', '/v1/webhooks', { body: { url }, key });
  }
}

/** Retry-After wins when the TMS sends one; otherwise exponential with jitter, at most 4 s. */
export function backoff(attempt, retryAfterSeconds = 0) {
  if (retryAfterSeconds > 0) return retryAfterSeconds * 1000 + Math.random() * 400;
  const ceiling = Math.min(4000, 250 * 2 ** (attempt - 1));
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
