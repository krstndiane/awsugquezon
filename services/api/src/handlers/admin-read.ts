import { adminReadFunction } from '../functions/admin-read.ts';
import { lambdaTable, originSecret } from '../lambda.ts';

export const handler = adminReadFunction(originSecret(), lambdaTable());
