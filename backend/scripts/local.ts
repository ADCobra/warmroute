import { createServer } from 'node:http';
import { http } from '../src/handler';
import { service } from '../src/service';
import { memory } from './memory';

const run = service(memory());
const port = Number(process.env.PORT || 8787);
createServer(async (req, res) => {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  const result = await http({
    requestContext: { http: { method: req.method!, path: req.url!.split('?')[0] } }, body
  }, run);
  res.writeHead(result.statusCode, result.headers);
  res.end(result.body);
}).listen(port, '127.0.0.1', () => console.log('In-memory API http://127.0.0.1:' + port));
setInterval(() => run({ action: 'tick' }).catch(console.error), 60000);
