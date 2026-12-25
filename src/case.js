// A case is one NDR and everything that happened to it: messages, plan, TMS writes, timeline.
import { hmac, sha256 } from './crypto.js';

/** Stable id for a TMS key, safe to store and log. */
export const tenantOf = (apiKey) => sha256(apiKey).slice(0, 12);

/**
 * The same NDR always gets the same case id, so a webhook, a poll and a manual start
 * cannot open two conversations. It is an HMAC, so a chat link cannot be guessed.
 */
export const caseId = (tenant, ndrId) => hmac(`case|${tenant}|${ndrId}`).slice(0, 32);

export function newCase({ tenant, ndr, source, keySealed, now }) {
  return {
    id: caseId(tenant, ndr.ndr_id),
    tenant,
    source, // 'feed' | 'webhook' | 'eval' | 'demo' | 'replay'
    ...(keySealed ? { keySealed } : {}),
    ndrId: ndr.ndr_id,
    awb: ndr.awb,
    brand: ndr.brand,
    reason: ndr.reason_code,
    remark: ndr.courier_remark || '',
    attemptNo: ndr.attempt_no,
    attemptedAt: ndr.attempted_at,
    paymentMode: ndr.payment_mode,
    codAmount: ndr.cod_amount,
    item: ndr.items?.[0]?.name || 'your order',
    customer: { name: ndr.customer?.name || '', phone: ndr.customer?.phone || '', preferred: ndr.customer?.preferred_language || null },
    phoneHash: hmac(`phone|${ndr.customer?.phone}`).slice(0, 24), // lets us honour STOP on the customer's next parcel
    address: ndr.address || {},

    status: 'queued', // queued | active | resolved | desk | closed | opted_out
    mode: 'agent', // agent | human
    stage: 'collecting', // collecting | confirming | done
    asked: null, // what our last question was about
    plan: {}, // what the customer wants, not yet written to the TMS
    confusions: 0,
    lang: 'en',
    outcomes: [], // actions the TMS has accepted
    booking: null, // { date, slot } once a re-attempt is booked
    writes: [], // outbox: every TMS write with its idempotency key
    messages: [],
    timeline: [{ at: now, type: 'NDR_RECEIVED', by: 'tms', detail: `${ndr.reason_code}: ${ndr.courier_remark || 'no remark'}` }],
    cost: { llmInr: 0, llmCalls: 0, messages: 0 },
    createdAt: now,
    updatedAt: now,
    ...(source === 'eval' ? { expiresAt: now + 45 * 86400_000 } : {}),
  };
}

/** The small version used by the console list and the metrics. Phone numbers never leave the case. */
export function summary(c) {
  const last = c.messages[c.messages.length - 1];
  return {
    id: c.id,
    awb: c.awb,
    brand: c.brand,
    reason: c.reason,
    name: c.customer.name,
    city: c.address.city,
    lang: c.lang,
    source: c.source,
    status: c.status,
    mode: c.mode,
    stage: c.stage,
    outcomes: c.outcomes,
    booking: c.booking,
    deskReason: c.deskReason,
    attemptedAt: c.attemptedAt,
    contactedAt: c.contactedAt,
    resolvedAt: c.resolvedAt,
    updatedAt: c.updatedAt,
    last: last ? { from: last.from, text: last.text.slice(0, 90), at: last.at } : null,
    llmInr: c.cost.llmInr,
    sent: c.cost.messages,
  };
}

export function note(c, type, detail, by = 'agent', data) {
  c.timeline.push({ at: Date.now(), type, detail, by, ...(data ? { data } : {}) });
}
