import { cleanupFunction } from '../functions/cleanup.ts';
import { lambdaStore } from '../lambda.ts';

export const handler = cleanupFunction(lambdaStore());
