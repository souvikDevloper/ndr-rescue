// Fills the live console with real agent work: plays sample conversations against queued
// NDRs of the pilot tenant, using the deployed table, the real TMS sandbox and the real model.
// The customers are simulated, so every case is marked "replay" in the console.
//   STORE=dynamo TABLE=... LLM=bedrock node --env-file=.env scripts/replay.mjs 100
import fs from 'node:fs';
import { openStore } from '../src/store/index.js';
import { Service, pilotTenant } from '../src/service.js';

const howMany = Number(process.argv[2] || 50);
const service = new Service({ store: await openStore() });
const rows = fs.readFileSync('data/sample_conversations.jsonl', 'utf8').trim().split('\n').map((line) => JSON.parse(line)).slice(0, howMany);
const queued = (await service.store.listCases(pilotTenant())).filter((c) => c.status === 'queued');
const jobs = rows
  .map((row) => {
    const at = queued.findIndex((c) => c.reason === row.reason_code && c.brand === row.brand);
    return at < 0 ? null : { row, id: queued.splice(at, 1)[0].id };
  })
  .filter(Boolean);

let done = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    try {
      await service.withCase(job.id, (c) => { c.source = 'replay'; });
      await service.startCase(job.id);
      for (const text of job.row.customer_turns) await service.message(job.id, text);
      done += 1;
    } catch (error) {
      console.log(job.row.conversation_id, error.message);
    }
  }
}));
console.log(done, 'conversations replayed');
