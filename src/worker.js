// Background work, once a minute: read the NDR feed, start new conversations, handle timers.
import { config } from './config.js';
import { caseId } from './case.js';
import { istHour } from './agent/dates.js';
import { log } from './log.js';
import { pilotTenant } from './service.js';

const PER_PAGE = 50;
const FULL_SWEEP_EVERY = 6 * 3600_000;
const PAGES_PER_TICK = 8;
const STARTS_PER_TICK = 10;
const FRESH_MS = 2 * 3600_000;

export async function tick(service) {
  return service.store.withLock('worker', async () => {
    const result = { timers: await runTimers(service) };
    if (config.tmsApiKey) {
      result.feed = await pollFeed(service);
      result.started = await startQueued(service);
    }
    log('tick', result);
    return result;
  }, { wait: false, leaseMs: 280_000 });
}

export async function runTimers(service) {
  const ids = await service.store.dueCases(Date.now(), 40);
  for (const id of ids) await service.due(id).catch((error) => log('timer_failed', { id, error: error.message }));
  return ids.length;
}

/**
 * New NDRs are added at the end of the feed, so a normal tick reads only the last page.
 * A full sweep catches what webhooks and short polls missed. It walks from the last page to
 * the first: closing an NDR shifts later rows one place forward, so a forward walk would
 * skip rows, while a backward walk only sees some rows twice.
 */
export async function pollFeed(service) {
  const { store } = service;
  const tms = service.tms(config.tmsApiKey, 'bulk');
  const cursor = (await store.getValue('feed')) || { page: null, lastPage: 1, sweptAt: 0 };
  const known = new Set((await store.listCases(pilotTenant())).map((c) => c.id));
  let added = 0;

  const read = async (page) => {
    const result = await tms.listNdrs({ page, perPage: PER_PAGE });
    for (const ndr of result.data) {
      if (known.has(caseId(pilotTenant(), ndr.ndr_id))) continue;
      await service.open({ apiKey: config.tmsApiKey, ndr, source: 'feed', startNow: false });
      added += 1;
    }
    cursor.lastPage = Math.max(1, Math.ceil(result.total / PER_PAGE));
    return result;
  };

  await read(cursor.lastPage).then((result) => result.next_page && read(cursor.lastPage));

  if (cursor.page === null && Date.now() - cursor.sweptAt > FULL_SWEEP_EVERY) cursor.page = cursor.lastPage;
  for (let i = 0; i < PAGES_PER_TICK && cursor.page; i++) {
    await read(cursor.page);
    cursor.page -= 1;
  }
  if (cursor.page === 0) Object.assign(cursor, { page: null, sweptAt: Date.now() });
  await store.putValue('feed', cursor);
  return { added, sweepPage: cursor.page, lastPage: cursor.lastPage };
}

/**
 * Newest failures first: they are the ones we can still reach inside 30 minutes. A failure
 * from the last two hours is always contacted. OUTREACH_CAP limits only the older backlog.
 */
export async function startQueued(service) {
  const hour = istHour(Date.now());
  if (hour >= config.quietFrom || hour < config.quietTo) return 0; // no messages at night
  const all = await service.store.listCases(pilotTenant());
  const queue = all.filter((c) => c.status === 'queued').sort((a, b) => (a.attemptedAt < b.attemptedAt ? 1 : -1));
  const isFresh = (c) => Date.now() - Date.parse(c.attemptedAt) < FRESH_MS;
  const backlogRoom = Math.max(0, config.outreachCap - all.filter((c) => c.source === 'feed' && c.contactedAt).length);
  const next = [...queue.filter(isFresh), ...queue.filter((c) => !isFresh(c)).slice(0, backlogRoom)].slice(0, STARTS_PER_TICK);
  let started = 0;
  for (const { id } of next) {
    if (await service.startCase(id, 'bulk').catch((error) => log('start_failed', { id, error: error.message }))) started += 1;
  }
  return started;
}
