// CI: the generated files in the repository must match docs/openapi.yaml.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const hash = f => createHash('sha256').update(readFileSync(new URL(`../src/${f}`, import.meta.url))).digest('hex');
const lock = new URL('../src/generated.lock.json', import.meta.url);
const now = { 'schema.ts': hash('schema.ts'), 'operations.ts': hash('operations.ts') };
if (process.argv.includes('--write')) writeFileSync(lock, JSON.stringify(now, null, 2) + '\n');
else if (JSON.stringify(JSON.parse(readFileSync(lock, 'utf8'))) !== JSON.stringify(now)) {
  console.error('docs/openapi.yaml has changed. Run `npm run generate` in sdk/ and commit the result.');
  process.exit(1);
} else console.log('The SDK matches docs/openapi.yaml');
