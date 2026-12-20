// A partner NGO's webhook receiver. Start it, then add http://localhost:4000 as a webhook on a local WarmRoute server.
//   WEBHOOK_SECRET=whsec_... node examples/receiver.mjs
import { createServer } from 'node:http';
import { verifyWebhook } from '../dist/index.js';

const seen = new Set(); // use your database: the same event can arrive twice
createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  try {
    const event = await verifyWebhook(process.env.WEBHOOK_SECRET, req.headers, body);
    if (!seen.has(event.id)) {
      seen.add(event.id);
      console.log(event.type, event.data);
    }
    res.writeHead(204).end();
  } catch (e) {
    console.error('Refused:', e.message);
    res.writeHead(400).end();
  }
}).listen(4000, () => console.log('Listening on http://localhost:4000'));
