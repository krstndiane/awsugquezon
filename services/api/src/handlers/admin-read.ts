import { adminReadFunction } from '../functions/admin-read.ts';
import { lambdaStore, originSecret } from '../lambda.ts';

export const handler = adminReadFunction(originSecret(), lambdaStore());
