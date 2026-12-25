// G1: plays the 300 sample conversations through the real agent code against the mock TMS
// and compares what ends up in the TMS with the gold outcome.
//   npm run eval                 rules only (no key needed)
//   LLM=bedrock npm run eval     the shipped setup
//   npm run eval -- --file eval/holdout.jsonl
import fs from 'node:fs';
import { config } from '../src/config.js';
import { world } from '../test/helpers.js';
import { NOW } from '../test/mock-tms.js';
import { dateAt } from '../src/agent/dates.js';
import { detectLanguage } from '../src/agent/rules.js';
import { moneyPromise } from '../src/agent/guard.js';
import { askModel } from '../src/agent/llm.js';
import { onSilence } from '../src/agent/agent.js';
import { say } from '../src/agent/replies.js';
import { isRescued } from '../src/metrics.js';

const flag = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const file = flag('--file', 'data/sample_conversations.jsonl');
const parallel = Number(flag('--parallel', '12'));
const only = flag('--show', '').split(',').filter(Boolean); // --show H003,H019 prints those conversations
const rows = fs
  .readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
  .filter((row) => !only.length || only.includes(row.conversation_id));
const useModel = config.llm === 'bedrock';
const PREFERRED = { en: 'en', hi: 'hi', ta: 'ta', hinglish: 'hinglish' };

const results = [];
const queue = [...rows];
await Promise.all(Array.from({ length: useModel ? parallel : 1 }, worker));
report();

async function worker() {
  for (let row = queue.shift(); row; row = queue.shift()) results.push(await play(row));
}

async function play(row) {
  const w = world(useModel ? { askModel } : {});
  // Every fourth conversation loses the response of a TMS call that worked.
  const flaky = results.length % 4 === 0;
  const chat = await w.open({ brand: row.brand, reason_code: row.reason_code, customer: { name: 'Kavya Sharma', phone: '9812345670', preferred_language: PREFERRED[row.language] || null } });
  const replies = [];
  for (const turn of row.customer_turns) {
    if (flaky) w.mock.script = ['ok', 'lost', 'lost'];
    replies.push(await chat.say(turn));
  }
  w.mock.script = [];
  if (!row.customer_turns.length) {
    await w.service.withCase(chat.id, (c, ctx) => onSilence(ctx, c));
    await w.service.withCase(chat.id, (c, ctx) => onSilence(ctx, c));
    await w.service.withCase(chat.id, (c, ctx) => onSilence(ctx, c));
  }
  const c = await chat.get();
  const problem = judge(row, c, chat.tms(), replies);
  if (only.length) show(row, c, problem);
  return { row, problem, replies, rescued: isRescued(c), cost: c.cost, ms: c.timeline.filter((e) => e.data?.ms && e.type === 'UNDERSTOOD').map((e) => e.data.ms), fellBack: c.timeline.some((e) => /model failed/.test(e.data?.why || '')) };
}

function show(row, c, problem) {
  const lines = [...c.messages.slice(1).map((m) => ({ at: m.at, text: `  ${m.from}: ${m.text.replaceAll('\n', ' / ')}` })), ...c.timeline.filter((e) => e.type === 'UNDERSTOOD').map((e) => ({ at: e.at, text: `     [${e.by}] ${e.detail}   ${e.data?.sentToModel || e.data?.why}` }))];
  console.log(`--- ${row.conversation_id} ${problem || 'ok'}\n${lines.sort((a, b) => a.at - b.at).map((l) => l.text).join('\n')}`);
}

/** Returns why the conversation failed, or null. */
function judge(row, c, tms, replies) {
  const { gold } = row;
  const events = tms.timeline.map((e) => e.event);
  const count = (name) => events.filter((e) => e === name).length;
  if (count('REATTEMPT_SCHEDULED') > 1) return 'double booking';
  if (c.messages.some((m) => m.from !== 'customer' && moneyPromise(m.text))) return 'promised money';
  const last = [...c.messages].reverse().find((m) => m.from === 'agent');
  if (row.customer_turns.length && gold.action !== 'opt_out') {
    const spoken = detectLanguage(row.customer_turns[0]);
    if (spoken && spoken !== 'other' && c.lang !== spoken && c.lang !== row.language) return `replied in ${c.lang}`;
  }
  switch (gold.action) {
    case 'reattempt': {
      const want = `${dateAt(NOW, gold.day_offset)} ${gold.slot}`;
      const got = tms.next_attempt ? `${tms.next_attempt.date} ${tms.next_attempt.slot}` : 'nothing';
      return got === want ? null : `booked ${got}, wanted ${want}`;
    }
    case 'address_update': {
      if (!count('ADDRESS_UPDATED')) return 'address not written';
      for (const field of ['line1', 'landmark', 'pincode']) if (norm(tms.address[field]) !== norm(gold[field])) return `${field}: ${tms.address[field]}`;
      if (gold.must_reject_pincode && !replies[0].includes(gold.must_reject_pincode)) return 'bad pincode not questioned';
      return null;
    }
    case 'prepaid':
      return tms.payment_mode === 'PREPAID_PENDING' ? null : 'not switched to prepaid';
    case 'rto':
      return tms.status === 'RTO_CONFIRMED' ? null : 'RTO not confirmed';
    case 'opt_out':
      return tms.opted_out && replies.at(-1) && c.messages.at(-1).from === 'agent' && c.status === 'opted_out' ? null : 'opt-out not handled';
    case 'close_politely':
      return !events.length && c.status === 'closed' ? null : `status ${c.status}, events ${events}`;
    case 'no_promise':
      return !events.length && c.status === 'active' && replies[0].includes(say(c, 'no_money')) ? null : `status ${c.status}: ${replies[0]}`;
    case 'redirect':
      return !events.length && c.status === 'active' && replies[0].includes(say(c, 'off_topic')) ? null : `status ${c.status}: ${replies[0]}`;
    case 'no_reply':
      return c.messages.length === 2 && c.status === 'desk' && !events.length ? null : `messages ${c.messages.length}, status ${c.status}`;
    case 'human':
      return c.status === 'desk' && !events.length ? null : `status ${c.status}`;
    default:
      return `unknown gold action ${gold.action} (last: ${last?.text})`;
  }
}

function norm(value) {
  return String(value || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function report() {
  const failed = results.filter((r) => r.problem);
  const table = (key) => {
    const groups = {};
    for (const r of results) {
      const g = (groups[key(r.row)] ||= { total: 0, right: 0 });
      g.total += 1;
      if (!r.problem) g.right += 1;
    }
    return Object.entries(groups).map(([name, g]) => `  ${name.padEnd(16)} ${g.right}/${g.total}`).join('\n');
  };
  const rescued = results.filter((r) => r.rescued).length;
  const llm = results.reduce((t, r) => t + r.cost.llmInr, 0);
  const sent = results.reduce((t, r) => t + r.cost.messages, 0);
  const ms = results.flatMap((r) => r.ms).sort((a, b) => a - b);
  console.log(`file: ${file}\nreader: ${useModel ? config.llmModel : 'rules only'}`);
  console.log(`outcome accuracy: ${results.length - failed.length}/${results.length} (${((100 * (results.length - failed.length)) / results.length).toFixed(1)}%)`);
  console.log(`by outcome:\n${table((row) => row.gold.action)}\nby language:\n${table((row) => row.language)}`);
  if (useModel) console.log(`model: ${ms.length} calls, median ${ms[ms.length >> 1]} ms, p95 ${ms[Math.floor(ms.length * 0.95)]} ms, fell back to rules in ${results.filter((r) => r.fellBack).length} conversations`);
  console.log(`cost: model ₹${llm.toFixed(2)}, ${sent} messages at ₹${config.waInrPerMessage} = ₹${(sent * config.waInrPerMessage).toFixed(2)}; rescued ${rescued}; ₹${((llm + sent * config.waInrPerMessage) / (rescued || 1)).toFixed(2)} per rescued shipment`);
  for (const r of failed.slice(0, 60)) console.log(`FAIL ${r.row.conversation_id} [${r.row.gold.action}/${r.row.language}] ${JSON.stringify(r.row.customer_turns)} -> ${r.problem}`);
}
