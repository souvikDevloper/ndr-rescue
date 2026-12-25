// Local entry point: node src/server.js
import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { openStore } from './store/index.js';
import { Service } from './service.js';
import { tick } from './worker.js';
import { log } from './log.js';

const service = new Service({ store: await openStore() });
const app = createApp(service);

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
      if (chunks.length > 200) return req.destroy();
    }
    const response = await app({
      method: req.method,
      path: decodeURI(url.pathname),
      query: Object.fromEntries(url.searchParams),
      cookies: Object.fromEntries((req.headers.cookie || '').split('; ').map((pair) => pair.split(/=(.*)/s).slice(0, 2))),
      ip: req.socket.remoteAddress,
      rawBody: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(response.status, response.headers).end(response.body);
  })
  .listen(config.port, () => log('listening', { port: config.port, store: config.store, llm: config.llm }));

if (config.tmsApiKey) {
  const run = () => tick(service).catch((error) => log('tick_failed', { error: error.message }));
  run();
  setInterval(run, 60_000);
}
