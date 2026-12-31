// Configure Zod before the first contract object schema is constructed under CSP.
import { config } from 'zod';
config({ jitless: true });
