import { cleanupFunction } from '../functions/cleanup.ts';
import { lambdaMail, lambdaTable } from '../lambda.ts';

export const handler = cleanupFunction(lambdaTable(), lambdaMail());
