import test from 'node:test';
import assert from 'node:assert/strict';
import { backoff, idempotencyKey, TmsClient } from '../src/tms/client.js';
import { rateSlot } from '../src/tms/rate.js';
import { MemoryStore } from '../src/store/memory.js';
import { Service, pilotTenant } from '../src/service.js';
import { pollFeed } from '../src/worker.js';
import { config } from '../src/config.js';
import { MockTms } from './mock-tms.js';

const client = (mock, extra = {}) => new TmsClient({ baseUrl: 'http://tms', apiKey: 'k', fetch: mock.fetch, sleep: async () => {}, ...extra });

test('500s are retried, 4xx answers are not', async () => {
  const mock = new MockTms();
  mock.add({ awb: 'A' });
  mock.script = ['500', '500'];
  await client(mock).shipment('A');
  assert.equal(mock.calls.length, 3);
  await assert.rejects(client(mock).shipment('NOPE'), { status: 404 });
  assert.equal(mock.calls.length, 4);
});

test('a 429 waits for Retry-After', async () => {
  const mock = new MockTms();
  mock.add({ awb: 'A' });
  mock.script = ['429'];
  const waits = [];
  await client(mock, { sleep: async (ms) => waits.push(ms) }).shipment('A');
  assert.ok(waits[0] >= 1000 && waits[0] < 1500);
});

test('backoff grows and stays under 4 seconds', () => {
  for (let attempt = 1; attempt < 12; attempt++) assert.ok(backoff(attempt) <= 4000);
  assert.ok(backoff(5) >= 2000);
});

test('a write without a key is a programming error', async () => {
  await assert.rejects(client(new MockTms()).request('POST', '/v1/x', { body: {} }), /idempotency key/);
});

test('the key depends on the change, not on field order', () => {
  const a = idempotencyKey('A', 'N', 'reattempt', { date: '2026-12-26', slot: 'evening' });
  assert.equal(a, idempotencyKey('A', 'N', 'reattempt', { slot: 'evening', date: '2026-12-26' }));
  assert.notEqual(a, idempotencyKey('A', 'N', 'reattempt', { slot: 'morning', date: '2026-12-26' }));
});

test('the shared budget stops at the limit and leaves room for customers', async () => {
  const store = new MemoryStore();
  const bulk = rateSlot(store, 't', 'bulk', () => 30_000);
  const customer = rateSlot(store, 't', 'interactive', () => 30_000);
  for (let i = 0; i < config.rateBulk; i++) assert.equal(await bulk(), 0);
  assert.ok((await bulk()) > 29_000, 'background work waits for the next minute');
  assert.equal(await customer(), 0, 'a customer still gets through');
});

test('polling finds every NDR even when some close during the sweep', async () => {
  config.tmsApiKey = 'tms_feed';
  const open = Array.from({ length: 230 }, (_, i) => ({ ndr_id: `N${i}`, awb: `A${i}`, reason_code: 'ADDRESS_ISSUE', customer: { phone: String(i) } }));
  let reads = 0;
  const listNdrs = async ({ page, perPage }) => {
    if (++reads > 1) open.splice(0, 3); // three old NDRs close between any two page reads
    const from = (page - 1) * perPage;
    return { data: open.slice(from, from + perPage), total: open.length, next_page: from + perPage < open.length ? page + 1 : null };
  };
  const service = new Service({ store: new MemoryStore(), useModel: false, makeTms: () => ({ listNdrs }) });
  await pollFeed(service);
  const seen = new Set((await service.store.listCases(pilotTenant())).map((c) => c.awb));
  assert.deepEqual(open.filter((n) => !seen.has(n.awb)), []);
});
