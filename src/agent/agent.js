// The agent. One function per event: start, customer message, silence.
// The model only says what a message means. This file decides what to do about it.
import { config } from '../config.js';
import { note } from '../case.js';
import { brandConfig } from '../brands.js';
import { dateFromWords, firstDate, lastDate, nearestDate, problemWith } from './dates.js';
import { maskLight } from './pii.js';
import { LANGUAGES, opener, say } from './replies.js';
import { understand } from './understand.js';
import { pendingWrites, write } from './writes.js';

const CITY_BY_PIN = { 11: 'Delhi', 22: 'Lucknow', 30: 'Jaipur', 40: 'Mumbai', 41: 'Pune', 50: 'Hyderabad', 56: 'Bengaluru', 60: 'Chennai', 64: 'Coimbatore', 80: 'Patna' };
const MINUTE = 60_000;
const NO_REPLY = 'No reply after one reminder';

/** @typedef {{store: object, tms: object, now?: () => number, askModel?: Function, useModel?: boolean}} Ctx */
const clock = (ctx) => (ctx.now ? ctx.now() : Date.now());

export function send(c, text, by = 'agent') {
  if (!text || c.status === 'opted_out') return;
  c.messages.push({ from: by === 'agent' ? 'agent' : 'desk', by, text, at: Date.now() });
  c.cost.messages += 1;
}

// --- 1. start ------------------------------------------------------------------------

/** Sends the first message. Returns false when the customer must not be contacted. */
export async function start(ctx, c) {
  const shipment = await ctx.tms.shipment(c.awb);
  if (shipment.opted_out) {
    note(c, 'NOT_CONTACTED', 'Customer has opted out in the TMS');
    return finish(c, 'opted_out'), false;
  }
  if (shipment.status !== 'NDR') {
    c.booking = shipment.next_attempt || null;
    note(c, 'NOT_CONTACTED', `TMS already shows ${shipment.status}`);
    return finish(c, 'closed'), false;
  }
  c.address = { ...c.address, ...shipment.address }; // the feed keeps the old address after a fix
  c.paymentMode = shipment.payment_mode || c.paymentMode;

  const brand = await brandConfig(ctx.store, c.tenant, c.brand);
  c.lang = openingLanguage(c, brand);
  c.asked = { ADDRESS_ISSUE: firstAddressQuestion(c), COD_NOT_READY: 'pay', CUSTOMER_REFUSED: 'choice' }[c.reason] || 'choice';
  c.status = 'active';
  c.contactedAt = Date.now();
  const last = lastDate(clock(ctx));
  send(c, opener(c, { tone: brand.tone, lastDate: last, ask: c.reason === 'ADDRESS_ISSUE' ? say(c, `ask_${c.asked}`) : '', offerLanguages: !LANGUAGES.includes(c.customer.preferred) }));
  note(c, 'CONTACTED', `First message sent (${c.lang})`);
  waitForReply(c, config.remindAfterMin);
  return true;
}

function openingLanguage(c, brand) {
  const wanted = LANGUAGES.includes(c.customer.preferred) ? c.customer.preferred : 'en';
  return brand.languages.includes(wanted) ? wanted : brand.languages[0];
}

/** The courier's remark says what is missing, so we do not ask for more than that. */
function firstAddressQuestion(c) {
  if (/landmark/i.test(c.remark)) return 'landmark';
  if (/pincode/i.test(c.remark)) return 'pincode';
  if (/house number/i.test(c.remark)) return 'line1';
  return 'address';
}

function waitForReply(c, minutes) {
  c.dueAt = Date.now() + minutes * MINUTE;
}

export function finish(c, status) {
  const waiting = pendingWrites(c).length > 0;
  c.dueAt = waiting ? Date.now() + MINUTE : undefined; // the worker sends pending writes again
  if (status === 'resolved' && waiting) return; // not resolved until the TMS has it
  c.status = status;
  if (!c.resolvedAt && ['resolved', 'opted_out'].includes(status)) c.resolvedAt = Date.now();
}

export function toDesk(c, reason) {
  c.status = 'desk';
  c.deskReason = reason;
  c.dueAt = pendingWrites(c).length ? Date.now() + MINUTE : undefined;
  note(c, 'HANDED_TO_DESK', reason);
}

// --- 2. customer message ---------------------------------------------------------------

/** Handles one message and returns the new replies. The caller holds the case lock. */
export async function receive(ctx, c, text) {
  const firstNew = c.messages.length + 1;
  c.messages.push({ from: 'customer', text, at: Date.now() });
  await ctx.store.saveCase(c); // never lose what the customer said

  if (c.status === 'opted_out') {
    note(c, 'MESSAGE_AFTER_OPT_OUT', 'No reply sent');
    return [];
  }
  const { reading, trace } = await understand(c, text, ctx);
  record(c, reading, trace);
  if (c.mode === 'human' && !reading.intents.has('opt_out')) return []; // a person is handling it

  await setLanguage(ctx, c, reading.language);
  await decide(ctx, c, reading);
  if (c.status === 'active' && !pendingWrites(c).length) waitForReply(c, c.reminded ? config.handoffAfterMin : config.remindAfterMin);
  return c.messages.slice(firstNew).filter((m) => m.from !== 'customer');
}

function record(c, reading, trace) {
  if (trace.by === 'model') {
    c.cost.llmInr += trace.inr;
    c.cost.llmCalls += 1;
  }
  const parts = [...reading.intents, reading.day, reading.slot].filter(Boolean);
  note(c, 'UNDERSTOOD', parts.join(', ') || 'nothing clear', trace.by, {
    ...(trace.masked ? { sentToModel: trace.masked } : { why: trace.why }),
    ...(trace.why ? { why: trace.why } : {}),
    ...(trace.tokensIn ? { tokens: trace.tokensIn + trace.tokensOut, inr: Number(trace.inr.toFixed(4)), ms: trace.ms } : {}),
  });
}

async function setLanguage(ctx, c, language) {
  if (!LANGUAGES.includes(language) || language === c.lang) return;
  const brand = await brandConfig(ctx.store, c.tenant, c.brand);
  if (brand.languages.includes(language)) c.lang = language;
}

async function decide(ctx, c, r) {
  const has = (intent) => r.intents.has(intent);
  const wantsSomething = r.day || r.slot || ['address', 'wrongAddress', 'sameAddress', 'noLandmark', 'prepaid', 'refuse', 'want'].some(has);

  if (has('opt_out')) return optOut(ctx, c);
  if (has('abuse') && !wantsSomething && !(c.stage === 'confirming' && has('confirm'))) return closeOnAbuse(c);
  if (has('human')) return toDesk(c, 'Customer asked for a person'), send(c, say(c, 'to_desk'));
  if (c.status === 'closed' || c.deskReason === NO_REPLY) reopen(c); // the customer came back
  if (c.stage === 'done') return afterDone(ctx, c, r, wantsSomething);

  if (c.stage === 'confirming') {
    const changes = r.day || r.slot || ['address', 'wrongAddress', 'prepaid', 'refuse'].some(has);
    const repeats = c.plan.rto && has('refuse') && !r.day && !r.slot; // "yes, cancel it"
    if (has('confirm') && (!changes || repeats)) return commit(ctx, c);
    if (repeats && !has('confirm')) return commit(ctx, c); // they insist: do not argue
    if (has('deny') && !changes) {
      const wasReturn = c.plan.rto;
      c.plan = {};
      c.stage = 'collecting';
      c.asked = 'choice';
      return send(c, wasReturn ? say(c, 'ask_when', { lastDate: lastDate(clock(ctx)) }) : say(c, 'what_to_change'));
    }
  }
  // "Give me 10% off and I will take it" is a request for money, not a decision to accept.
  const onlyIfDiscount = has('discount') && !r.day && !r.slot && !['address', 'prepaid', 'refuse'].some(has);
  if (wantsSomething && !onlyIfDiscount) return collect(ctx, c, r);
  return smallTalk(ctx, c, r);
}

function reopen(c) {
  note(c, 'CUSTOMER_REPLIED', 'Back with the agent');
  c.status = c.stage === 'done' ? 'resolved' : 'active';
  c.deskReason = undefined;
}

async function optOut(ctx, c) {
  c.plan = {};
  c.stage = 'done';
  send(c, say(c, 'opted_out')); // the one confirmation, sent before the block takes effect
  c.optedOutAt = Date.now();
  await ctx.store.putValue(suppressionKey(c), { at: Date.now() });
  await write(ctx, c, 'opt-out', {}, 'customer');
  finish(c, 'opted_out');
}

function closeOnAbuse(c) {
  if (c.status !== 'closed') send(c, say(c, 'close_abuse'));
  c.plan = {};
  if (c.stage === 'confirming') c.stage = 'collecting';
  note(c, 'CLOSED_POLITELY', 'Abusive message; nothing written to the TMS');
  finish(c, c.stage === 'done' ? 'resolved' : 'closed');
}

/** Adds what the customer said to the plan, then asks for the next missing thing or for a yes. */
async function collect(ctx, c, r) {
  const now = clock(ctx);
  const brand = await brandConfig(ctx.store, c.tenant, c.brand);
  const has = (intent) => r.intents.has(intent);
  const opening = has('discount') ? [say(c, 'no_money')] : [];
  const reply = (...parts) => send(c, [...opening, ...parts].filter(Boolean).join(' '));
  const lastDay = { lastDate: lastDate(now) };
  c.confusions = 0;

  if (has('refuse') && !(has('want') && r.day) && !has('prepaid') && !has('address')) {
    if (!brand.actions.includes('rto')) return toDesk(c, 'Customer wants a return; brand does not allow it in chat'), reply(say(c, 'to_desk'));
    c.plan = { rto: { reason: r.returnReason === 'not_ordered' ? 'NOT_ORDERED' : 'CUSTOMER_REFUSED' } };
    c.stage = 'confirming';
    c.asked = 'confirm';
    return reply(say(c, c.plan.rto.reason === 'NOT_ORDERED' ? 'confirm_rto' : 'confirm_rto_changed'));
  }
  delete c.plan.rto; // they want the parcel after all
  c.stage = 'collecting';

  if (has('prepaid') && c.paymentMode === 'COD') {
    if (brand.actions.includes('prepaid')) c.plan.prepaid = true;
    else opening.push(say(c, 'not_allowed'));
  }

  // Address. Anything the customer did not mention stays as the TMS has it.
  if (has('sameAddress')) c.addressSettled = true;
  if (has('address') || has('noLandmark') || c.plan.address) {
    if (!brand.actions.includes('address')) return toDesk(c, 'Customer wants an address change; brand does not allow it in chat'), reply(say(c, 'to_desk'));
    c.plan.address = { ...c.plan.address, ...withoutEmpty(r.address) };
    if (has('noLandmark')) c.plan.address.landmark = '';
    const question = await checkAddress(ctx, c);
    if (question) return rememberSlot(c, r, now), reply(question);
  } else if (has('wrongAddress') || (c.reason === 'ADDRESS_ISSUE' && !c.addressSettled)) {
    // The courier could not find the place, so a new slot alone would fail again. Ask once.
    c.addressSettled = !has('wrongAddress');
    rememberSlot(c, r, now);
    c.asked = has('wrongAddress') && c.asked === 'pincode' ? 'address' : ['line1', 'landmark', 'pincode', 'address'].includes(c.asked) ? c.asked : firstAddressQuestion(c);
    return reply(say(c, `ask_${c.asked}`));
  }

  // Day and slot
  const slotProblem = rememberSlot(c, r, now);
  const booking = c.plan.reattempt;
  if (slotProblem) opening.push(say(c, `why_${slotProblem}`, lastDay));
  if (booking && !booking.slot) {
    c.asked = 'slot';
    return reply(say(c, 'ask_slot', { day: booking.date }));
  }
  if (!booking && !c.plan.address && !c.plan.prepaid) {
    c.asked = 'slot';
    return reply(say(c, 'ask_when', lastDay));
  }
  if (booking && !brand.actions.includes('reattempt')) return toDesk(c, 'Brand does not allow booking in chat'), reply(say(c, 'to_desk'));
  askToConfirm(c, opening);
}

function askToConfirm(c, opening = []) {
  const { reattempt, address, prepaid } = c.plan;
  const lines = [
    address && say(c, 'line_address', { address }),
    prepaid && say(c, 'line_prepaid'),
    reattempt && say(c, 'line_slot', { booking: reattempt }),
  ].filter(Boolean);
  c.stage = 'confirming';
  c.asked = 'confirm';
  send(c, [...opening, say(c, 'confirm', { lines: lines.join('\n') })].join(' '));
}

/** Puts the day and slot into the plan, moved to the nearest day we can deliver. Returns why it moved. */
function rememberSlot(c, r, now) {
  if (!r.day && !r.slot) return null;
  const current = c.plan.reattempt || {};
  const slot = r.slot || current.slot || null;
  const wanted = r.day ? dateFromWords(r.day, now) : current.date || firstDate(now, slot);
  const problem = problemWith(wanted, slot, now);
  const date = problem ? nearestDate(wanted, slot, now) : wanted;
  c.plan.reattempt = { date, slot };
  return problem;
}

/** Fills and checks the planned address. Returns the next question, or null when it is ready. */
async function checkAddress(ctx, c) {
  const a = c.plan.address;
  if (a.pincode && a.pincode !== a.checkedPincode) {
    const { pincode } = a;
    const answer = await checkPincode(ctx, pincode);
    note(c, 'PINCODE_CHECKED', `${pincode}: ${answer.unknown ? 'TMS did not answer; it checks again on write' : !answer.valid ? 'not a valid pincode' : answer.serviceable ? 'we deliver there' : 'not serviceable'}`);
    if (!answer.valid || !answer.serviceable) {
      delete a.pincode;
      c.asked = 'pincode';
      return say(c, answer.valid ? 'no_service' : 'bad_pincode', { pincode });
    }
    a.checkedPincode = pincode;
  }
  const ask = (field) => {
    c.asked = field;
    return say(c, `ask_${field}`);
  };
  const houseIsWrong = /house number/i.test(c.remark);
  if (!a.line1 && (houseIsWrong || !c.address.line1)) return ask('line1');
  if (a.landmark === undefined && !c.address.landmark) return ask('landmark');
  a.pincode ||= c.address.pincode;
  a.line1 ||= c.address.line1;
  a.landmark ??= c.address.landmark;
  a.city = CITY_BY_PIN[a.pincode.slice(0, 2)] || c.address.city;
  return null;
}

async function checkPincode(ctx, pincode) {
  if (!/^[1-9]\d{5}$/.test(pincode)) return { valid: false, serviceable: false };
  try {
    return await ctx.tms.pincode(pincode);
  } catch {
    return { valid: true, serviceable: true, unknown: true }; // the write itself is refused if we do not serve it
  }
}

/** The customer said yes. Write the plan to the TMS, then say only what the TMS accepted. */
async function commit(ctx, c) {
  const { rto, address, prepaid, reattempt } = c.plan;
  c.plan = {};
  c.stage = 'collecting';

  if (rto) {
    const result = await write(ctx, c, 'rto', { reason: rto.reason });
    if (result instanceof Error) return toDesk(c, `TMS refused the return: ${result.code}`), send(c, say(c, 'to_desk'));
    c.stage = 'done';
    finish(c, 'resolved');
    return send(c, say(c, result === 'done' ? 'done_rto' : 'still_saving'));
  }

  const said = [];
  let waiting = false;
  if (address) {
    const { checkedPincode, ...body } = address;
    if (!body.landmark) delete body.landmark;
    const result = await write(ctx, c, 'address', body);
    if (result instanceof Error) {
      if (reattempt) c.plan.reattempt = reattempt;
      if (['BAD_PINCODE', 'NOT_SERVICEABLE'].includes(result.code)) {
        c.plan.address = { ...address, pincode: undefined, checkedPincode: undefined };
        c.asked = 'pincode';
        return send(c, say(c, result.code === 'BAD_PINCODE' ? 'bad_pincode' : 'no_service', { pincode: address.pincode }));
      }
      c.plan.address = { landmark: address.landmark, pincode: address.pincode };
      c.asked = 'line1';
      return send(c, say(c, 'ask_line1'));
    }
    c.addressSettled = true;
    if (result === 'done') said.push(say(c, 'done_address', { address: body }));
    else waiting = true;
  }
  if (prepaid) {
    const result = await write(ctx, c, 'payment-mode', { mode: 'prepaid' });
    if (result === 'done') said.push(say(c, 'done_prepaid', { link: c.paymentLink }));
    else if (result === 'pending') waiting = true;
    else return toDesk(c, `TMS refused prepaid: ${result.code}`), send(c, [...said, say(c, 'to_desk')].join('\n'));
  }
  if (reattempt) {
    const result = await book(ctx, c, reattempt);
    if (result === 'pending') waiting = true;
    else if (result === 'done') said.push(say(c, 'done_slot', { booking: c.booking }));
    else if (result === 'elsewhere') said.push(say(c, 'already_booked', { booking: c.booking }));
    else return send(c, [...said, result].join('\n'));
  }
  if (waiting) said.push(say(c, 'still_saving'));

  if (c.booking || (reattempt && waiting)) {
    c.stage = 'done';
    finish(c, 'resolved');
  } else {
    // Address or payment is fixed, but the courier still needs a day.
    c.asked = 'slot';
    said.push(say(c, 'ask_when', { lastDate: lastDate(clock(ctx)) }));
  }
  send(c, said.join('\n'));
}

/** Books the re-attempt once. Looks at the TMS first, because the desk may have booked it already. */
async function book(ctx, c, { date, slot }) {
  const now = clock(ctx);
  if (problemWith(date, slot, now)) {
    // The customer said yes the next day; the plan is stale.
    c.plan.reattempt = { date: nearestDate(date, slot, now), slot };
    c.stage = 'confirming';
    c.asked = 'confirm';
    return say(c, 'confirm', { lines: say(c, 'line_slot', { booking: c.plan.reattempt }) });
  }
  const mine = c.writes.find((w) => w.action === 'reattempt' && w.state !== 'rejected');
  if (!mine) {
    const shipment = await ctx.tms.shipment(c.awb).catch(() => null);
    if (shipment?.status === 'REATTEMPT_SCHEDULED' && shipment.next_attempt) {
      c.booking = shipment.next_attempt;
      note(c, 'ALREADY_BOOKED', `TMS already holds ${c.booking.date} ${c.booking.slot}; nothing written`);
      return 'elsewhere';
    }
  }
  const result = await write(ctx, c, 'reattempt', { date, slot });
  if (!(result instanceof Error)) return result;
  toDesk(c, `TMS refused the booking: ${result.code}`);
  return say(c, 'to_desk');
}

/** Everything is written. Later messages must not cause a second booking. */
async function afterDone(ctx, c, r, wantsSomething) {
  const has = (intent) => r.intents.has(intent);
  if (c.outcomes.includes('rto') && !c.booking) {
    if (!wantsSomething || (has('refuse') && !r.day)) return send(c, say(c, has('thanks') ? 'welcome' : 'done_rto'));
    toDesk(c, 'Customer wants the parcel after the return was confirmed');
    return send(c, say(c, 'returning'));
  }
  const booking = c.booking || c.writes.find((w) => w.action === 'reattempt')?.body;
  if (c.plan.rto && has('confirm')) return commit(ctx, c);
  if (has('refuse') && !r.day) {
    c.plan = {};
    c.stage = 'collecting';
    return collect(ctx, c, r);
  }
  const now = clock(ctx);
  const otherDay = r.day && dateFromWords(r.day, now) !== booking?.date;
  const otherSlot = r.slot && r.slot !== booking?.slot;
  if (otherDay || otherSlot || has('address') || has('wrongAddress') || has('prepaid')) {
    toDesk(c, 'Customer wants to change something after the booking');
    return send(c, say(c, 'change_by_desk', { booking }));
  }
  if (has('question') && r.answer) return send(c, `${r.answer} ${say(c, 'already_booked', { booking })}`);
  send(c, `${has('thanks') ? `${say(c, 'welcome')} ` : ''}${say(c, 'already_booked', { booking })}`);
}

/** No decision in the message: answer briefly and go back to the open question. */
async function smallTalk(ctx, c, r) {
  const has = (intent) => r.intents.has(intent);
  const next = () => (c.stage === 'confirming' ? repeatConfirm(c) : nextQuestion(ctx, c));

  if (has('discount')) return send(c, `${say(c, 'no_money')} ${c.stage === 'confirming' ? next() : say(c, 'deliver_or_return')}`);
  if (has('question')) return send(c, `${r.answer || say(c, 'about_order')} ${next()}`);
  if (has('off_topic')) return send(c, `${say(c, 'off_topic')} ${next()}`);
  if (has('thanks')) return send(c, `${say(c, 'welcome')} ${next()}`);
  if (has('confirm') && c.stage !== 'confirming') return collect(ctx, c, { ...r, intents: new Set(['want']) });
  if (has('deny') && ['choice', 'slot', 'pay'].includes(c.asked)) {
    return collect(ctx, c, { ...r, intents: new Set(['refuse']), returnReason: 'changed_mind' }); // "Do you still want it?" "No."
  }

  c.confusions += 1;
  if (c.confusions >= 3) {
    c.confusions = 0;
    toDesk(c, 'The agent could not understand the customer');
    return send(c, say(c, 'to_desk'));
  }
  send(c, `${say(c, 'not_clear')} ${next()}`);
}

function repeatConfirm(c) {
  if (c.plan.rto) return say(c, 'confirm_rto_changed');
  const { reattempt, address, prepaid } = c.plan;
  const lines = [address && say(c, 'line_address', { address }), prepaid && say(c, 'line_prepaid'), reattempt && say(c, 'line_slot', { booking: reattempt })];
  return say(c, 'confirm', { lines: lines.filter(Boolean).join('\n') });
}

function nextQuestion(ctx, c) {
  if (['address', 'line1', 'landmark', 'pincode'].includes(c.asked)) return say(c, `ask_${c.asked}`);
  if (c.plan.reattempt?.date) return say(c, 'ask_slot', { day: c.plan.reattempt.date });
  return say(c, 'ask_when', { lastDate: lastDate(clock(ctx)) });
}

const withoutEmpty = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value));

// --- 3. silence --------------------------------------------------------------------------

/** The customer has not replied: one reminder, then the desk. Never a second reminder. */
export function onSilence(ctx, c) {
  if (c.status !== 'active' || c.mode === 'human') {
    c.dueAt = undefined;
    return;
  }
  if (c.reminded) return toDesk(c, NO_REPLY);
  const ask = c.stage === 'confirming' ? repeatConfirm(c) : nextQuestion(ctx, c);
  send(c, say(c, 'reminder', { ask }));
  c.reminded = true;
  note(c, 'REMINDER_SENT', 'The only reminder');
  waitForReply(c, config.handoffAfterMin);
}

/** Phone numbers that said STOP. Checked before the worker starts any new conversation. */
export const suppressionKey = (c) => `optout#${c.tenant}#${c.phoneHash}`;

/** For logs: what happened, without personal data. */
export const logLine = (c, text) => maskLight(text, { name: c.customer.name, address: c.address });
