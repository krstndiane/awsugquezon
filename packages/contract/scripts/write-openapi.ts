import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { buildOpenApi } from './openapi.ts';

const file = new URL('../openapi.yaml', import.meta.url);
writeFileSync(file, stringify(buildOpenApi(), { aliasDuplicateObjects: false }));
