// The numbers Ritu asked for. Definitions are shown next to the figures in the console.
import { config } from './config.js';

const RESCUED = ['reattempt', 'address_update', 'prepaid'];
const TERMINAL = ['resolved', 'opted_out', 'closed'];

export const isRescued = (c) => !c.outcomes.includes('rto') && c.outcomes.some((outcome) => RESCUED.includes(outcome));

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function metrics(cases) {
  const contacted = cases.filter((c) => c.contactedAt);
  const resolved = contacted.filter((c) => TERMINAL.includes(c.status));
  const rescued = contacted.filter(isRescued);
  const llmInr = sum(contacted.map((c) => c.llmInr));
  const messageInr = sum(contacted.map((c) => c.sent)) * config.waInrPerMessage;
  const count = (test) => contacted.filter(test).length;
  return {
    total: cases.length,
    queued: cases.filter((c) => c.status === 'queued').length,
    contacted: contacted.length,
    resolved: resolved.length,
    rescued: rescued.length,
    rescuedPct: contacted.length ? (100 * rescued.length) / contacted.length : null,
    medianResolveMs: median(contacted.filter((c) => c.resolvedAt).map((c) => c.resolvedAt - c.contactedAt)),
    waitingForDesk: count((c) => c.status === 'desk'),
    byOutcome: Object.fromEntries(['reattempt', 'address_update', 'prepaid', 'rto', 'opt_out'].map((o) => [o, count((c) => c.outcomes.includes(o))])),
    cost: { llmInr, messageInr, perRescued: rescued.length ? (llmInr + messageInr) / rescued.length : null },
  };
}

const sum = (values) => values.reduce((total, value) => total + (value || 0), 0);
