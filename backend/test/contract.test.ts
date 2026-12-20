import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { actorFrom, handle } from '../../shared/engine/http';
import { platform, routePlatform } from '../../shared/engine/platform';
import { ApiFailure, route, service } from '../../shared/engine/service';
import { memoryCity } from '../scripts/memory';

/* The written API contract (docs/openapi.yaml), the router and the deployed routes must all agree. */

const root = join(__dirname, '../../../..');
const spec = parse(readFileSync(join(root, 'docs/openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, Op>>; components: { schemas: Record<string, Schema> } };
interface Schema { $ref?: string; type?: string; enum?: unknown[]; required?: string[]; properties?: Record<string, Schema>; items?: Schema }
interface Op { responses: Record<string, { content?: { 'application/json'?: { schema: Schema } } }>; security?: object[] }

const documented = Object.entries(spec.paths).flatMap(([path, ops]) => Object.keys(ops).map(m => `${m.toUpperCase()} ${path}`)).sort();
const samRoutes = () => {
  // CloudFormation's short tags (!Ref …) are irrelevant here, so drop them.
  const text = readFileSync(join(root, 'infra/template.yaml'), 'utf8').replace(/!(Ref|GetAtt|Sub|If|Equals|Not|And|Join|Condition)\b/g, '');
  // Two functions answer the API: the core one and the back office.
  type Fn = { Properties: { Events: Record<string, { Type: string; Properties: { Method: string; Path: string; Auth?: object } }> } };
  const { WarmRoute, Office } = (parse(text) as { Resources: Record<string, Fn> }).Resources;
  return [WarmRoute, Office].flatMap(f => Object.values(f.Properties.Events)).filter(e => e.Type === 'HttpApi').map(e => ({ name: `${e.Properties.Method} ${e.Properties.Path}`, open: !!e.Properties.Auth }));
};

function check(value: unknown, schema: Schema, at: string): string[] {
  if (schema.$ref) return check(value, spec.components.schemas[schema.$ref.split('/').pop()!], at);
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${at} is ${JSON.stringify(value)}`];
  const kind = Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  if (schema.type && schema.type !== kind && !(schema.type === 'number' && kind === 'integer')) return [`${at} is ${kind}, not ${schema.type}`];
  if (kind === 'array') return schema.items ? (value as unknown[]).flatMap((v, i) => check(v, schema.items!, `${at}[${i}]`)) : [];
  if (kind !== 'object') return [];
  const o = value as Record<string, unknown>;
  return [
    ...(schema.required ?? []).filter(k => !(k in o)).map(k => `${at}.${k} is missing`),
    ...Object.entries(schema.properties ?? {}).flatMap(([k, sub]) => (o[k] === undefined ? [] : check(o[k], sub, `${at}.${k}`))),
  ];
}

test('every documented endpoint is deployed, and every deployed endpoint is documented', () => {
  assert.deepEqual(samRoutes().map(r => r.name).sort(), documented);
});

test('endpoints open without sign-in are exactly the ones documented as open', () => {
  const open = Object.entries(spec.paths).flatMap(([path, ops]) => Object.entries(ops)
    .filter(([, o]) => o.security?.length === 1 && !Object.keys(o.security[0]).length).map(([m]) => `${m.toUpperCase()} ${path}`)).sort();
  assert.deepEqual(samRoutes().filter(r => r.open).map(r => r.name).sort(), open);
});

test('the router knows every documented endpoint', () => {
  for (const name of documented) {
    const [method, path] = name.split(' ');
    const real = path.replace('{decision}', 'confirm').replace('{id}', 'x');
    try {
      assert.ok(routePlatform(method, real, {}) ?? route(method, real, {}), name);
    } catch (e) {
      // A complaint about the empty body still means the route exists.
      assert.ok(e instanceof ApiFailure && e.status === 400, `${name}: ${e instanceof Error ? e.message : e}`);
    }
  }
});

test('real responses match the documented shapes', async () => {
  const city = memoryCity({ windowMs: null });
  const run = platform(service(city.store, { planning: 'async', fetchWeather: async fetchedAt => ({ minTempC: 8, source: 'open-meteo', fetchedAt }) }), city.store);
  const cases: [string, string, object?, string?][] = [
    ['GET', '/state'], ['GET', '/open/v1/status'], ['GET', '/open/v1/shelters'], ['POST', '/tours', {}],
    ['POST', '/bundles/B1/claim', { volunteerId: 'vol-riya', requestId: '1' }, '/bundles/{id}/claim'],
    ['POST', '/bundles/B1/claim', { volunteerId: 'vol-aman', requestId: '2' }, '/bundles/{id}/claim'],
    ['POST', '/bundles/B1/pickup', { volunteerId: 'vol-riya' }, '/bundles/{id}/pickup'],
    ['POST', '/bundles/B1/deliver', { volunteerId: 'vol-riya', requestId: '3' }, '/bundles/{id}/deliver'],
    ['POST', '/shelters/sh-a/external-donation', { item: 'blanket', quantity: 5, requestId: '4' }, '/shelters/{id}/external-donation'],
    ['GET', '/lite'], ['POST', '/briefing/draft'], ['POST', '/assistant', { question: 'How cold is it tonight?' }], ['GET', '/ai-log'], ['GET', '/flags'], ['POST', '/flags', { optimiser_v2: { enabled: true } }], ['GET', '/experiments'],
    ['POST', '/webhooks', { url: 'https://example.org/hook', events: ['stock.low'] }], ['POST', '/webhooks', { url: 'http://example.org/hook', events: ['stock.low'] }],
    ['GET', '/webhooks'], ['GET', '/costs'], ['POST', '/volunteers/vol-aman/forget', { requestId: 'f' }, '/volunteers/{id}/forget'],
    ['POST', '/demo/forecast', { minTempC: 3 }], ['POST', '/demo/reset', {}],
  ];
  const seen: number[] = [];
  for (const [method, path, body, documentedPath] of cases) {
    const r = await handle(run, { method, path, body: JSON.stringify(body ?? {}), store: 'test', actor: actorFrom(undefined, {}) });
    seen.push(r.statusCode);
    const response = spec.paths[documentedPath ?? path][method.toLowerCase()].responses[r.statusCode];
    assert.ok(response, `${path} answered an undocumented ${r.statusCode}`);
    const schema = response.content?.['application/json']?.schema;
    assert.ok(schema, `${path} ${r.statusCode} has no documented shape`);
    assert.deepEqual(check(JSON.parse(r.body), schema, path), []);
  }
  assert.ok(seen.includes(409));
});
