// Outbox for TMS writes. Each write is saved with its idempotency key BEFORE it is sent.
// If the TMS loses the response, or this process dies, the same key is sent again and the
// TMS returns its first answer instead of booking the courier twice.
import { note } from '../case.js';
import { idempotencyKey, TmsError } from '../tms/client.js';

const EVENT = { reattempt: 'REATTEMPT_SCHEDULED', address: 'ADDRESS_UPDATED', 'payment-mode': 'PREPAID_SWITCHED', rto: 'RTO_CONFIRMED', 'opt-out': 'OPTED_OUT' };
const OUTCOME = { reattempt: 'reattempt', address: 'address_update', 'payment-mode': 'prepaid', rto: 'rto', 'opt-out': 'opt_out' };
const RETRY_LATER_MS = 60_000;
export const MAX_SWEEPS = 10;

/**
 * Sends one write. Returns 'done', 'pending' (kept for the background sweep) or a TmsError (a real refusal).
 * @param {{store: object, tms: object}} ctx
 */
export async function write(ctx, c, action, body, by = 'agent') {
  const key = idempotencyKey(c.awb, c.ndrId, action, body);
  let entry = c.writes.find((w) => w.key === key);
  if (entry?.state === 'done') return 'done';
  if (!entry) {
    entry = { key, action, body, by, state: 'pending', sweeps: 0, createdAt: Date.now() };
    c.writes.push(entry);
  }
  entry.state = 'pending';
  await ctx.store.saveCase(c); // the intent is durable before the first byte goes out
  return send(ctx, c, entry);
}

/** Sends, or re-sends, a saved write. */
export async function send(ctx, c, entry) {
  const attempts = [];
  ctx.tms.onAttempt = (a) => attempts.push({ status: a.status || 'no response', ms: a.ms, ...(a.replay ? { replay: true } : {}) });
  try {
    const result = await ctx.tms.write(c.awb, entry.action, entry.body, entry.key);
    checkApplied(entry, result);
    entry.state = 'done';
    entry.doneAt = Date.now();
    if (result.payment_link) entry.link = result.payment_link;
    applied(c, entry);
    note(c, EVENT[entry.action], describe(entry), entry.by, { attempts, key: entry.key });
    return 'done';
  } catch (error) {
    if (!(error instanceof TmsError)) throw error;
    if (error.uncertain) {
      entry.sweeps += 1;
      entry.retryAt = Date.now() + RETRY_LATER_MS;
      note(c, 'TMS_WRITE_PENDING', `${entry.action}: no clear answer after ${attempts.length} tries, will send again with the same key`, entry.by, { attempts });
      return 'pending';
    }
    entry.state = 'rejected';
    entry.error = error.code;
    note(c, 'TMS_WRITE_REJECTED', `${entry.action}: ${error.code} ${error.message}`, entry.by, { attempts });
    return error;
  } finally {
    ctx.tms.onAttempt = undefined;
  }
}

/** The TMS answers 200 to a replayed key even if the body differs, so check what it really holds. */
function checkApplied(entry, result) {
  if (entry.action !== 'reattempt') return;
  const next = result.next_attempt;
  if (next?.date !== entry.body.date || next?.slot !== entry.body.slot) {
    throw new TmsError(409, 'MISMATCH', `TMS holds ${next?.date} ${next?.slot}`);
  }
}

function applied(c, entry) {
  const outcome = OUTCOME[entry.action];
  if (!c.outcomes.includes(outcome)) c.outcomes.push(outcome);
  if (entry.action === 'reattempt') c.booking = { date: entry.body.date, slot: entry.body.slot };
  if (entry.action === 'rto') c.booking = null;
  if (entry.action === 'address') c.address = { ...entry.body };
  if (entry.action === 'payment-mode') {
    c.paymentMode = 'PREPAID_PENDING';
    c.paymentLink = entry.link;
  }
}

function describe(entry) {
  const b = entry.body;
  if (entry.action === 'reattempt') return `${b.date} ${b.slot}`;
  if (entry.action === 'address') return [b.line1, b.landmark, b.city, b.pincode].filter(Boolean).join(', ');
  if (entry.action === 'payment-mode') return entry.link || 'prepaid';
  if (entry.action === 'rto') return b.reason;
  return 'TMS will block further messages';
}

export const pendingWrites = (c) => c.writes.filter((w) => w.state === 'pending');
