import test from 'node:test';
import assert from 'node:assert/strict';
import { quietFor } from '../src/agent/dates.js';
import { world } from './helpers.js';
import { onSilence } from '../src/agent/agent.js';

test('a lost response to a booking that worked does not book twice', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('tomorrow evening please');
  w.mock.script = ['ok', 'lost', 'hang', 'ok']; // read, write applied but lost, replay lost, replay seen
  const reply = await chat.say('yes');
  assert.match(reply, /booked for Wednesday, 23 December, evening/);
  assert.equal(w.mock.events(chat.awb, 'REATTEMPT_SCHEDULED').length, 1);
  const keys = new Set(w.mock.calls.filter((c) => c.pathname.endsWith('/reattempt')).map((c) => c.key));
  assert.equal(keys.size, 1, 'every retry must reuse one key');
});

test('two "yes" messages at the same moment book once', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('tomorrow evening please');
  await Promise.all([chat.say('yes'), chat.say('yes'), chat.say('yes')]);
  assert.equal(w.mock.events(chat.awb, 'REATTEMPT_SCHEDULED').length, 1);
});

test('when the TMS never answers, the customer is not told it is booked, and the worker finishes the job', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('tomorrow morning');
  w.mock.script = ['ok', 'lost', 'lost', 'lost', 'lost', 'lost', 'lost'];
  assert.match(await chat.say('yes'), /not saved yet/);
  assert.equal((await chat.get()).status, 'active');

  await w.service.withCase(chat.id, (c) => { c.dueAt = Date.now() - 1; });
  await w.service.due(chat.id);
  const c = await chat.get();
  assert.equal(c.status, 'resolved');
  assert.match(c.messages.at(-1).text, /booked for/);
  assert.equal(w.mock.events(chat.awb, 'REATTEMPT_SCHEDULED').length, 1);
});

test('a slot change after the booking goes to the desk, not to the TMS', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('tomorrow evening');
  await chat.say('yes');
  assert.match(await chat.say('please come day after tomorrow morning instead'), /desk team/);
  assert.equal((await chat.get()).status, 'desk');
  assert.equal(w.mock.events(chat.awb, 'REATTEMPT_SCHEDULED').length, 1);
});

test('nothing is written before the customer confirms', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('deliver tomorrow evening');
  assert.equal(w.mock.events(chat.awb).length, 0);
  await chat.say('no');
  await chat.say('day after tomorrow morning');
  await chat.say('yes');
  assert.deepEqual(chat.tms().next_attempt, { date: '2026-12-24', slot: 'morning' });
});

test('if the desk already booked in the TMS, the agent does not book again', async () => {
  const w = world();
  const chat = await w.open();
  await chat.say('tomorrow evening');
  Object.assign(chat.tms(), { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2026-12-24', slot: 'morning' } });
  assert.match(await chat.say('yes'), /already booked for Thursday, 24 December, morning/);
  assert.equal(w.mock.events(chat.awb).length, 0);
});

test('Sunday is never booked: the agent offers the nearest day', async () => {
  const friday = Date.parse('2026-12-25T06:00:00Z');
  const w = world({ now: friday });
  const chat = await w.open();
  assert.match(await chat.say('day after tomorrow morning'), /do not deliver on Sundays.*Monday, 28 December, morning/s);
  await chat.say('yes');
  assert.deepEqual(chat.tms().next_attempt, { date: '2026-12-28', slot: 'morning' });
});

test('a wrong pincode is questioned and never written', async () => {
  const w = world();
  const chat = await w.open({ reason_code: 'ADDRESS_ISSUE' });
  assert.match(await chat.say('Flat 302, Shanti Apartments, Sector 21, near SBI ATM, 40002'), /40002 does not look right/);
  assert.match(await chat.say('999999'), /do not deliver to pincode 999999/);
  await chat.say('sorry 400021');
  await chat.say('yes');
  const written = w.mock.events(chat.awb, 'ADDRESS_UPDATED');
  assert.equal(written.length, 1);
  assert.deepEqual([written[0].line1, written[0].landmark, written[0].city, written[0].pincode], ['Flat 302, Shanti Apartments, Sector 21', 'SBI ATM', 'Mumbai', '400021']);
});

test('address, slot and prepaid in one conversation become three writes', async () => {
  const w = world();
  const chat = await w.open({ reason_code: 'ADDRESS_ISSUE' });
  await chat.say('Plot 9, Lane 4, Shivaji Colony, near Hanuman temple, 411021, come tomorrow evening and I will pay by UPI');
  const reply = await chat.say('yes');
  assert.match(reply, /pay\.dellivery\.example/);
  assert.deepEqual(w.mock.events(chat.awb).map((e) => e.event), ['ADDRESS_UPDATED', 'PAYMENT_LINK_SENT', 'REATTEMPT_SCHEDULED']);
});

test('the opener asks only for what the courier remark says is missing', async () => {
  const w = world();
  const landmark = await (await w.open({ reason_code: 'ADDRESS_ISSUE', courier_remark: 'Could not locate, landmark needed' })).get();
  assert.match(landmark.messages[0].text, /Which landmark/);
  const pin = await (await w.open({ reason_code: 'ADDRESS_ISSUE', courier_remark: 'Pincode mismatch' })).get();
  assert.match(pin.messages[0].text, /6-digit pincode/);
});

test('STOP is confirmed once, written to the TMS, and then there is silence', async () => {
  const w = world();
  const chat = await w.open();
  assert.match(await chat.say('STOP'), /opted out/);
  assert.equal(chat.tms().opted_out, true);
  assert.equal(await chat.say('hello?'), '');
  await w.service.withCase(chat.id, (c, ctx) => onSilence(ctx, c));
  assert.equal((await chat.get()).messages.filter((m) => m.from === 'agent').length, 2);
});

test('STOP holds for the same customer’s next parcel', async () => {
  const w = world();
  await (await w.open({}, 'feed')).say('stop');
  const next = await w.open({}, 'feed');
  const c = await next.get();
  assert.equal(c.status, 'opted_out');
  assert.equal(c.messages.length, 0);
});

test('STOP on one parcel also silences the same customer’s other open chat', async () => {
  const w = world();
  const first = await w.open({}, 'feed');
  const second = await w.open({}, 'feed');
  await first.say('stop');
  await w.service.withCase(second.id, (c) => { c.dueAt = 1; });
  await w.service.due(second.id);
  assert.equal(await second.say('hello'), '');
  const c = await second.get();
  assert.equal(c.status, 'opted_out');
  assert.equal(c.messages.filter((m) => m.from === 'agent').length, 1, 'only the opener, no reminder');
});

test('a reminder that falls due at night waits until 8 in the morning', async () => {
  const night = Date.parse('2026-12-22T21:30:00+05:30');
  assert.equal(quietFor(night), 10.5 * 3600_000);
  assert.equal(quietFor(Date.parse('2026-12-23T07:59:00+05:30')), 60_000);
  assert.equal(quietFor(Date.parse('2026-12-23T08:00:00+05:30')), 0);
  const w = world({ now: night });
  const chat = await w.open({}, 'feed');
  await w.service.withCase(chat.id, (c) => { c.dueAt = 1; });
  await w.service.due(chat.id);
  const c = await chat.get();
  assert.equal(c.messages.length, 1);
  assert.ok(c.dueAt > Date.now() + 10 * 3600_000);
});

test('a customer opted out in the TMS gets no first message', async () => {
  const w = world();
  const full = w.mock.add({ awb: 'OPTED' });
  w.mock.shipments.get('OPTED').opted_out = true;
  const id = await w.service.open({ apiKey: 'tms_test', ndr: full, source: 'eval' });
  assert.equal((await w.store.getCase(id)).messages.length, 0);
});

test('"stop wasting my time" is anger, not an opt-out', async () => {
  const w = world();
  const chat = await w.open();
  assert.match(await chat.say('You people are useless idiots, stop wasting my time'), /sorry for the trouble/);
  assert.equal(chat.tms().opted_out, false);
  assert.equal(w.mock.events(chat.awb).length, 0);
  assert.equal(await chat.say('idiots'), '', 'no argument');
});

test('a day in an off-topic question is not a delivery request', async () => {
  const askModel = async () => ({ reading: { language: 'en', intents: ['off_topic'], day: 'today', slot: 'none', line1: '', landmark: '', return_reason: 'none', answer: '' }, tokensIn: 1, tokensOut: 1, inr: 0, ms: 1 });
  for (const w of [world({ askModel }), world()]) {
    const chat = await w.open();
    assert.match(await chat.say('Who won the match today?'), /only help with this delivery/);
    assert.deepEqual((await chat.get()).plan, {});
  }
});

test('silence: one reminder, then the desk', async () => {
  const w = world();
  const chat = await w.open();
  for (let i = 0; i < 4; i++) await w.service.withCase(chat.id, (c, ctx) => onSilence(ctx, c));
  const c = await chat.get();
  assert.equal(c.messages.length, 2);
  assert.equal(c.status, 'desk');
});

test('starting the same NDR twice sends one first message', async () => {
  const w = world();
  const chat = await w.open();
  const again = await w.service.open({ apiKey: 'tms_test', ndr: chat.ndr, source: 'webhook' });
  assert.equal(again, chat.id);
  assert.equal((await chat.get()).messages.length, 1);
});

test('replies follow the language the customer writes in', async () => {
  const w = world();
  const chat = await w.open({ customer: { name: 'Meena', phone: '9812345670', preferred_language: 'hi' } });
  assert.match((await chat.get()).messages[0].text, /[\u0900-\u097F]/);
  assert.match(await chat.say('நாளை மாலை வாருங்கள்'), /[\u0B80-\u0BFF]/);
  assert.match(await chat.say('ok'), /[\u0B80-\u0BFF]/, 'a language-free reply keeps the language');
});

test('while a person handles the chat the agent is silent, but STOP still works', async () => {
  const w = world();
  const chat = await w.open();
  await w.service.withCase(chat.id, (c) => { c.mode = 'human'; });
  assert.equal(await chat.say('tomorrow evening'), '');
  assert.match(await chat.say('stop'), /opted out/);
});
