// HTTP routes. One function, (request) => response, so the same code runs in node:http and in Lambda.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { note } from './case.js';
import { readToken, safeEqual, sha256, signToken } from './crypto.js';
import { allBrandConfigs, saveBrandConfig, ACTIONS, BRANDS, TONES } from './brands.js';
import { finish, send } from './agent/agent.js';
import { write } from './agent/writes.js';
import { moneyPromise } from './agent/guard.js';
import { lastDate, problemWith, SLOTS } from './agent/dates.js';
import { LANGUAGES } from './agent/replies.js';
import { maskPhone } from './agent/pii.js';
import { metrics } from './metrics.js';
import { pilotTenant } from './service.js';
import { TmsError } from './tms/client.js';
import { log } from './log.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const need = (condition, status, message) => {
  if (!condition) throw new HttpError(status, message);
};
const texts = (messages) => messages.map(({ text }) => ({ text }));

/** @param {import('./service.js').Service} service */
export function createApp(service) {
  const { store } = service;
  const routes = [];
  const route = (method, pattern, handler) => {
    const regex = new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
    routes.push({ method, regex, handler });
  };

  // --- test hooks used by the automated tests; only exist when the flag is on ---------------

  route('POST', '/api/eval/conversations', async ({ body }) => {
    need(config.evalHooks, 404, 'Not found');
    const { awb, tms_api_key: apiKey } = body;
    need(typeof awb === 'string' && awb && typeof apiKey === 'string' && apiKey, 400, 'awb and tms_api_key are required');
    const ndr = await service.tms(apiKey).findNdr(awb);
    need(ndr, 404, 'No NDR for this awb');
    const id = await service.open({ apiKey, ndr, source: 'eval' });
    const c = await store.getCase(id);
    return { conversation_id: id, messages: texts(c.messages.filter((m) => m.from !== 'customer')) };
  });

  route('POST', '/api/eval/conversations/:id/messages', async ({ params, body }) => {
    need(config.evalHooks, 404, 'Not found');
    need(typeof body.text === 'string' && body.text.trim(), 400, 'text is required');
    const replies = await service.message(params.id, body.text.slice(0, 2000));
    need(replies, 404, 'No such conversation');
    return { messages: texts(replies) };
  });

  // --- customer chat: the unguessable case id in the link is the customer's key --------------

  const chatView = (c) => ({
    brand: c.brand,
    item: c.item,
    lang: c.lang,
    closed: c.status === 'opted_out',
    human: c.mode === 'human' ? c.agentName : null,
    messages: c.messages.map(({ from, text, at }) => ({ from, text, at })),
  });

  route('GET', '/api/chat/:id', async ({ params }) => {
    const c = await store.getCase(params.id);
    need(c, 404, 'This chat link is not valid');
    return chatView(c);
  });

  route('POST', '/api/chat/:id/messages', async ({ params, body, ip }) => {
    need(typeof body.text === 'string' && body.text.trim(), 400, 'text is required');
    await limit(`chat#${params.id}`, 20);
    await limit(`chat-ip#${sha256(ip)}`, 40);
    need(await service.message(params.id, body.text.slice(0, 1000)), 404, 'This chat link is not valid');
    return chatView(await store.getCase(params.id));
  });

  // --- public demo: creates a fresh NDR in our own sandbox and plays the customer ------------

  route('POST', '/api/demo/ndr', async ({ body, ip }) => {
    need(config.demoEnabled && config.tmsApiKey, 404, 'The demo is off');
    need(REASONS.includes(body.reason) && LANGUAGES.includes(body.language), 400, 'Unknown reason or language');
    await limit(`demo#${sha256(ip)}`, 6);
    await limit('demo-all', 10);
    const name = String(body.name || 'Asha').replace(/[^\p{L}\p{M} ]/gu, '').trim().slice(0, 30) || 'Asha';
    const ndr = await service.tms(config.tmsApiKey).createSandboxNdr(
      { reason_code: body.reason, language: body.language, customer_name: name },
      `demo-${sha256(`${ip}${Date.now()}${Math.random()}`).slice(0, 24)}`,
    );
    const id = await service.open({ apiKey: config.tmsApiKey, ndr, source: 'demo' });
    return { id, awb: ndr.awb };
  });

  const demoCase = async (id) => {
    const c = await store.getCase(id);
    need(c?.source === 'demo', 404, 'Not a demo conversation');
    return c;
  };

  route('GET', '/api/demo/:id', async ({ params }) => {
    const c = await demoCase(params.id);
    return { ...chatView(c), awb: c.awb, status: c.status, reminded: !!c.reminded, outcomes: c.outcomes, booking: c.booking, timeline: c.timeline, cost: c.cost };
  });

  route('POST', '/api/demo/:id/skip-wait', async ({ params }) => {
    await demoCase(params.id);
    await service.skipWait(params.id);
    return { ok: true };
  });

  // --- TMS webhook: a hint only. We take the AWB and read the NDR from the TMS ourselves. ----

  route('POST', '/api/webhooks/tms/:secret', async ({ params, body }) => {
    need(config.webhookSecret && safeEqual(params.secret, config.webhookSecret), 404, 'Not found');
    const awb = body.awb || body.data?.awb || body.ndr?.awb;
    need(typeof awb === 'string', 400, 'No awb');
    const ndr = await service.tms(config.tmsApiKey, 'bulk').findNdr(awb);
    if (ndr) await service.open({ apiKey: config.tmsApiKey, ndr, source: 'webhook', startNow: false });
    return { ok: true };
  });

  // --- ops console ------------------------------------------------------------------------

  const ops = (handler) => async (request) => {
    const user = readToken(request.cookies.ops);
    need(user, 401, 'Please sign in');
    return handler({ ...request, user });
  };

  route('POST', '/api/ops/login', async ({ body, ip }) => {
    await limit(`login#${sha256(ip)}`, 10);
    const user = config.opsUsers.find((u) => u.email === String(body.email || '').trim().toLowerCase());
    need(user && safeEqual(body.password || '', user.password), 401, 'Wrong email or password');
    const token = signToken({ email: user.email, name: user.name, exp: Date.now() + 12 * 3600_000 });
    return { data: { name: user.name }, cookie: `ops=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${config.publicUrl.startsWith('https') ? '; Secure' : ''}` };
  });
  route('POST', '/api/ops/logout', async () => ({ data: { ok: true }, cookie: 'ops=; Path=/; HttpOnly; Max-Age=0' }));

  route('GET', '/api/ops/cases', ops(async ({ query, user }) => {
    const all = await cachedList(store);
    const text = (query.q || '').toLowerCase();
    const rows = all.filter(
      (c) =>
        (!query.status || (query.status === 'human' ? c.mode === 'human' : c.status === query.status)) &&
        (!query.brand || c.brand === query.brand) &&
        (!query.reason || c.reason === query.reason) &&
        (!query.lang || (c.lang === query.lang && c.contactedAt)) &&
        (!query.source || c.source === query.source) &&
        (!text || `${c.awb} ${c.name} ${c.city}`.toLowerCase().includes(text)),
    );
    const order = { desk: 0, active: 1 };
    rows.sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2) || b.updatedAt - a.updatedAt);
    return { user: user.name, total: rows.length, rows: rows.slice(0, 200), metrics: metrics(all) };
  }));

  route('GET', '/api/ops/cases/:id', ops(async ({ params }) => caseView(await pilotCase(params.id))));

  const pilotCase = async (id) => {
    const c = await store.getCase(id);
    need(c && c.tenant === pilotTenant(), 404, 'No such case');
    return c;
  };
  const caseView = ({ keySealed, phoneHash, customer, ...c }) => ({ ...c, customer: { ...customer, phone: maskPhone(customer.phone) } });

  /** Changes a case under its lock, then returns the fresh view. */
  const change = (fn) =>
    ops(async (request) => {
      await pilotCase(request.params.id);
      const problem = await service.withCase(request.params.id, (c, ctx) => fn(c, { ...request, ctx }));
      need(!problem, 409, problem);
      return caseView(await store.getCase(request.params.id));
    });

  route('POST', '/api/ops/cases/:id/start', ops(async ({ params }) => {
    await pilotCase(params.id);
    await service.startCase(params.id);
    return caseView(await store.getCase(params.id));
  }));

  route('POST', '/api/ops/cases/:id/takeover', change((c, { user }) => {
    if (c.status === 'opted_out') return 'This customer said STOP. Nobody may message them.';
    if (c.mode === 'human' && c.agentName !== user.name) return `${c.agentName} is already handling this`;
    c.mode = 'human';
    c.agentName = user.name;
    c.dueAt = undefined;
    note(c, 'TAKEN_OVER', 'The agent is paused', user.name);
  }));

  route('POST', '/api/ops/cases/:id/release', change((c, { user }) => {
    c.mode = 'agent';
    c.agentName = undefined;
    if (c.status === 'desk') c.status = c.stage === 'done' ? 'resolved' : 'active';
    if (c.status === 'active') c.dueAt = Date.now() + config.remindAfterMin * 60_000;
    note(c, 'RELEASED', 'Back with the agent', user.name);
  }));

  route('POST', '/api/ops/cases/:id/message', change(async (c, { body, user }) => {
    if (await service.stoppedElsewhere(c)) return 'This customer said STOP. Nobody may message them.';
    if (c.mode !== 'human' || c.agentName !== user.name) return 'Take over the conversation first';
    const text = String(body.text || '').trim().slice(0, 1000);
    if (!text) return 'Write a message first';
    const promise = moneyPromise(text);
    if (promise) return `Not sent: "${promise}" reads like a promise of money off or money back. Brands do not allow that.`;
    send(c, text, user.name);
  }));

  route('POST', '/api/ops/cases/:id/action', change(async (c, { body, user, ctx }) => {
    if (c.mode !== 'human' || c.agentName !== user.name) return 'Take over the conversation first';
    let result;
    if (body.action === 'reattempt') {
      if (!SLOTS.includes(body.slot) || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) return 'Pick a date and a slot';
      const problem = problemWith(body.date, body.slot, Date.now());
      if (problem) return `That slot cannot be booked (${problem.replace('_', ' ')}). Latest date is ${lastDate(Date.now())}.`;
      if (c.booking?.date === body.date && c.booking?.slot === body.slot) return 'Already booked for that slot';
      if (c.booking && !body.replace) return `Already booked for ${c.booking.date} ${c.booking.slot}. Tick "replace the booking" to move it.`;
      result = await write(ctx, c, 'reattempt', { date: body.date, slot: body.slot }, user.name);
    } else if (body.action === 'rto') {
      result = await write(ctx, c, 'rto', { reason: 'DESK_CONFIRMED' }, user.name);
    } else return 'Unknown action';
    if (result instanceof Error) return `The TMS refused: ${result.message}`;
    if (result === 'pending') c.dueAt = Date.now() + 60_000;
    c.stage = 'done';
    c.plan = {};
    finish(c, 'resolved');
  }));

  route('POST', '/api/ops/cases/:id/reveal-phone', ops(async ({ params, user }) => {
    await pilotCase(params.id);
    const phone = await service.withCase(params.id, (c) => {
      note(c, 'PHONE_VIEWED', 'Full number shown', user.name);
      return c.customer.phone;
    });
    return { phone };
  }));

  route('GET', '/api/ops/cases/:id/tms', ops(async ({ params }) => {
    const c = await pilotCase(params.id);
    return service.tms(config.tmsApiKey).shipment(c.awb);
  }));

  route('GET', '/api/ops/brands', ops(async () => ({ brands: await allBrandConfigs(store, pilotTenant()), actions: ACTIONS, tones: TONES, languages: LANGUAGES })));
  route('POST', '/api/ops/brands', ops(async ({ body }) => {
    const problem = await saveBrandConfig(store, pilotTenant(), body.brand, body);
    need(!problem, 400, problem);
    return { ok: true };
  }));

  route('GET', '/api/options', async () => ({ reasons: REASONS, languages: LANGUAGES, brands: BRANDS }));
  route('GET', '/healthz', async () => ({ ok: true, build: process.env.BUILD || 'dev', evalHooks: config.evalHooks, llm: config.llm }));

  // --- plumbing -----------------------------------------------------------------------------

  async function limit(key, perMinute) {
    const ok = await store.takeRate(`${key}#${Math.floor(Date.now() / 60000)}`, perMinute);
    need(ok, 429, 'Too many requests. Please wait a minute.');
  }

  return async function handle(request) {
    const started = Date.now();
    for (const { method, regex, handler } of routes) {
      const match = method === request.method && regex.exec(request.path);
      if (!match) continue;
      try {
        const result = await handler({ ...request, params: match.groups || {}, body: parseBody(request) });
        const { data, cookie } = result?.cookie ? result : { data: result };
        return json(200, data, cookie);
      } catch (error) {
        const status = error instanceof HttpError ? error.status : error instanceof TmsError ? tmsStatus(error) : 500;
        if (status >= 500) log('request_failed', { path: request.path.replace(/[0-9a-f]{32}/, ':id'), status, error: error.message, stack: status === 500 ? error.stack : undefined, ms: Date.now() - started });
        return json(status, { error: status === 500 ? 'Something went wrong on our side' : error.message });
      }
    }
    if (request.path.startsWith('/api/')) return json(404, { error: 'Not found' });
    return serveFile(request.path);
  };
}

const tmsStatus = (error) => (error.status === 401 || error.status === 403 ? 401 : error.status === 404 ? 404 : 502);

function parseBody(request) {
  if (request.method === 'GET' || !request.rawBody) return {};
  try {
    const body = JSON.parse(request.rawBody);
    return body && typeof body === 'object' ? body : {};
  } catch {
    throw new HttpError(400, 'The body is not valid JSON');
  }
}

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'",
};
const json = (status, data, cookie) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, ...(cookie ? { 'set-cookie': cookie } : {}) },
  body: JSON.stringify(data ?? null),
});

const PAGES = { '/': 'index.html', '/ops': 'ops.html' };
async function serveFile(urlPath) {
  const name = PAGES[urlPath] || (/^\/c\/[0-9a-f]{32}$/.test(urlPath) ? 'chat.html' : urlPath.slice(1));
  const file = path.join(PUBLIC, path.normalize(name));
  if (!file.startsWith(PUBLIC + path.sep)) return json(404, { error: 'Not found' });
  try {
    const content = await fs.readFile(file);
    return { status: 200, headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...SECURITY }, body: content };
  } catch {
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' };
  }
}

// The console polls every few seconds; one table read serves every open screen.
let listCache = { at: 0, rows: [] };
async function cachedList(store) {
  if (config.store === 'memory') return store.listCases(pilotTenant());
  if (Date.now() - listCache.at > 2500) listCache = { at: Date.now(), rows: await store.listCases(pilotTenant()) };
  return listCache.rows;
}

