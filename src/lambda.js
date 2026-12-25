// AWS entry point. A Lambda Function URL sends web requests here; an EventBridge schedule sends the tick.
import { createApp } from './app.js';
import { openStore } from './store/index.js';
import { Service } from './service.js';
import { tick } from './worker.js';

const service = new Service({ store: await openStore() });
const app = createApp(service);

export async function handler(event) {
  if (event.source === 'ndr.tick') return tick(service);

  const { http } = event.requestContext;
  const response = await app({
    method: http.method,
    path: decodeURI(event.rawPath),
    query: event.queryStringParameters || {},
    cookies: Object.fromEntries((event.cookies || []).map((pair) => pair.split(/=(.*)/s).slice(0, 2))),
    // Behind CloudFront the socket address is the edge, so use the viewer address it adds.
    ip: event.headers['cloudfront-viewer-address']?.replace(/:\d+$/, '') || http.sourceIp,
    rawBody: event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '',
  });
  const { 'set-cookie': cookie, ...headers } = response.headers;
  const binary = Buffer.isBuffer(response.body);
  return {
    statusCode: response.status,
    headers,
    ...(cookie ? { cookies: [cookie] } : {}),
    body: binary ? response.body.toString('base64') : response.body,
    isBase64Encoded: binary,
  };
}
