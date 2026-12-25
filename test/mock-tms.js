// A small copy of the sandbox, built from what the real one does (see docs/tms-notes.md),
// with switches for the failures we care about.
export const NOW = Date.parse('2026-12-22T05:00:00Z'); // Tuesday 10:30 IST, so tomorrow and the day after are weekdays

export class MockTms {
  constructor() {
    this.shipments = new Map();
    this.replies = new Map();
    this.calls = [];
    this.script = []; // one entry per call: 'ok' | '500' | 'lost' | 'hang' | '429'
  }

  add(ndr) {
    const full = {
      ndr_id: `NDR-${ndr.awb}`, brand: 'Plum', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: '', attempt_no: 1,
      attempted_at: new Date(NOW - 600_000).toISOString(), payment_mode: 'COD', cod_amount: 499,
      customer: { name: 'Kavya Sharma', phone: '9812345670', preferred_language: 'en' },
      address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S1', name: 'Kurta', qty: 1 }],
      ...ndr,
    };
    this.shipments.set(full.awb, { ndr: full, status: 'NDR', address: { ...full.address }, payment_mode: 'COD', next_attempt: null, opted_out: false, timeline: [] });
    return full;
  }

  events(awb, type) {
    return this.shipments.get(awb).timeline.filter((e) => !type || e.event === type);
  }

  /** Same signature as fetch. */
  fetch = async (url, { method, headers, body }) => {
    const { pathname, searchParams } = new URL(url);
    const key = headers['idempotency-key'];
    this.calls.push({ method, pathname, key });
    const mode = this.script.shift() || 'ok';
    if (mode === '500') return reply(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } });
    if (mode === '429') return reply(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { 'retry-after': '1' });
    const answer = this.route(method, pathname, searchParams, body ? JSON.parse(body) : {}, key);
    if (mode === 'lost') return reply(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } });
    if (mode === 'hang') throw new DOMException('timed out', 'TimeoutError');
    return answer;
  };

  route(method, pathname, query, body, key) {
    if (pathname === '/v1/ndr') {
      const s = this.shipments.get(query.get('awb'));
      return reply(200, { data: s ? [s.ndr] : [], page: 1, total: s ? 1 : 0, next_page: null });
    }
    const pin = /^\/v1\/pincodes\/(\d+)$/.exec(pathname);
    if (pin) return reply(200, { pincode: pin[1], valid: /^\d{6}$/.test(pin[1]), serviceable: /^(11|22|40|41|50|56|60|64|80)\d{4}$/.test(pin[1]) });

    const [, awb, action] = /^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/.exec(pathname) || [];
    const s = this.shipments.get(awb);
    if (!s) return reply(404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
    const view = () => ({ awb, status: s.status, next_attempt: s.next_attempt, address: s.address, payment_mode: s.payment_mode, payment_link: s.link || null, opted_out: s.opted_out });
    if (method === 'GET') return reply(200, view());

    const seen = key && this.replies.get(`${pathname}|${key}`);
    if (seen) return reply(200, seen, { 'idempotent-replay': 'true' });
    if (s.opted_out && action !== 'opt-out') return reply(409, { error: { code: 'OPTED_OUT', message: 'Customer opted out' } });
    if (action === 'reattempt') {
      if (new Date(body.date).getUTCDay() === 0) return reply(422, { error: { code: 'SUNDAY', message: 'No deliveries on Sunday' } });
      Object.assign(s, { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: body.date, slot: body.slot } });
      s.timeline.push({ event: 'REATTEMPT_SCHEDULED', ...body });
    } else if (action === 'address') {
      if (!/^\d{6}$/.test(body.pincode)) return reply(422, { error: { code: 'BAD_PINCODE', message: 'pincode must be 6 digits' } });
      s.address = body;
      s.timeline.push({ event: 'ADDRESS_UPDATED', ...body });
    } else if (action === 'payment-mode') {
      Object.assign(s, { payment_mode: 'PREPAID_PENDING', link: `https://pay.dellivery.example/${awb}` });
      s.timeline.push({ event: 'PAYMENT_LINK_SENT' });
    } else if (action === 'rto') {
      Object.assign(s, { status: 'RTO_CONFIRMED', next_attempt: null });
      s.timeline.push({ event: 'RTO_CONFIRMED', ...body });
    } else if (action === 'opt-out') {
      s.opted_out = true;
      s.timeline.push({ event: 'CUSTOMER_OPTED_OUT' });
    }
    if (key) this.replies.set(`${pathname}|${key}`, view());
    return reply(200, view());
  }
}

const reply = (status, data, headers = {}) => new Response(JSON.stringify(data), { status, headers });
