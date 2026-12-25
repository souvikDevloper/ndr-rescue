// Small helpers shared by the three pages.
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data?.error || 'No connection. Please try again.'), { status: response.status });
  return data;
}

export const clock = (at) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const clockSec = (at) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

/** Redraws only when the data changed, and keeps the reader at the bottom if they were there. */
export function drawMessages(box, messages, side) {
  const stamp = messages.length + (messages.at(-1)?.at || 0);
  if (box.dataset.stamp === String(stamp)) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80 || !box.dataset.stamp;
  box.dataset.stamp = stamp;
  box.replaceChildren(...messages.map((m) => h('div', { class: `msg ${side(m)}` }, m.from === 'desk' && m.by ? h('span', { class: 'by' }, m.by) : null, m.text, h('time', {}, clock(m.at)))));
  if (atBottom) box.scrollTop = box.scrollHeight;
}

const LABEL = {
  NDR_RECEIVED: 'NDR received', CONTACTED: 'Customer contacted', NOT_CONTACTED: 'Not contacted', UNDERSTOOD: 'Message read', PINCODE_CHECKED: 'Pincode checked',
  REATTEMPT_SCHEDULED: 'TMS: re-attempt scheduled', ADDRESS_UPDATED: 'TMS: address updated', PREPAID_SWITCHED: 'TMS: switched to prepaid', RTO_CONFIRMED: 'TMS: RTO confirmed', OPTED_OUT: 'TMS: opted out',
  TMS_WRITE_PENDING: 'TMS did not answer', TMS_WRITE_REJECTED: 'TMS refused', ALREADY_BOOKED: 'Already booked', REMINDER_SENT: 'Reminder sent', HANDED_TO_DESK: 'Handed to desk', CLOSED_POLITELY: 'Closed politely',
  CUSTOMER_REPLIED: 'Customer came back', TAKEN_OVER: 'Desk took over', RELEASED: 'Handed back to agent', PHONE_VIEWED: 'Phone number viewed', MESSAGE_AFTER_OPT_OUT: 'Message after STOP', DEMO_SKIPPED_WAIT: 'Demo: wait skipped',
};

export function timeline(events) {
  return h('ol', { class: 'timeline' }, events.map((e) => {
    const d = e.data || {};
    const reader = e.type === 'UNDERSTOOD' ? (e.by === 'model' ? ' by the model' : ' by rules') : '';
    return h('li', {}, h('time', {}, clockSec(e.at)), h('div', {},
      h('b', {}, (LABEL[e.type] || e.type) + reader), !['agent', 'tms', 'model', 'rules', 'customer', 'demo'].includes(e.by) ? ` · ${e.by}` : '',
      h('div', { class: 'detail' }, e.detail),
      d.sentToModel ? h('div', { class: 'sent' }, `Model saw: ${d.sentToModel}`) : null,
      d.tokens ? h('div', { class: 'tries' }, `${d.tokens} tokens, ₹${d.inr}, ${d.ms} ms`) : null,
      d.attempts ? h('div', { class: 'tries' }, `Attempts: ${d.attempts.map((a) => `${a.status}${a.replay ? ' (replayed, not repeated)' : ''}`).join(', ')}`) : null));
  }));
}

/** Runs fn every ms while the tab is visible, never two at once. */
export function every(ms, fn) {
  let busy = false;
  const run = async () => {
    if (busy || document.hidden) return;
    busy = true;
    try { await fn(); } catch { /* the next tick tries again */ } finally { busy = false; }
  };
  setInterval(run, ms);
  document.addEventListener('visibilitychange', run);
  return run;
}
