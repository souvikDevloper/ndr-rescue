// Glue between the outside world and the agent: which TMS key, which case, which lock.
import { askModel as bedrockModel } from './agent/llm.js';
import { config } from './config.js';
import { seal, unseal } from './crypto.js';
import { newCase, note, tenantOf } from './case.js';
import { TmsClient, TmsError } from './tms/client.js';
import { rateSlot } from './tms/rate.js';
import { finish, onSilence, receive, send, start, suppressionKey, toDesk } from './agent/agent.js';
import { MAX_SWEEPS, pendingWrites, send as sendWrite } from './agent/writes.js';
import { say } from './agent/replies.js';
import { quietFor } from './agent/dates.js';

/** Real NDRs, not ones a person started from the demo page, the test hooks or the replay script. */
const isPilot = (c) => ['feed', 'webhook'].includes(c.source);

export const pilotTenant = () => (config.tmsApiKey ? tenantOf(config.tmsApiKey) : 'local');

export class Service {
  /** @param {{store: object, makeTms?: Function, askModel?: Function, useModel?: boolean, now?: () => number}} deps */
  constructor(deps) {
    this.deps = deps;
    this.store = deps.store;
  }

  tms(apiKey, lane = 'interactive') {
    const takeSlot = rateSlot(this.store, tenantOf(apiKey), lane);
    if (this.deps.makeTms) return this.deps.makeTms({ apiKey, takeSlot, lane });
    return new TmsClient({ baseUrl: config.tmsBaseUrl, apiKey, takeSlot });
  }

  ctx(c, lane) {
    const apiKey = c.keySealed ? unseal(c.keySealed) : config.tmsApiKey;
    const { store, askModel, useModel, now } = this.deps;
    const capped = async (prompt) => {
      const day = Math.floor(Date.now() / 86400_000);
      if (!(await store.takeRate(`model#${day}`, config.llmCallsPerDay))) throw Object.assign(new Error('Daily model limit reached'), { name: 'DailyLimit' });
      return (askModel || bedrockModel)(prompt);
    };
    return { store, tms: this.tms(apiKey, lane), askModel: capped, useModel, now };
  }

  /** Runs fn on a fresh copy of the case, alone, and saves the result even when fn fails. */
  async withCase(id, fn, lane) {
    return this.store.withLock(`case#${id}`, async () => {
      const c = await this.store.getCase(id);
      if (!c) return null;
      try {
        return await fn(c, this.ctx(c, lane));
      } finally {
        c.updatedAt = Date.now();
        await this.store.saveCase(c);
      }
    });
  }

  /**
   * Opens the case for an NDR and sends the first message. Safe to call twice: the second
   * call finds the same case and sends nothing.
   */
  async open({ apiKey, ndr, source, startNow = true, lane }) {
    const tenant = tenantOf(apiKey);
    const c = newCase({ tenant, ndr, source, now: Date.now(), keySealed: source === 'eval' ? seal(apiKey) : undefined });
    const created = await this.store.createCase(c);
    if (!created && source === 'demo') {
      // The TMS webhook can beat the demo page to the same NDR. Keep the case, mark it as demo.
      await this.withCase(c.id, (existing) => { existing.source = 'demo'; });
    }
    if (startNow) await this.startCase(c.id, lane);
    return c.id;
  }

  startCase(id, lane) {
    return this.withCase(id, async (c, ctx) => {
      if (c.status !== 'queued') return false;
      return (await this.stoppedElsewhere(c)) ? false : start(ctx, c);
    }, lane);
  }

  /**
   * STOP belongs to the person, not the parcel, so it also ends their other chats. The sandbox
   * gives every test NDR the same phone number, so cases started by hand (eval, demo, replay)
   * use only the TMS opt-out flag.
   */
  async stoppedElsewhere(c) {
    if (c.status === 'opted_out') return true;
    if (!isPilot(c) || !(await this.store.getValue(suppressionKey(c)))) return false;
    note(c, 'NOT_CONTACTED', 'This customer said STOP on another parcel');
    finish(c, 'opted_out');
    return true;
  }

  message(id, text) {
    return this.withCase(id, async (c, ctx) => {
      await this.stoppedElsewhere(c);
      return receive(ctx, c, text);
    });
  }

  /** Timer work for one case: pending TMS writes first, then the reminder or the hand-over. */
  due(id) {
    return this.withCase(id, async (c, ctx) => {
      if (!c.dueAt || c.dueAt > Date.now()) return;
      if (pendingWrites(c).length) return this.sweepWrites(ctx, c);
      if (await this.stoppedElsewhere(c)) return;
      const wait = isPilot(c) && !c.reminded ? quietFor(this.deps.now ? this.deps.now() : Date.now()) : 0;
      if (wait) c.dueAt = Date.now() + wait;
      else onSilence(ctx, c);
    }, 'bulk');
  }

  async sweepWrites(ctx, c) {
    for (const entry of pendingWrites(c)) {
      const result = await sendWrite(ctx, c, entry);
      if (result instanceof TmsError) return toDesk(c, `TMS refused ${entry.action}: ${result.code}`), send(c, say(c, 'to_desk'));
      if (result === 'pending') {
        c.dueAt = Date.now() + 60_000;
        if (entry.sweeps === MAX_SWEEPS) toDesk(c, `TMS did not accept ${entry.action} after ${MAX_SWEEPS} rounds`);
        return;
      }
      const message = {
        reattempt: () => say(c, 'done_slot', { booking: c.booking }),
        rto: () => say(c, 'done_rto'),
        address: () => say(c, 'done_address', { address: c.address }),
        'payment-mode': () => say(c, 'done_prepaid', { link: c.paymentLink }),
      }[entry.action];
      if (message) send(c, message());
    }
    c.dueAt = undefined;
    if (c.status === 'opted_out') return;
    if (c.stage === 'done') finish(c, 'resolved');
    else c.dueAt = Date.now() + config.remindAfterMin * 60_000;
  }

  /** Demo control: pretend the waiting time has passed. */
  skipWait(id) {
    return this.withCase(id, (c, ctx) => {
      if (c.dueAt && !pendingWrites(c).length) {
        note(c, 'DEMO_SKIPPED_WAIT', 'Waiting time skipped from the demo page', 'demo');
        onSilence(ctx, c);
      }
    });
  }
}

