// Ops console: live queue, conversation, takeover, metrics, brand settings.
import { api, clock, drawMessages, every, h, timeline } from '/lib.js';

const app = document.getElementById('app');
const REASON = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Later date', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready' };
const STATUS = { queued: 'Queued', active: 'Agent chatting', resolved: 'Resolved', desk: 'Needs desk', human: 'With desk', closed: 'Closed', opted_out: 'Opted out' };
const LANG = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
const OUTCOME = { reattempt: 're-attempt booked', address_update: 'address fixed', prepaid: 'prepaid', rto: 'return confirmed', opt_out: 'opted out' };
const SOURCE = { demo: 'demo', replay: 'replay' };
const filters = { q: '', status: '', brand: '', reason: '', lang: '', source: '' };
let selected = location.hash.slice(1) || null;
let user = '';
let ui;

const statusOf = (c) => (c.mode === 'human' ? 'human' : c.status);
const badge = (c) => h('span', { class: `status ${statusOf(c)}` }, STATUS[statusOf(c)]);

function login(message) {
  const error = h('div', { class: 'notice', role: 'alert', hidden: !message }, message || '');
  app.replaceChildren(
    h('header', { class: 'bar' }, h('a', { class: 'brand', href: '/' }, 'NDR Rescue')),
    h('form', { class: 'slip login', onsubmit: async (event) => {
      event.preventDefault();
      try {
        await api('/api/ops/login', Object.fromEntries(new FormData(event.target)));
        boot();
      } catch (problem) {
        error.textContent = problem.message;
        error.hidden = false;
      }
    } },
      h('h2', {}, 'Ops console'),
      h('p', { class: 'small muted' }, 'Test logins are in the README. All customers here are sandbox data.'),
      h('label', { class: 'field' }, 'Email', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
      h('label', { class: 'field' }, 'Password', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })),
      error,
      h('button', { class: 'btn main' }, 'Sign in')));
}

async function boot() {
  let first;
  try {
    first = await load();
  } catch (error) {
    return login(error.status === 401 ? '' : error.message);
  }
  const { brands } = await api('/api/options');
  const pick = (name, label, options) => h('select', { class: 'control', 'aria-label': label, onchange: (e) => { filters[name] = e.target.value; tick(); } }, h('option', { value: '' }, label), Object.entries(options).map(([value, text]) => h('option', { value }, text)));
  let typing;
  ui = {
    tiles: h('section', { class: 'tiles', 'aria-label': 'Metrics' }),
    rows: h('ul', { class: 'rows' }),
    count: h('div', { class: 'wide small muted', role: 'status' }),
    pane: h('section', { class: 'case-pane', style: 'min-height:0;display:grid' }),
    work: h('div', { class: 'work' }),
  };
  ui.work.append(
    h('section', { class: 'queue', 'aria-label': 'Shipments' },
      h('div', { class: 'filters' },
        h('input', { class: 'control wide', type: 'search', placeholder: 'Search AWB, name or city', 'aria-label': 'Search AWB, name or city', oninput: (e) => { clearTimeout(typing); typing = setTimeout(() => { filters.q = e.target.value; tick(); }, 250); } }),
        pick('status', 'All statuses', STATUS), pick('reason', 'All reasons', REASON),
        pick('brand', 'All brands', Object.fromEntries(brands.map((b) => [b, b]))), pick('lang', 'All languages', LANG),
        pick('source', 'All sources', { feed: 'TMS feed', demo: 'Demo page', replay: 'Replay (simulated customers)' }),
        ui.count),
      ui.rows),
    ui.pane);
  user = first.user;
  app.replaceChildren(h('div', { class: 'ops' },
    h('header', { class: 'bar' }, h('a', { class: 'brand', href: '/' }, 'NDR Rescue'), h('span', { class: 'push small' }, user),
      h('button', { class: 'btn', onclick: brandSettings }, 'Brand settings'),
      h('button', { class: 'btn', onclick: async () => { await api('/api/ops/logout', {}); location.reload(); } }, 'Sign out')),
    ui.tiles, ui.work));
  draw(first);
  emptyPane();
  if (selected) open(selected);
  every(4000, tick);
}

const load = () => api(`/api/ops/cases?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v))}`);
async function tick() {
  try {
    draw(await load());
    if (selected) await refreshCase();
  } catch (error) {
    if (error.status === 401) login('Your session ended. Please sign in again.');
  }
}

function duration(ms) {
  if (ms === null) return 'n/a';
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 3600_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3600_000).toFixed(1)} h`;
}

function draw({ total, rows, metrics: m }) {
  const tile = (label, value, what, hot) => h('div', { class: `tile${hot ? ' hot' : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), h('div', { class: 'what' }, what));
  const o = m.byOutcome;
  ui.tiles.replaceChildren(
    tile('Contacted', String(m.contacted), `of ${m.total} NDRs; ${m.queued} queued`),
    tile('Resolved', String(m.resolved), `closed without the desk; ${o.rto} returns, ${o.opt_out} opt-outs`),
    tile('Rescued', m.rescuedPct === null ? 'n/a' : `${m.rescuedPct.toFixed(0)}%`, `${m.rescued} with a slot, address or prepaid in the TMS`),
    tile('Time to resolve', duration(m.medianResolveMs), 'median, from first message'),
    tile('Needs desk', String(m.waitingForDesk), 'waiting for a person', m.waitingForDesk > 0),
    tile('Cost per rescue', m.cost.perRescued === null ? 'n/a' : `₹${m.cost.perRescued.toFixed(2)}`, `model ₹${m.cost.llmInr.toFixed(2)} + messages ₹${m.cost.messageInr.toFixed(2)}`));

  ui.count.textContent = total > rows.length ? `Showing ${rows.length} of ${total}` : `${total} shipment${total === 1 ? '' : 's'}`;
  const key = JSON.stringify([rows.map((r) => [r.id, r.updatedAt, r.status, r.mode]), selected]);
  if (ui.rows.dataset.key === key) return;
  ui.rows.dataset.key = key;
  const focused = document.activeElement?.dataset?.id;
  ui.rows.replaceChildren(...rows.map((c) => h('li', {}, h('button', { class: 'row', 'data-id': c.id, 'aria-current': String(c.id === selected), onclick: () => open(c.id) },
    h('span', { class: 'top' }, h('span', { class: 'name' }, c.name), badge(c)),
    h('span', { class: 'top small muted' }, h('span', {}, `${c.brand} · ${REASON[c.reason] || c.reason} · ${c.city}${SOURCE[c.source] ? ` · ${SOURCE[c.source]}` : ''}`), h('span', {}, c.last ? clock(c.last.at) : '')),
    h('span', { class: 'last' }, c.deskReason && c.status === 'desk' ? c.deskReason : c.outcomes.length ? c.outcomes.map((x) => OUTCOME[x]).join(', ') : c.last ? c.last.text : 'Not contacted yet')))));
  if (!rows.length) ui.rows.replaceChildren(h('li', { class: 'empty' }, 'No shipments match these filters.'));
  if (focused) ui.rows.querySelector(`[data-id="${focused}"]`)?.focus();
}

function emptyPane() {
  ui.pane.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'Pick a shipment'), h('p', {}, 'Shipments that need a person are at the top of the list.')));
}

function close() {
  selected = null;
  history.replaceState(null, '', location.pathname);
  ui.work.classList.remove('open');
  emptyPane();
  tick();
}

let pane;
async function open(id) {
  selected = id;
  history.replaceState(null, '', `#${id}`);
  ui.work.classList.add('open');
  pane = {
    head: h('div', { class: 'case-head' }),
    messages: h('div', { class: 'msgs', role: 'log', 'aria-label': 'Conversation' }),
    composer: h('div', { class: 'composer' }),
    side: h('aside', { class: 'case-side' }),
    mode: null,
  };
  ui.pane.replaceChildren(h('div', { class: 'case' }, h('div', { class: 'case-main' }, pane.head, pane.messages, pane.composer), pane.side));
  try {
    await refreshCase();
  } catch {
    close();
  }
  tick();
}

async function refreshCase() {
  const id = selected;
  const c = await api(`/api/ops/cases/${id}`);
  if (id === selected) drawCase(c);
}

async function act(path, body = {}) {
  pane.error.hidden = true;
  try {
    drawCase(await api(`/api/ops/cases/${selected}/${path}`, body));
    return true;
  } catch (error) {
    pane.error.textContent = error.message;
    pane.error.hidden = false;
    return false;
  }
}

function drawCase(c) {
  pane.head.replaceChildren(
    h('button', { class: 'btn back', onclick: close }, 'Back'),
    h('h2', {}, c.customer.name), badge(c), h('span', { class: 'mono' }, c.awb),
    h('span', { class: 'push' }, c.contactedAt ? h('a', { class: 'btn', href: `/c/${c.id}`, target: '_blank', rel: 'noopener' }, 'Customer view') : null));
  if (c.messages.length) drawMessages(pane.messages, c.messages, (m) => (m.from === 'customer' ? 'cust' : m.from));
  else pane.messages.replaceChildren(h('div', { class: 'empty' }, c.timeline.at(-1).detail || 'No messages yet'));

  // The composer is rebuilt only when the mode changes, so typing is never interrupted.
  const mode = c.status === 'opted_out' ? 'stopped' : c.status === 'queued' ? 'queued' : c.mode === 'human' ? (c.agentName === user ? 'mine' : 'other') : 'agent';
  if (pane.mode !== mode) {
    pane.mode = mode;
    pane.error = h('div', { class: 'notice', role: 'alert', hidden: true });
    pane.composer.replaceChildren(...composer(mode, c), pane.error);
  }

  const a = c.address;
  const stamp = `${c.timeline.length}|${c.updatedAt}`;
  if (pane.side.dataset.stamp === stamp) return;
  pane.side.dataset.stamp = stamp;
  const phone = h('span', { class: 'mono' }, c.customer.phone);
  const rows = {
    Reason: `${REASON[c.reason] || c.reason} (attempt ${c.attemptNo})`, Courier: c.remark, Brand: `${c.brand}, ${c.item}`, Payment: `₹${c.codAmount} ${c.paymentMode === 'COD' ? 'cash' : 'online, link sent'}`,
    Address: [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', '), Language: LANG[c.lang],
    Phone: h('span', {}, phone, ' ', h('button', { class: 'btn', style: 'min-height:28px;padding:1px 8px', onclick: async (e) => { phone.textContent = (await api(`/api/ops/cases/${c.id}/reveal-phone`, {})).phone; e.target.remove(); } }, 'Show')),
    ...(c.booking ? { Booked: `${c.booking.date}, ${c.booking.slot}` } : {}), ...(c.deskReason ? { 'For desk': c.deskReason } : {}),
  };
  const tms = h('div', { class: 'small' });
  pane.side.replaceChildren(
    h('h3', {}, 'Shipment'), h('dl', { class: 'facts-grid' }, Object.entries(rows).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('h3', {}, 'Timeline'), timeline([...c.timeline].reverse()),
    h('h3', {}, 'TMS record'), h('button', { class: 'btn', onclick: async () => {
      tms.textContent = 'Reading the TMS…';
      try {
        const s = await api(`/api/ops/cases/${c.id}/tms`);
        tms.replaceChildren(h('p', {}, `Status ${s.status}, payment ${s.payment_mode}, opted out: ${s.opted_out ? 'yes' : 'no'}`), h('ol', { class: 'timeline' }, s.timeline.map((e) => h('li', {}, h('time', {}, clock(e.at)), h('div', {}, h('b', {}, e.event), h('div', { class: 'detail' }, e.detail))))));
      } catch (error) { tms.textContent = error.message; }
    } }, 'Check the TMS now'), tms);
}

function composer(mode, c) {
  if (mode === 'stopped') return [h('p', { class: 'muted' }, 'This customer said STOP. Nobody can message them.')];
  if (mode === 'queued') return [h('div', {}, h('button', { class: 'btn main', onclick: () => act('start') }, 'Contact this customer now'))];
  if (mode === 'agent') return [h('div', {}, h('button', { class: 'btn main', onclick: () => act('takeover') }, 'Take over'), ' ', h('span', { class: 'small muted' }, 'The agent pauses until you hand back.'))];
  if (mode === 'other') return [h('p', { class: 'muted' }, `${c.agentName} is handling this conversation.`)];
  const text = h('textarea', { class: 'control', rows: 2, 'aria-label': 'Message to the customer', placeholder: 'Write to the customer' });
  const day = (n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
  const date = h('select', { class: 'control', name: 'date', 'aria-label': 'Date' }, [0, 1, 2, 3].filter((n) => new Date(day(n)).getUTCDay() !== 0).map((n) => h('option', { value: day(n), selected: n === 1 }, new Date(day(n)).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))));
  const replace = c.booking ? h('label', { class: 'small' }, h('input', { type: 'checkbox', name: 'replace' }), ' Replace the booking') : null;
  return [
    h('form', { onsubmit: async (e) => { e.preventDefault(); if (await act('message', { text: text.value })) text.value = ''; } }, h('div', { class: 'grow' }, text), h('button', { class: 'btn main' }, 'Send')),
    h('form', { onsubmit: (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); act('action', { action: 'reattempt', date: f.date, slot: f.slot, replace: !!f.replace }); } },
      h('div', {}, date), h('div', {}, h('select', { class: 'control', name: 'slot', 'aria-label': 'Slot' }, ['morning', 'afternoon', 'evening'].map((s) => h('option', {}, s)))), replace,
      h('button', { class: 'btn' }, 'Book re-attempt'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => confirm('Return this parcel to the brand?') && act('action', { action: 'rto' }) }, 'Confirm return'),
      h('button', { class: 'btn', type: 'button', onclick: () => act('release') }, 'Hand back to agent')),
  ];
}

const ACTION = { reattempt: 'Book a slot', address: 'Change address', prepaid: 'Switch to prepaid', rto: 'Confirm return' };
async function brandSettings() {
  const { brands, actions, tones, languages } = await api('/api/ops/brands');
  const status = h('p', { class: 'small', role: 'status' });
  const checks = (name, all, on, labels) => h('td', {}, all.map((v) => h('label', {}, h('input', { type: 'checkbox', name, value: v, checked: on.includes(v) }), ` ${labels[v]}`)));
  const dialog = h('dialog', { 'aria-label': 'Brand settings' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Brand settings'), h('button', { class: 'btn', onclick: () => dialog.close() }, 'Close')),
    h('p', { class: 'small muted' }, 'Changes apply to the next message. Discounts and refunds are never allowed, so there is no setting for them.'), status,
    h('table', { class: 'brand-table' }, h('thead', {}, h('tr', {}, ['Brand', 'Tone', 'The agent may', 'Languages'].map((t) => h('th', {}, t)))),
      h('tbody', {}, Object.entries(brands).map(([brand, b]) => {
        const row = h('tr', { onchange: async () => {
          const values = (name) => [...row.querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value);
          try {
            await api('/api/ops/brands', { brand, tone: row.querySelector('select').value, actions: values('actions'), languages: values('languages') });
            status.textContent = `${brand} saved.`;
          } catch (error) { status.textContent = `${brand} not saved: ${error.message}`; }
        } }, h('td', {}, h('b', {}, brand)),
          h('td', {}, h('select', { class: 'control', 'aria-label': `Tone for ${brand}` }, tones.map((t) => h('option', { selected: t === b.tone }, t)))),
          checks('actions', actions, b.actions, ACTION), checks('languages', languages, b.languages, LANG));
        return row;
      }))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

boot();
