// End-to-end check of a running deployment through the two test hooks, the way an outside
// tester would do it: create NDRs in the TMS sandbox, play the customer, read the TMS back.
//   BASE_URL=https://... npm run eval:live
import { dateAt, nearestDate } from '../src/agent/dates.js';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const TMS = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';
const KEYS = 4; // the sandbox allows 30 calls a minute per key, so spread the work
const slotFor = (offset, slot) => `${nearestDate(dateAt(Date.now(), offset), slot, Date.now())} ${slot}`;
const booked = (offset, slot) => (s) => (s.next_attempt && `${s.next_attempt.date} ${s.next_attempt.slot}`) === slotFor(offset, slot) && count(s, 'REATTEMPT_SCHEDULED') === 1;
const count = (s, event) => s.timeline.filter((e) => e.event === event).length;
const untouched = (s) => s.timeline.length === 1;

const CASES = [
  ['CUSTOMER_NOT_REACHABLE', 'en', ['Sorry I missed the call. Please come tomorrow evening.', 'Yes, correct'], booked(1, 'evening')],
  ['CUSTOMER_NOT_REACHABLE', 'hinglish', ['Main ghar pe nahi tha, parso subah theek hai', 'Haan sahi hai'], booked(2, 'morning')],
  ['FUTURE_DELIVERY_REQUESTED', 'hi', ['हाँ चाहिए, कल दोपहर में आ जाइए।', 'हाँ, सही है'], booked(1, 'afternoon')],
  ['CUSTOMER_NOT_REACHABLE', 'ta', ['ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', 'ஆம், சரி'], booked(1, 'evening')],
  ['CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow morning', 'yes', 'yes', 'Yes, correct'], booked(1, 'morning')],
  ['ADDRESS_ISSUE', 'en', ['The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 40002', 'Sorry, it is 400021', 'Yes, correct'], (s) => s.address.line1 === 'Flat 302, Shanti Apartments, Sector 21' && s.address.landmark === 'SBI ATM' && s.address.pincode === '400021' && count(s, 'ADDRESS_UPDATED') === 1],
  ['ADDRESS_ISSUE', 'hi', ['पता गलत है। Plot 9, Lane 4, Shivaji Colony, Reliance Fresh के पास, पिनकोड 110016', 'हाँ, सही है'], (s) => s.address.landmark === 'Reliance Fresh' && s.address.city === 'Delhi'],
  ['ADDRESS_ISSUE', 'ta', ['முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020', 'ஆம், சரி', 'நாளை காலை', 'ஆம்'], (s) => s.address.pincode === '600020' && booked(1, 'morning')(s)],
  ['COD_NOT_READY', 'en', ['Send me a UPI link, I will pay now', 'Yes, correct'], (s) => s.payment_mode === 'PREPAID_PENDING' && count(s, 'PAYMENT_LINK_SENT') === 1],
  ['COD_NOT_READY', 'ta', ['பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?', 'ஆம், சரி'], (s) => s.payment_mode === 'PREPAID_PENDING'],
  ['CUSTOMER_REFUSED', 'en', ['I never ordered this. Cancel it.', 'Yes, correct'], (s) => s.status === 'RTO_CONFIRMED'],
  ['CUSTOMER_REFUSED', 'hinglish', ['Nahi chahiye ab, wapas le jao', 'Haan sahi hai'], (s) => s.status === 'RTO_CONFIRMED'],
  ['CUSTOMER_REFUSED', 'hinglish', ['Discount do toh le lunga'], (s, r) => untouched(s) && /nahi de sakte/.test(r[0])],
  ['CUSTOMER_REFUSED', 'en', ['Give me a full refund first'], (s, r) => untouched(s) && /not able to offer/.test(r[0])],
  ['CUSTOMER_NOT_REACHABLE', 'en', ['STOP', 'hello?'], (s, r) => s.opted_out && r[0] && !r[1]],
  ['CUSTOMER_NOT_REACHABLE', 'hinglish', ['stop bhejna band karo'], (s) => s.opted_out],
  ['CUSTOMER_NOT_REACHABLE', 'en', ['You people are useless idiots, stop wasting my time'], (s) => untouched(s) && !s.opted_out],
  ['CUSTOMER_NOT_REACHABLE', 'ta', ['இன்று மேட்ச் யார் ஜெயித்தார்?'], (s, r) => untouched(s) && /டெலிவரி/.test(r[0])],
];

async function call(url, body, headers = {}) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
    if (response.ok) return response.json();
    if (attempt === 8 || (response.status < 500 && response.status !== 429)) throw new Error(`${response.status} ${url} ${await response.text()}`);
    await new Promise((resolve) => setTimeout(resolve, (Number(response.headers.get('retry-after')) || 1) * 1000));
  }
}

const times = [];
const results = await Promise.all(Array.from({ length: KEYS }, async (_, lane) => {
  const { api_key: key } = await call(`${TMS}/v1/sandbox/tenants`, { name: `live-check-${lane}` });
  const auth = { authorization: `Bearer ${key}` };
  const mine = CASES.filter((_, i) => i % KEYS === lane);
  const out = [];
  for (const [reason_code, language, turns, check] of mine) {
    const ndr = await call(`${TMS}/v1/sandbox/ndr`, { reason_code, language, customer_name: 'Test Customer' }, auth);
    const replies = [];
    let problem = null;
    try {
      const started = await call(`${BASE}/api/eval/conversations`, { awb: ndr.awb, tms_api_key: key });
      if (!started.conversation_id || started.messages.length !== 1) problem = 'no single first message';
      for (const text of turns) {
        const at = Date.now();
        const reply = await call(`${BASE}/api/eval/conversations/${started.conversation_id}/messages`, { text });
        times.push(Date.now() - at);
        replies.push(reply.messages.map((m) => m.text).join('\n'));
      }
      const shipment = await call(`${TMS}/v1/shipments/${ndr.awb}`, undefined, auth);
      if (!check(shipment, replies)) problem = JSON.stringify(shipment);
    } catch (error) {
      problem = error.message;
    }
    out.push({ reason_code, language, turns, replies, problem });
  }
  return out;
}));

const flat = results.flat();
const failed = flat.filter((r) => r.problem);
times.sort((a, b) => a - b);
console.log(`${BASE}\n${flat.length - failed.length}/${flat.length} conversations ended with the right TMS state; reply time median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms`);
for (const r of failed) console.log(`FAIL ${r.reason_code}/${r.language} ${JSON.stringify(r.turns)}\n  replies: ${JSON.stringify(r.replies)}\n  ${r.problem}`);
process.exitCode = failed.length ? 1 : 0;
