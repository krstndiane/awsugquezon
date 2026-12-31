import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
for (const file of readdirSync('dist', { recursive: true, encoding: 'utf8' })) {
  const path = join('dist', file);
  if (statSync(path).isFile() && readFileSync(path).includes('__local'))
    throw new Error('Local API in production: ' + file);
}
