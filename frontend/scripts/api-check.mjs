// Regenerates the API types into a temporary file and fails if they differ from the committed
// src/app/api/schema.d.ts. Works the same on Windows and Linux (no shell, no diff binary).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = resolve(root, '../docs/api/openapi.json');
const committed = resolve(root, 'src/app/api/schema.d.ts');
const cli = resolve(root, 'node_modules/openapi-typescript/bin/cli.js');

const normalize = (text) => text.replace(/\r\n/g, '\n');

const dir = mkdtempSync(join(tmpdir(), 'ow-api-check-'));
try {
  const generated = join(dir, 'schema.d.ts');
  execFileSync(process.execPath, [cli, spec, '-o', generated], { stdio: 'pipe' });
  if (normalize(readFileSync(generated, 'utf8')) !== normalize(readFileSync(committed, 'utf8'))) {
    console.error(
      'src/app/api/schema.d.ts is out of date with docs/api/openapi.json. Run "npm run api:generate" and commit the result.',
    );
    process.exitCode = 1;
  } else {
    console.log('API types are up to date.');
  }
} catch (error) {
  console.error('api:check could not generate the types:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
