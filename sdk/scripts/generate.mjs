// Writes src/operations.ts: one method per operationId in docs/openapi.yaml.
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';

const spec = parse(readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8'));
const methods = [];
for (const [path, ops] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(ops)) {
    const params = [...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
    const query = (op.parameters ?? []).filter(p => p.in === 'query').map(p => p.name);
    const type = `operations['${op.operationId}']`;
    const bodyKeys = op.requestBody?.content?.['application/json']?.schema?.required ?? [];
    // The client adds requestId by itself, so a body that needs nothing else is optional.
    const optional = !bodyKeys.filter(k => k !== 'requestId').length;
    const args = [
      ...params.map(p => `${p}: ${p === 'decision' ? `'confirm' | 'dismiss'` : 'string'}`),
      ...(op.requestBody ? [`body${optional ? '?' : ''}: Body<${type}>`] : []),
      ...(query.length ? [`query: { ${query.map(q => `${q}?: string`).join('; ')} } = {}`] : []),
    ];
    const url = path.replace(/\{(\w+)\}/g, (_, p) => '${encodeURIComponent(' + p + ')}');
    const rest = [op.requestBody ? 'body' : query.length ? 'undefined' : '', query.length ? 'query' : ''].filter(Boolean);
    methods.push(`  /** ${op.summary} */\n  ${op.operationId}(${args.join(', ')}) {\n    return this.request<Answer<${type}>>('${method.toUpperCase()}', ${params.length ? '`' + url + '`' : `'${path}'`}${rest.length ? ', ' + rest.join(', ') : ''});\n  }`);
  }
}
writeFileSync(new URL('../src/operations.ts', import.meta.url), `// Generated from docs/openapi.yaml by \`npm run generate\`. Do not edit.
import type { operations } from './schema.js';

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : T extends { content: { 'text/csv': unknown } } ? string : unknown;
export type Answer<O> = O extends { responses: { 200: infer R } } ? Json<R> : unknown;
/** requestId is filled in for you. Pass your own to repeat a call safely after a restart. */
export type Body<O> = O extends { requestBody?: { content: { 'application/json': infer B } } } ? Omit<B, 'requestId'> & { requestId?: string } : never;

export abstract class Operations {
  protected abstract request<T>(method: 'GET' | 'POST', path: string, body?: object, query?: Record<string, string | undefined>): Promise<T>;

${methods.join('\n\n')}
}
`);
